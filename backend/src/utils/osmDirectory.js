const env = require('../config/env');
const { haversineDistanceKm } = require('./geospatial');

const USER_AGENT = 'MediFindRemind/1.1.0 (https://medifind-remind.vercel.app)';
const CACHE_TTL_MS = 15 * 60 * 1000;

const geocodeCache = new Map();
const overpassCache = new Map();

function getCached(map, key) {
  const entry = map.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    map.delete(key);
    return null;
  }
  return entry.value;
}

function setCached(map, key, value, maxSize = 200) {
  if (map.size >= maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey !== undefined) map.delete(oldestKey);
  }
  map.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
}

async function geocodeIndiaPlaceOrPin(rawQuery, pool) {
  const q = String(rawQuery || '').trim();
  if (!q) return [];

  const cacheKey = q.toLowerCase();
  const hit = getCached(geocodeCache, cacheKey);
  if (hit) return hit;

  const results = [];
  const seenKeys = new Set();
  const pushUnique = (item) => {
    const key = `${item.label.toLowerCase()}:${Number(item.lat).toFixed(3)}:${Number(item.lng).toFixed(3)}`;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      results.push(item);
    }
  };

  const isPin = /^\d{6}$/.test(q);

  // 1. Always check seeded/partner pharmacies in PostgreSQL first (fast + works offline/test)
  if (isPin) {
    const dbPin = await pool.query(
      `SELECT city, state, pincode,
              AVG(latitude) AS lat, AVG(longitude) AS lng
       FROM pharmacies
       WHERE verification_status = 'APPROVED'
         AND pincode = $1
       GROUP BY city, state, pincode
       LIMIT 5`,
      [q]
    );
    for (const row of dbPin.rows) {
      pushUnique({
        label: `${row.city || ''}${row.state ? `, ${row.state}` : ''} (${row.pincode})`.trim(),
        city: row.city || null,
        state: row.state || null,
        pincode: row.pincode || q,
        lat: Number(row.lat),
        lng: Number(row.lng),
        source: 'database',
      });
    }
  } else {
    const pattern = `%${q}%`;
    const dbPlace = await pool.query(
      `SELECT COALESCE(NULLIF(TRIM(city), ''), state) AS city,
              state,
              MAX(pincode) AS pincode,
              AVG(latitude) AS lat,
              AVG(longitude) AS lng
       FROM pharmacies
       WHERE verification_status = 'APPROVED'
         AND LOWER(COALESCE(country, 'India')) IN ('india', 'in')
         AND (city ILIKE $1 OR state ILIKE $1 OR address ILIKE $1)
       GROUP BY COALESCE(NULLIF(TRIM(city), ''), state), state
       ORDER BY (LOWER(COALESCE(NULLIF(TRIM(city), ''), state)) LIKE LOWER($2)) DESC
       LIMIT 6`,
      [pattern, `${q}%`]
    );
    for (const row of dbPlace.rows) {
      pushUnique({
        label: `${row.city || ''}${row.state && row.state !== row.city ? `, ${row.state}` : ''}`.trim(),
        city: row.city || null,
        state: row.state || null,
        pincode: row.pincode || null,
        lat: Number(row.lat),
        lng: Number(row.lng),
        source: 'database',
      });
    }
  }

  // 2. External India PIN / Nominatim geocode when outside test environment
  if (env.nodeEnv !== 'test') {
    if (isPin) {
      try {
        const nomUrl =
          `https://nominatim.openstreetmap.org/search?countrycodes=in&postalcode=${encodeURIComponent(q)}&format=jsonv2&addressdetails=1&limit=4`;
        const nomRes = await fetch(nomUrl, {
          headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
          signal: AbortSignal.timeout(3500),
        });
        if (nomRes.ok) {
          const rows = await nomRes.json();
          for (const item of rows || []) {
            const addr = item.address || {};
            const city =
              addr.city || addr.town || addr.village || addr.county || addr.state_district || null;
            const state = addr.state || null;
            pushUnique({
              label: [city, state, q].filter(Boolean).join(', '),
              city,
              state,
              pincode: q,
              lat: Number(item.lat),
              lng: Number(item.lon),
              source: 'nominatim',
            });
          }
        }
      } catch (_) {
        // Ignore network errors cleanly and rely on DB / postal fallback
      }
    } else if (results.length < 4) {
      try {
        const nomUrl =
          `https://nominatim.openstreetmap.org/search?countrycodes=in&format=jsonv2&addressdetails=1&limit=5&q=${encodeURIComponent(q)}`;
        const nomRes = await fetch(nomUrl, {
          headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
          signal: AbortSignal.timeout(3500),
        });
        if (nomRes.ok) {
          const rows = await nomRes.json();
          for (const item of rows || []) {
            const addr = item.address || {};
            const city =
              addr.city || addr.town || addr.village || addr.county || addr.state_district || item.name || q;
            const state = addr.state || null;
            const pincode = addr.postcode || null;
            pushUnique({
              label: [city, state, pincode].filter(Boolean).join(', '),
              city,
              state,
              pincode,
              lat: Number(item.lat),
              lng: Number(item.lon),
              source: 'nominatim',
            });
          }
        }
      } catch (_) {
        // Clean fallback to DB results
      }
    }
  }

  setCached(geocodeCache, cacheKey, results);
  return results;
}

async function fetchOsmPharmaciesInBounds({
  minLat,
  minLng,
  maxLat,
  maxLng,
  centerLat,
  centerLng,
  existingPharmacies = [],
}) {
  if (env.nodeEnv === 'test') return [];

  const latSpan = Math.abs(maxLat - minLat);
  const lngSpan = Math.abs(maxLng - minLng);
  // Only discover real OSM pharmacies when zoomed in to a small city/neighbourhood bbox
  if (latSpan > 0.30 || lngSpan > 0.30) {
    return [];
  }

  const bboxKey = `${minLat.toFixed(3)},${minLng.toFixed(3)},${maxLat.toFixed(3)},${maxLng.toFixed(3)}`;
  let elements = getCached(overpassCache, bboxKey);

  if (!elements) {
    try {
      const query = `[out:json][timeout:4];(node["amenity"="pharmacy"](${minLat},${minLng},${maxLat},${maxLng});way["amenity"="pharmacy"](${minLat},${minLng},${maxLat},${maxLng}););out center 35;`;
      const res = await fetch('https://overpass-api.de/api/interpreter', {
        method: 'POST',
        headers: {
          'User-Agent': USER_AGENT,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: `data=${encodeURIComponent(query)}`,
        signal: AbortSignal.timeout(4200),
      });
      if (!res.ok) return [];
      const json = await res.json();
      elements = Array.isArray(json?.elements) ? json.elements : [];
      setCached(overpassCache, bboxKey, elements, 100);
    } catch (_) {
      return [];
    }
  }

  const mapped = [];
  for (const el of elements) {
    const lat = Number(el.lat ?? el.center?.lat);
    const lng = Number(el.lon ?? el.center?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    // Skip if already represented within ~80m by a partner/demo DB pharmacy
    const duplicate = existingPharmacies.some(
      (p) => haversineDistanceKm(lat, lng, p.latitude, p.longitude) < 0.08
    );
    if (duplicate) continue;

    const tags = el.tags || {};
    const name = tags.name || tags['name:en'] || 'Local Pharmacy (OSM)';
    const addressParts = [
      tags['addr:housenumber'],
      tags['addr:street'],
      tags['addr:suburb'],
      tags['addr:city'],
    ].filter(Boolean);
    const address =
      addressParts.length > 0
        ? addressParts.join(', ')
        : tags['addr:full'] || 'OpenStreetMap Pharmacy Directory';
    const city = tags['addr:city'] || tags['addr:town'] || '';
    const state = tags['addr:state'] || null;
    const pincode = tags['addr:postcode'] || null;
    const phone = tags.phone || tags['contact:phone'] || null;
    const openingHours = tags.opening_hours || 'Call to confirm hours';
    const is24h = /24\/7/i.test(openingHours);
    const dist = haversineDistanceKm(centerLat, centerLng, lat, lng);

    mapped.push({
      pharmacy_id: -Math.abs(Number(el.id) || Math.floor(lat * 100000)),
      pharmacy_name: name,
      address,
      city: city || 'Nearby',
      state,
      pincode,
      country: 'India',
      phone,
      latitude: lat,
      longitude: lng,
      verification_status: 'DIRECTORY',
      is_verified: false,
      opening_hours: openingHours,
      is_24_hours: is24h,
      is_open_now: true,
      distance_km: Number(dist.toFixed(2)),
      stock_status: 'unknown',
      lowest_price: null,
      available_qty: null,
      last_verified_at: null,
      source: 'osm_directory',
      is_demo: false,
      matched_medicines: [],
    });
  }

  return mapped;
}

module.exports = {
  geocodeIndiaPlaceOrPin,
  fetchOsmPharmaciesInBounds,
};
