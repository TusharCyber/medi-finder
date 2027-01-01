# MediFind & Remind V2 — DPDP Act & DPDP Rules, 2025 Launch Checklist

**Target Full Enforcement Milestone:** 13 May 2027 (with Consent Manager milestones effective November 2026).

---

## 1. Rule 3 — Standalone Multilingual Privacy Notices
- [x] Patient notice endpoint (`GET /api/v1/patient/consent/notices?lang=en|ta|hi`) serves standalone, clear, plain-language notices independent of clinical T&Cs.
- [x] Flutter Privacy Center (`DpdpPrivacyScreen`) & QR Claim screen (`V2PrescriptionsScreen`) support `English`, `தமிழ்`, and `हिन्दी` switching.
- [x] Consent checkboxes (`DOCTOR_SHARE`, `MEDICATION_ALARMS`) default to **un-ticked (`false`)** — no bundled or pre-checked consents.

## 2. Rule 4 — Purpose Limitation & Consent Manager Readiness (Nov 2026 Milestone)
- [x] Purpose-scoped records in `consent_records` (`MEDICATION_ALARMS`, `DOCTOR_SHARE`, `CAREGIVER_ALERTS`).
- [x] One-tap withdrawal (`POST /api/v1/patient/consents/:purpose/withdraw`) immediately revokes `doctor_patient_links` / `v2_caregiver_links`.
- [ ] Register interoperable Consent Manager webhook/API integration ahead of the November 2026 Rule 4 commencement date.

## 3. Rule 6 — Reasonable Security Safeguards & Least Privilege
- [x] Role-isolated JWT secrets (`JWT_SECRET_PATIENT`, `JWT_SECRET_DOCTOR`, `JWT_SECRET_ADMIN`) + mandatory TOTP MFA for clinical & admin accounts.
- [x] Hospital-scoped staff directory & immediate offboarding (`token_version` bump -> `401 TOKEN_REVOKED`).
- [x] App-layer AES-256-GCM envelope encryption (`DATA_ENCRYPTION_KEY`) across `LocalEncryptedStorageAdapter` and `S3EncryptedStorageAdapter`.
- [x] Signed PDF/QR downloads via HMAC-signed URLs (`RX_SIGNING_SECRET`, short TTL) with zero PHI in QR URLs or `/rx/claim/[token]` HTML.
- [x] Log scrubbing (`securityLogger.js`) redacts tokens, JWTs, API keys, QR tokens, emails, phones, and patient names.

## 4. Rule 7 — 72-Hour Breach Notification Readiness
- [x] `grievance_tickets` (`<= 90 days` SLA) & DPDP incident response timestamps (`initial_intimation_sent_at`, `dpb_detailed_report_sent_at`, `principals_notified_at`) tracked in Admin Console (`/admin/dpdp-incidents`).
- [ ] Conduct tabletop incident drill validating intimation to Data Protection Board (DPB) & affected Data Principals within 72 hours.

## 5. Rule 8 — Statutory Retention vs Right to Erasure
- [x] `POST /api/v1/patient/account/erasure-request` immediately erases non-statutory patient PII, withdraws consents, revokes sharing links, clears offline device cache, and records audit event.
- [x] Statutory prescriptions, dispensing logs, and `audit_logs` / `ai_verification_decisions` enforce 1-year+ immutability triggers (`DPDP_MANDATORY_MIN_1Y`) where legally required.
- [x] Encrypted PostgreSQL backups (`deploy/pg_backup.sh`) with AES-256-CBC + PBKDF2 and retention window.

## 6. Grievance Officer & Contact
- **Grievance / Data Protection Contact:** `medifindsupport@gmail.com`
- **In-App Submission:** `DPDP Privacy & Caregivers -> Privacy Grievances` (`GET/POST /api/v1/patient/grievances`).

## 7. Data Processor Register
| Processor | Purpose | Data Processed | Safeguards / Tier |
|---|---|---|---|
| Cloud Infrastructure / Managed PostgreSQL 16 (VPC Private Network) | Primary clinical, consent, & audit persistence | Encrypted records, user metadata, schedules | TLS in transit, encrypted backups (`pg_backup.sh`), zero public port 5432 |
| Cloud Object Storage (S3 / R2 via `S3EncryptedStorageAdapter`) | Signed Rx PDFs & doctor credential documents | AES-256-GCM ciphertext blobs only | App-layer envelope encryption; short-lived signed URLs |
| Google Gemini API (`Paid Tier` via `@google/genai`, `store: false`) | Administrative hospital & council credential verification only | Doctor registration documents (never patient PHI) | **Paid Tier required** so uploaded verification docs are never used for model training |
| Cloudflare Turnstile | Bot protection on public auth/upload routes | Ephemeral verification challenge tokens | Fail-closed server verification (`verifyCaptcha.js`) |
