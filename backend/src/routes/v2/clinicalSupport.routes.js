const express = require('express');
const { z } = require('zod');
const pool = require('../../db/pool');
const {
  requireDoctorAuth,
  requireVerifiedDoctor,
  requirePortalScopes,
} = require('../../middleware/v2Auth');
const { validate } = require('../../middleware/validate');
const { generateQrAssets } = require('../../services/rxPdf.service');
const { getStorageAdapter } = require('../../services/storage');
const { decryptBuffer } = require('../../utils/cryptoVault');
const { asyncHandler } = require('../../utils/asyncHandler');
const { AppError } = require('../../utils/errors');

const router = express.Router();
const idParamSchema = z.object({ id: z.string().uuid() });

router.use(
  requireDoctorAuth,
  requireVerifiedDoctor,
  requirePortalScopes(['NURSING_VIEW', 'FRONT_OFFICE', 'CLINICAL_RX', 'CLINICAL_DENTAL', 'CLINICAL_ASSIST'])
);

router.get(
  '/rx/handouts',
  asyncHandler(async (req, res) => {
    const result = await pool.query(
      `SELECT p.id, p.rx_number, p.patient_name, p.language, p.consultation_mode,
              p.signed_at, p.valid_until, d.full_name AS doctor_name, d.department
         FROM prescriptions p
         LEFT JOIN doctor_profiles d ON d.doctor_id = p.doctor_id
        WHERE p.hospital_id = $1
          AND p.status = 'SIGNED'
        ORDER BY p.signed_at DESC
        LIMIT 100`,
      [req.doctorProfile.hospital_id]
    );
    return res.json({ handouts: result.rows });
  })
);

router.get(
  '/rx/:id/handout',
  validate(idParamSchema, 'params'),
  asyncHandler(async (req, res) => {
    const rxRes = await pool.query(
      `SELECT p.*, d.full_name AS doctor_name, d.department, h.name AS hospital_name
         FROM prescriptions p
         LEFT JOIN doctor_profiles d ON d.doctor_id = p.doctor_id
         LEFT JOIN hospitals h ON h.id = p.hospital_id
        WHERE p.id = $1 AND p.hospital_id = $2 AND p.status = 'SIGNED'
        LIMIT 1`,
      [req.params.id, req.doctorProfile.hospital_id]
    );
    if (rxRes.rowCount === 0) {
      throw new AppError(404, 'Signed prescription handout not found', 'NOT_FOUND');
    }
    const rx = rxRes.rows[0];
    const itemsRes = await pool.query(
      'SELECT * FROM prescription_items WHERE prescription_id = $1 ORDER BY sort_order ASC',
      [rx.id]
    );

    const qrTokRes = await pool.query(
      `SELECT token_prefix, expires_at, revoked_at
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
      handout: {
        id: rx.id,
        rx_number: rx.rx_number,
        patient_name: rx.patient_name,
        language: rx.language,
        signed_at: rx.signed_at,
        valid_until: rx.valid_until,
        doctor_name: rx.doctor_name,
        hospital_name: rx.hospital_name,
      },
      items: itemsRes.rows,
      pdf_download: pdfDownload,
      qr: qrRow ? { ...qrRow, qr_data_url: qrDataUrl } : null,
    });
  })
);

module.exports = router;
