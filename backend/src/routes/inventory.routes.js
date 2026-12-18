const express = require('express');
const { z } = require('zod');
const pool = require('../db/pool');
const { withTransaction } = require('../db/transaction');
const { authenticate, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { asyncHandler } = require('../utils/asyncHandler');
const { AppError } = require('../utils/errors');
const { safeString, optionalSafeString, positiveIntId } = require('../utils/sanitize');

const router = express.Router();

const dateStringSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected date in YYYY-MM-DD format');

const purchaseItemSchema = z.object({
  medicine_id: positiveIntId,
  batch_number: safeString(1, 100),
  expiry_date: dateStringSchema,
  quantity: z.coerce.number().int().positive().max(100000),
  unit_price: z.coerce.number().min(0).max(1000000),
});

const purchaseInvoiceSchema = z.object({
  supplier_name: safeString(2, 200),
  invoice_number: safeString(1, 120),
  invoice_date: dateStringSchema,
  total_amount: z.coerce.number().min(0).max(100000000).optional(),
  items: z.array(purchaseItemSchema).min(1).max(200),
});

const refillSchema = z.object({
  medicine_id: positiveIntId,
  batch_number: safeString(1, 100),
  expiry_date: dateStringSchema,
  quantity: z.coerce.number().int().positive().max(100000),
  unit_price: z.coerce.number().min(0).max(1000000),
  notes: optionalSafeString(500),
});

const updateInventorySchema = z
  .object({
    unit_price: z.coerce.number().min(0).max(1000000).optional(),
    is_available: z.boolean().optional(),
    expiry_date: dateStringSchema.optional(),
  })
  .refine((obj) => Object.keys(obj).length > 0, {
    message: 'At least one field must be provided',
  });

const inventoryIdParam = z.object({
  inventoryId: positiveIntId,
});

async function getPharmacistPharmacy(client, userId) {
  const res = await client.query(
    'SELECT * FROM pharmacies WHERE owner_id = $1 LIMIT 1',
    [userId]
  );
  if (res.rowCount === 0) {
    throw new AppError(
      404,
      'Register your pharmacy before managing inventory',
      'PHARMACY_NOT_FOUND'
    );
  }
  const pharmacy = res.rows[0];
  if (pharmacy.verification_status !== 'APPROVED') {
    throw new AppError(
      403,
      `Pharmacy license status is ${pharmacy.verification_status}. Wait for Admin approval.`,
      'PHARMACY_NOT_APPROVED'
    );
  }
  return pharmacy;
}

// List inventory batches for pharmacist's pharmacy
router.get(
  '/',
  authenticate,
  authorize('PHARMACIST'),
  asyncHandler(async (req, res) => {
    const pharmacy = await getPharmacistPharmacy(pool, req.user.user_id);
    const result = await pool.query(
      `SELECT pi.*,
              (pi.stock_qty - pi.reserved_qty) AS available_qty,
              m.brand_name,
              m.generic_salt,
              m.dosage_form,
              m.strength,
              m.manufacturer
       FROM pharmacy_inventory pi
       JOIN medicines m ON m.medicine_id = pi.medicine_id
       WHERE pi.pharmacy_id = $1
       ORDER BY m.brand_name ASC, pi.expiry_date ASC`,
      [pharmacy.pharmacy_id]
    );
    res.json({ pharmacy, inventory: result.rows });
  })
);

// Update price, availability, or expiry of an inventory batch (strictly scoped to pharmacist's pharmacy)
router.patch(
  '/:inventoryId',
  authenticate,
  authorize('PHARMACIST'),
  validate(inventoryIdParam, 'params'),
  validate(updateInventorySchema),
  asyncHandler(async (req, res) => {
    const pharmacy = await getPharmacistPharmacy(pool, req.user.user_id);
    const currentRes = await pool.query(
      'SELECT * FROM pharmacy_inventory WHERE inventory_id = $1',
      [req.params.inventoryId]
    );
    if (currentRes.rowCount === 0) {
      throw new AppError(404, 'Inventory batch not found', 'NOT_FOUND');
    }
    const current = currentRes.rows[0];
    if (current.pharmacy_id !== pharmacy.pharmacy_id) {
      throw new AppError(403, 'Cannot modify another pharmacy inventory batch', 'FORBIDDEN');
    }

    const result = await pool.query(
      `UPDATE pharmacy_inventory
       SET unit_price = $1,
           is_available = $2,
           expiry_date = $3,
           updated_at = NOW()
       WHERE inventory_id = $4 AND pharmacy_id = $5
       RETURNING *, (stock_qty - reserved_qty) AS available_qty`,
      [
        req.body.unit_price ?? current.unit_price,
        req.body.is_available !== undefined ? req.body.is_available : current.is_available,
        req.body.expiry_date ?? current.expiry_date,
        current.inventory_id,
        pharmacy.pharmacy_id,
      ]
    );

    res.json({ item: result.rows[0] });
  })
);

// Confirm parsed supplier purchase invoice (ACID transaction + duplicate invoice guard)
router.post(
  '/purchase',
  authenticate,
  authorize('PHARMACIST'),
  validate(purchaseInvoiceSchema),
  asyncHandler(async (req, res) => {
    const { supplier_name, invoice_number, invoice_date, items } = req.body;
    const computedTotal =
      req.body.total_amount !== undefined
        ? req.body.total_amount
        : items.reduce((acc, item) => acc + item.quantity * item.unit_price, 0);

    const payload = await withTransaction(async (client) => {
      const pharmacy = await getPharmacistPharmacy(client, req.user.user_id);

      let invoice;
      try {
        const invRes = await client.query(
          `INSERT INTO purchase_invoices (
             pharmacy_id, supplier_name, invoice_number, invoice_date, total_amount
           )
           VALUES ($1, $2, $3, $4, $5)
           RETURNING *`,
          [
            pharmacy.pharmacy_id,
            supplier_name,
            invoice_number,
            invoice_date,
            Number(computedTotal.toFixed(2)),
          ]
        );
        invoice = invRes.rows[0];
      } catch (err) {
        if (err && err.code === '23505') {
          throw new AppError(
            409,
            'Duplicate purchase invoice for this supplier and invoice number',
            'DUPLICATE_INVOICE'
          );
        }
        throw err;
      }

      const updatedRows = [];
      for (const item of items) {
        const medCheck = await client.query(
          'SELECT medicine_id FROM medicines WHERE medicine_id = $1',
          [item.medicine_id]
        );
        if (medCheck.rowCount === 0) {
          throw new AppError(
            400,
            `Medicine ID ${item.medicine_id} does not exist in catalogue`,
            'INVALID_MEDICINE'
          );
        }

        const existingBatch = await client.query(
          `SELECT * FROM pharmacy_inventory
           WHERE pharmacy_id = $1 AND medicine_id = $2 AND batch_number = $3
           FOR UPDATE`,
          [pharmacy.pharmacy_id, item.medicine_id, item.batch_number]
        );

        let invRow;
        if (existingBatch.rowCount > 0) {
          const updated = await client.query(
            `UPDATE pharmacy_inventory
             SET stock_qty = stock_qty + $1,
                 unit_price = $2,
                 expiry_date = $3,
                 is_available = TRUE,
                 updated_at = NOW()
             WHERE inventory_id = $4
             RETURNING *, (stock_qty - reserved_qty) AS available_qty`,
            [
              item.quantity,
              item.unit_price,
              item.expiry_date,
              existingBatch.rows[0].inventory_id,
            ]
          );
          invRow = updated.rows[0];
        } else {
          const inserted = await client.query(
            `INSERT INTO pharmacy_inventory (
               pharmacy_id, medicine_id, batch_number, expiry_date, unit_price, stock_qty, reserved_qty, is_available
             )
             VALUES ($1, $2, $3, $4, $5, $6, 0, TRUE)
             ON CONFLICT (pharmacy_id, medicine_id, batch_number) DO UPDATE
               SET stock_qty = pharmacy_inventory.stock_qty + EXCLUDED.stock_qty,
                   unit_price = EXCLUDED.unit_price,
                   expiry_date = EXCLUDED.expiry_date,
                   is_available = TRUE,
                   updated_at = NOW()
             RETURNING *, (stock_qty - reserved_qty) AS available_qty`,
            [
              pharmacy.pharmacy_id,
              item.medicine_id,
              item.batch_number,
              item.expiry_date,
              item.unit_price,
              item.quantity,
            ]
          );
          invRow = inserted.rows[0];
        }

        await client.query(
          `INSERT INTO stock_transactions (inventory_id, type, qty_change, ref_id, notes)
           VALUES ($1, 'PURCHASE_SCAN', $2, $3, $4)`,
          [
            invRow.inventory_id,
            item.quantity,
            invoice.invoice_id,
            `Invoice ${invoice_number} (${supplier_name})`,
          ]
        );

        updatedRows.push(invRow);
      }

      return { invoice, items: updatedRows };
    });

    res.status(201).json(payload);
  })
);

// Manual refill fallback
router.post(
  '/refill',
  authenticate,
  authorize('PHARMACIST'),
  validate(refillSchema),
  asyncHandler(async (req, res) => {
    const { medicine_id, batch_number, expiry_date, quantity, unit_price, notes } = req.body;

    const updatedItem = await withTransaction(async (client) => {
      const pharmacy = await getPharmacistPharmacy(client, req.user.user_id);

      const medCheck = await client.query(
        'SELECT medicine_id FROM medicines WHERE medicine_id = $1',
        [medicine_id]
      );
      if (medCheck.rowCount === 0) {
        throw new AppError(400, `Medicine ID ${medicine_id} does not exist`, 'INVALID_MEDICINE');
      }

      const existingBatch = await client.query(
        `SELECT * FROM pharmacy_inventory
         WHERE pharmacy_id = $1 AND medicine_id = $2 AND batch_number = $3
         FOR UPDATE`,
        [pharmacy.pharmacy_id, medicine_id, batch_number]
      );

      let invRow;
      if (existingBatch.rowCount > 0) {
        const updated = await client.query(
          `UPDATE pharmacy_inventory
           SET stock_qty = stock_qty + $1,
               unit_price = $2,
               expiry_date = $3,
               is_available = TRUE,
               updated_at = NOW()
           WHERE inventory_id = $4
           RETURNING *, (stock_qty - reserved_qty) AS available_qty`,
          [quantity, unit_price, expiry_date, existingBatch.rows[0].inventory_id]
        );
        invRow = updated.rows[0];
      } else {
        const inserted = await client.query(
          `INSERT INTO pharmacy_inventory (
             pharmacy_id, medicine_id, batch_number, expiry_date, unit_price, stock_qty, reserved_qty, is_available
           )
           VALUES ($1, $2, $3, $4, $5, $6, 0, TRUE)
           ON CONFLICT (pharmacy_id, medicine_id, batch_number) DO UPDATE
             SET stock_qty = pharmacy_inventory.stock_qty + EXCLUDED.stock_qty,
                 unit_price = EXCLUDED.unit_price,
                 expiry_date = EXCLUDED.expiry_date,
                 is_available = TRUE,
                 updated_at = NOW()
           RETURNING *, (stock_qty - reserved_qty) AS available_qty`,
          [pharmacy.pharmacy_id, medicine_id, batch_number, expiry_date, unit_price, quantity]
        );
        invRow = inserted.rows[0];
      }

      await client.query(
        `INSERT INTO stock_transactions (inventory_id, type, qty_change, ref_id, notes)
         VALUES ($1, 'MANUAL_REFILL', $2, NULL, $3)`,
        [invRow.inventory_id, quantity, notes || `Manual refill batch ${batch_number}`]
      );

      return invRow;
    });

    res.status(201).json({ item: updatedItem });
  })
);

// List purchase invoices for pharmacist's pharmacy
router.get(
  '/purchases',
  authenticate,
  authorize('PHARMACIST'),
  asyncHandler(async (req, res) => {
    const pharmacy = await getPharmacistPharmacy(pool, req.user.user_id);
    const result = await pool.query(
      `SELECT * FROM purchase_invoices
       WHERE pharmacy_id = $1
       ORDER BY created_at DESC`,
      [pharmacy.pharmacy_id]
    );
    res.json({ invoices: result.rows });
  })
);

module.exports = router;
