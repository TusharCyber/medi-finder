const bcrypt = require('bcrypt');
const env = require('../config/env');
const pool = require('./pool');
const { runMigrations } = require('./migrate');
const { INDIA_DEMO_HUBS } = require('./indiaDemoHubs');

const MEDICINES_SEED = [
  // Paracetamol group
  ['Dolo 650', 'Paracetamol', 'Tablet', '650mg', 'Micro Labs'],
  ['Crocin Advance', 'Paracetamol', 'Tablet', '500mg', 'Haleon'],
  ['Calpol 650', 'Paracetamol', 'Tablet', '650mg', 'GSK'],
  ['Pacimol 500', 'Paracetamol', 'Tablet', '500mg', 'Ipca Labs'],
  // Amoxicillin + Clavulanic Acid group
  ['Augmentin 625 Duo', 'Amoxicillin + Clavulanic Acid', 'Tablet', '625mg', 'GSK'],
  ['Moxikind-CV 625', 'Amoxicillin + Clavulanic Acid', 'Tablet', '625mg', 'Mankind Pharma'],
  ['Clavam 625', 'Amoxicillin + Clavulanic Acid', 'Tablet', '625mg', 'Alkem Labs'],
  // Azithromycin group
  ['Azithral 500', 'Azithromycin', 'Tablet', '500mg', 'Alembic'],
  ['Azee 500', 'Azithromycin', 'Tablet', '500mg', 'Cipla'],
  ['Zithromax 250', 'Azithromycin', 'Capsule', '250mg', 'Pfizer'],
  // Metformin group
  ['Glycomet 500', 'Metformin', 'Tablet', '500mg', 'USV'],
  ['Glucophage 500', 'Metformin', 'Tablet', '500mg', 'Merck'],
  ['Cetapin XR 500', 'Metformin', 'Tablet', '500mg', 'Sanofi'],
  // Atorvastatin group
  ['Atorva 10', 'Atorvastatin', 'Tablet', '10mg', 'Zydus'],
  ['Lipitor 10', 'Atorvastatin', 'Tablet', '10mg', 'Pfizer'],
  ['Tonact 20', 'Atorvastatin', 'Tablet', '20mg', 'Lupin'],
  // Pantoprazole group
  ['Pan 40', 'Pantoprazole', 'Tablet', '40mg', 'Alkem Labs'],
  ['Pantocid 40', 'Pantoprazole', 'Tablet', '40mg', 'Sun Pharma'],
  ['Pantop 40', 'Pantoprazole', 'Tablet', '40mg', 'Aristo'],
  // Cetirizine group
  ['Zyrtec 10', 'Cetirizine', 'Tablet', '10mg', 'Dr. Reddys'],
  ['Cetzine 10', 'Cetirizine', 'Tablet', '10mg', 'GSK'],
  ['Okacet 10', 'Cetirizine', 'Tablet', '10mg', 'Cipla'],
  // Ibuprofen group
  ['Brufen 400', 'Ibuprofen', 'Tablet', '400mg', 'Abbott'],
  ['Ibugesic 400', 'Ibuprofen', 'Tablet', '400mg', 'Cipla'],
  // Omeprazole group
  ['Omez 20', 'Omeprazole', 'Capsule', '20mg', 'Dr. Reddys'],
  ['Ocid 20', 'Omeprazole', 'Capsule', '20mg', 'Zydus'],
  // Amlodipine group
  ['Amlopres 5', 'Amlodipine', 'Tablet', '5mg', 'Cipla'],
  ['Stamlo 5', 'Amlodipine', 'Tablet', '5mg', 'Dr. Reddys'],
  // Salbutamol group
  ['Asthalin Inhaler', 'Salbutamol', 'Inhaler', '100mcg', 'Cipla'],
  ['Ventolin Inhaler', 'Salbutamol', 'Inhaler', '100mcg', 'GSK'],
  // Vitamin D3
  ['Calcirol D3', 'Vitamin D3', 'Capsule', '60000 IU', 'Cadila'],
];

const GLOBAL_PHARMACY_HUBS = [
  // Asia
  {
    slug: 'chennai',
    ownerName: 'Dr. Kavitha Sundaram',
    pharmacyName: 'Marina Apothecary Chennai',
    license: 'GL-IN-TN-2001',
    address: '24 Anna Salai, Triplicane, Chennai',
    city: 'Chennai',
    state: 'Tamil Nadu',
    pincode: '600005',
    country: 'India',
    lat: 13.0827,
    lng: 80.2707,
    stockIndices: [0, 4, 7, 10, 13, 16, 19, 30],
    lowStock: false,
  },
  {
    slug: 'mumbai',
    ownerName: 'Dr. Rohan Deshmukh',
    pharmacyName: 'Marine Drive Pharmacy Mumbai',
    license: 'GL-IN-MH-2002',
    address: '108 Netaji Subhash Chandra Road, Mumbai',
    city: 'Mumbai',
    state: 'Maharashtra',
    pincode: '400020',
    country: 'India',
    lat: 19.0760,
    lng: 72.8777,
    stockIndices: [0, 1, 4, 10, 13, 17, 19, 22, 30],
    stockQtyOverride: 4,
    lowStock: true,
  },
  {
    slug: 'newdelhi',
    ownerName: 'Dr. Ananya Verma',
    pharmacyName: 'Connaught Health Hub Delhi',
    license: 'GL-IN-DL-2003',
    address: 'Block B-19, Connaught Place, New Delhi',
    city: 'New Delhi',
    state: 'Delhi',
    pincode: '110001',
    country: 'India',
    lat: 28.6139,
    lng: 77.2090,
    stockIndices: [0, 2, 4, 7, 10, 16, 20, 24, 30],
    lowStock: false,
  },
  {
    slug: 'singapore',
    ownerName: 'Dr. Mei Lin Tan',
    pharmacyName: 'Orchard Botanical Pharmacy',
    license: 'GL-SG-2004',
    address: '391 Orchard Road, Singapore 238872',
    city: 'Singapore',
    country: 'Singapore',
    lat: 1.3521,
    lng: 103.8198,
    stockIndices: [1, 4, 9, 11, 14, 17, 19, 30],
    lowStock: false,
  },
  {
    slug: 'tokyo',
    ownerName: 'Dr. Kenji Takahashi',
    pharmacyName: 'Shibuya MediCare Tokyo',
    license: 'GL-JP-2005',
    address: '2-24-12 Shibuya, Tokyo 150-0002',
    city: 'Tokyo',
    country: 'Japan',
    lat: 35.6762,
    lng: 139.6503,
    stockIndices: [2, 4, 9, 11, 14, 17, 29, 30],
    lowStock: false,
  },
  {
    slug: 'seoul',
    ownerName: 'Dr. Ji-Hoon Park',
    pharmacyName: 'Gangnam Wellness Apothecary',
    license: 'GL-KR-2006',
    address: '412 Teheran-ro, Gangnam-gu, Seoul',
    city: 'Seoul',
    country: 'South Korea',
    lat: 37.5665,
    lng: 126.9780,
    stockIndices: [0, 7, 10, 14, 16, 19, 26, 30],
    lowStock: false,
  },
  {
    slug: 'dubai',
    ownerName: 'Dr. Tariq Al-Mansoor',
    pharmacyName: 'Jumeirah Pharmacy Dubai',
    license: 'GL-AE-2007',
    address: '72 Jumeirah Beach Road, Dubai',
    city: 'Dubai',
    country: 'UAE',
    lat: 25.2048,
    lng: 55.2708,
    stockIndices: [1, 4, 8, 11, 14, 17, 20, 30],
    lowStock: false,
  },
  // Europe
  {
    slug: 'london',
    ownerName: 'Dr. Eleanor Vance',
    pharmacyName: 'Bloomsbury Chemist London',
    license: 'GL-UK-2008',
    address: '48 Russell Square, Bloomsbury, London',
    city: 'London',
    country: 'United Kingdom',
    lat: 51.5072,
    lng: -0.1276,
    stockIndices: [2, 4, 9, 11, 14, 17, 19, 29, 30],
    lowStock: false,
  },
  {
    slug: 'paris',
    ownerName: 'Dr. Camille Laurent',
    pharmacyName: 'Pharmacie du Marais Paris',
    license: 'GL-FR-2009',
    address: '15 Rue des Francs-Bourgeois, Paris',
    city: 'Paris',
    country: 'France',
    lat: 48.8566,
    lng: 2.3522,
    stockIndices: [1, 4, 9, 12, 14, 17, 22, 30],
    lowStock: false,
  },
  {
    slug: 'berlin',
    ownerName: 'Dr. Lukas Weber',
    pharmacyName: 'Mitte Apotheke Berlin',
    license: 'GL-DE-2010',
    address: '92 Friedrichstrasse, Mitte, Berlin',
    city: 'Berlin',
    country: 'Germany',
    lat: 52.5200,
    lng: 13.4050,
    stockIndices: [2, 4, 11, 14, 18, 19, 24],
    stockQtyOverride: 3,
    lowStock: true,
  },
  {
    slug: 'zurich',
    ownerName: 'Dr. Clara Meier',
    pharmacyName: 'Bahnhofstrasse Apotheke Zurich',
    license: 'GL-CH-2011',
    address: '61 Bahnhofstrasse, 8001 Zurich',
    city: 'Zurich',
    country: 'Switzerland',
    lat: 47.3769,
    lng: 8.5417,
    stockIndices: [1, 4, 9, 11, 14, 16, 26, 30],
    lowStock: false,
  },
  // Americas
  {
    slug: 'newyork',
    ownerName: 'Dr. Marcus Holloway',
    pharmacyName: 'SoHo Botanical Rx New York',
    license: 'GL-US-NY-2012',
    address: '214 Spring Street, SoHo, New York',
    city: 'New York',
    country: 'United States',
    lat: 40.7128,
    lng: -74.0060,
    stockIndices: [1, 4, 9, 11, 14, 17, 19, 29, 30],
    lowStock: false,
  },
  {
    slug: 'sanfrancisco',
    ownerName: 'Dr. Elena Rostova',
    pharmacyName: 'Embarcadero Health Pharmacy',
    license: 'GL-US-CA-2013',
    address: '550 Market Street, San Francisco',
    city: 'San Francisco',
    country: 'United States',
    lat: 37.7749,
    lng: -122.4194,
    stockIndices: [2, 4, 9, 11, 14, 16, 20, 30],
    lowStock: false,
  },
  {
    slug: 'toronto',
    ownerName: 'Dr. Liam Tremblay',
    pharmacyName: 'Queen Street Pharmacy Toronto',
    license: 'GL-CA-2014',
    address: '305 Queen Street West, Toronto',
    city: 'Toronto',
    country: 'Canada',
    lat: 43.6532,
    lng: -79.3832,
    stockIndices: [1, 4, 10, 14, 17, 19, 28, 30],
    lowStock: false,
  },
  {
    slug: 'saopaulo',
    ownerName: 'Dr. Beatriz Oliveira',
    pharmacyName: 'Paulista Drogaria São Paulo',
    license: 'GL-BR-2015',
    address: '1420 Avenida Paulista, São Paulo',
    city: 'São Paulo',
    country: 'Brazil',
    lat: -23.5505,
    lng: -46.6333,
    stockIndices: [0, 5, 8, 10, 13, 17, 21, 30],
    lowStock: false,
  },
  {
    slug: 'buenosaires',
    ownerName: 'Dr. Mateo Fernandez',
    pharmacyName: 'Palermo Farmacia Buenos Aires',
    license: 'GL-AR-2016',
    address: '4580 Avenida Santa Fe, Buenos Aires',
    city: 'Buenos Aires',
    country: 'Argentina',
    lat: -34.6037,
    lng: -58.3816,
    stockIndices: [2, 4, 8, 11, 15, 19, 23],
    stockQtyOverride: 4,
    lowStock: true,
  },
  // Africa & Oceania
  {
    slug: 'nairobi',
    ownerName: 'Dr. Amani Ochieng',
    pharmacyName: 'Westlands Care Pharmacy Nairobi',
    license: 'GL-KE-2017',
    address: '19 Ring Road Westlands, Nairobi',
    city: 'Nairobi',
    country: 'Kenya',
    lat: -1.2921,
    lng: 36.8219,
    stockIndices: [0, 4, 7, 10, 13, 16, 20, 30],
    lowStock: false,
  },
  {
    slug: 'cairo',
    ownerName: 'Dr. Nadia Hassan',
    pharmacyName: 'Zamalek Apothecary Cairo',
    license: 'GL-EG-2018',
    address: '26 July Corridor, Zamalek, Cairo',
    city: 'Cairo',
    country: 'Egypt',
    lat: 30.0444,
    lng: 31.2357,
    stockIndices: [1, 5, 8, 11, 13, 17, 19, 25, 30],
    lowStock: false,
  },
  {
    slug: 'sydney',
    ownerName: 'Dr. Lachlan Reid',
    pharmacyName: 'Harbour Chemist Sydney',
    license: 'GL-AU-2019',
    address: '185 George Street, The Rocks, Sydney',
    city: 'Sydney',
    country: 'Australia',
    lat: -33.8688,
    lng: 151.2093,
    stockIndices: [2, 4, 9, 11, 14, 17, 19, 29, 30],
    lowStock: false,
  },
  {
    slug: 'auckland',
    ownerName: 'Dr. Aroha Bennett',
    pharmacyName: 'Waitemata Pharmacy Auckland',
    license: 'GL-NZ-2020',
    address: '88 Queen Street, CBD, Auckland',
    city: 'Auckland',
    country: 'New Zealand',
    lat: -36.8509,
    lng: 174.7645,
    stockIndices: [1, 4, 9, 12, 14, 16, 20, 30],
    lowStock: false,
  },
];

async function seedDatabase({ reset = true } = {}) {
  await runMigrations();

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    if (reset) {
      await client.query(`
        TRUNCATE TABLE
          dose_logs,
          patient_medicines,
          stock_transactions,
          bill_items,
          bills,
          reservations,
          purchase_invoices,
          pharmacy_inventory,
          medicines,
          pharmacies,
          caregiver_links,
          users
        RESTART IDENTITY CASCADE
      `);
    }

    const demoHash = await bcrypt.hash('Password123!', env.bcryptRounds);

    const usersRes = await client.query(
      `INSERT INTO users (full_name, email, phone, password_hash, role, email_verified)
       VALUES
         ('System Admin', 'admin@medifind.local', '+919800000001', $1, 'ADMIN', TRUE),
         ('Dr. Riya Sharma', 'pharmacist@medifind.local', '+919876543210', $1, 'PHARMACIST', TRUE),
         ('Vikram Patel', 'pharmacist2@medifind.local', '+919800000002', $1, 'PHARMACIST', TRUE),
         ('Suresh Nair', 'pharmacist3@medifind.local', '+919800000003', $1, 'PHARMACIST', TRUE),
         ('Aarav Mehta', 'patient@medifind.local', '+919876543211', $1, 'PATIENT', TRUE),
         ('Meera Mehta', 'caregiver@medifind.local', '+919876543212', $1, 'CAREGIVER', TRUE)
       ON CONFLICT (email) DO UPDATE
         SET password_hash = EXCLUDED.password_hash,
             email_verified = TRUE,
             updated_at = NOW()
       RETURNING user_id, email, role`,
      [demoHash]
    );

    const byEmail = Object.fromEntries(usersRes.rows.map((u) => [u.email, u]));
    const pharmacist1 = byEmail['pharmacist@medifind.local'];
    const pharmacist2 = byEmail['pharmacist2@medifind.local'];
    const pharmacist3 = byEmail['pharmacist3@medifind.local'];
    const patient = byEmail['patient@medifind.local'];
    const caregiver = byEmail['caregiver@medifind.local'];

    await client.query(
      `INSERT INTO caregiver_links (patient_id, caregiver_id, status)
       VALUES ($1, $2, 'APPROVED')
       ON CONFLICT (patient_id, caregiver_id) DO UPDATE
         SET status = 'APPROVED', updated_at = NOW()`,
      [patient.user_id, caregiver.user_id]
    );

    const pharmRes = await client.query(
      `INSERT INTO pharmacies (
         owner_id, pharmacy_name, license_number, address, city, state, pincode, country, latitude, longitude, phone, opening_hours, is_24_hours, source, verification_status
       )
       VALUES
         ($1, 'Town Square Pharmacy', 'DL-KA-2025-1001', '14 Main Market Road, University Town', 'Bengaluru', 'Karnataka', '560001', 'India', 12.9716, 77.5946, '+919876543210', '24 Hours', TRUE, 'partner', 'APPROVED'),
         ($2, 'Campus Care Medicos', 'DL-KA-2025-1002', '88 College Gate Avenue, University Town', 'Bengaluru', 'Karnataka', '560001', 'India', 12.9785, 77.6012, '+919800000002', '08:00-22:00', FALSE, 'partner', 'APPROVED'),
         ($3, 'Sunrise Chemist', 'DL-KA-2025-1099', '5 Station Road, University Town', 'Bengaluru', 'Karnataka', '560001', 'India', 12.9682, 77.5890, '+919800000003', '09:00-21:00', FALSE, 'partner', 'PENDING')
       ON CONFLICT (owner_id) DO UPDATE
         SET verification_status = EXCLUDED.verification_status,
             city = EXCLUDED.city,
             state = EXCLUDED.state,
             pincode = EXCLUDED.pincode,
             country = EXCLUDED.country,
             opening_hours = EXCLUDED.opening_hours,
             is_24_hours = EXCLUDED.is_24_hours,
             source = EXCLUDED.source,
             updated_at = NOW()
       RETURNING pharmacy_id, pharmacy_name, verification_status`,
      [pharmacist1.user_id, pharmacist2.user_id, pharmacist3.user_id]
    );

    const townSquareId = pharmRes.rows[0].pharmacy_id;
    const campusCareId = pharmRes.rows[1].pharmacy_id;
    const sunrisePendingId = pharmRes.rows[2].pharmacy_id;

    const medicineRows = [];
    for (const [brand, salt, form, strength, mfg] of MEDICINES_SEED) {
      const mRes = await client.query(
        `INSERT INTO medicines (brand_name, generic_salt, dosage_form, strength, manufacturer)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (brand_name, strength, dosage_form) DO UPDATE
           SET generic_salt = EXCLUDED.generic_salt
         RETURNING medicine_id, brand_name, generic_salt`,
        [brand, salt, form, strength, mfg]
      );
      medicineRows.push(mRes.rows[0]);
    }

    const futureDate = (daysAhead) => {
      const d = new Date(Date.now() + daysAhead * 86400000);
      return d.toISOString().slice(0, 10);
    };

    const townStock = [
      [0, 'TS-D650-A', futureDate(365), 32.0, 45],
      [1, 'TS-CRO-A', futureDate(300), 28.0, 30],
      [4, 'TS-AUG-A', futureDate(240), 215.0, 18],
      [7, 'TS-AZI-A', futureDate(400), 120.0, 25],
      [10, 'TS-GLY-A', futureDate(500), 48.0, 60],
      [13, 'TS-ATO-A', futureDate(450), 95.0, 22],
      [16, 'TS-PAN-A', futureDate(25), 145.0, 12],
      [19, 'TS-ZYR-A', futureDate(320), 65.0, 40],
      [22, 'TS-BRU-A', futureDate(380), 42.0, 35],
      [24, 'TS-OME-A', futureDate(290), 58.0, 20],
      [26, 'TS-AML-A', futureDate(410), 52.0, 28],
      [28, 'TS-AST-A', futureDate(360), 165.0, 15],
    ];

    for (const [idx, batch, expiry, price, qty] of townStock) {
      const invRes = await client.query(
        `INSERT INTO pharmacy_inventory (
           pharmacy_id, medicine_id, batch_number, expiry_date, unit_price, stock_qty, reserved_qty, is_available
         )
         VALUES ($1, $2, $3, $4, $5, $6, 0, TRUE)
         ON CONFLICT (pharmacy_id, medicine_id, batch_number) DO NOTHING
         RETURNING inventory_id`,
        [townSquareId, medicineRows[idx].medicine_id, batch, expiry, price, qty]
      );
      if (invRes.rowCount > 0) {
        await client.query(
          `INSERT INTO stock_transactions (inventory_id, type, qty_change, notes)
           VALUES ($1, 'MANUAL_REFILL', $2, 'Initial seed stock')`,
          [invRes.rows[0].inventory_id, qty]
        );
      }
    }

    const campusStock = [
      [2, 'CC-CAL-B', futureDate(340), 30.0, 50],
      [3, 'CC-PAC-B', futureDate(310), 22.0, 40],
      [5, 'CC-MOX-B', futureDate(260), 185.0, 20],
      [6, 'CC-CLA-B', futureDate(280), 192.0, 15],
      [8, 'CC-AZE-B', futureDate(390), 115.0, 30],
      [11, 'CC-GLU-B', futureDate(420), 55.0, 45],
      [17, 'CC-PNC-B', futureDate(350), 138.0, 25],
      [20, 'CC-CET-B', futureDate(300), 59.0, 32],
      [23, 'CC-IBU-B', futureDate(330), 38.0, 28],
      [29, 'CC-VEN-B', futureDate(375), 180.0, 10],
    ];

    for (const [idx, batch, expiry, price, qty] of campusStock) {
      const invRes = await client.query(
        `INSERT INTO pharmacy_inventory (
           pharmacy_id, medicine_id, batch_number, expiry_date, unit_price, stock_qty, reserved_qty, is_available
         )
         VALUES ($1, $2, $3, $4, $5, $6, 0, TRUE)
         ON CONFLICT (pharmacy_id, medicine_id, batch_number) DO NOTHING
         RETURNING inventory_id`,
        [campusCareId, medicineRows[idx].medicine_id, batch, expiry, price, qty]
      );
      if (invRes.rowCount > 0) {
        await client.query(
          `INSERT INTO stock_transactions (inventory_id, type, qty_change, notes)
           VALUES ($1, 'MANUAL_REFILL', $2, 'Initial seed stock')`,
          [invRes.rows[0].inventory_id, qty]
        );
      }
    }

    await client.query(
      `INSERT INTO pharmacy_inventory (
         pharmacy_id, medicine_id, batch_number, expiry_date, unit_price, stock_qty, reserved_qty, is_available
       )
       VALUES ($1, $2, 'SR-D650-P', $3, 25.00, 100, 0, TRUE)
       ON CONFLICT (pharmacy_id, medicine_id, batch_number) DO NOTHING`,
      [sunrisePendingId, medicineRows[0].medicine_id, futureDate(365)]
    );

    // Shared UNNEST batch helper so remote Postgres/Neon seeding completes in seconds
    async function seedHubBatch(hubConfigs, { source, txnNote }) {
      if (hubConfigs.length === 0) return;

      const ownerRes = await client.query(
        `INSERT INTO users (full_name, email, password_hash, role, email_verified)
         SELECT t.full_name, t.email, $3, 'PHARMACIST', TRUE
         FROM UNNEST($1::text[], $2::text[]) AS t(full_name, email)
         ON CONFLICT (email) DO UPDATE
           SET password_hash = EXCLUDED.password_hash,
               email_verified = TRUE,
               updated_at = NOW()
         RETURNING user_id, email`,
        [
          hubConfigs.map((h) => h.ownerName),
          hubConfigs.map((h) => h.email),
          demoHash,
        ]
      );
      const userIdByEmail = new Map(ownerRes.rows.map((r) => [r.email, r.user_id]));

      const pharmRes = await client.query(
        `INSERT INTO pharmacies (
           owner_id, pharmacy_name, license_number, address, city, state, pincode, country, phone, latitude, longitude, opening_hours, is_24_hours, source, verification_status
         )
         SELECT
           t.owner_id, t.pharmacy_name, t.license_number, t.address, t.city, t.state, t.pincode, t.country, t.phone, t.latitude, t.longitude, t.opening_hours, t.is_24_hours, $14, 'APPROVED'
         FROM UNNEST(
           $1::int[], $2::text[], $3::text[], $4::text[], $5::text[],
           $6::text[], $7::text[], $8::text[], $9::text[], $10::double precision[],
           $11::double precision[], $12::text[], $13::boolean[]
         ) AS t(
           owner_id, pharmacy_name, license_number, address, city,
           state, pincode, country, phone, latitude,
           longitude, opening_hours, is_24_hours
         )
         ON CONFLICT (owner_id) DO UPDATE
           SET pharmacy_name = EXCLUDED.pharmacy_name,
               address = EXCLUDED.address,
               city = EXCLUDED.city,
               state = EXCLUDED.state,
               pincode = EXCLUDED.pincode,
               country = EXCLUDED.country,
               phone = COALESCE(EXCLUDED.phone, pharmacies.phone),
               latitude = EXCLUDED.latitude,
               longitude = EXCLUDED.longitude,
               opening_hours = EXCLUDED.opening_hours,
               is_24_hours = EXCLUDED.is_24_hours,
               source = EXCLUDED.source,
               verification_status = 'APPROVED',
               updated_at = NOW()
         RETURNING pharmacy_id, owner_id`,
        [
          hubConfigs.map((h) => userIdByEmail.get(h.email)),
          hubConfigs.map((h) => h.pharmacyName),
          hubConfigs.map((h) => h.license),
          hubConfigs.map((h) => h.address),
          hubConfigs.map((h) => h.city),
          hubConfigs.map((h) => h.state || null),
          hubConfigs.map((h) => h.pincode || null),
          hubConfigs.map((h) => h.country),
          hubConfigs.map((h) => h.phone || null),
          hubConfigs.map((h) => h.lat),
          hubConfigs.map((h) => h.lng),
          hubConfigs.map((h) => h.openingHours),
          hubConfigs.map((h) => Boolean(h.is24Hours)),
          source,
        ]
      );
      const pharmIdByOwner = new Map(pharmRes.rows.map((r) => [r.owner_id, r.pharmacy_id]));

      const invPharmIds = [];
      const invMedIds = [];
      const invBatches = [];
      const invExpiries = [];
      const invPrices = [];
      const invQtys = [];

      for (const h of hubConfigs) {
        const pharmId = pharmIdByOwner.get(userIdByEmail.get(h.email));
        for (const item of h.stockItems) {
          const med = medicineRows[item.medIdx];
          if (!med) continue;
          invPharmIds.push(pharmId);
          invMedIds.push(med.medicine_id);
          invBatches.push(item.batch);
          invExpiries.push(item.expiry);
          invPrices.push(item.price);
          invQtys.push(item.qty);
        }
      }

      if (invPharmIds.length > 0) {
        const invRes = await client.query(
          `INSERT INTO pharmacy_inventory (
             pharmacy_id, medicine_id, batch_number, expiry_date, unit_price, stock_qty, reserved_qty, is_available
           )
           SELECT t.pharmacy_id, t.medicine_id, t.batch_number, t.expiry_date, t.unit_price, t.stock_qty, 0, TRUE
           FROM UNNEST(
             $1::int[], $2::int[], $3::text[], $4::date[], $5::numeric[], $6::int[]
           ) AS t(pharmacy_id, medicine_id, batch_number, expiry_date, unit_price, stock_qty)
           ON CONFLICT (pharmacy_id, medicine_id, batch_number) DO UPDATE
             SET unit_price = EXCLUDED.unit_price,
                 updated_at = NOW()
           RETURNING inventory_id, stock_qty`,
          [invPharmIds, invMedIds, invBatches, invExpiries, invPrices, invQtys]
        );

        const positiveRows = invRes.rows.filter((r) => Number(r.stock_qty) > 0);
        if (positiveRows.length > 0) {
          await client.query(
            `INSERT INTO stock_transactions (inventory_id, type, qty_change, notes)
             SELECT t.inventory_id, 'MANUAL_REFILL', t.qty_change, $3
             FROM UNNEST($1::int[], $2::int[]) AS t(inventory_id, qty_change)
             WHERE NOT EXISTS (
               SELECT 1 FROM stock_transactions st
               WHERE st.inventory_id = t.inventory_id AND st.notes = $3
             )`,
            [
              positiveRows.map((r) => r.inventory_id),
              positiveRows.map((r) => r.stock_qty),
              txnNote,
            ]
          );
        }
      }
    }

    // Global approved pharmacy hubs across all continents (source='partner')
    await seedHubBatch(
      GLOBAL_PHARMACY_HUBS.map((hub, hIdx) => ({
        ...hub,
        email: `hub.${hub.slug}@medifind.local`,
        openingHours: hIdx % 4 === 0 ? '24 Hours' : '08:00-22:00',
        is24Hours: hIdx % 4 === 0,
        stockItems: hub.stockIndices.map((medIdx) => ({
          medIdx,
          batch: `GL-${hub.slug.toUpperCase().slice(0, 4)}-${medIdx + 1}`,
          price: Number((28 + ((medIdx * 13 + hIdx * 7) % 190)).toFixed(2)),
          qty: hub.stockQtyOverride ?? (20 + ((medIdx * 5 + hIdx * 3) % 45)),
          expiry: futureDate(240 + ((medIdx * 11 + hIdx * 9) % 240)),
        })),
      })),
      { source: 'partner', txnNote: 'Global hub seed stock' }
    );

    // Remove any stale Coimbatore-only demo users/pharmacies from earlier staging run
    await client.query(
      "DELETE FROM users WHERE email LIKE 'hub.cbe_%@medifind.local'"
    );

    // Clearly flagged source='demo' pharmacies across ALL 28 States + 8 Union Territories of India
    await seedHubBatch(
      INDIA_DEMO_HUBS.map((hub, iIdx) => ({
        ...hub,
        email: `hub.in_${hub.slug}@medifind.local`,
        stockItems: hub.items.map((item) => ({
          medIdx: item.idx,
          batch: `IN-${hub.slug.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6)}-${item.idx + 1}`,
          price: item.price,
          qty: item.qty,
          expiry: futureDate(220 + ((item.idx * 13 + iIdx * 11) % 240)),
        })),
      })),
      { source: 'demo', txnNote: 'Pan-India demo hub seed stock' }
    );

    const existingMeds = await client.query(
      'SELECT patient_med_id, schedule_times FROM patient_medicines WHERE patient_id = $1',
      [patient.user_id]
    );
    let pmRows = existingMeds.rows;
    if (pmRows.length === 0) {
      const pmRes = await client.query(
        `INSERT INTO patient_medicines (
           patient_id, medicine_id, dosage_instructions, schedule_times, expiry_date, expiry_alert_sent, stock_qty
         )
         VALUES
           ($1, $2, '1 tablet after breakfast and dinner', ARRAY['08:00', '20:00'], $3, FALSE, 14),
           ($1, $4, '1 tablet before breakfast', ARRAY['07:30'], $5, FALSE, 3)
         RETURNING patient_med_id, schedule_times`,
        [
          patient.user_id,
          medicineRows[10].medicine_id,
          futureDate(180),
          medicineRows[16].medicine_id,
          futureDate(20),
        ]
      );
      pmRows = pmRes.rows;
    }

    const todayIso = new Date().toISOString().slice(0, 10);
    for (const pm of pmRows) {
      for (const hhmm of pm.schedule_times) {
        await client.query(
          `INSERT INTO dose_logs (patient_med_id, scheduled_for, status)
           VALUES ($1, $2, 'PENDING')
           ON CONFLICT DO NOTHING`,
          [pm.patient_med_id, `${todayIso}T${hhmm}:00.000Z`]
        );
      }
    }

    await client.query('COMMIT');
    console.log(
      `Seed completed: 6 demo accounts + ${GLOBAL_PHARMACY_HUBS.length + INDIA_DEMO_HUBS.length} hub owners (all Password123!), ${2 + GLOBAL_PHARMACY_HUBS.length + INDIA_DEMO_HUBS.length} approved (${INDIA_DEMO_HUBS.length} pan-India demo) + 1 pending pharmacies, ${MEDICINES_SEED.length} medicines.`
    );
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

if (require.main === module) {
  const shouldReset = !process.argv.includes('--append') && !process.argv.includes('--no-reset');
  seedDatabase({ reset: shouldReset })
    .then(() => pool.end())
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}

module.exports = { seedDatabase, MEDICINES_SEED };
