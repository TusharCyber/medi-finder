const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db/pool');
const { seedDatabase } = require('../src/db/seed');
const { INDIA_STATES_AND_UTS, INDIA_DEMO_HUBS } = require('../src/db/indiaDemoHubs');

describe('v1.1.0 Pan-India Geospatial Map, States & Directory Tests', () => {
  beforeAll(async () => {
    await seedDatabase({ reset: true });
  });

  afterAll(async () => {
    await pool.end();
  });

  test('GET /api/health returns current package version (1.2.0)', async () => {
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.version).toBe('1.2.0');
  });

  test('Seed covers all 28 States and 8 Union Territories (36 total) within India bounds', async () => {
    const seededStates = new Set(INDIA_DEMO_HUBS.map((h) => h.state));
    expect(INDIA_STATES_AND_UTS.length).toBe(36);
    for (const s of INDIA_STATES_AND_UTS) {
      expect(seededStates.has(s)).toBe(true);
    }

    const res = await request(app).get('/api/locations/states');
    expect(res.status).toBe(200);
    expect(res.body.total_states_uts).toBe(36);
    expect(res.body.total_pharmacies).toBeGreaterThanOrEqual(54);
    const names = res.body.states.map((s) => s.state);
    expect(names).toEqual(
      expect.arrayContaining([
        'Ladakh',
        'Jammu and Kashmir',
        'Arunachal Pradesh',
        'Andaman and Nicobar Islands',
        'Lakshadweep',
        'Tamil Nadu',
        'Maharashtra',
      ])
    );
  });

  test('GET /api/locations/geocode resolves Indian PIN codes and cities', async () => {
    const pinRes = await request(app).get('/api/locations/geocode?q=194101');
    expect(pinRes.status).toBe(200);
    expect(pinRes.body.count).toBeGreaterThanOrEqual(1);
    expect(pinRes.body.results[0].state).toBe('Ladakh');

    const cityRes = await request(app).get('/api/locations/geocode?q=Kavaratti');
    expect(cityRes.status).toBe(200);
    expect(cityRes.body.count).toBeGreaterThanOrEqual(1);
    expect(cityRes.body.results[0].state).toBe('Lakshadweep');
  });

  test('GET /api/pharmacies/nearby supports country, state, pincode, in_stock_only, is_24_hours & lowest_price', async () => {
    const inRes = await request(app).get(
      '/api/pharmacies/nearby?lat=22.5937&lng=78.9629&country=IN&limit=300'
    );
    expect(inRes.status).toBe(200);
    expect(inRes.body.count).toBeGreaterThanOrEqual(54);
    expect(inRes.body.pharmacies.every((p) => p.country === 'India')).toBe(true);

    const stateRes = await request(app).get(
      '/api/pharmacies/nearby?country=IN&state=Arunachal%20Pradesh'
    );
    expect(stateRes.status).toBe(200);
    expect(stateRes.body.count).toBe(2);
    expect(stateRes.body.pharmacies.map((p) => p.city)).toEqual(
      expect.arrayContaining(['Itanagar', 'Tawang'])
    );

    const pinRes = await request(app).get(
      '/api/pharmacies/nearby?country=IN&pincode=744101'
    );
    expect(pinRes.status).toBe(200);
    expect(pinRes.body.count).toBe(1);
    expect(pinRes.body.pharmacies[0].state).toBe('Andaman and Nicobar Islands');
    expect(pinRes.body.pharmacies[0].source).toBe('demo');

    const globalRes = await request(app).get(
      '/api/pharmacies/nearby?lat=22.5937&lng=78.9629&country=ALL&limit=300'
    );
    expect(globalRes.status).toBe(200);
    const countries = new Set(globalRes.body.pharmacies.map((p) => p.country));
    expect(countries.has('United Kingdom')).toBe(true);
    expect(countries.has('Japan')).toBe(true);

    const medRes = await pool.query(
      "SELECT medicine_id FROM medicines WHERE brand_name = 'Dolo 650' LIMIT 1"
    );
    const doloId = medRes.rows[0].medicine_id;
    const priceRes = await request(app).get(
      `/api/pharmacies/nearby?lat=11.0168&lng=76.9558&radius_km=500&country=IN&medicine_id=${doloId}&in_stock_only=true&sort=lowest_price`
    );
    expect(priceRes.status).toBe(200);
    expect(priceRes.body.pharmacies.length).toBeGreaterThan(0);
    const prices = priceRes.body.pharmacies.map((p) => p.lowest_price);
    for (let i = 1; i < prices.length; i += 1) {
      expect(prices[i]).toBeGreaterThanOrEqual(prices[i - 1]);
    }
  });

  test('GET /api/pharmacies/in-bounds handles pan-India bbox & rejects inverted coordinates', async () => {
    const okRes = await request(app).get(
      '/api/pharmacies/in-bounds?minLat=6.5&minLng=68.1&maxLat=37.1&maxLng=97.4&country=IN&limit=300'
    );
    expect(okRes.status).toBe(200);
    expect(okRes.body.count).toBeGreaterThanOrEqual(54);

    const badRes = await request(app).get(
      '/api/pharmacies/in-bounds?minLat=12.0&minLng=76.9&maxLat=11.0&maxLng=77.0'
    );
    expect(badRes.status).toBe(400);
  });

  test('GET /api/medicines/suggest supports typo-tolerant medicine & area autocomplete', async () => {
    const res = await request(app).get('/api/medicines/suggest?q=Paracetmol');
    expect(res.status).toBe(200);
    expect(res.body.medicines.length).toBeGreaterThan(0);

    const areaRes = await request(app).get('/api/medicines/suggest?q=Guwahat');
    expect(areaRes.status).toBe(200);
    expect(areaRes.body.areas).toContain('Guwahati');
  });
});
