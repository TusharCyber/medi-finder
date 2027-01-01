const crypto = require('crypto');
const { z } = require('zod');
const { GoogleGenAI } = require('@google/genai');
const env = require('../config/env');
const { claimsSpecialtyQualification, getRoleSpec } = require('../config/hospitalRoles');
const { recordAuditEvent } = require('./auditLog.service');
const { getHospitalDirectoryAdapter } = require('./hospital/HospitalDirectoryAdapter');
const { getMedicalRegistryAdapter } = require('./registry/MedicalRegistryAdapter');
const { getOcrAdapter } = require('./ocr/OcrAdapter');
const { getStorageAdapter } = require('./storage');
const { validateUpload } = require('./storage/StorageAdapter');

const CONFIDENCE_APPROVAL_FLOOR = 85;
const RISK_APPROVAL_CEILING = 20;
const AI_CALL_TIMEOUT_MS = 15000;

const STAGE_ORDER = Object.freeze([
  'SCAN_DOCUMENTS',
  'COLLECT_RECORDS',
  'MERGE_DOSSIER',
  'CROSS_CHECK_AND_VERIFY',
  'FINAL_DECISION',
]);

const MANDATORY_CHECK_CODES = Object.freeze([
  'CERT_AUTHENTICITY',
  'HOSPITAL_ID_AUTHENTICITY',
  'DOC_CLARITY',
  'TAMPER_CHECK',
  'DUPLICATE_CHECK',
  'HOSPITAL_AUTH',
  'HOSPITAL_DB_MATCH',
  'EMPLOYMENT_ACTIVE',
  'ROLE_SUBTYPE_MATCH',
  'REGISTRY_MATCH',
  'QUALIFICATION_MATCH',
  'BLACKLIST_CLEAR',
  'MERGED_DOSSIER_CONSISTENCY',
]);

function createInitialStageProgress() {
  const progress = {};
  for (const stage of STAGE_ORDER) {
    progress[stage] = {
      status: 'PENDING',
      started_at: null,
      completed_at: null,
      detail: null,
    };
  }
  return progress;
}

const DECISION_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['decision', 'confidence_score', 'risk_score', 'summary_reason', 'checks'],
  properties: {
    decision: {
      type: 'string',
      enum: ['APPROVED', 'CANCELLED'],
    },
    confidence_score: {
      type: 'number',
      minimum: 0,
      maximum: 100,
    },
    risk_score: {
      type: 'number',
      minimum: 0,
      maximum: 100,
    },
    summary_reason: {
      type: 'string',
      minLength: 15,
      maxLength: 1000,
    },
    checks: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['code', 'status', 'detail'],
        properties: {
          code: { type: 'string' },
          status: { type: 'string', enum: ['PASS', 'FAIL', 'WARN'] },
          detail: { type: 'string' },
        },
      },
    },
  },
};

const DOC_SCAN_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['auth_status', 'clarity_score', 'tamper_indicators', 'extracted_fields'],
  properties: {
    auth_status: {
      type: 'string',
      enum: ['GENUINE', 'SUSPICIOUS', 'INVALID', 'UNREADABLE'],
    },
    clarity_score: {
      type: 'number',
      minimum: 0,
      maximum: 100,
    },
    tamper_indicators: {
      type: 'array',
      items: { type: 'string' },
    },
    extracted_fields: {
      type: 'object',
      additionalProperties: false,
      required: [
        'full_name',
        'reg_number',
        'state_council',
        'primary_qualification',
        'additional_qualifications',
        'hospital_name',
        'staff_employee_id',
      ],
      properties: {
        full_name: { type: ['string', 'null'] },
        reg_number: { type: ['string', 'null'] },
        state_council: { type: ['string', 'null'] },
        primary_qualification: { type: ['string', 'null'] },
        additional_qualifications: { type: 'array', items: { type: 'string' } },
        hospital_name: { type: ['string', 'null'] },
        staff_employee_id: { type: ['string', 'null'] },
      },
    },
  },
};

const aiCheckZodSchema = z.object({
  code: z.string().min(2).max(80),
  status: z.enum(['PASS', 'FAIL', 'WARN']),
  detail: z.string().min(2).max(500),
});

const aiDecisionZodSchema = z.object({
  decision: z.enum(['APPROVED', 'CANCELLED']),
  confidence_score: z.number().min(0).max(100),
  risk_score: z.number().min(0).max(100),
  summary_reason: z.string().trim().min(15).max(1000),
  checks: z.array(aiCheckZodSchema).min(1),
});

const docScanZodSchema = z.object({
  auth_status: z.enum(['GENUINE', 'SUSPICIOUS', 'INVALID', 'UNREADABLE']),
  clarity_score: z.number().min(0).max(100),
  tamper_indicators: z.array(z.string()),
  extracted_fields: z.object({
    full_name: z.string().nullable(),
    reg_number: z.string().nullable(),
    state_council: z.string().nullable(),
    primary_qualification: z.string().nullable(),
    additional_qualifications: z.array(z.string()),
    hospital_name: z.string().nullable(),
    staff_employee_id: z.string().nullable(),
  }),
});

const ADMINISTRATIVE_VERIFICATION_INSTRUCTION = [
  'You are an administrative hospital staff & medical credential verification agent for MediFind & Remind.',
  'Scope strictly to administrative verification of council registration certificates, specialty degrees, hospital IDs, hospital database records, and statutory council registries.',
  'NEVER provide clinical advice, diagnosis, or treatment recommendations.',
  'Fail closed: approve ONLY when all merged dossier fields match, documents are genuine and untampered, registry and hospital checks passed, confidence_score >= 85, and risk_score <= 20.',
  'Always return decision APPROVED or CANCELLED and a clear summary_reason (>= 15 characters) explaining why.',
].join(' ');

function sha256Hex(val) {
  return crypto.createHash('sha256').update(String(val)).digest('hex');
}

function normText(val) {
  return String(val || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ');
}

function stripDr(val) {
  return normText(val)
    .replace(/^(DR\.?|MR\.?|MS\.?|MRS\.?|PROF\.?)\s+/i, '')
    .trim();
}

function attachDocumentParts(parts, doc, label) {
  if (!doc || !Buffer.isBuffer(doc.buffer) || !doc.mimeType) return;
  parts.push({ type: 'text', text: `Attached document (${label}): ${doc.fileName || label}` });
  if (doc.mimeType === 'application/pdf') {
    parts.push({
      type: 'document',
      data: doc.buffer.toString('base64'),
      mime_type: 'application/pdf',
    });
  } else if (doc.mimeType === 'image/jpeg' || doc.mimeType === 'image/png') {
    parts.push({
      type: 'image',
      data: doc.buffer.toString('base64'),
      mime_type: doc.mimeType,
    });
  }
}

class DocumentAuthenticityScanner {
  async scan(/* { doc, ocrResult, roleLabel, fallbackMeta } */) {
    throw new Error('DocumentAuthenticityScanner.scan() not implemented');
  }
}

class GeminiDocumentAuthenticityScanner extends DocumentAuthenticityScanner {
  constructor({ client = null, apiKey = env.geminiApiKey, model = env.aiVerifierModel } = {}) {
    super();
    this.model = model || 'gemini-helium';
    this.client = client || (apiKey ? new GoogleGenAI({ apiKey }) : null);
  }

  async scan({ doc, ocrResult, roleLabel }) {
    if (!this.client) {
      throw new Error('Gemini API key missing for multimodal document authenticity scan');
    }
    const parts = [
      {
        type: 'text',
        text: [
          `Inspect this ${roleLabel} document visually and structurally for authenticity.`,
          'Check official seals/stamps, council letterhead layout, font consistency, edited text overlays, screenshot artifacts, blurriness, or truncation.',
          `Baseline OCR excerpt (charCount=${(ocrResult?.rawText || '').length}): ${(ocrResult?.rawText || '').slice(0, 1200)}`,
        ].join('\n\n'),
      },
    ];
    attachDocumentParts(parts, doc, roleLabel);

    const interaction = await this.client.interactions.create({
      model: this.model,
      store: false,
      system_instruction: ADMINISTRATIVE_VERIFICATION_INSTRUCTION,
      input: parts,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: DOC_SCAN_JSON_SCHEMA,
      },
    });
    const rawText = interaction && interaction.output_text ? String(interaction.output_text) : '';
    return docScanZodSchema.parse(JSON.parse(rawText));
  }
}

class DeterministicDocumentAuthenticityScanner extends DocumentAuthenticityScanner {
  async scan({ doc, ocrResult, fallbackMeta }) {
    const fileNameUpper = String(doc?.fileName || '').toUpperCase();
    const rawAscii = Buffer.isBuffer(doc?.buffer) ? doc.buffer.toString('utf8', 0, Math.min(doc.buffer.length, 4096)).toUpperCase() : '';
    const ocrUpper = String(ocrResult?.rawText || '').toUpperCase();
    const combinedText = `${fileNameUpper}\n${rawAscii}\n${ocrUpper}`;

    if (/TAMPERED|FORGED|PHOTOSHOP|SUSPICIOUS|EDITED/.test(combinedText)) {
      return {
        auth_status: 'SUSPICIOUS',
        clarity_score: 42,
        tamper_indicators: ['Suspected tampered text overlay or forged seal marker detected in document scan.'],
        extracted_fields: {
          full_name: fallbackMeta?.fullName || null,
          reg_number: fallbackMeta?.regNumber || null,
          state_council: fallbackMeta?.stateCouncil || null,
          primary_qualification: fallbackMeta?.primaryQualification || null,
          additional_qualifications: fallbackMeta?.additionalQualifications || [],
          hospital_name: fallbackMeta?.hospitalName || null,
          staff_employee_id: fallbackMeta?.staffEmployeeId || null,
        },
      };
    }

    if (/UNREADABLE|BLURRY|TRUNCATED|CORRUPT/.test(combinedText)) {
      return {
        auth_status: 'UNREADABLE',
        clarity_score: 18,
        tamper_indicators: ['Document scan clarity below threshold (blurry/unreadable).'],
        extracted_fields: {
          full_name: null,
          reg_number: null,
          state_council: null,
          primary_qualification: null,
          additional_qualifications: [],
          hospital_name: null,
          staff_employee_id: null,
        },
      };
    }

    if (/INVALID_CERT|FAKE_CERT/.test(combinedText)) {
      return {
        auth_status: 'INVALID',
        clarity_score: 30,
        tamper_indicators: ['Uploaded document is not a valid certificate/ID template.'],
        extracted_fields: {
          full_name: null,
          reg_number: null,
          state_council: null,
          primary_qualification: null,
          additional_qualifications: [],
          hospital_name: null,
          staff_employee_id: null,
        },
      };
    }

    return {
      auth_status: 'GENUINE',
      clarity_score: 96,
      tamper_indicators: [],
      extracted_fields: {
        full_name: fallbackMeta?.fullName || null,
        reg_number: fallbackMeta?.regNumber || null,
        state_council: fallbackMeta?.stateCouncil || null,
        primary_qualification: fallbackMeta?.primaryQualification || null,
        additional_qualifications: fallbackMeta?.additionalQualifications || [],
        hospital_name: fallbackMeta?.hospitalName || null,
        staff_employee_id: fallbackMeta?.staffEmployeeId || null,
      },
    };
  }
}

function getDocumentAuthenticityScanner() {
  if (env.nodeEnv === 'production' || env.aiVerifierProvider === 'gemini') {
    return new GeminiDocumentAuthenticityScanner();
  }
  return new DeterministicDocumentAuthenticityScanner();
}

function buildMultimodalVerificationInput({ mergedDossier, hardChecks, regCert, hospitalIdCard, specialtyCert }) {
  const parts = [
    {
      type: 'text',
      text: [
        'Stage 4: CROSS_CHECK_AND_VERIFY.',
        'Evaluate the complete merged 4-source dossier and attached documents.',
        'Merged Dossier JSON:',
        JSON.stringify(mergedDossier, null, 2),
        'Deterministic Hard Checks JSON:',
        JSON.stringify(hardChecks, null, 2),
      ].join('\n\n'),
    },
  ];

  attachDocumentParts(parts, regCert, 'Statutory Council Registration Certificate');
  attachDocumentParts(parts, hospitalIdCard, 'Hospital Staff ID Card');
  attachDocumentParts(parts, specialtyCert, 'Specialty Degree Certificate');
  return parts;
}

class AiDecisionProvider {
  async evaluate(/* inputPayload */) {
    throw new Error('AiDecisionProvider.evaluate() not implemented');
  }
}

class GeminiAiDecisionProvider extends AiDecisionProvider {
  constructor({ client = null, apiKey = env.geminiApiKey, model = env.aiVerifierModel } = {}) {
    super();
    this.model = model || 'gemini-helium';
    this.client = client || (apiKey ? new GoogleGenAI({ apiKey }) : null);
  }

  async evaluate({ mergedDossier, hardChecks, regCert, hospitalIdCard, specialtyCert }) {
    if (!this.client) {
      throw new Error('Gemini API key is not configured for live credential verification');
    }

    const input = buildMultimodalVerificationInput({
      mergedDossier,
      hardChecks,
      regCert,
      hospitalIdCard,
      specialtyCert,
    });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), AI_CALL_TIMEOUT_MS);

    try {
      const interaction = await Promise.race([
        this.client.interactions.create({
          model: this.model,
          store: false,
          system_instruction: ADMINISTRATIVE_VERIFICATION_INSTRUCTION,
          input,
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: DECISION_JSON_SCHEMA,
          },
        }),
        new Promise((_, reject) => {
          controller.signal.addEventListener('abort', () => {
            const err = new Error('AI verification request timed out');
            err.name = 'TimeoutError';
            reject(err);
          });
        }),
      ]);

      const rawText = interaction && interaction.output_text ? String(interaction.output_text) : '';
      const parsed = JSON.parse(rawText);
      const validated = aiDecisionZodSchema.parse(parsed);
      return {
        modelVersion: this.model,
        output: validated,
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

class DeterministicAiDecisionProvider extends AiDecisionProvider {
  constructor({ model = 'deterministic-v2' } = {}) {
    super();
    this.model = model;
  }

  async evaluate({ mergedDossier, hardChecks }) {
    const failed = (hardChecks || []).filter((c) => c.status === 'FAIL');
    const mergeOk = mergedDossier?.merge_integrity_status === 'ALL_MATCHED';

    if (failed.length === 0 && mergeOk) {
      return {
        modelVersion: this.model,
        output: aiDecisionZodSchema.parse({
          decision: 'APPROVED',
          confidence_score: 97,
          risk_score: 4,
          summary_reason: 'All 4 dossier sources (form, scanned documents, hospital staff directory, and statutory council registry) verified and matched cleanly.',
          checks: hardChecks,
        }),
      };
    }

    const reasonText =
      failed[0]?.detail ||
      (mergedDossier?.conflicts && mergedDossier.conflicts[0]) ||
      'Verification dossier conflicts or failed gates detected.';

    return {
      modelVersion: this.model,
      output: aiDecisionZodSchema.parse({
        decision: 'CANCELLED',
        confidence_score: 94,
        risk_score: 88,
        summary_reason: `Verification request cancelled automatically: ${reasonText}`.slice(0, 990),
        checks: hardChecks,
      }),
    };
  }
}

function getAiDecisionProvider() {
  if (env.nodeEnv === 'production' || env.aiVerifierProvider === 'gemini') {
    return new GeminiAiDecisionProvider();
  }
  return new DeterministicAiDecisionProvider();
}

/**
 * Unbypassable code-level fail-closed enforcement for Stage 4 & Stage 5.
 */
function enforceFailClosedPolicy({
  hardChecks = [],
  certificateAuthStatus = 'GENUINE',
  hospitalIdAuthStatus = 'GENUINE',
  hospitalDbStatus = 'MATCHED',
  registryStatus = 'MATCHED',
  registryRequired = true,
  mergeIntegrityStatus = 'ALL_MATCHED',
  aiResult = null,
  aiError = null,
  deadlineExceeded = false,
}) {
  if (deadlineExceeded) {
    return {
      decision: 'CANCELLED',
      decisionSource: 'TIMEOUT_FAIL_CLOSED',
      confidenceScore: 0,
      riskScore: 100,
      summaryReason:
        'Verification request cancelled (timeout fail-closed): job exceeded the 5-minute verification deadline and was escalated to Admin review.',
      checks: [
        ...hardChecks,
        {
          code: 'VERIFICATION_DEADLINE',
          status: 'FAIL',
          detail: '5-minute verification deadline exceeded.',
        },
      ],
      modelVersion: env.aiVerifierModel || 'timeout-guard',
    };
  }

  if (aiError) {
    return {
      decision: 'CANCELLED',
      decisionSource: 'AI_AGENT',
      confidenceScore: 0,
      riskScore: 100,
      summaryReason: `Verification cancelled fail-closed due to verification engine error or timeout (${aiError.message || 'unavailable'}). Escalated to Admin review queue.`,
      checks: [
        ...hardChecks,
        {
          code: 'AI_AGENT_EXECUTION',
          status: 'FAIL',
          detail: aiError.message || 'AI verification failed or timed out.',
        },
      ],
      modelVersion: env.aiVerifierModel || 'unknown',
    };
  }

  let parsedOutput;
  try {
    parsedOutput = aiDecisionZodSchema.parse(aiResult?.output);
  } catch (zodErr) {
    return {
      decision: 'CANCELLED',
      decisionSource: 'AI_AGENT',
      confidenceScore: 0,
      riskScore: 100,
      summaryReason:
        'Verification cancelled fail-closed because AI verifier returned invalid structured output. Escalated to Admin review queue.',
      checks: [
        ...hardChecks,
        {
          code: 'AI_SCHEMA_VALIDATION',
          status: 'FAIL',
          detail: zodErr.message || 'Invalid AI JSON structure.',
        },
      ],
      modelVersion: aiResult?.modelVersion || env.aiVerifierModel || 'unknown',
    };
  }

  const mergedChecks = [...hardChecks];
  const existingCodes = new Set(hardChecks.map((c) => c.code));
  for (const c of parsedOutput.checks) {
    if (!existingCodes.has(c.code)) {
      mergedChecks.push(c);
    }
  }

  const forceCancelReasons = [];
  const failedHard = hardChecks.filter((c) => c.status === 'FAIL');
  if (failedHard.length > 0) {
    forceCancelReasons.push(failedHard.map((f) => f.detail).join(' '));
  }
  if (
    registryRequired &&
    ['SUSPICIOUS', 'INVALID', 'UNREADABLE'].includes(certificateAuthStatus)
  ) {
    forceCancelReasons.push(`Certificate authenticity status is ${certificateAuthStatus}.`);
  }
  if (['SUSPICIOUS', 'INVALID', 'UNREADABLE'].includes(hospitalIdAuthStatus)) {
    forceCancelReasons.push(`Hospital ID authenticity status is ${hospitalIdAuthStatus}.`);
  }
  if (hospitalDbStatus !== 'MATCHED') {
    forceCancelReasons.push(`Hospital database status is ${hospitalDbStatus}.`);
  }
  if (registryRequired && registryStatus !== 'MATCHED') {
    forceCancelReasons.push(`Statutory council registry status is ${registryStatus} (must be MATCHED).`);
  }
  if (mergeIntegrityStatus !== 'ALL_MATCHED') {
    forceCancelReasons.push(`Merged dossier integrity is ${mergeIntegrityStatus}.`);
  }
  if (parsedOutput.confidence_score < CONFIDENCE_APPROVAL_FLOOR) {
    forceCancelReasons.push(
      `Confidence score ${parsedOutput.confidence_score} is below required ${CONFIDENCE_APPROVAL_FLOOR}.`
    );
  }
  if (parsedOutput.risk_score > RISK_APPROVAL_CEILING) {
    forceCancelReasons.push(
      `Risk score ${parsedOutput.risk_score} exceeds maximum allowed ${RISK_APPROVAL_CEILING}.`
    );
  }

  const finalDecision =
    parsedOutput.decision === 'APPROVED' && forceCancelReasons.length === 0
      ? 'APPROVED'
      : 'CANCELLED';

  let finalReason = parsedOutput.summary_reason;
  if (finalDecision === 'CANCELLED' && parsedOutput.decision === 'APPROVED') {
    finalReason = `Fail-closed policy overrode AI approval to CANCELLED: ${forceCancelReasons.join(' ')}`.slice(
      0,
      990
    );
  }

  return {
    decision: finalDecision,
    decisionSource: 'AI_AGENT',
    confidenceScore: Number(parsedOutput.confidence_score.toFixed(2)),
    riskScore: Number(parsedOutput.risk_score.toFixed(2)),
    summaryReason: finalReason,
    checks: mergedChecks,
    modelVersion: aiResult?.modelVersion || env.aiVerifierModel || 'unknown',
  };
}

/**
 * Atomically issues a division-prefixed sequential staff login ID (`<PREFIX><HOSPITAL_CODE>-<4-DIGIT-SEQ>`).
 */
async function issueHospitalStaffLoginId(client, hospitalId, loginIdPrefix = 'MFR-DOC-') {
  const hRes = await client.query(
    `SELECT id, hospital_code, next_doctor_seq, status
       FROM hospitals
      WHERE id = $1
      FOR UPDATE`,
    [hospitalId]
  );
  if (hRes.rowCount === 0) {
    throw new Error('Hospital not found when issuing division-prefixed login ID');
  }
  const hosp = hRes.rows[0];
  const seq = Number(hosp.next_doctor_seq || 1);
  await client.query(
    'UPDATE hospitals SET next_doctor_seq = next_doctor_seq + 1, updated_at = NOW() WHERE id = $1',
    [hospitalId]
  );
  const normalizedPrefix = loginIdPrefix.endsWith('-') ? loginIdPrefix : `${loginIdPrefix}-`;
  return `${normalizedPrefix}${hosp.hospital_code}-${String(seq).padStart(4, '0')}`;
}

async function issueHospitalDoctorLoginId(client, hospitalId) {
  return issueHospitalStaffLoginId(client, hospitalId, 'MFR-DOC-');
}

function buildMergedDossier({
  applicant,
  roleSpec,
  hospitalRow,
  certScan,
  hospIdScan,
  specialtyScan,
  certMeta,
  hospCardMeta,
  specMeta,
  hospitalLookup,
  registryRes,
  blacklistRes,
  duplicateCheck,
}) {
  const staff = hospitalLookup.staffRecord;
  const regRec = registryRes?.registryRecord || null;
  const certExtracted = certScan?.extracted_fields || {};
  const hospIdExtracted = hospIdScan?.extracted_fields || {};

  const formAddQuals = Array.isArray(applicant.additionalQualifications)
    ? applicant.additionalQualifications
    : [];
  const hospAddQuals = Array.isArray(staff?.additional_qualifications)
    ? staff.additional_qualifications
    : [];
  const regAddQuals = Array.isArray(regRec?.additionalQualifications)
    ? regRec.additionalQualifications
    : [];
  const scanAddQuals = Array.isArray(certExtracted.additional_qualifications)
    ? certExtracted.additional_qualifications
    : [];

  const conflicts = [];
  const fieldMatrix = [];

  // 1. full_name
  const formName = applicant.fullName || null;
  const scanName = certExtracted.full_name || hospIdExtracted.full_name || null;
  const dbName = staff?.full_name || null;
  const regName = roleSpec.registry_required ? regRec?.fullName || null : null;
  let nameMatch = 'MATCH';
  if (!dbName || (roleSpec.registry_required && !regName)) {
    nameMatch = 'MISSING';
  } else if (
    (scanName && stripDr(scanName) !== stripDr(formName)) ||
    stripDr(dbName) !== stripDr(formName) ||
    (roleSpec.registry_required && stripDr(regName) !== stripDr(formName))
  ) {
    nameMatch = 'CONFLICT';
    conflicts.push(`full_name conflict across sources (form="${formName}", hospital_db="${dbName}", registry="${regName || 'N/A'}")`);
  }
  fieldMatrix.push({
    field: 'full_name',
    form_value: formName,
    certificate_scan_value: scanName,
    hospital_db_value: dbName,
    council_registry_value: roleSpec.registry_required ? regName : 'NOT_APPLICABLE',
    match_status: nameMatch,
  });

  // 2. role_and_subtype
  const formRole = `${applicant.roleCode}/${applicant.clinicalSubtype}`;
  const dbRole = staff ? `${staff.role_code}/${staff.clinical_subtype}` : null;
  let roleMatch = 'MATCH';
  if (!dbRole) {
    roleMatch = 'MISSING';
  } else if (normText(formRole) !== normText(dbRole)) {
    roleMatch = 'CONFLICT';
    conflicts.push(`role_and_subtype conflict: form="${formRole}", hospital_db="${dbRole}"`);
  }
  fieldMatrix.push({
    field: 'role_and_subtype',
    form_value: formRole,
    certificate_scan_value: 'NOT_APPLICABLE',
    hospital_db_value: dbRole,
    council_registry_value: roleSpec.registry_required ? roleSpec.registry_type : 'NOT_APPLICABLE',
    match_status: roleMatch,
  });

  // 3. specialty_department
  const formDept = applicant.department || null;
  const dbDept = staff?.department || null;
  let deptMatch = 'MATCH';
  if (!dbDept) {
    deptMatch = 'MISSING';
  } else if (formDept && normText(formDept) !== normText(dbDept)) {
    deptMatch = 'CONFLICT';
    conflicts.push(`specialty_department conflict: form="${formDept}", hospital_db="${dbDept}"`);
  }
  fieldMatrix.push({
    field: 'specialty_department',
    form_value: formDept || dbDept,
    certificate_scan_value: 'NOT_APPLICABLE',
    hospital_db_value: dbDept,
    council_registry_value: 'NOT_APPLICABLE',
    match_status: deptMatch,
  });

  // 4. primary_qualification
  const formPrimQual = applicant.primaryQualification || applicant.qualification || null;
  const scanPrimQual = certExtracted.primary_qualification || null;
  const dbPrimQual = staff?.primary_qualification || null;
  const regPrimQual = roleSpec.registry_required ? regRec?.primaryQualification || null : null;
  let primQualMatch = 'MATCH';
  if (roleSpec.registry_required && !regPrimQual) {
    primQualMatch = 'MISSING';
  } else if (
    (dbPrimQual && formPrimQual && normText(dbPrimQual) !== normText(formPrimQual) && !normText(formPrimQual).includes(normText(dbPrimQual))) ||
    (roleSpec.registry_required && regPrimQual && !normText(formPrimQual || '').includes(normText(regPrimQual)))
  ) {
    primQualMatch = 'CONFLICT';
    conflicts.push(`primary_qualification conflict: form="${formPrimQual}", hospital_db="${dbPrimQual || 'N/A'}", registry="${regPrimQual || 'N/A'}"`);
  }
  fieldMatrix.push({
    field: 'primary_qualification',
    form_value: formPrimQual,
    certificate_scan_value: scanPrimQual,
    hospital_db_value: dbPrimQual,
    council_registry_value: roleSpec.registry_required ? regPrimQual : 'NOT_APPLICABLE',
    match_status: primQualMatch,
  });

  // 5. additional_qualifications (catches MBBS-only claiming DM Cardiology, etc.)
  const claimedSpecialty = claimsSpecialtyQualification({
    primaryQualification: applicant.primaryQualification,
    additionalQualifications: formAddQuals,
    qualification: applicant.qualification,
  });
  let addQualMatch = 'MATCH';
  if (roleSpec.registry_required && (formAddQuals.length > 0 || claimedSpecialty)) {
    const regAddUpper = regAddQuals.map(normText);
    const hasRegMissing =
      !regRec ||
      formAddQuals.some((aq) => {
        const na = normText(aq);
        return !regAddUpper.some((ra) => ra === na || ra.includes(na) || na.includes(ra));
      }) ||
      (registryRes?.status === 'MISMATCH' &&
        (registryRes.mismatchReasons || []).some((r) => /specialty|additional qualification/i.test(r)));

    if (hasRegMissing) {
      addQualMatch = 'CONFLICT';
      conflicts.push(
        `additional_qualifications conflict: claimed=${JSON.stringify(formAddQuals.length ? formAddQuals : [applicant.qualification])}, council_registry=${JSON.stringify(regAddQuals)}`
      );
    } else if (claimedSpecialty && !specMeta && specialtyScan?.auth_status !== 'GENUINE') {
      addQualMatch = 'MISSING';
      conflicts.push('Specialty degree certificate is required for claimed postgraduate/specialist qualifications.');
    }
  } else if (!roleSpec.registry_required && formAddQuals.length === 0) {
    addQualMatch = 'NOT_APPLICABLE';
  }
  fieldMatrix.push({
    field: 'additional_qualifications',
    form_value: formAddQuals,
    certificate_scan_value: scanAddQuals,
    hospital_db_value: hospAddQuals,
    council_registry_value: roleSpec.registry_required ? regAddQuals : 'NOT_APPLICABLE',
    match_status: addQualMatch,
  });

  // 6. council_reg_number
  const formRegNo = applicant.regNumber || null;
  const dbRegNo = staff?.council_reg_number || null;
  const regRegNo = roleSpec.registry_required ? regRec?.regNumber || null : null;
  let regNoMatch = roleSpec.registry_required ? 'MATCH' : 'NOT_APPLICABLE';
  if (roleSpec.registry_required) {
    if (!regRegNo) {
      regNoMatch = 'MISSING';
    } else if (
      normText(formRegNo).replace(/[^A-Z0-9]/g, '') !== normText(regRegNo).replace(/[^A-Z0-9]/g, '') ||
      (dbRegNo && normText(dbRegNo).replace(/[^A-Z0-9]/g, '') !== normText(formRegNo).replace(/[^A-Z0-9]/g, ''))
    ) {
      regNoMatch = 'CONFLICT';
      conflicts.push(`council_reg_number conflict: form="${formRegNo}", hospital_db="${dbRegNo || 'N/A'}", registry="${regRegNo}"`);
    }
  }
  fieldMatrix.push({
    field: 'council_reg_number',
    form_value: formRegNo,
    certificate_scan_value: certExtracted.reg_number || null,
    hospital_db_value: dbRegNo,
    council_registry_value: roleSpec.registry_required ? regRegNo : 'NOT_APPLICABLE',
    match_status: regNoMatch,
  });

  // 7. state_council
  const formCouncil = applicant.stateCouncil || null;
  const dbCouncil = staff?.state_council || null;
  const regCouncil = roleSpec.registry_required ? regRec?.stateCouncil || null : null;
  let councilMatch = roleSpec.registry_required ? 'MATCH' : 'NOT_APPLICABLE';
  if (roleSpec.registry_required) {
    if (!regCouncil) {
      councilMatch = 'MISSING';
    } else if (
      normText(formCouncil) !== normText(regCouncil) ||
      (dbCouncil && normText(dbCouncil) !== normText(formCouncil))
    ) {
      councilMatch = 'CONFLICT';
      conflicts.push(`state_council conflict: form="${formCouncil}", registry="${regCouncil}"`);
    }
  }
  fieldMatrix.push({
    field: 'state_council',
    form_value: formCouncil,
    certificate_scan_value: certExtracted.state_council || null,
    hospital_db_value: dbCouncil,
    council_registry_value: roleSpec.registry_required ? regCouncil : 'NOT_APPLICABLE',
    match_status: councilMatch,
  });

  // 8. hospital_code_and_name
  const formHospVal = hospitalRow ? `${hospitalRow.hospital_code} (${hospitalRow.name})` : null;
  const dbHospVal = staff && hospitalRow ? `${hospitalRow.hospital_code} (${hospitalRow.name})` : null;
  let hospMatch = 'MATCH';
  if (!hospitalRow || hospitalRow.status !== 'ACTIVE' || !staff) {
    hospMatch = !hospitalRow ? 'MISSING' : 'CONFLICT';
    conflicts.push('hospital_code_and_name missing or staff not verified in hospital directory');
  }
  fieldMatrix.push({
    field: 'hospital_code_and_name',
    form_value: formHospVal,
    certificate_scan_value: hospIdExtracted.hospital_name || null,
    hospital_db_value: dbHospVal,
    council_registry_value: 'NOT_APPLICABLE',
    match_status: hospMatch,
  });

  // 9. staff_employee_id
  const formEmp = applicant.staffEmployeeId || null;
  const dbEmp = staff?.staff_employee_id || null;
  let empMatch = 'MATCH';
  if (!dbEmp) {
    empMatch = 'MISSING';
    conflicts.push(`staff_employee_id "${formEmp || ''}" not found in hospital_staff_directory`);
  } else if (normText(formEmp) !== normText(dbEmp)) {
    empMatch = 'CONFLICT';
    conflicts.push(`staff_employee_id conflict: form="${formEmp}", hospital_db="${dbEmp}"`);
  }
  fieldMatrix.push({
    field: 'staff_employee_id',
    form_value: formEmp,
    certificate_scan_value: hospIdExtracted.staff_employee_id || null,
    hospital_db_value: dbEmp,
    council_registry_value: 'NOT_APPLICABLE',
    match_status: empMatch,
  });

  // Include hospital DB / registry / duplicate flags in conflicts list if not already listed
  if (hospitalLookup.hospitalDbStatus !== 'MATCHED') {
    for (const reason of hospitalLookup.mismatchReasons || []) {
      if (!conflicts.includes(reason)) conflicts.push(reason);
    }
  }
  if (roleSpec.registry_required && registryRes?.status !== 'MATCHED') {
    for (const reason of registryRes?.mismatchReasons || []) {
      if (!conflicts.includes(reason)) conflicts.push(reason);
    }
  }
  if (duplicateCheck.employee_claimed || duplicateCheck.reg_number_claimed || duplicateCheck.doc_hash_reused) {
    conflicts.push('Duplicate identity or document hash detected across accounts.');
  }

  let mergeIntegrityStatus = 'ALL_MATCHED';
  if (
    conflicts.length > 0 ||
    fieldMatrix.some((f) => f.match_status === 'CONFLICT') ||
    duplicateCheck.employee_claimed ||
    duplicateCheck.reg_number_claimed ||
    duplicateCheck.doc_hash_reused
  ) {
    mergeIntegrityStatus = 'CONFLICTS_FOUND';
  } else if (fieldMatrix.some((f) => f.match_status === 'MISSING')) {
    mergeIntegrityStatus = 'MISSING_DATA';
  }

  const minClarity = Math.min(
    certScan ? certScan.clarity_score : 100,
    hospIdScan ? hospIdScan.clarity_score : 100,
    specialtyScan ? specialtyScan.clarity_score : 100
  );

  const allTamper = [
    ...(certScan?.tamper_indicators || []),
    ...(hospIdScan?.tamper_indicators || []),
    ...(specialtyScan?.tamper_indicators || []),
  ];

  return {
    schema_version: '1.0',
    generated_at: new Date().toISOString(),
    document_hashes: {
      certificate_sha256: certMeta ? certMeta.sha256 : null,
      hospital_id_sha256: hospCardMeta ? hospCardMeta.sha256 : null,
      specialty_cert_sha256: specMeta ? specMeta.sha256 : null,
    },
    certificate_scan_summary: {
      auth_status: roleSpec.registry_required
        ? certScan?.auth_status || 'UNREADABLE'
        : certScan?.auth_status || 'NOT_REQUIRED',
      hospital_id_auth_status: hospIdScan?.auth_status || 'UNREADABLE',
      specialty_cert_auth_status: specialtyScan ? specialtyScan.auth_status : 'NOT_REQUIRED',
      clarity_score: minClarity,
      tamper_indicators: allTamper,
    },
    blacklist_status: blacklistRes?.status || 'CLEAR',
    duplicate_check: duplicateCheck,
    field_matrix: fieldMatrix,
    conflicts,
    merge_integrity_status: mergeIntegrityStatus,
  };
}

/**
 * Notification stub invoked on verification completion/cancellation (no external network in test).
 */
async function notifyVerificationOutcome({ userId, decision, summaryReason }) {
  return {
    queued: true,
    userId,
    decision,
    previewLength: String(summaryReason || '').length,
  };
}

async function persistStageProgress(pool, jobId, currentStage, stageProgress) {
  await pool.query(
    `UPDATE ai_verification_jobs
        SET current_stage = $1,
            stage_progress_json = $2::jsonb
      WHERE id = $3`,
    [currentStage, JSON.stringify(stageProgress), jobId]
  );
}

/**
 * Executes the 5-stage async AI verification pipeline for a claimed `ai_verification_jobs` row.
 */
async function executeFiveStagePipeline({
  pool,
  job,
  registryAdapter = getMedicalRegistryAdapter(),
  ocrAdapter = getOcrAdapter(),
  aiProvider = getAiDecisionProvider(),
  documentScanner = getDocumentAuthenticityScanner(),
  hospitalDirectoryAdapter = null,
  onStageTransition = null,
}) {
  const startedMs = Date.now();
  const stageProgress =
    job.stage_progress_json && Object.keys(job.stage_progress_json).length === STAGE_ORDER.length
      ? JSON.parse(JSON.stringify(job.stage_progress_json))
      : createInitialStageProgress();

  const enterStage = async (stage, detail = null) => {
    stageProgress[stage] = {
      status: 'RUNNING',
      started_at: new Date().toISOString(),
      completed_at: null,
      detail,
    };
    await persistStageProgress(pool, job.id, stage, stageProgress);
    if (typeof onStageTransition === 'function') {
      await onStageTransition(stage, stageProgress[stage]);
    }
  };

  const completeStage = async (stage, status = 'DONE', detail = null) => {
    stageProgress[stage] = {
      ...stageProgress[stage],
      status,
      completed_at: new Date().toISOString(),
      detail,
    };
    await persistStageProgress(pool, job.id, stage, stageProgress);
  };

  // Load doctor_profile + hospital
  const profRes = await pool.query(
    `SELECT d.*, u.email AS account_email, u.phone AS account_phone,
            h.id AS h_id, h.hospital_code, h.name AS hospital_name, h.status AS hospital_status,
            h.directory_source, h.address AS hospital_address
       FROM doctor_profiles d
       JOIN users u ON u.user_id = d.user_id
       LEFT JOIN hospitals h ON h.id = d.hospital_id
      WHERE d.doctor_id = $1
      LIMIT 1`,
    [job.doctor_profile_id]
  );
  if (profRes.rowCount === 0) {
    throw new Error(`Doctor profile ${job.doctor_profile_id} missing for job ${job.id}`);
  }
  const profile = profRes.rows[0];
  const hospitalRow = profile.h_id
    ? {
        id: profile.h_id,
        hospital_code: profile.hospital_code,
        name: profile.hospital_name,
        status: profile.hospital_status,
        directory_source: profile.directory_source,
        address: profile.hospital_address,
      }
    : null;

  const roleSpec = getRoleSpec(profile.role_code || 'DOCTOR', profile.clinical_subtype || 'PHYSICIAN');
  const additionalQuals = Array.isArray(profile.additional_qualifications)
    ? profile.additional_qualifications
    : [];
  const applicant = {
    fullName: profile.full_name,
    roleCode: roleSpec.role_code,
    clinicalSubtype: roleSpec.clinical_subtype,
    department: profile.department,
    designationTitle: profile.designation_title,
    primaryQualification: profile.primary_qualification || profile.qualification,
    additionalQualifications: additionalQuals,
    qualification: profile.qualification,
    regNumber: profile.reg_number,
    stateCouncil: profile.state_council,
    staffEmployeeId: profile.hospital_staff_id_ref,
  };

  // =========================================================================
  // STAGE 1: SCAN_DOCUMENTS (In-memory decrypt + magic/hash + OCR + scan)
  // =========================================================================
  await enterStage('SCAN_DOCUMENTS', 'Decrypting uploaded credentials in memory');
  const storage = getStorageAdapter();
  const hardChecks = [];

  const loadDocFromStorage = async (objectKey, fallbackName) => {
    if (!objectKey) return null;
    const buffer = await storage.getBuffer(objectKey);
    const meta = (await storage.getMetadata(objectKey)) || {};
    return {
      buffer,
      mimeType: meta.mimeType || null,
      fileName: meta.fileName || fallbackName,
    };
  };

  const regCertDoc = await loadDocFromStorage(profile.reg_cert_object_key, 'reg_certificate');
  const hospIdDoc = await loadDocFromStorage(profile.hospital_id_card_object_key, 'hospital_id_card');
  const specialtyCertDoc = await loadDocFromStorage(profile.specialty_cert_object_key, 'specialty_cert');

  let certMeta = null;
  let hospCardMeta = null;
  let specMeta = null;
  let certScan = null;
  let hospIdScan = null;
  let specialtyScan = null;
  let docHashReused = false;

  const validateAndCheckReuse = async (doc, colName, label) => {
    const meta = validateUpload({
      buffer: doc.buffer,
      declaredMime: doc.mimeType,
      purpose: 'doctor_certificate',
    });
    const dupFile = await pool.query(
      `SELECT doctor_id FROM doctor_profiles WHERE ${colName} = $1 AND user_id <> $2 LIMIT 1`,
      [meta.sha256, profile.user_id]
    );
    if (dupFile.rowCount > 0) {
      docHashReused = true;
    }
    return { meta, reused: dupFile.rowCount > 0, label };
  };

  // Council registration certificate (mandatory when role requires registry)
  if (roleSpec.registry_required) {
    if (!regCertDoc) {
      certScan = { auth_status: 'UNREADABLE', clarity_score: 0, tamper_indicators: ['Missing mandatory registration certificate'], extracted_fields: {} };
    } else {
      const v = await validateAndCheckReuse(regCertDoc, 'reg_cert_sha256', 'Registration Certificate');
      certMeta = v.meta;
      const ocrRes = await ocrAdapter.extractText({ buffer: regCertDoc.buffer, mimeType: certMeta.mimeType });
      certScan = await documentScanner.scan({
        doc: { ...regCertDoc, mimeType: certMeta.mimeType },
        ocrResult: ocrRes,
        roleLabel: `${roleSpec.registry_type} Registration Certificate`,
        fallbackMeta: {
          fullName: applicant.fullName,
          regNumber: applicant.regNumber,
          stateCouncil: applicant.stateCouncil,
          primaryQualification: applicant.primaryQualification,
          additionalQualifications: applicant.additionalQualifications,
        },
      });
    }
  } else if (regCertDoc) {
    const v = await validateAndCheckReuse(regCertDoc, 'reg_cert_sha256', 'Optional Certificate');
    certMeta = v.meta;
    const ocrRes = await ocrAdapter.extractText({ buffer: regCertDoc.buffer, mimeType: certMeta.mimeType });
    certScan = await documentScanner.scan({
      doc: { ...regCertDoc, mimeType: certMeta.mimeType },
      ocrResult: ocrRes,
      roleLabel: 'Optional Qualification Certificate',
      fallbackMeta: { fullName: applicant.fullName },
    });
  } else {
    certScan = { auth_status: 'NOT_REQUIRED', clarity_score: 100, tamper_indicators: [], extracted_fields: {} };
  }

  // Hospital ID Card (mandatory for ALL 4 roles)
  if (!hospIdDoc) {
    hospIdScan = { auth_status: 'UNREADABLE', clarity_score: 0, tamper_indicators: ['Missing mandatory Hospital ID Card'], extracted_fields: {} };
  } else {
    const v = await validateAndCheckReuse(hospIdDoc, 'hospital_id_card_sha256', 'Hospital ID Card');
    hospCardMeta = v.meta;
    const ocrRes = await ocrAdapter.extractText({ buffer: hospIdDoc.buffer, mimeType: hospCardMeta.mimeType });
    hospIdScan = await documentScanner.scan({
      doc: { ...hospIdDoc, mimeType: hospCardMeta.mimeType },
      ocrResult: ocrRes,
      roleLabel: 'Hospital Staff ID Card',
      fallbackMeta: {
        fullName: applicant.fullName,
        hospitalName: hospitalRow ? hospitalRow.name : null,
        staffEmployeeId: applicant.staffEmployeeId,
      },
    });
  }

  // Specialty Degree Certificate (mandatory when claiming MD/MS/DM/MCh/DNB/MDS or additional qualifications)
  const needsSpecialtyCert =
    roleSpec.registry_required &&
    claimsSpecialtyQualification({
      primaryQualification: applicant.primaryQualification,
      additionalQualifications: applicant.additionalQualifications,
      qualification: applicant.qualification,
    });
  if (specialtyCertDoc) {
    const v = await validateAndCheckReuse(specialtyCertDoc, 'specialty_cert_sha256', 'Specialty Degree Certificate');
    specMeta = v.meta;
    const ocrRes = await ocrAdapter.extractText({ buffer: specialtyCertDoc.buffer, mimeType: specMeta.mimeType });
    specialtyScan = await documentScanner.scan({
      doc: { ...specialtyCertDoc, mimeType: specMeta.mimeType },
      ocrResult: ocrRes,
      roleLabel: 'Specialty Degree Certificate',
      fallbackMeta: {
        fullName: applicant.fullName,
        additionalQualifications: applicant.additionalQualifications,
      },
    });
  }

  const certificateAuthStatus = roleSpec.registry_required
    ? certScan.auth_status
    : certScan?.auth_status || 'NOT_REQUIRED';
  const hospitalIdAuthStatus = hospIdScan.auth_status;

  hardChecks.push({
    code: 'CERT_AUTHENTICITY',
    status: !roleSpec.registry_required || certificateAuthStatus === 'GENUINE' ? 'PASS' : 'FAIL',
    detail: roleSpec.registry_required
      ? `Council certificate scan status: ${certificateAuthStatus}.`
      : 'Council certificate not required for this clinical support/admin subtype.',
  });
  hardChecks.push({
    code: 'HOSPITAL_ID_AUTHENTICITY',
    status: hospitalIdAuthStatus === 'GENUINE' ? 'PASS' : 'FAIL',
    detail: `Hospital staff ID card scan status: ${hospitalIdAuthStatus}.`,
  });

  const minClarity = Math.min(
    roleSpec.registry_required ? certScan.clarity_score : 100,
    hospIdScan.clarity_score,
    specialtyScan ? specialtyScan.clarity_score : 100
  );
  hardChecks.push({
    code: 'DOC_CLARITY',
    status: minClarity >= 60 ? 'PASS' : 'FAIL',
    detail: `Document clarity score: ${minClarity}/100.`,
  });

  const allTamperSignals = [
    ...(certScan?.tamper_indicators || []),
    ...(hospIdScan?.tamper_indicators || []),
    ...(specialtyScan?.tamper_indicators || []),
  ];
  hardChecks.push({
    code: 'TAMPER_CHECK',
    status: allTamperSignals.length === 0 ? 'PASS' : 'FAIL',
    detail:
      allTamperSignals.length === 0
        ? 'No document tampering or blur anomalies detected.'
        : allTamperSignals.join(' '),
  });

  await completeStage(
    'SCAN_DOCUMENTS',
    'DONE',
    `cert=${certificateAuthStatus}, hospitalId=${hospitalIdAuthStatus}`
  );

  // =========================================================================
  // STAGE 2: COLLECT_RECORDS (Hospital DB + Statutory Council Registry)
  // =========================================================================
  await enterStage('COLLECT_RECORDS', 'Querying Hospital Staff Directory & Statutory Council Registry');

  const dirAdapter = hospitalDirectoryAdapter || getHospitalDirectoryAdapter(hospitalRow);
  const hospitalLookup = await dirAdapter.lookupStaff({
    client: pool,
    hospitalRow,
    staffEmployeeId: applicant.staffEmployeeId,
    applicant,
    userId: profile.user_id,
  });

  // Duplicate approved registration check
  let regNumberClaimed = false;
  if (roleSpec.registry_required && applicant.regNumber && applicant.stateCouncil) {
    const normReg = applicant.regNumber.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const dupRegRes = await pool.query(
      `SELECT doctor_id FROM doctor_profiles
        WHERE verification_status = 'APPROVED'
          AND doctor_id <> $1
          AND UPPER(REGEXP_REPLACE(reg_number, '[^A-Za-z0-9]', '', 'g')) = $2
          AND UPPER(TRIM(state_council)) = UPPER(TRIM($3))
        LIMIT 1`,
      [profile.doctor_id, normReg, applicant.stateCouncil]
    );
    regNumberClaimed = dupRegRes.rowCount > 0;
  }

  const duplicateCheck = {
    employee_claimed: Boolean(hospitalLookup.employeeClaimed),
    reg_number_claimed: regNumberClaimed,
    doc_hash_reused: docHashReused,
  };

  hardChecks.push({
    code: 'DUPLICATE_CHECK',
    status:
      !duplicateCheck.employee_claimed &&
      !duplicateCheck.reg_number_claimed &&
      !duplicateCheck.doc_hash_reused
        ? 'PASS'
        : 'FAIL',
    detail:
      !duplicateCheck.employee_claimed &&
      !duplicateCheck.reg_number_claimed &&
      !duplicateCheck.doc_hash_reused
        ? 'No duplicate employee claim, registration claim, or cross-user document hash reuse.'
        : 'Duplicate registration number, employee claim, or uploaded document hash detected.',
  });

  const hospitalAuthOk =
    Boolean(hospitalRow && hospitalRow.status === 'ACTIVE') &&
    Boolean(profile.invite_code_verified);
  hardChecks.push({
    code: 'HOSPITAL_AUTH',
    status: hospitalAuthOk ? 'PASS' : 'FAIL',
    detail: hospitalAuthOk
      ? `Active hospital ${hospitalRow.hospital_code} and invite code verified.`
      : 'Hospital is inactive/missing or hospital invite code was invalid.',
  });

  hardChecks.push({
    code: 'HOSPITAL_DB_MATCH',
    status: hospitalLookup.hospitalDbStatus === 'MATCHED' ? 'PASS' : 'FAIL',
    detail:
      hospitalLookup.hospitalDbStatus === 'MATCHED'
        ? `Matched staff employee ${applicant.staffEmployeeId} in hospital directory.`
        : (hospitalLookup.mismatchReasons || [hospitalLookup.hospitalDbStatus]).join(' '),
  });

  hardChecks.push({
    code: 'EMPLOYMENT_ACTIVE',
    status:
      hospitalLookup.hospitalDbStatus !== 'INACTIVE_EMPLOYMENT' &&
      hospitalLookup.staffRecord?.employment_status === 'ACTIVE'
        ? 'PASS'
        : 'FAIL',
    detail:
      hospitalLookup.staffRecord?.employment_status === 'ACTIVE'
        ? 'Hospital employment status is ACTIVE.'
        : `Hospital employment status is ${hospitalLookup.staffRecord?.employment_status || 'UNVERIFIED'}.`,
  });

  hardChecks.push({
    code: 'ROLE_SUBTYPE_MATCH',
    status: hospitalLookup.hospitalDbStatus !== 'ROLE_MISMATCH' && hospitalLookup.staffRecord
      ? 'PASS'
      : 'FAIL',
    detail:
      hospitalLookup.hospitalDbStatus !== 'ROLE_MISMATCH' && hospitalLookup.staffRecord
        ? `Verified hospital role ${roleSpec.role_code}/${roleSpec.clinical_subtype}.`
        : 'Requested role/subtype does not match authoritative hospital directory.',
  });

  let registryRes = { status: 'NOT_REQUIRED', registryRecord: null, mismatchReasons: [] };
  let blacklistRes = { status: 'CLEAR', reason: null };

  if (roleSpec.registry_required) {
    try {
      [registryRes, blacklistRes] = await Promise.all([
        registryAdapter.verifyRegistration({
          regNumber: applicant.regNumber,
          stateCouncil: applicant.stateCouncil,
          fullName: applicant.fullName,
          qualification: applicant.qualification,
          primaryQualification: applicant.primaryQualification,
          additionalQualifications: applicant.additionalQualifications,
          registryType: roleSpec.registry_type,
        }),
        registryAdapter.checkBlacklist({
          regNumber: applicant.regNumber,
          stateCouncil: applicant.stateCouncil,
          fullName: applicant.fullName,
        }),
      ]);
    } catch (regErr) {
      registryRes = {
        status: 'UNAVAILABLE',
        registryRecord: null,
        mismatchReasons: [regErr.message || 'Statutory council registry unreachable'],
      };
      blacklistRes = { status: 'UNAVAILABLE', reason: 'Blacklist check unreachable' };
    }
  }

  const effectiveRegistryStatus = !roleSpec.registry_required
    ? 'NOT_REQUIRED'
    : blacklistRes.status === 'BLACKLISTED'
      ? 'BLACKLISTED'
      : registryRes.status;

  hardChecks.push({
    code: 'REGISTRY_MATCH',
    status: !roleSpec.registry_required || effectiveRegistryStatus === 'MATCHED' ? 'PASS' : 'FAIL',
    detail: !roleSpec.registry_required
      ? `Statutory council registry not required for ${roleSpec.clinical_subtype}.`
      : effectiveRegistryStatus === 'MATCHED'
        ? `Matched ${roleSpec.registry_type} registration ${applicant.regNumber}.`
        : (registryRes.mismatchReasons || [blacklistRes.reason || effectiveRegistryStatus]).join(' '),
  });

  const qualMismatch =
    roleSpec.registry_required &&
    effectiveRegistryStatus === 'MISMATCH' &&
    (registryRes.mismatchReasons || []).some((r) => /qualification/i.test(r));
  hardChecks.push({
    code: 'QUALIFICATION_MATCH',
    status:
      !roleSpec.registry_required || (!qualMismatch && effectiveRegistryStatus === 'MATCHED' && (!needsSpecialtyCert || Boolean(specMeta)))
        ? 'PASS'
        : 'FAIL',
    detail:
      !roleSpec.registry_required
        ? 'Qualification registry cross-check not required for subtype.'
        : needsSpecialtyCert && !specMeta
          ? 'Specialty degree certificate missing for claimed specialist qualification.'
          : qualMismatch
            ? (registryRes.mismatchReasons || []).join(' ')
            : 'Primary and additional/specialty qualifications verified.',
  });

  hardChecks.push({
    code: 'BLACKLIST_CLEAR',
    status: blacklistRes.status === 'CLEAR' ? 'PASS' : 'FAIL',
    detail:
      blacklistRes.status === 'CLEAR'
        ? 'No disciplinary or council blacklist hits.'
        : blacklistRes.reason || 'Disciplinary/blacklist check failed.',
  });

  await completeStage(
    'COLLECT_RECORDS',
    'DONE',
    `hospitalDb=${hospitalLookup.hospitalDbStatus}, registry=${effectiveRegistryStatus}`
  );

  // =========================================================================
  // STAGE 3: MERGE_DOSSIER (Build 4-Source Unified Comparison Matrix)
  // =========================================================================
  await enterStage('MERGE_DOSSIER', 'Merging form, scanned docs, hospital DB, and council registry');

  const mergedDossier = buildMergedDossier({
    applicant,
    roleSpec,
    hospitalRow,
    certScan,
    hospIdScan,
    specialtyScan,
    certMeta,
    hospCardMeta,
    specMeta,
    hospitalLookup,
    registryRes: { ...registryRes, status: effectiveRegistryStatus },
    blacklistRes,
    duplicateCheck,
  });

  hardChecks.push({
    code: 'MERGED_DOSSIER_CONSISTENCY',
    status: mergedDossier.merge_integrity_status === 'ALL_MATCHED' ? 'PASS' : 'FAIL',
    detail:
      mergedDossier.merge_integrity_status === 'ALL_MATCHED'
        ? 'All 4 dossier sources matched across the comparison matrix.'
        : `Merged dossier status ${mergedDossier.merge_integrity_status}: ${mergedDossier.conflicts.join('; ')}`.slice(0, 480),
  });

  await completeStage('MERGE_DOSSIER', 'DONE', `integrity=${mergedDossier.merge_integrity_status}`);

  // =========================================================================
  // STAGE 4: CROSS_CHECK_AND_VERIFY (AI Verification Agent + Fail-Closed)
  // =========================================================================
  await enterStage('CROSS_CHECK_AND_VERIFY', 'Running AI agent on merged dossier and document images');

  const deadlineExceeded = job.deadline_at && new Date(job.deadline_at).getTime() <= Date.now();
  let aiResult = null;
  let aiError = null;
  if (!deadlineExceeded) {
    try {
      aiResult = await aiProvider.evaluate({
        mergedDossier,
        hardChecks,
        regCert: certMeta ? { ...regCertDoc, mimeType: certMeta.mimeType } : null,
        hospitalIdCard: hospCardMeta ? { ...hospIdDoc, mimeType: hospCardMeta.mimeType } : null,
        specialtyCert: specMeta ? { ...specialtyCertDoc, mimeType: specMeta.mimeType } : null,
      });
    } catch (err) {
      aiError = err;
    }
  }

  const finalOutcome = enforceFailClosedPolicy({
    hardChecks,
    certificateAuthStatus,
    hospitalIdAuthStatus,
    hospitalDbStatus: hospitalLookup.hospitalDbStatus,
    registryStatus: effectiveRegistryStatus,
    registryRequired: roleSpec.registry_required,
    mergeIntegrityStatus: mergedDossier.merge_integrity_status,
    aiResult,
    aiError,
    deadlineExceeded,
  });

  await completeStage('CROSS_CHECK_AND_VERIFY', 'DONE', `outcome=${finalOutcome.decision}`);

  // =========================================================================
  // STAGE 5: FINAL_DECISION (Atomic DB Transaction)
  // =========================================================================
  await enterStage('FINAL_DECISION', `Persisting ${finalOutcome.decision} decision`);
  const processingMs = Math.max(1, Date.now() - startedMs);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const decRes = await client.query(
      `INSERT INTO ai_verification_decisions (
         doctor_profile_id, user_id, job_id, attempt_number,
         certificate_auth_status, hospital_db_status, registry_status, merge_integrity_status,
         decision, decision_source, confidence_score, risk_score,
         summary_reason, checks_json, evidence_refs_json, merged_dossier_json,
         processing_ms, model_version, retention_until
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15::jsonb, $16::jsonb, $17, $18, NOW() + INTERVAL '1 year')
       RETURNING *`,
      [
        profile.doctor_id,
        profile.user_id,
        job.id,
        job.attempt_number,
        certificateAuthStatus,
        hospitalLookup.hospitalDbStatus,
        effectiveRegistryStatus,
        mergedDossier.merge_integrity_status,
        finalOutcome.decision,
        finalOutcome.decisionSource,
        finalOutcome.confidenceScore,
        finalOutcome.riskScore,
        finalOutcome.summaryReason,
        JSON.stringify(finalOutcome.checks),
        JSON.stringify(mergedDossier.document_hashes),
        JSON.stringify(mergedDossier),
        processingMs,
        finalOutcome.modelVersion,
      ]
    );
    const aiDecision = decRes.rows[0];

    let issuedLoginId = null;
    if (finalOutcome.decision === 'APPROVED') {
      const staffRec = hospitalLookup.staffRecord;
      const authoritativeSpec = getRoleSpec(staffRec.role_code, staffRec.clinical_subtype);
      issuedLoginId = await issueHospitalStaffLoginId(
        client,
        hospitalRow.id,
        authoritativeSpec.login_id_prefix
      );

      await client.query(
        `UPDATE doctor_profiles
            SET verification_status = 'APPROVED',
                doctor_login_id = $1,
                hospital_staff_directory_id = $2,
                role_code = $3,
                clinical_subtype = $4,
                designation_title = $5,
                department = $6,
                primary_qualification = COALESCE($7, primary_qualification),
                additional_qualifications = $8::jsonb,
                rx_authority = $9,
                portal_access_scope = $10,
                ai_last_decision_id = $11,
                reg_cert_sha256 = COALESCE($12, reg_cert_sha256),
                hospital_id_card_sha256 = COALESCE($13, hospital_id_card_sha256),
                specialty_cert_sha256 = COALESCE($14, specialty_cert_sha256),
                rejection_reason = NULL,
                verified_at = NOW(),
                updated_at = NOW()
          WHERE doctor_id = $15`,
        [
          issuedLoginId,
          staffRec.id,
          authoritativeSpec.role_code,
          authoritativeSpec.clinical_subtype,
          staffRec.designation_title,
          staffRec.department,
          staffRec.primary_qualification,
          JSON.stringify(staffRec.additional_qualifications || []),
          authoritativeSpec.rx_authority,
          authoritativeSpec.portal_access_scope,
          aiDecision.id,
          certMeta ? certMeta.sha256 : null,
          hospCardMeta ? hospCardMeta.sha256 : null,
          specMeta ? specMeta.sha256 : null,
          profile.doctor_id,
        ]
      );

      await recordAuditEvent(client, {
        actorUserId: profile.user_id,
        actorRole: 'SYSTEM_AI',
        action: 'DOCTOR_AI_APPROVED',
        targetType: 'DOCTOR_PROFILE',
        targetId: profile.doctor_id,
        metadata: {
          decisionId: aiDecision.id,
          doctorLoginId: issuedLoginId,
          roleCode: authoritativeSpec.role_code,
          clinicalSubtype: authoritativeSpec.clinical_subtype,
          hospitalCode: hospitalRow.hospital_code,
          confidenceScore: finalOutcome.confidenceScore,
          riskScore: finalOutcome.riskScore,
          processingMs,
        },
      });
    } else {
      await client.query(
        `UPDATE doctor_profiles
            SET verification_status = 'CANCELLED',
                doctor_login_id = NULL,
                ai_last_decision_id = $1,
                reg_cert_sha256 = COALESCE($2, reg_cert_sha256),
                hospital_id_card_sha256 = COALESCE($3, hospital_id_card_sha256),
                specialty_cert_sha256 = COALESCE($4, specialty_cert_sha256),
                rejection_reason = $5,
                failed_attempts_count = failed_attempts_count + 1,
                resubmit_cooldown_until = NOW() + INTERVAL '15 minutes',
                verified_at = NULL,
                updated_at = NOW()
          WHERE doctor_id = $6`,
        [
          aiDecision.id,
          certMeta ? certMeta.sha256 : null,
          hospCardMeta ? hospCardMeta.sha256 : null,
          specMeta ? specMeta.sha256 : null,
          finalOutcome.summaryReason,
          profile.doctor_id,
        ]
      );

      await client.query(
        `INSERT INTO admin_review_queue (
           doctor_profile_id, ai_decision_id, status, denial_reason, cancellation_reason
         )
         VALUES ($1, $2, 'OPEN', $3, $3)`,
        [profile.doctor_id, aiDecision.id, finalOutcome.summaryReason]
      );

      await recordAuditEvent(client, {
        actorUserId: profile.user_id,
        actorRole: 'SYSTEM_AI',
        action:
          finalOutcome.decisionSource === 'TIMEOUT_FAIL_CLOSED'
            ? 'DOCTOR_AI_TIMEOUT_CANCELLED'
            : 'DOCTOR_AI_CANCELLED',
        targetType: 'DOCTOR_PROFILE',
        targetId: profile.doctor_id,
        metadata: {
          decisionId: aiDecision.id,
          hospitalCode: hospitalRow ? hospitalRow.hospital_code : null,
          certificateAuthStatus,
          hospitalDbStatus: hospitalLookup.hospitalDbStatus,
          registryStatus: effectiveRegistryStatus,
          mergeIntegrityStatus: mergedDossier.merge_integrity_status,
          processingMs,
        },
      });
    }

    stageProgress.FINAL_DECISION = {
      ...stageProgress.FINAL_DECISION,
      status: 'DONE',
      completed_at: new Date().toISOString(),
      detail: `${finalOutcome.decision} (${finalOutcome.decisionSource})`,
    };

    const finalJobStatus =
      finalOutcome.decisionSource === 'TIMEOUT_FAIL_CLOSED' ? 'FAILED_TIMEOUT' : 'COMPLETED';
    await client.query(
      `UPDATE ai_verification_jobs
          SET status = $1,
              current_stage = 'FINAL_DECISION',
              stage_progress_json = $2::jsonb,
              completed_at = NOW()
        WHERE id = $3`,
      [finalJobStatus, JSON.stringify(stageProgress), job.id]
    );

    await client.query('COMMIT');

    await notifyVerificationOutcome({
      userId: profile.user_id,
      decision: finalOutcome.decision,
      summaryReason: finalOutcome.summaryReason,
    });

    return {
      aiDecision,
      doctorLoginId: issuedLoginId,
      verificationStatus: finalOutcome.decision,
      summaryReason: finalOutcome.summaryReason,
      checks: finalOutcome.checks,
      mergedDossier,
      processingMs,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  STAGE_ORDER,
  MANDATORY_CHECK_CODES,
  DECISION_JSON_SCHEMA,
  DOC_SCAN_JSON_SCHEMA,
  aiDecisionZodSchema,
  docScanZodSchema,
  createInitialStageProgress,
  AiDecisionProvider,
  GeminiAiDecisionProvider,
  DeterministicAiDecisionProvider,
  getAiDecisionProvider,
  DocumentAuthenticityScanner,
  GeminiDocumentAuthenticityScanner,
  DeterministicDocumentAuthenticityScanner,
  getDocumentAuthenticityScanner,
  enforceFailClosedPolicy,
  issueHospitalStaffLoginId,
  issueHospitalDoctorLoginId,
  buildMergedDossier,
  executeFiveStagePipeline,
  notifyVerificationOutcome,
  sha256Hex,
};
