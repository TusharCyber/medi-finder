const { withTransaction } = require('../db/transaction');

/**
 * Finds all PENDING or CONFIRMED reservations whose expires_at <= NOW(),
 * marks them EXPIRED, decrements reserved_qty on inventory, and logs RESERVATION_RELEASE.
 * Returns the number of expired reservations processed.
 */
async function expireOverdueReservations() {
  return withTransaction(async (client) => {
    const overdueRes = await client.query(
      `SELECT reservation_id, inventory_id, quantity
       FROM reservations
       WHERE status IN ('PENDING', 'CONFIRMED')
         AND expires_at <= NOW()
       ORDER BY reservation_id ASC
       FOR UPDATE SKIP LOCKED`
    );

    let count = 0;
    for (const r of overdueRes.rows) {
      await client.query(
        'SELECT inventory_id FROM pharmacy_inventory WHERE inventory_id = $1 FOR UPDATE',
        [r.inventory_id]
      );

      await client.query(
        `UPDATE pharmacy_inventory
         SET reserved_qty = GREATEST(0, reserved_qty - $1), updated_at = NOW()
         WHERE inventory_id = $2`,
        [r.quantity, r.inventory_id]
      );

      await client.query(
        `UPDATE reservations
         SET status = 'EXPIRED', updated_at = NOW()
         WHERE reservation_id = $1`,
        [r.reservation_id]
      );

      await client.query(
        `INSERT INTO stock_transactions (inventory_id, type, qty_change, ref_id, notes)
         VALUES ($1, 'RESERVATION_RELEASE', $2, $3, 'Auto-expired after 2 hours')`,
        [r.inventory_id, r.quantity, r.reservation_id]
      );

      count += 1;
    }

    return count;
  });
}

module.exports = { expireOverdueReservations };
