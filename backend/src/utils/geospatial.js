const pool = require('../db/pool');
const { matchesMedicineQuery } = require('./medicineMatch');

let cachedPostgisEnabled = null;
let cachedTrgmEnabled = null;

async function isPostgisEnabled() {
  if (cachedPostgisEnabled !== null) return cachedPostgisEnabled;
  try {
    const res = await pool.query(
      "SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'postgis') AS enabled"
    );
    cachedPostgisEnabled = Boolean(res.rows[0]?.enabled);
  } catch (_) {
    cachedPostgisEnabled = false;
  }
  return cachedPostgisEnabled;
}

async function isTrgmEnabled() {
  if (cachedTrgmEnabled !== null) return cachedTrgmEnabled;
  try {
    const res = await pool.query(
      "SELECT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_trgm') AS enabled"
    );
    cachedTrgmEnabled = Boolean(res.rows[0]?.enabled);
  } catch (_) {
    cachedTrgmEnabled = false;
  }
  return cachedTrgmEnabled;
}

function parseBoolParam(val) {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    const norm = val.trim().toLowerCase();
    if (norm === 'true' || norm === '1' || norm === 'yes') return true;
    if (norm === 'false' || norm === '0' || norm === 'no') return false;
  }
  return false;
}

function isPharmacyOpenNow(openingHours, is24Hours, now = new Date()) {
  if (is24Hours) return true;
  const raw = String(openingHours || '').trim();
  if (!raw) return true;
  if (/24\s*h/i.test(raw)) return true;

  const match = raw.match(/(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})/);
  if (!match) return true;

  const openMins = Number(match[1]) * 60 + Number(match[2]);
  const closeMins = Number(match[3]) * 60 + Number(match[4]);

  const istParts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const hour = Number(istParts.find((p) => p.type === 'hour')?.value || 0);
  const minute = Number(istParts.find((p) => p.type === 'minute')?.value || 0);
  const currentMins = hour * 60 + minute;

  if (closeMins >= openMins) {
    return currentMins >= openMins && currentMins <= closeMins;
  }
  return currentMins >= openMins || currentMins <= closeMins;
}

function haversineDistanceKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

const HAVERSINE_SQL = (latParam, lngParam) => `
  (
    6371 * ACOS(
      LEAST(1.0, GREATEST(-1.0,
        COS(RADIANS(${latParam})) * COS(RADIANS(p.latitude)) * COS(RADIANS(p.longitude) - RADIANS(${lngParam})) +
        SIN(RADIANS(${latParam})) * SIN(RADIANS(p.latitude))
      ))
    )
  )
`;

function computeAggregatedStockStatus(items) {
  if (!items || items.length === 0) return 'out_of_stock';
  let hasInStock = false;
  let hasLowStock = false;
  for (const item of items) {
    const avail = Math.max(0, Number(item.available_qty ?? item.quantity ?? 0));
    const status =
      item.stock_status ||
      (item.is_available === false || avail <= 0
        ? 'out_of_stock'
        : avail <= 5
        ? 'low_stock'
        : 'in_stock');
    if (status === 'in_stock' && avail > 5) {
      hasInStock = true;
    } else if ((status === 'low_stock' || status === 'in_stock') && avail > 0) {
      hasLowStock = true;
    }
  }
  if (hasInStock) return 'in_stock';
  if (hasLowStock) return 'low_stock';
  return 'out_of_stock';
}

function toInventoryOfferDto(row) {
  const avail = Math.max(0, Number(row.available_qty ?? row.quantity ?? 0));
  const status =
    row.stock_status ||
    (row.is_available === false || avail <= 0
      ? 'out_of_stock'
      : avail <= 5
      ? 'low_stock'
      : 'in_stock');
  return {
    inventory_id: row.inventory_id,
    medicine_id: row.medicine_id,
    brand_name: row.brand_name,
    generic_salt: row.generic_salt,
    dosage_form: row.dosage_form,
    strength: row.strength,
    batch_number: row.batch_number,
    expiry_date: row.expiry_date,
    unit_price: Number(row.price ?? row.unit_price ?? 0),
    price: Number(row.price ?? row.unit_price ?? 0),
    available_qty: avail,
    stock_status: status,
    last_verified_at: row.last_verified_at || row.updated_at || null,
  };
}

function buildLocationFilterSql(params, { country, state, pincode }) {
  const clauses = ["p.verification_status = 'APPROVED'"];
  const normCountry = String(country || 'IN').trim();
  if (normCountry && normCountry.toUpperCase() !== 'ALL') {
    if (normCountry.toUpperCase() === 'IN' || normCountry.toLowerCase() === 'india') {
      clauses.push("LOWER(COALESCE(p.country, 'India')) IN ('india', 'in')");
    } else {
      params.push(normCountry.toLowerCase());
      clauses.push(`LOWER(p.country) = $${params.length}`);
    }
  }
  if (state && String(state).trim()) {
    params.push(String(state).trim());
    clauses.push(`LOWER(COALESCE(p.state, '')) = LOWER($${params.length})`);
  }
  if (pincode && String(pincode).trim()) {
    params.push(`${String(pincode).trim()}%`);
    clauses.push(`COALESCE(p.pincode, '') LIKE $${params.length}`);
  }
  return clauses.join(' AND ');
}

async function queryGeospatialPharmacies({
  mode, // 'nearby' | 'bounds'
  lat,
  lng,
  radiusKm = null,
  bounds = null,
  country = 'IN',
  state = null,
  pincode = null,
  medicineId = null,
  q = '',
  inStockOnly = false,
  openNow = false,
  is24HoursOnly = false,
  sort = 'nearest',
  limit = 250,
}) {
  const postgis = await isPostgisEnabled();
  const cleanQ = String(q || '').trim();
  const safeLimit = Math.min(Math.max(Number(limit) || 250, 1), 300);

  let pharmRows;
  if (mode === 'bounds' && bounds) {
    const centerLat = lat ?? (bounds.minLat + bounds.maxLat) / 2;
    const centerLng = lng ?? (bounds.minLng + bounds.maxLng) / 2;
    const params = [
      bounds.minLat,
      bounds.minLng,
      bounds.maxLat,
      bounds.maxLng,
      centerLat,
      centerLng,
    ];
    const extraWhere = buildLocationFilterSql(params, { country, state, pincode });
    params.push(safeLimit);
    const limitPlaceholder = `$${params.length}`;

    if (postgis) {
      const sql = `
        SELECT
          p.pharmacy_id,
          p.pharmacy_name,
          p.address,
          p.city,
          p.state,
          p.pincode,
          p.country,
          p.phone,
          p.latitude,
          p.longitude,
          p.verification_status,
          p.opening_hours,
          p.is_24_hours,
          p.source,
          p.updated_at,
          (ST_Distance(
            p.location,
            ST_SetSRID(ST_MakePoint($6, $5), 4326)::geography
          ) / 1000.0) AS distance_km
        FROM pharmacies p
        WHERE ${extraWhere}
          AND p.location::geometry && ST_MakeEnvelope($2, $1, $4, $3, 4326)
        ORDER BY distance_km ASC
        LIMIT ${limitPlaceholder}
      `;
      const res = await pool.query(sql, params);
      pharmRows = res.rows;
    } else {
      const sql = `
        SELECT
          p.pharmacy_id,
          p.pharmacy_name,
          p.address,
          p.city,
          p.state,
          p.pincode,
          p.country,
          p.phone,
          p.latitude,
          p.longitude,
          p.verification_status,
          p.opening_hours,
          p.is_24_hours,
          p.source,
          p.updated_at,
          ${HAVERSINE_SQL('$5', '$6')} AS distance_km
        FROM pharmacies p
        WHERE ${extraWhere}
          AND p.latitude BETWEEN $1 AND $3
          AND p.longitude BETWEEN $2 AND $4
        ORDER BY distance_km ASC
        LIMIT ${limitPlaceholder}
      `;
      const res = await pool.query(sql, params);
      pharmRows = res.rows;
    }
  } else {
    // Nearby mode
    const params = [lat, lng];
    const extraWhere = buildLocationFilterSql(params, { country, state, pincode });

    if (postgis) {
      let whereClause = extraWhere;
      if (radiusKm !== null && Number.isFinite(radiusKm)) {
        params.push(radiusKm);
        whereClause += ` AND ST_DWithin(p.location, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography, $${params.length} * 1000.0)`;
      }
      params.push(safeLimit);
      const limitPlaceholder = `$${params.length}`;
      const sql = `
        SELECT
          p.pharmacy_id,
          p.pharmacy_name,
          p.address,
          p.city,
          p.state,
          p.pincode,
          p.country,
          p.phone,
          p.latitude,
          p.longitude,
          p.verification_status,
          p.opening_hours,
          p.is_24_hours,
          p.source,
          p.updated_at,
          (ST_Distance(
            p.location,
            ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography
          ) / 1000.0) AS distance_km
        FROM pharmacies p
        WHERE ${whereClause}
        ORDER BY distance_km ASC
        LIMIT ${limitPlaceholder}
      `;
      const res = await pool.query(sql, params);
      pharmRows = res.rows;
    } else {
      let outerWhere = '';
      if (radiusKm !== null && Number.isFinite(radiusKm)) {
        params.push(radiusKm);
        outerWhere = `WHERE sub.distance_km <= $${params.length}`;
      }
      params.push(safeLimit);
      const limitPlaceholder = `$${params.length}`;
      const sql = `
        SELECT * FROM (
          SELECT
            p.pharmacy_id,
            p.pharmacy_name,
            p.address,
            p.city,
            p.state,
            p.pincode,
            p.country,
            p.phone,
            p.latitude,
            p.longitude,
            p.verification_status,
            p.opening_hours,
            p.is_24_hours,
            p.source,
            p.updated_at,
            ${HAVERSINE_SQL('$1', '$2')} AS distance_km
          FROM pharmacies p
          WHERE ${extraWhere}
        ) sub
        ${outerWhere}
        ORDER BY sub.distance_km ASC
        LIMIT ${limitPlaceholder}
      `;
      const res = await pool.query(sql, params);
      pharmRows = res.rows;
    }
  }

  const pharmacyIds = pharmRows.map((p) => p.pharmacy_id);
  const invByPharmacy = new Map();

  if (pharmacyIds.length > 0) {
    const invParams = [pharmacyIds];
    let medFilter = '';
    if (medicineId) {
      invParams.push(medicineId);
      medFilter = 'AND pi.medicine_id = $2';
    }
    const invRes = await pool.query(
      `SELECT
         pi.inventory_id,
         pi.pharmacy_id,
         pi.medicine_id,
         pi.batch_number,
         pi.expiry_date,
         pi.unit_price,
         pi.price,
         pi.stock_qty,
         pi.reserved_qty,
         GREATEST(pi.stock_qty - pi.reserved_qty, 0) AS available_qty,
         pi.quantity,
         pi.is_available,
         pi.stock_status,
         pi.last_verified_at,
         pi.updated_at,
         m.brand_name,
         m.generic_salt,
         m.dosage_form,
         m.strength
       FROM pharmacy_inventory pi
       JOIN medicines m ON m.medicine_id = pi.medicine_id
       WHERE pi.pharmacy_id = ANY($1::int[])
         AND pi.expiry_date > CURRENT_DATE
         ${medFilter}
       ORDER BY pi.unit_price ASC, available_qty DESC`,
      invParams
    );

    for (const row of invRes.rows) {
      if (!invByPharmacy.has(row.pharmacy_id)) {
        invByPharmacy.set(row.pharmacy_id, []);
      }
      invByPharmacy.get(row.pharmacy_id).push(row);
    }
  }

  const qLower = cleanQ.toLowerCase();
  const results = [];

  for (const p of pharmRows) {
    const allItems = invByPharmacy.get(p.pharmacy_id) || [];
    const areaMatches =
      qLower.length > 0 &&
      (String(p.pharmacy_name || '').toLowerCase().includes(qLower) ||
        String(p.city || '').toLowerCase().includes(qLower) ||
        String(p.state || '').toLowerCase().includes(qLower) ||
        String(p.pincode || '').toLowerCase().includes(qLower) ||
        String(p.address || '').toLowerCase().includes(qLower));

    let relevantItems = allItems;
    if (cleanQ && !medicineId) {
      const medMatches = allItems.filter((row) => matchesMedicineQuery(cleanQ, row));
      if (medMatches.length > 0) {
        relevantItems = medMatches;
      } else if (!areaMatches) {
        // Neither a medicine nor an area/name match -> skip this pharmacy when searching
        continue;
      }
    } else if (medicineId && relevantItems.length === 0) {
      continue;
    }

    const stockStatus = computeAggregatedStockStatus(relevantItems);
    const isOpenNow = isPharmacyOpenNow(p.opening_hours, p.is_24_hours);
    const availableUnits = relevantItems.reduce(
      (sum, item) => sum + Math.max(0, Number(item.available_qty ?? 0)),
      0
    );

    if (inStockOnly && stockStatus === 'out_of_stock') {
      continue;
    }
    if (openNow && !isOpenNow) {
      continue;
    }
    if (is24HoursOnly && !p.is_24_hours) {
      continue;
    }

    const pricedAvailable = relevantItems
      .filter((r) => Number(r.available_qty ?? 0) > 0 && r.is_available !== false)
      .map((r) => Number(r.price ?? r.unit_price ?? 0));
    const fallbackPriced = relevantItems.map((r) => Number(r.price ?? r.unit_price ?? 0));
    const lowestPrice =
      pricedAvailable.length > 0
        ? Math.min(...pricedAvailable)
        : fallbackPriced.length > 0
        ? Math.min(...fallbackPriced)
        : null;

    let latestVerifiedMs = p.updated_at ? new Date(p.updated_at).getTime() : 0;
    for (const r of relevantItems) {
      const ts = r.last_verified_at || r.updated_at;
      if (ts) {
        const ms = new Date(ts).getTime();
        if (ms > latestVerifiedMs) latestVerifiedMs = ms;
      }
    }

    const offers = relevantItems.slice(0, 12).map(toInventoryOfferDto);

    const source = p.source || 'partner';
    results.push({
      pharmacy_id: p.pharmacy_id,
      pharmacy_name: p.pharmacy_name,
      address: p.address,
      city: p.city || 'India',
      state: p.state || null,
      pincode: p.pincode || null,
      country: p.country || 'India',
      phone: p.phone || null,
      latitude: Number(p.latitude),
      longitude: Number(p.longitude),
      verification_status: p.verification_status,
      is_verified: source === 'partner' && p.verification_status === 'APPROVED',
      opening_hours: p.opening_hours || '08:00-22:00',
      is_24_hours: Boolean(p.is_24_hours),
      is_open_now: isOpenNow,
      distance_km: Number(Number(p.distance_km ?? 0).toFixed(2)),
      stock_status: stockStatus,
      lowest_price: lowestPrice !== null ? Number(lowestPrice.toFixed(2)) : null,
      available_qty: availableUnits,
      last_verified_at:
        latestVerifiedMs > 0 ? new Date(latestVerifiedMs).toISOString() : null,
      source,
      is_demo:
        source === 'demo' ||
        String(p.address || '').includes('[Demo]') ||
        String(p.pharmacy_name || '').includes('(Demo)'),
      matched_medicines: offers,
    });
  }

  if (sort === 'lowest_price') {
    results.sort((a, b) => {
      const ap = a.lowest_price ?? Number.POSITIVE_INFINITY;
      const bp = b.lowest_price ?? Number.POSITIVE_INFINITY;
      if (ap !== bp) return ap - bp;
      return a.distance_km - b.distance_km;
    });
  } else {
    results.sort((a, b) => {
      if (a.distance_km !== b.distance_km) return a.distance_km - b.distance_km;
      const ap = a.lowest_price ?? Number.POSITIVE_INFINITY;
      const bp = b.lowest_price ?? Number.POSITIVE_INFINITY;
      return ap - bp;
    });
  }

  return {
    using_postgis: postgis,
    pharmacies: results.slice(0, safeLimit),
  };
}

module.exports = {
  isPostgisEnabled,
  isTrgmEnabled,
  parseBoolParam,
  isPharmacyOpenNow,
  haversineDistanceKm,
  queryGeospatialPharmacies,
};
