# MediFind & Remind (`medifind-remind`)

**Local Medicine Availability and Reminder App** — a full-stack monorepo enabling patients in small towns and campuses to locate nearby approved pharmacies stocking needed medicines (and generic alternatives), reserve stock for 2 hours, manage home medicine expiries and dose schedules, and keep pharmacy inventory automatically synchronized via supplier invoice OCR and idempotent billing.

> **Scope note:** No IoT/RFID hardware integrations are included.

---

## Architecture Overview

```text
medifind-remind/
├── docker-compose.yml            # PostgreSQL 16 (postgres:16-alpine) bound to 127.0.0.1:5432
├── .env.example                  # Root environment template
├── README.md
├── backend/                      # Node.js + Express + pg (plain SQL migrations)
│   ├── .env & .env.example
│   ├── docs/
│   │   ├── openapi.yaml          # OpenAPI 3.0 specification
│   │   └── postman_collection.json
│   ├── src/
│   │   ├── app.js                # Express app (helmet, cors, rate-limit, central error handler)
│   │   ├── server.js             # Entrypoint: migrations + FCM + cron scheduler
│   │   ├── config/env.js         # Env validation (fails fast in prod on weak/missing JWT_SECRET)
│   │   ├── db/
│   │   │   ├── pool.js
│   │   │   ├── transaction.js    # ACID transaction wrapper
│   │   │   ├── migrations/
│   │   │   │   ├── 001_initial_schema.sql
│   │   │   │   ├── 002_auth_security.sql
│   │   │   │   ├── 003_pharmacy_city_country.sql
│   │   │   │   ├── 004_patient_med_balance_and_fulfilled.sql
│   │   │   │   └── 005_geospatial_map.sql
│   │   │   ├── migrate.js
│   │   │   └── seed.js           # Seeds 6 demo accounts, 22 global + 54 pan-India (28 states + 8 UTs) approved + 1 pending pharmacies, 31 medicines
│   │   ├── jobs/
│   │   │   ├── reservationExpiry.js
│   │   │   ├── remindersJob.js
│   │   │   └── scheduler.js
│   │   ├── middleware/
│   │   │   ├── auth.js           # HS256 JWT verification & RBAC
│   │   │   └── validate.js       # Zod schema validation
│   │   ├── routes/
│   │   └── utils/
│   └── tests/
│       ├── core.integration.test.js
│       ├── geospatial.test.js
│       └── security.test.js
└── frontend/                     # Flutter (Android, Web, macOS — Material 3 + Riverpod)
    ├── android/
    ├── lib/
    │   ├── core/                 # Platform-aware Dio JWT client, LocationService, ML Kit OCR, FCM
    │   └── features/
    │       ├── auth/             # Email/Password Login with 6 Quick Demo buttons + Register
    │       ├── patient/          # Search (Text/Prescription OCR), OSM Map, 2h Reservations, Reminders
    │       ├── caregiver/        # Linked patients, schedules, expiries, dose marking
    │       ├── pharmacist/       # OSM Pin Onboarding, Inventory, Invoice OCR Table, Holds, Billing
    │       └── admin/            # Pharmacy Verification, Medicine Catalogue CRUD, Reports
    └── test/widget_test.dart
```

---

## Setup & Run Instructions

### 1. Start PostgreSQL 16
```bash
docker compose up -d
```
*(Or ensure local PostgreSQL 16 is running at `postgresql://postgres:postgres@localhost:5432/medifind_remind`.)*

### 2. Backend Setup, Migrate, Seed & Start
```bash
cd backend
cp .env.example .env
npm install
npm run migrate
npm run seed
npm run dev
```
The API listens at `http://localhost:5001/api` (`GET /api/health` to verify).

### 3. Run Backend Integration & Security Tests
```bash
cd backend
npm test
```

### 4. Flutter Frontend
```bash
cd frontend
flutter pub get
flutter run -d chrome   # Or flutter run -d macos / Android emulator
```

---

## Demo Login Credentials (All Password: `Password123!`)

| Role | Name | Email | Password | Notes |
| --- | --- | --- | --- | --- |
| **Patient** | Aarav Mehta | `patient@medifind.local` | `Password123!` | Active home medicines & today's scheduled doses |
| **Caregiver** | Meera Mehta | `caregiver@medifind.local` | `Password123!` | Approved caregiver linked to `patient@medifind.local` |
| **Pharmacist 1** | Dr. Riya Sharma | `pharmacist@medifind.local` | `Password123!` | Owns **Town Square Pharmacy** (`APPROVED`, 12 batches) |
| **Pharmacist 2** | Vikram Patel | `pharmacist2@medifind.local` | `Password123!` | Owns **Campus Care Medicos** (`APPROVED`, 10 batches) |
| **Pharmacist 3** | Suresh Nair | `pharmacist3@medifind.local` | `Password123!` | Owns **Sunrise Chemist** (`PENDING` approval) |
| **Admin** | System Admin | `admin@medifind.local` | `Password123!` | Approves pharmacies, manages 31-medicine catalogue & reports |

---

## Release v1.1.0 Notes
- **Pan-India Geospatial Coverage (All 28 States + 8 UTs):** `005_geospatial_map.sql` adds `state`, `pincode`, `source` (`partner` | `demo` | `osm_directory`), `GEOGRAPHY(Point, 4326)` + GiST index, and `pg_trgm` indexes; `seed.js` seeds 54 pan-India demo hubs covering all 36 states & union territories alongside the 22 global approved hubs + 1 pending pharmacy.
- **Geospatial, States & Geocode APIs:** `GET /api/pharmacies/nearby`, `GET /api/pharmacies/in-bounds`, `GET /api/locations/states`, `GET /api/locations/geocode`, and `GET /api/medicines/suggest` (with cached Nominatim/Overpass integration).
- **India-First Interactive Map:** `flutter_map` + `flutter_map_marker_cluster` + `url_launcher`, all-India default overview (`22.5937, 78.9629`, zoom `4.8`), region chips, searchable State/UT picker, city/PIN lookup, and responsive bottom sheet / desktop sidebar.
- **Health Check Version:** `GET /api/health` returns `"version": "1.1.0"`.

## API Documentation
- **OpenAPI 3.0 Spec:** `backend/docs/openapi.yaml`
- **Postman Collection:** `backend/docs/postman_collection.json`
