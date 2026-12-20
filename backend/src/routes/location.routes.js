const express = require('express');
const rateLimit = require('express-rate-limit');
const { z } = require('zod');
const env = require('../config/env');
const pool = require('../db/pool');
const { REGION_BY_STATE } = require('../db/indiaDemoHubs');
const { validate } = require('../middleware/validate');
const { asyncHandler } = require('../utils/asyncHandler');
const { sanitizeText } = require('../utils/sanitize');
const { geocodeIndiaPlaceOrPin } = require('../utils/osmDirectory');

const router = express.Router();

const locationLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 45,
  skip: () => env.nodeEnv === 'test',
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: {
      code: 'RATE_LIMITED',
      message: 'Too many location lookup requests. Please wait a moment.',
    },
  },
});

const geocodeSchema = z.object({
  q: z.string().trim().min(2).max(120),
});

// Available Indian States & UTs with pharmacy counts and centroids
router.get(
  '/states',
  locationLimiter,
  asyncHandler(async (_req, res) => {
    const rowsRes = await pool.query(`
      SELECT
        TRIM(state) AS state,
        COUNT(*)::int AS pharmacy_count,
        COUNT(*) FILTER (WHERE source = 'demo')::int AS demo_count,
        COUNT(*) FILTER (WHERE source = 'partner')::int AS partner_count,
        AVG(latitude)::double precision AS center_lat,
        AVG(longitude)::double precision AS center_lng
      FROM pharmacies
      WHERE verification_status = 'APPROVED'
        AND LOWER(COALESCE(country, 'India')) IN ('india', 'in')
        AND state IS NOT NULL
        AND TRIM(state) <> ''
      GROUP BY TRIM(state)
      ORDER BY TRIM(state) ASC
    `);

    const states = rowsRes.rows.map((r) => ({
      state: r.state,
      region: REGION_BY_STATE[r.state] || 'Other',
      pharmacy_count: r.pharmacy_count,
      demo_count: r.demo_count,
      partner_count: r.partner_count,
      center_lat: Number(Number(r.center_lat).toFixed(4)),
      center_lng: Number(Number(r.center_lng).toFixed(4)),
    }));

    const regionTotals = {};
    let totalPharmacies = 0;
    for (const st of states) {
      totalPharmacies += st.pharmacy_count;
      regionTotals[st.region] = (regionTotals[st.region] || 0) + st.pharmacy_count;
    }

    res.json({
      country: 'India',
      total_states_uts: states.length,
      total_pharmacies: totalPharmacies,
      region_totals: regionTotals,
      states,
    });
  })
);

// All-India town, district, city, or 6-digit PIN lookup (cached + rate-limited)
router.get(
  '/geocode',
  locationLimiter,
  validate(geocodeSchema, 'query'),
  asyncHandler(async (req, res) => {
    const q = sanitizeText(req.query.q).trim();
    const results = await geocodeIndiaPlaceOrPin(q, pool);
    res.json({
      query: q,
      count: results.length,
      results,
    });
  })
);

module.exports = router;
