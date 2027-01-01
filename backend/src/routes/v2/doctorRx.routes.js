const crypto = require('crypto');
const express = require('express');
const { z } = require('zod');
const pool = require('../../db/pool');
const {
  requireDoctorAuth,
  requireVerifiedDoctor,
  requireRxSigningAuthority,
} = require('../../middleware/v2Auth');
const { validate } = require('../../middleware/validate');
const { recordAuditEvent } = require('../../services/auditLog.service');
const {
  resolveAuthoritativeDrugItem,
  assertTeleconsultCompliance,
  assertRule65_10Completeness,
} = require('../../services/rxGuardrails.service');
const {
  generateSignedRxPdf,
  generateQrAssets,
} = require('../../services/rxPdf.service');
const { getStorageAdapter } = require('../../services/storage');
const { encryptBuffer, decryptBuffer } = require('../../utils/cryptoVault');
const { asyncHandler } = require('../../utils/asyncHandler');
const { AppError } = require('../../utils/errors');
const { safeString } = require('../../utils/sanitize');

const router = express.Router();

const idParamSchema = z.object({ id: z.string().uuid() });

const rxItemInputSchema = z
  .object({
    medicine_id: z.coerce.number().int().positive().optional().nullable(),
    generic_name: safeString(2, 200),
    brand_name: safeString(1, 200).optional().nullable(),
    strength: safeString(1, 100).optional(),
    dosage_form: safeString(1, 80).optional(),
    dose_instruction: safeString(1, 100).optional().nullable(),
    meal_timing: z
      .enum(['BEFORE_FOOD', 'AFTER_FOOD', 'WITH_FOOD', 'EMPTY_STOMACH', 'BEDTIME', 'ANYTIME'])
      .optional(),
    duration_days: z.coerce.number().int().min(1).max(365).optional(),
    total_quantity: z.union([z.string().trim().max(80), z.coerce.number()]).optional().nullable(),
    times_suggested: z.array(z.string().trim().max(20)).max(8).optional(),
    patient_note_localized: z.string().trim().max(500).optional().nullable(),
    // Client-submitted regulatory_category / teleconsult_class are ignored server-side;
    // allow optional keys so strict callers don't reject payloads if passed, and always override from DB!
    regulatory_category: z.string().optional().nullable(),
  })
  .strict();

const draftCreateSchema = z
  .object({
    patient_user_id: z.coerce.number().int().positive().optional().nullable(),
    patient_profile_id: z.string().uuid().optional().nullable(),
    patient_name: safeString(2, 150),
    patient_age: z.coerce.number().int().min(0).max(150).optional().nullable(),
    patient_sex: z.enum(['M', 'F', 'OTHER', 'PREFER_NOT_TO_SAY']).optional().nullable(),
    patient_address: z.string().trim().max(500).optional().nullable(),
    patient_phone: z.string().trim().max(30).optional().nullable(),
    consultation_mode: z.enum(['IN_PERSON', 'TELECONSULT']).default('IN_PERSON'),
    diagnosis_summary: z.string().trim().max(1000).optional().nullable(),
    clinical_notes: z.string().trim().max(2000).optional().nullable(),
    follow_up_date: z.string().trim().max(30).optional().nullable(),
    allow_repeats: z.boolean().optional().default(false),
    max_repeats: z.coerce.number().int().min(0).max(12).optional().default(0),
    language: z.enum(['en', 'ta', 'hi']).optional().default('en'),
    items: z.array(rxItemInputSchema).min(1).max(30),
  })
  .strict();

const draftPatchSchema = draftCreateSchema.partial();

const createTemplateSchema = z
  .object({
    title: safeString(2, 150),
    specialty: safeString(2, 120).optional().nullable(),
    language: z.enum(['en', 'ta', 'hi']).optional().default('en'),
    items: z.array(rxItemInputSchema).min(1).max(30),
  })
  .strict();

const cancelRxSchema = z
  .object({
    reason: safeString(5, 1000),
  })
  .strict();

function sha256Hex(val) {
  return crypto.createHash('sha256').update(String(val)).digest('hex');
}

function defaultTimesForDose(doseInstruction) {
  const txt = String(doseInstruction || '').trim();
  if (txt === '1-0-1') return ['08:00', '20:00'];
  if (txt === '1-1-1') return ['08:00', '14:00', '20:00'];
  if (txt === '0-0-1') return ['21:00'];
  return ['08:00'];
}

router.use(requireDoctorAuth, requireVerifiedDoctor);

// =====================================================================
// Templates & Fast Medicine Autocomplete (FULL_RX | DENTAL_RX | DRAFT_ONLY)
// =====================================================================

router.get(
  '/templates',
  requireRxSigningAuthority(['FULL_RX', 'DENTAL_RX', 'DRAFT_ONLY']),
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      `SELECT id, doctor_id, title, specialty, language, items_json, created_at, updated_at
         FROM rx_templates
        WHERE doctor_id = $1
        ORDER BY updated_at DESC`,
      [req.doctorProfile.doctor_id]
    );
    return res.json({ templates: result.rows });
  })
);

router.post(
  '/templates',
  requireRxSigningAuthority(['FULL_RX', 'DENTAL_RX', 'DRAFT_ONLY']),
  validate(createTemplateSchema),
  asyncHandler(async (req, res) => {
    const resolvedItems = [];
    for (const raw of req.body.items) {
      resolvedItems.push(await resolveAuthoritativeDrugItem(pool, raw));
    }
    const result = await pool.query(
      `INSERT INTO rx_templates (doctor_id, title, specialty, language, items_json)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       RETURNING *`,
      [
        req.doctorProfile.doctor_id,
        req.body.title,
        req.body.specialty || req.doctorProfile.department || 'General',
        req.body.language,
        JSON.stringify(resolvedItems),
      ]
    );
    return res.status(201).json({ template: result.rows[0] });
  })
);

router.delete(
  '/templates/:id',
  requireRxSigningAuthority(['FULL_RX', 'DENTAL_RX', 'DRAFT_ONLY']),
  validate(idParamSchema, 'params'),
  asyncHandler(async (req, res) => {
    const del = await pool.query(
      'DELETE FROM rx_templates WHERE id = $1 AND doctor_id = $2 RETURNING id',
      [req.params.id, req.doctorProfile.doctor_id]
    );
    if (del.rowCount === 0) {
      throw new AppError(404, 'Template not found', 'NOT_FOUND');
    }
    return res.json({ deleted: true, id: req.params.id });
  })
);

router.get(
  '/medicines/search',
  requireRxSigningAuthority(['FULL_RX', 'DENTAL_RX', 'DRAFT_ONLY']),
  asyncHandler(async (req, res) => {
    const q = String(req.query.q || '').trim();
    const limit = Math.min(Math.max(Number(req.query.limit) || 15, 1), 40);
    const likePattern = `%${q}%`;

    const refRes = await pool.query(
      `SELECT id AS ref_id, medicine_id, generic_name, brand_name, form, strength,
              schedule_category AS regulatory_category,
              teleconsult_class AS teleconsult_status,
              is_habit_forming
         FROM v2_drug_reference
        WHERE $1 = ''
           OR generic_name ILIKE $2
           OR COALESCE(brand_name, '') ILIKE $2
        ORDER BY (CASE WHEN UPPER(generic_name) = UPPER($1) THEN 0 ELSE 1 END), generic_name ASC
        LIMIT $3`,
      [q, likePattern, limit]
    );

    return res.json({ medicines: refRes.rows });
  })
);

// =====================================================================
// Draft Create / Update / Sign / Repeat / List / View / Cancel
// =====================================================================

router.post(
  '/draft',
  requireRxSigningAuthority(['FULL_RX', 'DENTAL_RX', 'DRAFT_ONLY']),
  validate(draftCreateSchema),
  asyncHandler(async (req, res) => {
    const body = req.body;
    const allowRepeats = Boolean(body.allow_repeats);
    const maxRepeats = allowRepeats ? Math.max(0, Number(body.max_repeats || 0)) : 0;

    const client = await pool.connect();
    try {
      await client.query('BEGIN');

      const resolvedItems = [];
      for (const rawItem of body.items) {
        resolvedItems.push(await resolveAuthoritativeDrugItem(client, rawItem));
      }

      // Enforce Teleconsult Prohibition strictly even when drafting
      assertTeleconsultCompliance({
        consultationMode: body.consultation_mode,
        resolvedItems,
      });

      const visitMode = body.consultation_mode === 'TELECONSULT' ? 'TELECONSULT' : 'IN_PERSON_OPD';
      const rxRes = await client.query(
        `INSERT INTO prescriptions (
           source, doctor_id, hospital_id, drafted_by_user_id,
           patient_profile_id, patient_user_id, patient_name, patient_age, patient_sex,
           patient_address, patient_phone,
           visit_mode, consultation_mode, diagnosis_summary, diagnosis_notes, clinical_notes,
           follow_up_date, allow_repeats, max_repeats, language, status, is_locked
         )
         VALUES (
           'DOCTOR_PORTAL', $1, $2, $3,
           $4, $5, $6, $7, $8,
           $9, $10,
           $11, $12, $13, $14, $15,
           $16, $17, $18, $19, 'DRAFT', FALSE
         )
         RETURNING *`,
        [
          req.doctorProfile.doctor_id,
          req.doctorProfile.hospital_id,
          req.v2User.user_id,
          body.patient_profile_id || null,
          body.patient_user_id || null,
          body.patient_name,
          body.patient_age ?? null,
          body.patient_sex || null,
          body.patient_address || null,
          body.patient_phone || null,
          visitMode,
          body.consultation_mode,
          body.diagnosis_summary || null,
          body.diagnosis_summary || null,
          body.clinical_notes || null,
          body.follow_up_date || null,
          allowRepeats,
          maxRepeats,
          body.language,
        ]
      );
      const rx = rxRes.rows[0];

      const insertedItems = [];
      for (let idx = 0; idx < resolvedItems.length; idx += 1) {
        const it = resolvedItems[idx];
        const raw = body.items[idx] || {};
        const times = Array.isArray(raw.times_suggested) && raw.times_suggested.length > 0
          ? raw.times_suggested
          : defaultTimesForDose(it.dose_instruction);
        const itemRes = await client.query(
          `INSERT INTO prescription_items (
             prescription_id, medicine_id, generic_name, generic_name_upper, brand_name,
             form, strength, dose_amount, dose_instruction, frequency_code, times_suggested,
             meal_relation, meal_timing, duration_days, total_quantity,
             teleconsult_class, regulatory_category, instructions_en, patient_note_localized, sort_order
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, $14, $15, $16, $17, $18, $19, $20)
           RETURNING *`,
          [
            rx.id,
            it.medicine_id,
            it.generic_name_upper,
            it.generic_name_upper,
            it.brand_name,
            it.dosage_form,
            it.strength,
            it.dose_instruction,
            it.dose_instruction,
            it.dose_instruction,
            JSON.stringify(times),
            it.meal_timing,
            it.meal_timing,
            it.duration_days,
            it.total_quantity,
            it.teleconsult_class,
            it.regulatory_category,
            it.patient_note_localized,
            it.patient_note_localized,
            idx,
          ]
        );
        insertedItems.push(itemRes.rows[0]);
      }

      await recordAuditEvent(client, {
        actorUserId: req.v2User.user_id,
        actorRole: req.doctorProfile.role_code,
        action: 'RX_DRAFT_CREATED',
        targetType: 'PRESCRIPTION',
        targetId: rx.id,
        metadata: {
          hospitalId: req.doctorProfile.hospital_id,
          consultationMode: body.consultation_mode,
          itemCount: insertedItems.length,
        },
      });

      await client.query('COMMIT');
      return res.status(201).json({ prescription: rx, items: insertedItems });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

router.patch(
  '/:id',
  requireRxSigningAuthority(['FULL_RX', 'DENTAL_RX', 'DRAFT_ONLY']),
  validate(idParamSchema, 'params'),
  validate(draftPatchSchema),
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const existingRes = await client.query(
        'SELECT * FROM prescriptions WHERE id = $1 AND hospital_id = $2 FOR UPDATE',
        [req.params.id, req.doctorProfile.hospital_id]
      );
      if (existingRes.rowCount === 0) {
        throw new AppError(404, 'Prescription not found in your hospital', 'NOT_FOUND');
      }
      const existing = existingRes.rows[0];
      if (existing.status !== 'DRAFT' || existing.is_locked) {
        throw new AppError(
          409,
          'Signed or cancelled prescriptions cannot be modified. Clone as a repeat draft instead.',
          'RX_ALREADY_SIGNED'
        );
      }

      const nextMode = req.body.consultation_mode || existing.consultation_mode;
      let resolvedItems = null;
      if (Array.isArray(req.body.items)) {
        resolvedItems = [];
        for (const rawItem of req.body.items) {
          resolvedItems.push(await resolveAuthoritativeDrugItem(client, rawItem));
        }
      } else {
        const curItems = await client.query(
          'SELECT * FROM prescription_items WHERE prescription_id = $1 ORDER BY sort_order ASC',
          [existing.id]
        );
        resolvedItems = curItems.rows;
      }

      assertTeleconsultCompliance({
        consultationMode: nextMode,
        resolvedItems,
      });

      const nextAllowRepeats =
        req.body.allow_repeats !== undefined ? Boolean(req.body.allow_repeats) : existing.allow_repeats;
      const nextMaxRepeats = nextAllowRepeats
        ? req.body.max_repeats !== undefined
          ? Number(req.body.max_repeats)
          : existing.max_repeats
        : 0;

      const updRes = await client.query(
        `UPDATE prescriptions
            SET patient_name = COALESCE($1, patient_name),
                patient_age = COALESCE($2, patient_age),
                patient_sex = COALESCE($3, patient_sex),
                patient_address = COALESCE($4, patient_address),
                patient_phone = COALESCE($5, patient_phone),
                consultation_mode = $6,
                visit_mode = $7,
                diagnosis_summary = COALESCE($8, diagnosis_summary),
                diagnosis_notes = COALESCE($9, diagnosis_notes),
                clinical_notes = COALESCE($10, clinical_notes),
                allow_repeats = $11,
                max_repeats = $12,
                language = COALESCE($13, language),
                updated_at = NOW()
          WHERE id = $14
          RETURNING *`,
        [
          req.body.patient_name || null,
          req.body.patient_age ?? null,
          req.body.patient_sex || null,
          req.body.patient_address ?? null,
          req.body.patient_phone ?? null,
          nextMode,
          nextMode === 'TELECONSULT' ? 'TELECONSULT' : 'IN_PERSON_OPD',
          req.body.diagnosis_summary ?? null,
          req.body.diagnosis_summary ?? null,
          req.body.clinical_notes ?? null,
          nextAllowRepeats,
          nextMaxRepeats,
          req.body.language || null,
          existing.id,
        ]
      );

      let finalItems = resolvedItems;
      if (Array.isArray(req.body.items)) {
        await client.query('DELETE FROM prescription_items WHERE prescription_id = $1', [existing.id]);
        finalItems = [];
        for (let idx = 0; idx < resolvedItems.length; idx += 1) {
          const it = resolvedItems[idx];
          const raw = req.body.items[idx] || {};
          const times = Array.isArray(raw.times_suggested) && raw.times_suggested.length > 0
            ? raw.times_suggested
            : defaultTimesForDose(it.dose_instruction);
          const itemRes = await client.query(
            `INSERT INTO prescription_items (
               prescription_id, medicine_id, generic_name, generic_name_upper, brand_name,
               form, strength, dose_amount, dose_instruction, frequency_code, times_suggested,
               meal_relation, meal_timing, duration_days, total_quantity,
               teleconsult_class, regulatory_category, instructions_en, patient_note_localized, sort_order
             )
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, $14, $15, $16, $17, $18, $19, $20)
             RETURNING *`,
            [
              existing.id,
              it.medicine_id,
              it.generic_name_upper,
              it.generic_name_upper,
              it.brand_name,
              it.dosage_form,
              it.strength,
              it.dose_instruction,
              it.dose_instruction,
              it.dose_instruction,
              JSON.stringify(times),
              it.meal_timing,
              it.meal_timing,
              it.duration_days,
              it.total_quantity,
              it.teleconsult_class,
              it.regulatory_category,
              it.patient_note_localized,
              it.patient_note_localized,
              idx,
            ]
          );
          finalItems.push(itemRes.rows[0]);
        }
      }

      await client.query('COMMIT');
      return res.json({ prescription: updRes.rows[0], items: finalItems });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

// SIGN RX — strictly requires FULL_RX or DENTAL_RX (PA DRAFT_ONLY blocked 403 RX_AUTHORITY_FORBIDDEN)
router.post(
  '/:id/sign',
  requireRxSigningAuthority(['FULL_RX', 'DENTAL_RX']),
  validate(idParamSchema, 'params'),
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    let storedPdfKey = null;

    try {
      await client.query('BEGIN');

      const rxRes = await client.query(
        'SELECT * FROM prescriptions WHERE id = $1 AND hospital_id = $2 FOR UPDATE',
        [req.params.id, req.doctorProfile.hospital_id]
      );
      if (rxRes.rowCount === 0) {
        throw new AppError(404, 'Prescription not found in your hospital', 'NOT_FOUND');
      }
      const draft = rxRes.rows[0];
      if (draft.status !== 'DRAFT' || draft.is_locked) {
        throw new AppError(409, 'Prescription is already signed or locked.', 'RX_ALREADY_SIGNED');
      }

      const itemsRes = await client.query(
        'SELECT * FROM prescription_items WHERE prescription_id = $1 ORDER BY sort_order ASC',
        [draft.id]
      );
      const items = [];
      for (const row of itemsRes.rows) {
        // Re-verify authoritative DB schedule/teleconsult class before locking
        const reResolved = await resolveAuthoritativeDrugItem(client, {
          medicine_id: row.medicine_id,
          generic_name: row.generic_name_upper || row.generic_name,
          brand_name: row.brand_name,
          strength: row.strength,
          dosage_form: row.form,
          dose_instruction: row.dose_instruction || row.dose_amount,
          meal_timing: row.meal_timing || row.meal_relation,
          duration_days: row.duration_days,
          total_quantity: row.total_quantity,
          patient_note_localized: row.patient_note_localized,
        });
        items.push({ ...row, ...reResolved });
      }

      const hospRes = await client.query('SELECT * FROM hospitals WHERE id = $1 LIMIT 1', [
        req.doctorProfile.hospital_id,
      ]);
      const hospitalRow = hospRes.rows[0];

      assertTeleconsultCompliance({
        consultationMode: draft.consultation_mode,
        resolvedItems: items,
      });
      assertRule65_10Completeness({
        doctorProfile: req.doctorProfile,
        hospitalRow,
        prescription: draft,
        items,
      });

      const seqRes = await client.query("SELECT nextval('seq_mfr_rx_number')::bigint AS seq");
      const year = new Date().getUTCFullYear();
      const rxNumber = `MFR-RX-${year}-${String(seqRes.rows[0].seq).padStart(6, '0')}`;
      const signedAt = new Date();
      const validUntil = new Date(signedAt.getTime() + 30 * 24 * 60 * 60 * 1000);

      const enrichedRx = {
        ...draft,
        rx_number: rxNumber,
        signed_at: signedAt.toISOString(),
        valid_until: validUntil.toISOString(),
        doctor_id: req.doctorProfile.doctor_id,
        signed_by_user_id: req.v2User.user_id,
      };

      // Opaque QR token (zero PHI in QR payload; encrypted at rest in DB + SHA-256 indexed)
      const opaqueToken = crypto.randomBytes(24).toString('base64url');
      const tokenHash = sha256Hex(opaqueToken);
      const tokenPrefix = opaqueToken.slice(0, 10);
      const tokenEncrypted = encryptBuffer(Buffer.from(opaqueToken, 'utf8')).toString('base64');

      const { pdfBuffer, contentSha256, signatureHmac, qrAssets } = await generateSignedRxPdf({
        prescription: enrichedRx,
        items,
        doctorProfile: req.doctorProfile,
        hospitalRow,
        opaqueToken,
      });

      storedPdfKey = `rx_pdfs/${rxNumber}.pdf`;
      await getStorageAdapter().put({
        objectKey: storedPdfKey,
        buffer: pdfBuffer,
        mimeType: 'application/pdf',
        fileName: `${rxNumber}.pdf`,
        metadata: {
          category: 'signed_rx_pdf',
          rxNumber,
          hospitalId: req.doctorProfile.hospital_id,
        },
      });

      const lockedRes = await client.query(
        `UPDATE prescriptions
            SET rx_number = $1,
                doctor_id = $2,
                signed_by_user_id = $3,
                signed_at = $4,
                valid_until = $5,
                status = 'SIGNED',
                is_locked = TRUE,
                content_sha256 = $6,
                signature_hmac = $7,
                pdf_object_key = $8,
                share_token_hash = $9,
                share_token_expires_at = $5,
                source_file_object_key = $10,
                reviewed_and_confirmed = TRUE,
                updated_at = NOW()
          WHERE id = $11
          RETURNING *`,
        [
          rxNumber,
          req.doctorProfile.doctor_id,
          req.v2User.user_id,
          signedAt,
          validUntil,
          contentSha256,
          signatureHmac,
          storedPdfKey,
          tokenHash,
          tokenEncrypted,
          draft.id,
        ]
      );

      await client.query(
        `INSERT INTO prescription_qr_tokens (
           prescription_id, token_hash, token_prefix, expires_at
         )
         VALUES ($1, $2, $3, $4)`,
        [draft.id, tokenHash, tokenPrefix, validUntil]
      );

      await recordAuditEvent(client, {
        actorUserId: req.v2User.user_id,
        actorRole: req.doctorProfile.role_code,
        action: 'RX_SIGNED',
        targetType: 'PRESCRIPTION',
        targetId: draft.id,
        metadata: {
          rxNumber,
          hospitalId: req.doctorProfile.hospital_id,
          rxAuthority: req.doctorProfile.rx_authority,
          consultationMode: draft.consultation_mode,
          tokenPrefix,
        },
      });

      await client.query('COMMIT');

      const pdfDownload = getStorageAdapter().getSignedDownloadUrl({
        objectKey: storedPdfKey,
        actorUserId: req.v2User.user_id,
        actorRole: 'DOCTOR',
        fileName: `${rxNumber}.pdf`,
        mimeType: 'application/pdf',
      });

      return res.json({
        prescription: lockedRes.rows[0],
        items,
        qr: {
          token: opaqueToken,
          token_prefix: tokenPrefix,
          claim_url: qrAssets.claimUrl,
          qr_data_url: qrAssets.dataUrl,
          expires_at: validUntil.toISOString(),
        },
        pdf_download: pdfDownload,
      });
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if (storedPdfKey) {
        await getStorageAdapter().delete(storedPdfKey).catch(() => {});
      }
      throw err;
    } finally {
      client.release();
    }
  })
);

router.post(
  '/:id/repeat',
  requireRxSigningAuthority(['FULL_RX', 'DENTAL_RX', 'DRAFT_ONLY']),
  validate(idParamSchema, 'params'),
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const srcRes = await client.query(
        'SELECT * FROM prescriptions WHERE id = $1 AND hospital_id = $2 LIMIT 1',
        [req.params.id, req.doctorProfile.hospital_id]
      );
      if (srcRes.rowCount === 0) {
        throw new AppError(404, 'Source prescription not found', 'NOT_FOUND');
      }
      const src = srcRes.rows[0];
      const srcItems = await client.query(
        'SELECT * FROM prescription_items WHERE prescription_id = $1 ORDER BY sort_order ASC',
        [src.id]
      );

      // Always creates a fresh DRAFT (never auto-signs!)
      const cloneRes = await client.query(
        `INSERT INTO prescriptions (
           source, doctor_id, hospital_id, drafted_by_user_id,
           patient_profile_id, patient_user_id, patient_name, patient_age, patient_sex,
           patient_address, patient_phone,
           visit_mode, consultation_mode, diagnosis_summary, diagnosis_notes, clinical_notes,
           allow_repeats, max_repeats, language, status, is_locked
         )
         VALUES (
           'DOCTOR_PORTAL', $1, $2, $3,
           $4, $5, $6, $7, $8,
           $9, $10,
           'IN_PERSON_OPD', 'IN_PERSON', $11, $11, $12,
           FALSE, 0, $13, 'DRAFT', FALSE
         )
         RETURNING *`,
        [
          req.doctorProfile.doctor_id,
          req.doctorProfile.hospital_id,
          req.v2User.user_id,
          src.patient_profile_id,
          src.patient_user_id,
          src.patient_name,
          src.patient_age,
          src.patient_sex,
          src.patient_address,
          src.patient_phone,
          src.diagnosis_summary,
          src.clinical_notes,
          src.language || 'en',
        ]
      );
      const clone = cloneRes.rows[0];
      const clonedItems = [];
      for (let i = 0; i < srcItems.rows.length; i += 1) {
        const it = srcItems.rows[i];
        const insItem = await client.query(
          `INSERT INTO prescription_items (
             prescription_id, medicine_id, generic_name, generic_name_upper, brand_name,
             form, strength, dose_amount, dose_instruction, frequency_code, times_suggested,
             meal_relation, meal_timing, duration_days, total_quantity,
             teleconsult_class, regulatory_category, instructions_en, patient_note_localized, sort_order
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12, $13, $14, $15, $16, $17, $18, $19, $20)
           RETURNING *`,
          [
            clone.id,
            it.medicine_id,
            it.generic_name,
            it.generic_name_upper || it.generic_name.toUpperCase(),
            it.brand_name,
            it.form,
            it.strength,
            it.dose_amount,
            it.dose_instruction || it.dose_amount,
            it.frequency_code,
            JSON.stringify(it.times_suggested || ['08:00']),
            it.meal_relation,
            it.meal_timing || it.meal_relation,
            it.duration_days,
            it.total_quantity,
            it.teleconsult_class,
            it.regulatory_category,
            it.instructions_en,
            it.patient_note_localized,
            i,
          ]
        );
        clonedItems.push(insItem.rows[0]);
      }

      await client.query('COMMIT');
      return res.status(201).json({ prescription: clone, items: clonedItems });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

router.get(
  '/',
  requireRxSigningAuthority(['FULL_RX', 'DENTAL_RX', 'DRAFT_ONLY']),
  asyncHandler(async (req, res) => {
    const statusFilter = typeof req.query.status === 'string'
      ? req.query.status.trim().toUpperCase()
      : null;
    const params = [req.doctorProfile.hospital_id];
    let where = 'WHERE p.hospital_id = $1';
    if (statusFilter && ['DRAFT', 'SIGNED', 'CANCELLED', 'EXPIRED'].includes(statusFilter)) {
      params.push(statusFilter);
      where += ' AND p.status = $2';
    }

    const result = await pool.query(
      `SELECT p.*, d.full_name AS doctor_name, d.doctor_login_id
         FROM prescriptions p
         LEFT JOIN doctor_profiles d ON d.doctor_id = p.doctor_id
         ${where}
        ORDER BY p.created_at DESC
        LIMIT 100`,
      params
    );
    return res.json({ prescriptions: result.rows });
  })
);

router.get(
  '/:id',
  requireRxSigningAuthority(['FULL_RX', 'DENTAL_RX', 'DRAFT_ONLY']),
  validate(idParamSchema, 'params'),
  asyncHandler(async (req, res) => {
    const rxRes = await pool.query(
      `SELECT p.*, d.full_name AS doctor_name, d.qualification AS doctor_qualification,
              d.reg_number AS doctor_reg_number, d.doctor_login_id,
              h.name AS hospital_name, h.hospital_code
         FROM prescriptions p
         LEFT JOIN doctor_profiles d ON d.doctor_id = p.doctor_id
         LEFT JOIN hospitals h ON h.id = p.hospital_id
        WHERE p.id = $1 AND p.hospital_id = $2
        LIMIT 1`,
      [req.params.id, req.doctorProfile.hospital_id]
    );
    if (rxRes.rowCount === 0) {
      throw new AppError(404, 'Prescription not found', 'NOT_FOUND');
    }
    const rx = rxRes.rows[0];
    const itemsRes = await pool.query(
      'SELECT * FROM prescription_items WHERE prescription_id = $1 ORDER BY sort_order ASC',
      [rx.id]
    );

    const qrTokRes = await pool.query(
      `SELECT token_prefix, expires_at, claimed_at, revoked_at
         FROM prescription_qr_tokens
        WHERE prescription_id = $1
        ORDER BY created_at DESC
        LIMIT 1`,
      [rx.id]
    );

    let pdfDownload = null;
    if (rx.pdf_object_key) {
      pdfDownload = getStorageAdapter().getSignedDownloadUrl({
        objectKey: rx.pdf_object_key,
        actorUserId: req.v2User.user_id,
        actorRole: 'DOCTOR',
        fileName: `${rx.rx_number || rx.id}.pdf`,
        mimeType: 'application/pdf',
      });
    }

    let qrDataUrl = null;
    const qrRow = qrTokRes.rows[0] || null;
    if (rx.source_file_object_key && qrRow && !qrRow.revoked_at) {
      try {
        const plainToken = decryptBuffer(Buffer.from(rx.source_file_object_key, 'base64')).toString('utf8');
        const assets = await generateQrAssets(plainToken);
        qrDataUrl = assets.dataUrl;
      } catch (_) {
        qrDataUrl = null;
      }
    }

    return res.json({
      prescription: rx,
      items: itemsRes.rows,
      pdf_download: pdfDownload,
      qr: qrRow ? { ...qrRow, qr_data_url: qrDataUrl } : null,
    });
  })
);

router.post(
  '/:id/cancel',
  requireRxSigningAuthority(['FULL_RX', 'DENTAL_RX']),
  validate(idParamSchema, 'params'),
  validate(cancelRxSchema),
  asyncHandler(async (req, res) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const rxRes = await client.query(
        'SELECT * FROM prescriptions WHERE id = $1 AND hospital_id = $2 FOR UPDATE',
        [req.params.id, req.doctorProfile.hospital_id]
      );
      if (rxRes.rowCount === 0) {
        throw new AppError(404, 'Prescription not found', 'NOT_FOUND');
      }
      const rx = rxRes.rows[0];
      if (rx.status === 'CANCELLED') {
        throw new AppError(409, 'Prescription is already cancelled', 'ALREADY_CANCELLED');
      }

      const updRes = await client.query(
        `UPDATE prescriptions
            SET status = 'CANCELLED',
                cancellation_reason = $1,
                cancelled_by_user_id = $2,
                cancelled_at = NOW(),
                updated_at = NOW()
          WHERE id = $3
          RETURNING *`,
        [req.body.reason, req.v2User.user_id, rx.id]
      );

      await client.query(
        'UPDATE prescription_qr_tokens SET revoked_at = NOW() WHERE prescription_id = $1 AND revoked_at IS NULL',
        [rx.id]
      );

      await recordAuditEvent(client, {
        actorUserId: req.v2User.user_id,
        actorRole: req.doctorProfile.role_code,
        action: 'RX_CANCELLED',
        targetType: 'PRESCRIPTION',
        targetId: rx.id,
        metadata: { rxNumber: rx.rx_number, reason: req.body.reason },
      });

      await client.query('COMMIT');
      return res.json({ prescription: updRes.rows[0] });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  })
);

module.exports = router;
