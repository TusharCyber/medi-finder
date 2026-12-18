const express = require('express');
const { z } = require('zod');
const pool = require('../db/pool');
const { withTransaction } = require('../db/transaction');
const { authenticate, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { asyncHandler } = require('../utils/asyncHandler');
const { AppError } = require('../utils/errors');
const { safeString, optionalSafeString, positiveIntId } = require('../utils/sanitize');
const { syncPatientCabinetFromReservation } = require('../utils/patientCabinetSync');

const router = express.Router();

const billItemInputSchema = z.object({
  inventory_id: positiveIntId,
  quantity: z.coerce.number().int().positive().max(10000),
});

const createBillSchema = z
  .object({
    idempotency_key: safeString(4, 128),
    reservation_id: positiveIntId.optional().nullable(),
    patient_id: positiveIntId.optional().nullable(),
    customer_name: optionalSafeString(150),
    items: z.array(billItemInputSchema).max(100).optional(),
  })
  .refine(
    (data) => Boolean(data.reservation_id) || (Array.isArray(data.items) && data.items.length > 0),
    {
      message: 'Either reservation_id or at least one item is required',
      path: ['items'],
    }
  );

const billIdParam = z.object({
  billId: positiveIntId,
});

async function getPharmacistPharmacy(client, userId) {
  const res = await client.query(
    'SELECT * FROM pharmacies WHERE owner_id = $1 LIMIT 1',
    [userId]
  );
  if (res.rowCount === 0) {
    throw new AppError(404, 'No pharmacy registered', 'PHARMACY_NOT_FOUND');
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

async function fetchBillWithItems(client, billId) {
  const billRes = await client.query('SELECT * FROM bills WHERE bill_id = $1', [billId]);
  const itemsRes = await client.query(
    `SELECT bi.*, pi.batch_number, m.brand_name, m.generic_salt, m.strength
     FROM bill_items bi
     JOIN pharmacy_inventory pi ON pi.inventory_id = bi.inventory_id
     JOIN medicines m ON m.medicine_id = pi.medicine_id
     WHERE bi.bill_id = $1`,
    [billId]
  );
  return {
    bill: billRes.rows[0],
    items: itemsRes.rows,
  };
}

// PHARMACIST: Create bill (from reservation or walk-in) with idempotency_key
router.post(
  '/',
  authenticate,
  authorize('PHARMACIST'),
  validate(createBillSchema),
  asyncHandler(async (req, res) => {
    const { idempotency_key, reservation_id, customer_name } = req.body;

    const result = await withTransaction(async (client) => {
      const pharmacy = await getPharmacistPharmacy(client, req.user.user_id);

      const existingBill = await client.query(
        'SELECT * FROM bills WHERE idempotency_key = $1',
        [idempotency_key]
      );
      if (existingBill.rowCount > 0) {
        if (existingBill.rows[0].pharmacy_id !== pharmacy.pharmacy_id) {
          throw new AppError(409, 'Idempotency key conflict', 'IDEMPOTENCY_CONFLICT');
        }
        const replay = await fetchBillWithItems(client, existingBill.rows[0].bill_id);
        return { ...replay, idempotent_replay: true };
      }

      let reservation = null;
      let resolvedPatientId = req.body.patient_id || null;
      let lineItems = Array.isArray(req.body.items) ? [...req.body.items] : [];

      if (reservation_id) {
        const resQuery = await client.query(
          `SELECT r.*, pi.pharmacy_id
           FROM reservations r
           JOIN pharmacy_inventory pi ON pi.inventory_id = r.inventory_id
           WHERE r.reservation_id = $1
           FOR UPDATE OF r`,
          [reservation_id]
        );
        if (resQuery.rowCount === 0) {
          throw new AppError(404, 'Reservation not found', 'NOT_FOUND');
        }
        if (resQuery.rows[0].pharmacy_id !== pharmacy.pharmacy_id) {
          throw new AppError(403, 'Cannot bill another pharmacy reservation', 'FORBIDDEN');
        }
        reservation = resQuery.rows[0];
        if (!['PENDING', 'CONFIRMED'].includes(reservation.status)) {
          throw new AppError(
            409,
            `Reservation cannot be billed in status ${reservation.status}`,
            'INVALID_RESERVATION_STATUS'
          );
        }
        resolvedPatientId = reservation.patient_id;
        if (lineItems.length === 0) {
          lineItems = [
            {
              inventory_id: reservation.inventory_id,
              quantity: reservation.quantity,
            },
          ];
        }
      }

      const mergedMap = new Map();
      for (const item of lineItems) {
        mergedMap.set(
          item.inventory_id,
          (mergedMap.get(item.inventory_id) || 0) + item.quantity
        );
      }
      const sortedIds = [...mergedMap.keys()].sort((a, b) => a - b);

      const invRowsRes = await client.query(
        `SELECT * FROM pharmacy_inventory
         WHERE inventory_id = ANY($1::int[]) AND pharmacy_id = $2
         ORDER BY inventory_id ASC
         FOR UPDATE`,
        [sortedIds, pharmacy.pharmacy_id]
      );

      if (invRowsRes.rowCount !== sortedIds.length) {
        throw new AppError(
          404,
          'One or more inventory items were not found in your pharmacy',
          'INVENTORY_NOT_FOUND'
        );
      }

      const invMap = new Map(invRowsRes.rows.map((row) => [row.inventory_id, row]));

      let totalAmount = 0;
      const preparedItems = [];

      for (const invId of sortedIds) {
        const inv = invMap.get(invId);
        const qty = mergedMap.get(invId);
        const reservedForThisBill =
          reservation && reservation.inventory_id === invId ? reservation.quantity : 0;

        if (reservedForThisBill > qty) {
          throw new AppError(
            400,
            'Billed quantity for reserved batch cannot be less than reserved quantity',
            'INVALID_QUANTITY'
          );
        }

        const extraWalkInQty = qty - reservedForThisBill;
        const unreservedAvailable = inv.stock_qty - inv.reserved_qty;

        if (inv.stock_qty < qty || unreservedAvailable < extraWalkInQty) {
          throw new AppError(
            409,
            `Insufficient stock for batch ${inv.batch_number}. Stock: ${inv.stock_qty}, Reserved: ${inv.reserved_qty}`,
            'INSUFFICIENT_STOCK'
          );
        }

        const newStock = inv.stock_qty - qty;
        const newReserved = Math.max(0, inv.reserved_qty - reservedForThisBill);
        const newAvailableFlag = newStock <= 0 ? false : inv.is_available;

        await client.query(
          `UPDATE pharmacy_inventory
           SET stock_qty = $1,
               reserved_qty = $2,
               is_available = $3,
               updated_at = NOW()
           WHERE inventory_id = $4`,
          [newStock, newReserved, newAvailableFlag, invId]
        );

        const unitPrice = Number(inv.unit_price);
        totalAmount += unitPrice * qty;
        preparedItems.push({
          inventory_id: invId,
          medicine_id: inv.medicine_id,
          expiry_date: inv.expiry_date,
          quantity: qty,
          unit_price: unitPrice,
        });
      }

      let bill;
      try {
        const billInsert = await client.query(
          `INSERT INTO bills (
             pharmacy_id, patient_id, customer_name, reservation_id, total_amount, idempotency_key
           )
           VALUES ($1, $2, $3, $4, $5, $6)
           RETURNING *`,
          [
            pharmacy.pharmacy_id,
            resolvedPatientId,
            customer_name || null,
            reservation ? reservation.reservation_id : null,
            Number(totalAmount.toFixed(2)),
            idempotency_key,
          ]
        );
        bill = billInsert.rows[0];
      } catch (err) {
        if (err && err.code === '23505') {
          throw new AppError(
            409,
            'Duplicate bill or reservation already billed',
            'CONFLICT'
          );
        }
        throw err;
      }

      for (const item of preparedItems) {
        await client.query(
          `INSERT INTO bill_items (bill_id, inventory_id, quantity, unit_price)
           VALUES ($1, $2, $3, $4)`,
          [bill.bill_id, item.inventory_id, item.quantity, item.unit_price]
        );

        await client.query(
          `INSERT INTO stock_transactions (inventory_id, type, qty_change, ref_id, notes)
           VALUES ($1, 'BILL_DEDUCTION', $2, $3, $4)`,
          [
            item.inventory_id,
            -item.quantity,
            bill.bill_id,
            `Bill #${bill.bill_id}${reservation ? ` (Reservation #${reservation.reservation_id})` : ''}`,
          ]
        );
      }

      if (reservation) {
        await client.query(
          `UPDATE reservations
           SET status = 'COMPLETED', updated_at = NOW()
           WHERE reservation_id = $1`,
          [reservation.reservation_id]
        );
      }

      if (resolvedPatientId) {
        for (const item of preparedItems) {
          await syncPatientCabinetFromReservation(client, {
            patientId: resolvedPatientId,
            medicineId: item.medicine_id,
            quantity: item.quantity,
            expiryDate: item.expiry_date,
          });
        }
      }

      const full = await fetchBillWithItems(client, bill.bill_id);
      return { ...full, idempotent_replay: false };
    });

    const status = result.idempotent_replay ? 200 : 201;
    res.status(status).json(result);
  })
);

// PHARMACIST: Sales history
router.get(
  '/',
  authenticate,
  authorize('PHARMACIST'),
  asyncHandler(async (req, res) => {
    const pharmacy = await getPharmacistPharmacy(pool, req.user.user_id);
    const billsRes = await pool.query(
      `SELECT b.*,
              u.full_name AS patient_name,
              u.phone AS patient_phone
       FROM bills b
       LEFT JOIN users u ON u.user_id = b.patient_id
       WHERE b.pharmacy_id = $1
       ORDER BY b.billed_at DESC`,
      [pharmacy.pharmacy_id]
    );

    const billIds = billsRes.rows.map((b) => b.bill_id);
    const itemsByBill = new Map();
    if (billIds.length > 0) {
      const itemsRes = await pool.query(
        `SELECT bi.*, pi.batch_number, m.brand_name, m.strength
         FROM bill_items bi
         JOIN pharmacy_inventory pi ON pi.inventory_id = bi.inventory_id
         JOIN medicines m ON m.medicine_id = pi.medicine_id
         WHERE bi.bill_id = ANY($1::int[])`,
        [billIds]
      );
      for (const item of itemsRes.rows) {
        if (!itemsByBill.has(item.bill_id)) {
          itemsByBill.set(item.bill_id, []);
        }
        itemsByBill.get(item.bill_id).push(item);
      }
    }

    const bills = billsRes.rows.map((b) => ({
      ...b,
      items: itemsByBill.get(b.bill_id) || [],
    }));

    res.json({ bills });
  })
);

// PATIENT: View own bills
router.get(
  '/mine',
  authenticate,
  authorize('PATIENT'),
  asyncHandler(async (req, res) => {
    const billsRes = await pool.query(
      `SELECT b.*, p.pharmacy_name
       FROM bills b
       JOIN pharmacies p ON p.pharmacy_id = b.pharmacy_id
       WHERE b.patient_id = $1
       ORDER BY b.billed_at DESC`,
      [req.user.user_id]
    );
    res.json({ bills: billsRes.rows });
  })
);

// PHARMACIST: Stock transaction history
router.get(
  '/transactions',
  authenticate,
  authorize('PHARMACIST'),
  asyncHandler(async (req, res) => {
    const pharmacy = await getPharmacistPharmacy(pool, req.user.user_id);
    const result = await pool.query(
      `SELECT st.*,
              pi.batch_number,
              m.brand_name,
              m.strength
       FROM stock_transactions st
       JOIN pharmacy_inventory pi ON pi.inventory_id = st.inventory_id
       JOIN medicines m ON m.medicine_id = pi.medicine_id
       WHERE pi.pharmacy_id = $1
       ORDER BY st.created_at DESC, st.txn_id DESC
       LIMIT 200`,
      [pharmacy.pharmacy_id]
    );

    res.json({ transactions: result.rows });
  })
);

// PATIENT or owning PHARMACIST: View a specific bill (IDOR-protected)
router.get(
  '/:billId',
  authenticate,
  authorize('PATIENT', 'PHARMACIST'),
  validate(billIdParam, 'params'),
  asyncHandler(async (req, res) => {
    const billRes = await pool.query(
      `SELECT b.*, p.owner_id AS pharmacy_owner_id, p.pharmacy_name
       FROM bills b
       JOIN pharmacies p ON p.pharmacy_id = b.pharmacy_id
       WHERE b.bill_id = $1`,
      [req.params.billId]
    );

    if (billRes.rowCount === 0) {
      throw new AppError(404, 'Bill not found', 'NOT_FOUND');
    }

    const bill = billRes.rows[0];
    if (req.user.role === 'PATIENT' && bill.patient_id !== req.user.user_id) {
      throw new AppError(403, 'Access denied to another patient bill', 'FORBIDDEN');
    }
    if (req.user.role === 'PHARMACIST' && bill.pharmacy_owner_id !== req.user.user_id) {
      throw new AppError(403, 'Access denied to another pharmacy bill', 'FORBIDDEN');
    }

    const full = await fetchBillWithItems(pool, bill.bill_id);
    res.json(full);
  })
);

module.exports = router;
