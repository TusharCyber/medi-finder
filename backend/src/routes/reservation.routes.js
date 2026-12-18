const express = require('express');
const { z } = require('zod');
const pool = require('../db/pool');
const { withTransaction } = require('../db/transaction');
const { authenticate, authorize } = require('../middleware/auth');
const { validate } = require('../middleware/validate');
const { asyncHandler } = require('../utils/asyncHandler');
const { AppError } = require('../utils/errors');
const { positiveIntId } = require('../utils/sanitize');
const { syncPatientCabinetFromReservation } = require('../utils/patientCabinetSync');

const router = express.Router();

const createReservationSchema = z.object({
  inventory_id: positiveIntId,
  quantity: z.coerce.number().int().positive().max(100),
});

const reservationIdParam = z.object({
  reservationId: positiveIntId,
});

// PATIENT: Create a 2-hour reservation
router.post(
  '/',
  authenticate,
  authorize('PATIENT'),
  validate(createReservationSchema),
  asyncHandler(async (req, res) => {
    const { inventory_id, quantity } = req.body;

    const reservation = await withTransaction(async (client) => {
      const invRes = await client.query(
        `SELECT pi.*, p.verification_status, p.pharmacy_name, m.brand_name
         FROM pharmacy_inventory pi
         JOIN pharmacies p ON p.pharmacy_id = pi.pharmacy_id
         JOIN medicines m ON m.medicine_id = pi.medicine_id
         WHERE pi.inventory_id = $1
         FOR UPDATE OF pi`,
        [inventory_id]
      );

      if (invRes.rowCount === 0) {
        throw new AppError(404, 'Inventory batch not found', 'NOT_FOUND');
      }

      const inv = invRes.rows[0];
      if (inv.verification_status !== 'APPROVED') {
        throw new AppError(400, 'Cannot reserve from an unapproved pharmacy', 'PHARMACY_NOT_APPROVED');
      }
      if (!inv.is_available) {
        throw new AppError(409, 'This batch is currently marked unavailable', 'UNAVAILABLE');
      }

      const expCheck = await client.query(
        'SELECT ($1::date > CURRENT_DATE) AS is_valid',
        [inv.expiry_date]
      );
      if (!expCheck.rows[0].is_valid) {
        throw new AppError(409, 'Cannot reserve an expired batch', 'BATCH_EXPIRED');
      }

      const available = inv.stock_qty - inv.reserved_qty;
      if (available < quantity) {
        throw new AppError(
          409,
          `Insufficient available stock. Available: ${available}`,
          'INSUFFICIENT_STOCK'
        );
      }

      await client.query(
        `UPDATE pharmacy_inventory
         SET reserved_qty = reserved_qty + $1, updated_at = NOW()
         WHERE inventory_id = $2`,
        [quantity, inventory_id]
      );

      const resInsert = await client.query(
        `INSERT INTO reservations (patient_id, inventory_id, quantity, status, reserved_at, expires_at)
         VALUES ($1, $2, $3, 'PENDING', NOW(), NOW() + INTERVAL '2 hours')
         RETURNING *`,
        [req.user.user_id, inventory_id, quantity]
      );

      const created = resInsert.rows[0];

      await client.query(
        `INSERT INTO stock_transactions (inventory_id, type, qty_change, ref_id, notes)
         VALUES ($1, 'RESERVATION_HOLD', $2, $3, $4)`,
        [
          inventory_id,
          -quantity,
          created.reservation_id,
          `2-hour reservation hold for patient #${req.user.user_id}`,
        ]
      );

      return created;
    });

    res.status(201).json({ reservation });
  })
);

// PATIENT: List my reservations
router.get(
  '/mine',
  authenticate,
  authorize('PATIENT'),
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      `SELECT r.*,
              pi.batch_number,
              pi.unit_price,
              pi.expiry_date,
              m.medicine_id,
              m.brand_name,
              m.generic_salt,
              m.strength,
              m.dosage_form,
              p.pharmacy_id,
              p.pharmacy_name,
              p.address AS pharmacy_address,
              p.phone AS pharmacy_phone,
              p.latitude,
              p.longitude
       FROM reservations r
       JOIN pharmacy_inventory pi ON pi.inventory_id = r.inventory_id
       JOIN medicines m ON m.medicine_id = pi.medicine_id
       JOIN pharmacies p ON p.pharmacy_id = pi.pharmacy_id
       WHERE r.patient_id = $1
       ORDER BY r.reserved_at DESC`,
      [req.user.user_id]
    );
    res.json({ reservations: result.rows });
  })
);

// PHARMACIST: List reservations for their pharmacy
router.get(
  '/pharmacy',
  authenticate,
  authorize('PHARMACIST'),
  asyncHandler(async (req, res) => {
    const pharmRes = await pool.query(
      'SELECT pharmacy_id, verification_status FROM pharmacies WHERE owner_id = $1 LIMIT 1',
      [req.user.user_id]
    );
    if (pharmRes.rowCount === 0) {
      throw new AppError(404, 'No pharmacy registered', 'PHARMACY_NOT_FOUND');
    }
    if (pharmRes.rows[0].verification_status !== 'APPROVED') {
      throw new AppError(
        403,
        `Pharmacy license status is ${pharmRes.rows[0].verification_status}. Wait for Admin approval.`,
        'PHARMACY_NOT_APPROVED'
      );
    }
    const pharmacyId = pharmRes.rows[0].pharmacy_id;
    const statusFilter =
      typeof req.query.status === 'string' &&
      ['PENDING', 'CONFIRMED', 'COMPLETED', 'FULFILLED', 'EXPIRED', 'CANCELLED'].includes(
        req.query.status.trim()
      )
        ? req.query.status.trim()
        : null;

    const params = [pharmacyId];
    let statusClause = '';
    if (statusFilter) {
      params.push(statusFilter);
      statusClause = `AND r.status = $2`;
    }

    const result = await pool.query(
      `SELECT r.*,
              u.full_name AS patient_name,
              u.phone AS patient_phone,
              u.email AS patient_email,
              pi.batch_number,
              pi.unit_price,
              pi.expiry_date,
              m.brand_name,
              m.generic_salt,
              m.strength,
              m.dosage_form
       FROM reservations r
       JOIN pharmacy_inventory pi ON pi.inventory_id = r.inventory_id
       JOIN medicines m ON m.medicine_id = pi.medicine_id
       JOIN users u ON u.user_id = r.patient_id
       WHERE pi.pharmacy_id = $1 ${statusClause}
       ORDER BY r.reserved_at DESC`,
      params
    );

    res.json({ reservations: result.rows });
  })
);

// PATIENT or owning PHARMACIST: View a single reservation (IDOR-protected)
router.get(
  '/:reservationId',
  authenticate,
  authorize('PATIENT', 'PHARMACIST'),
  validate(reservationIdParam, 'params'),
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      `SELECT r.*,
              p.owner_id AS pharmacy_owner_id,
              p.pharmacy_name,
              pi.batch_number,
              pi.unit_price,
              m.brand_name,
              m.strength
       FROM reservations r
       JOIN pharmacy_inventory pi ON pi.inventory_id = r.inventory_id
       JOIN pharmacies p ON p.pharmacy_id = pi.pharmacy_id
       JOIN medicines m ON m.medicine_id = pi.medicine_id
       WHERE r.reservation_id = $1`,
      [req.params.reservationId]
    );
    if (result.rowCount === 0) {
      throw new AppError(404, 'Reservation not found', 'NOT_FOUND');
    }
    const row = result.rows[0];
    if (req.user.role === 'PATIENT' && row.patient_id !== req.user.user_id) {
      throw new AppError(403, 'Access denied to another patient reservation', 'FORBIDDEN');
    }
    if (req.user.role === 'PHARMACIST' && row.pharmacy_owner_id !== req.user.user_id) {
      throw new AppError(403, 'Access denied to another pharmacy reservation', 'FORBIDDEN');
    }

    const { pharmacy_owner_id: _ignored, ...reservation } = row;
    res.json({ reservation });
  })
);

// PATIENT: Cancel own PENDING or CONFIRMED reservation (IDOR-checked)
router.post(
  '/:reservationId/cancel',
  authenticate,
  authorize('PATIENT'),
  validate(reservationIdParam, 'params'),
  asyncHandler(async (req, res) => {
    const updated = await withTransaction(async (client) => {
      const resRow = await client.query(
        `SELECT * FROM reservations
         WHERE reservation_id = $1
         FOR UPDATE`,
        [req.params.reservationId]
      );

      if (resRow.rowCount === 0) {
        throw new AppError(404, 'Reservation not found', 'NOT_FOUND');
      }

      const reservation = resRow.rows[0];
      if (reservation.patient_id !== req.user.user_id) {
        throw new AppError(403, 'Cannot cancel another patient reservation', 'FORBIDDEN');
      }

      if (!['PENDING', 'CONFIRMED'].includes(reservation.status)) {
        throw new AppError(
          409,
          `Cannot cancel reservation in status ${reservation.status}`,
          'INVALID_STATUS'
        );
      }

      await client.query(
        'SELECT inventory_id FROM pharmacy_inventory WHERE inventory_id = $1 FOR UPDATE',
        [reservation.inventory_id]
      );

      await client.query(
        `UPDATE pharmacy_inventory
         SET reserved_qty = GREATEST(0, reserved_qty - $1), updated_at = NOW()
         WHERE inventory_id = $2`,
        [reservation.quantity, reservation.inventory_id]
      );

      const updRes = await client.query(
        `UPDATE reservations
         SET status = 'CANCELLED', updated_at = NOW()
         WHERE reservation_id = $1
         RETURNING *`,
        [reservation.reservation_id]
      );

      await client.query(
        `INSERT INTO stock_transactions (inventory_id, type, qty_change, ref_id, notes)
         VALUES ($1, 'RESERVATION_RELEASE', $2, $3, 'Cancelled by patient')`,
        [reservation.inventory_id, reservation.quantity, reservation.reservation_id]
      );

      return updRes.rows[0];
    });

    res.json({ reservation: updated });
  })
);

// PHARMACIST: Confirm pending reservation (IDOR-checked)
router.post(
  '/:reservationId/confirm',
  authenticate,
  authorize('PHARMACIST'),
  validate(reservationIdParam, 'params'),
  asyncHandler(async (req, res) => {
    const updated = await withTransaction(async (client) => {
      const resRow = await client.query(
        `SELECT r.*, p.owner_id
         FROM reservations r
         JOIN pharmacy_inventory pi ON pi.inventory_id = r.inventory_id
         JOIN pharmacies p ON p.pharmacy_id = pi.pharmacy_id
         WHERE r.reservation_id = $1
         FOR UPDATE OF r`,
        [req.params.reservationId]
      );

      if (resRow.rowCount === 0) {
        throw new AppError(404, 'Reservation not found', 'NOT_FOUND');
      }
      if (resRow.rows[0].owner_id !== req.user.user_id) {
        throw new AppError(403, 'Cannot confirm another pharmacy reservation', 'FORBIDDEN');
      }

      const reservation = resRow.rows[0];
      if (reservation.status !== 'PENDING') {
        throw new AppError(
          409,
          `Only PENDING reservations can be confirmed (current: ${reservation.status})`,
          'INVALID_STATUS'
        );
      }

      if (new Date(reservation.expires_at) <= new Date()) {
        throw new AppError(409, 'Reservation has already expired', 'RESERVATION_EXPIRED');
      }

      const updRes = await client.query(
        `UPDATE reservations
         SET status = 'CONFIRMED', updated_at = NOW()
         WHERE reservation_id = $1
         RETURNING *`,
        [reservation.reservation_id]
      );

      return updRes.rows[0];
    });

    res.json({ reservation: updated });
  })
);

// PHARMACIST: Reject reservation (releases hold, IDOR-checked)
router.post(
  '/:reservationId/reject',
  authenticate,
  authorize('PHARMACIST'),
  validate(reservationIdParam, 'params'),
  asyncHandler(async (req, res) => {
    const updated = await withTransaction(async (client) => {
      const resRow = await client.query(
        `SELECT r.*, p.owner_id
         FROM reservations r
         JOIN pharmacy_inventory pi ON pi.inventory_id = r.inventory_id
         JOIN pharmacies p ON p.pharmacy_id = pi.pharmacy_id
         WHERE r.reservation_id = $1
         FOR UPDATE OF r`,
        [req.params.reservationId]
      );

      if (resRow.rowCount === 0) {
        throw new AppError(404, 'Reservation not found', 'NOT_FOUND');
      }
      if (resRow.rows[0].owner_id !== req.user.user_id) {
        throw new AppError(403, 'Cannot reject another pharmacy reservation', 'FORBIDDEN');
      }

      const reservation = resRow.rows[0];
      if (!['PENDING', 'CONFIRMED'].includes(reservation.status)) {
        throw new AppError(
          409,
          `Cannot reject reservation in status ${reservation.status}`,
          'INVALID_STATUS'
        );
      }

      await client.query(
        'SELECT inventory_id FROM pharmacy_inventory WHERE inventory_id = $1 FOR UPDATE',
        [reservation.inventory_id]
      );

      await client.query(
        `UPDATE pharmacy_inventory
         SET reserved_qty = GREATEST(0, reserved_qty - $1), updated_at = NOW()
         WHERE inventory_id = $2`,
        [reservation.quantity, reservation.inventory_id]
      );

      const updRes = await client.query(
        `UPDATE reservations
         SET status = 'CANCELLED', updated_at = NOW()
         WHERE reservation_id = $1
         RETURNING *`,
        [reservation.reservation_id]
      );

      await client.query(
        `INSERT INTO stock_transactions (inventory_id, type, qty_change, ref_id, notes)
         VALUES ($1, 'RESERVATION_RELEASE', $2, $3, 'Rejected by pharmacist')`,
        [reservation.inventory_id, reservation.quantity, reservation.reservation_id]
      );

      return updRes.rows[0];
    });

    res.json({ reservation: updated });
  })
);

// PHARMACIST: Mark reservation FULFILLED (deducts inventory, releases hold, and auto-syncs Patient Reminders cabinet)
router.post(
  '/:reservationId/fulfill',
  authenticate,
  authorize('PHARMACIST'),
  validate(reservationIdParam, 'params'),
  asyncHandler(async (req, res) => {
    const result = await withTransaction(async (client) => {
      const resRow = await client.query(
        `SELECT r.*, p.owner_id, p.pharmacy_id
         FROM reservations r
         JOIN pharmacy_inventory pi ON pi.inventory_id = r.inventory_id
         JOIN pharmacies p ON p.pharmacy_id = pi.pharmacy_id
         WHERE r.reservation_id = $1
         FOR UPDATE OF r`,
        [req.params.reservationId]
      );

      if (resRow.rowCount === 0) {
        throw new AppError(404, 'Reservation not found', 'NOT_FOUND');
      }
      if (resRow.rows[0].owner_id !== req.user.user_id) {
        throw new AppError(403, 'Cannot fulfill another pharmacy reservation', 'FORBIDDEN');
      }

      const reservation = resRow.rows[0];
      if (!['PENDING', 'CONFIRMED'].includes(reservation.status)) {
        throw new AppError(
          409,
          `Only PENDING or CONFIRMED reservations can be fulfilled (current: ${reservation.status})`,
          'INVALID_STATUS'
        );
      }

      const invRes = await client.query(
        `SELECT * FROM pharmacy_inventory WHERE inventory_id = $1 FOR UPDATE`,
        [reservation.inventory_id]
      );
      const inv = invRes.rows[0];
      if (!inv || inv.stock_qty < reservation.quantity) {
        throw new AppError(409, 'Insufficient pharmacy stock to fulfill reservation', 'INSUFFICIENT_STOCK');
      }

      const nextStock = inv.stock_qty - reservation.quantity;
      const nextReserved = Math.max(0, inv.reserved_qty - reservation.quantity);
      const nextAvailable = nextStock <= 0 ? false : inv.is_available;

      await client.query(
        `UPDATE pharmacy_inventory
         SET stock_qty = $1,
             reserved_qty = $2,
             is_available = $3,
             updated_at = NOW()
         WHERE inventory_id = $4`,
        [nextStock, nextReserved, nextAvailable, inv.inventory_id]
      );

      await client.query(
        `INSERT INTO stock_transactions (inventory_id, type, qty_change, ref_id, notes)
         VALUES ($1, 'BILL_DEDUCTION', $2, $3, $4)`,
        [
          inv.inventory_id,
          -reservation.quantity,
          reservation.reservation_id,
          `Fulfilled reservation #${reservation.reservation_id}`,
        ]
      );

      const updRes = await client.query(
        `UPDATE reservations
         SET status = 'FULFILLED', updated_at = NOW()
         WHERE reservation_id = $1
         RETURNING *`,
        [reservation.reservation_id]
      );

      const patientMedicine = await syncPatientCabinetFromReservation(client, {
        patientId: reservation.patient_id,
        medicineId: inv.medicine_id,
        quantity: reservation.quantity,
        expiryDate: inv.expiry_date,
      });

      return {
        reservation: updRes.rows[0],
        patient_medicine: patientMedicine,
      };
    });

    res.json(result);
  })
);

module.exports = router;
