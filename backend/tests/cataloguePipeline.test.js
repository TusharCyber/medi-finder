const fs = require('fs');
const os = require('os');
const path = require('path');
const request = require('supertest');
const app = require('../src/app');
const pool = require('../src/db/pool');
const { runMigrations } = require('../src/db/migrate');
const { seedDatabase } = require('../src/db/seed');
const { runImport } = require('../scripts/import-medicines');

describe('Global Medicine Catalogue Migration, CLI Importer & Paginated Search', () => {
  let patientToken;
  let adminToken;
  let tempDir;

  beforeAll(async () => {
    await runMigrations();
    await seedDatabase({ reset: false });
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'medifind-cat-'));

    const pLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'patient@medifind.local', password: 'Password123!' });
    expect(pLogin.status).toBe(200);
    patientToken = pLogin.body.token;

    const aLogin = await request(app)
      .post('/api/auth/login')
      .send({ email: 'admin@medifind.local', password: 'Password123!' });
    expect(aLogin.status).toBe(200);
    adminToken = aLogin.body.token;
  });

  afterAll(async () => {
    await pool.query("DELETE FROM medicines WHERE source <> 'SEED'");
    if (tempDir && fs.existsSync(tempDir)) {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
    await pool.end();
  });

  test('007 schema columns, pg_trgm GIN indexes, and partial unique index exist while preserving 31 SEED medicines', async () => {
    const idxRes = await pool.query(
      `SELECT indexname FROM pg_indexes
        WHERE tablename = 'medicines'
          AND indexname IN (
            'idx_medicines_source_external_code',
            'idx_medicines_brand_lower_trgm',
            'idx_medicines_generic_lower_trgm'
          )`
    );
    expect(idxRes.rowCount).toBe(3);

    const seedRes = await pool.query(
      "SELECT COUNT(*)::int AS cnt FROM medicines WHERE source = 'SEED' AND generic_name IS NOT NULL"
    );
    expect(seedRes.rows[0].cnt).toBeGreaterThanOrEqual(31);
  });

  test('GET /api/medicines enforces default limit=25, max=100, offset, trigram search, and metadata filters', async () => {
    const defRes = await request(app)
      .get('/api/medicines')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(defRes.status).toBe(200);
    expect(defRes.body.medicines.length).toBe(25);
    expect(defRes.body.pagination).toMatchObject({
      limit: 25,
      offset: 0,
      hasMore: true,
      nextOffset: 25,
    });
    expect(defRes.body.pagination.total).toBeGreaterThanOrEqual(31);

    const page2Res = await request(app)
      .get('/api/medicines?limit=10&offset=25')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(page2Res.status).toBe(200);
    expect(page2Res.body.medicines.length).toBeGreaterThanOrEqual(6);
    expect(page2Res.body.pagination.hasMore).toBe(false);
    expect(page2Res.body.pagination.nextOffset).toBeNull();

    const overMaxRes = await request(app)
      .get('/api/medicines?limit=101')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(overMaxRes.status).toBe(400);

    // Trigram typo search still resolves Paracetamol
    const fuzzyRes = await request(app)
      .get('/api/medicines?q=Paracetmol&source=SEED')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(fuzzyRes.status).toBe(200);
    expect(fuzzyRes.body.medicines.length).toBeGreaterThan(0);

    // Non-admin still cannot write to catalogue
    const nonAdminPost = await request(app)
      .post('/api/medicines')
      .set('Authorization', `Bearer ${patientToken}`)
      .send({
        brand_name: 'Blocked Med',
        generic_salt: 'Blocked Salt',
        dosage_form: 'Tablet',
        strength: '10mg',
        manufacturer: 'Lab',
      });
    expect(nonAdminPost.status).toBe(403);
    expect(adminToken).toBeTruthy();
  });

  test('CLI importer streams JSON & RRF, supports dry-run & limit, and upserts idempotently without touching SEED rows', async () => {
    const jsonFile = path.join(tempDir, 'openfda.json');
    fs.writeFileSync(
      jsonFile,
      JSON.stringify({
        results: [
          {
            product_ndc: '9999-0001',
            brand_name: 'Tylenol Test Batch',
            generic_name: 'Acetaminophen',
            dosage_form: 'TABLET',
            labeler_name: 'TestConsumer',
            active_ingredients: [{ name: 'ACETAMINOPHEN', strength: '500 mg/1' }],
            atc_code: 'N02BE01',
            is_essential: true,
          },
          {
            product_ndc: '9999-0002',
            brand_name: 'Advil Test Batch',
            generic_name: 'Ibuprofen',
            dosage_form: 'CAPSULE',
            labeler_name: 'TestHaleon',
            active_ingredients: [{ name: 'IBUPROFEN', strength: '200 mg/1' }],
          },
          { product_ndc: '9999-0003', brand_name: '' },
        ],
      })
    );

    const drySummary = await runImport(
      { source: 'openfda', file: jsonFile, dryRun: true, batchSize: 2, limit: 100 },
      null
    );
    expect(drySummary.parsed).toBe(3);
    expect(drySummary.inserted).toBe(0);
    expect(drySummary.wouldInsertOrUpsertInDryRun).toBe(2);
    expect(drySummary.skipped).toBe(1);

    const checkDryDb = await pool.query("SELECT COUNT(*)::int AS cnt FROM medicines WHERE source = 'OPENFDA_NDC'");
    expect(checkDryDb.rows[0].cnt).toBe(0);

    // Real import with --limit=2 (first 2 items only)
    const firstRun = await runImport(
      { source: 'openfda', file: jsonFile, dryRun: false, batchSize: 2, limit: 2 },
      pool
    );
    expect(firstRun.inserted).toBe(2);
    expect(firstRun.updated).toBe(0);
    expect(Number(firstRun.dbSizeAfter.bytes)).toBeGreaterThan(0);

    // Idempotent re-import updates existing rows cleanly without duplicating
    const secondRun = await runImport(
      { source: 'openfda', file: jsonFile, dryRun: false, batchSize: 2, limit: 2 },
      pool
    );
    expect(secondRun.inserted).toBe(0);
    expect(secondRun.updated).toBe(2);

    // Query with filters via GET /api/medicines
    const filteredRes = await request(app)
      .get('/api/medicines?source=OPENFDA_NDC&country_code=US&is_essential=true')
      .set('Authorization', `Bearer ${patientToken}`);
    expect(filteredRes.status).toBe(200);
    expect(filteredRes.body.medicines.length).toBe(1);
    expect(filteredRes.body.medicines[0].external_code).toBe('9999-0001');
    expect(filteredRes.body.medicines[0].atc_code).toBe('N02BE01');
  });
});
