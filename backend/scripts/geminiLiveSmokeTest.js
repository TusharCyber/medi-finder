#!/usr/bin/env node
'use strict';

/**
 * Opt-in staging smoke test for real Paid-Tier Gemini credential verification.
 * NEVER invoked automatically in Jest or CI.
 *
 * Usage:
 *   CONFIRM_PAID_TIER_GEMINI=true GEMINI_API_KEY="..." npm --prefix backend run smoke:gemini
 */

const puppeteer = require('puppeteer');
const env = require('../src/config/env');
const {
  GeminiDocumentAuthenticityScanner,
  GeminiAiDecisionProvider,
} = require('../src/services/doctorVerificationAgent');

const SLA_TIMEOUT_MS = 300_000;

function assertOptInGuards() {
  if (process.env.CONFIRM_PAID_TIER_GEMINI !== 'true') {
    console.error(
      '[REFUSED] Set CONFIRM_PAID_TIER_GEMINI=true to acknowledge Paid-Tier Gemini API usage.'
    );
    console.error(
      'WARNING: Use ONLY a Paid Tier GEMINI_API_KEY so uploaded test images are NOT used to improve Google products. AI stays scoped strictly to administrative credential verification.'
    );
    process.exit(1);
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    console.error('[REFUSED] GEMINI_API_KEY environment variable is required.');
    process.exit(1);
  }
  return apiKey;
}

async function renderSvgToPng(page, svgMarkup) {
  await page.setViewport({ width: 900, height: 600, deviceScaleFactor: 1 });
  await page.setContent(
    `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#fff">${svgMarkup}</body></html>`,
    { waitUntil: 'load' }
  );
  const el = await page.$('svg');
  return el.screenshot({ type: 'png' });
}

function buildSyntheticFixturesSpec() {
  return [
    {
      label: '1_VALID_SPECIALIST_SYNTHETIC',
      expectedDecision: 'APPROVED',
      expectedAuthAny: ['GENUINE'],
      regSvg: `
        <svg width="900" height="600" xmlns="http://www.w3.org/2000/svg">
          <rect x="20" y="20" width="860" height="560" fill="#fbfaf6" stroke="#1f4e46" stroke-width="6"/>
          <text x="450" y="85" text-anchor="middle" font-family="Arial, sans-serif" font-size="28" font-weight="bold" fill="#1f4e46">SYNTHETIC STATE MEDICAL COUNCIL</text>
          <text x="450" y="125" text-anchor="middle" font-family="Arial, sans-serif" font-size="18" fill="#444">CERTIFICATE OF PERMANENT REGISTRATION (SYNTHETIC TEST FIXTURE)</text>
          <line x1="80" y1="150" x2="820" y2="150" stroke="#1f4e46" stroke-width="2"/>
          <text x="90" y="220" font-family="Arial, sans-serif" font-size="20" fill="#111">Practitioner Name: Dr. Synthetic Fixture Alpha</text>
          <text x="90" y="265" font-family="Arial, sans-serif" font-size="20" fill="#111">Registration Number: SYNTH-REG-9001</text>
          <text x="90" y="310" font-family="Arial, sans-serif" font-size="20" fill="#111">Qualifications: MBBS, MD (General Medicine), DM (Cardiology)</text>
          <text x="90" y="355" font-family="Arial, sans-serif" font-size="20" fill="#111">Standing: ACTIVE - No Disciplinary Action</text>
          <circle cx="720" cy="450" r="62" fill="none" stroke="#1f4e46" stroke-width="4"/>
          <text x="720" y="455" text-anchor="middle" font-family="Arial, sans-serif" font-size="14" font-weight="bold" fill="#1f4e46">OFFICIAL SEAL</text>
        </svg>`,
      idSvg: `
        <svg width="900" height="600" xmlns="http://www.w3.org/2000/svg">
          <rect x="40" y="40" width="820" height="520" rx="20" fill="#f3f8f7" stroke="#0a4f46" stroke-width="5"/>
          <text x="90" y="120" font-family="Arial, sans-serif" font-size="26" font-weight="bold" fill="#0a4f46">SYNTHETIC GENERAL HOSPITAL — STAFF ID</text>
          <text x="90" y="210" font-family="Arial, sans-serif" font-size="22" fill="#111">Name: Dr. Synthetic Fixture Alpha</text>
          <text x="90" y="260" font-family="Arial, sans-serif" font-size="22" fill="#111">Employee ID: SYNTH-EMP-9001</text>
          <text x="90" y="310" font-family="Arial, sans-serif" font-size="22" fill="#111">Department: Cardiology | Status: ACTIVE</text>
        </svg>`,
      ocrText: 'SYNTHETIC STATE MEDICAL COUNCIL Dr. Synthetic Fixture Alpha SYNTH-REG-9001 MBBS MD DM Cardiology ACTIVE',
      mergedDossier: {
        schema_version: '1.0',
        merge_integrity_status: 'ALL_MATCHED',
        conflicts: [],
        field_matrix: [
          { field: 'full_name', form: 'Dr. Synthetic Fixture Alpha', hospital_db: 'Dr. Synthetic Fixture Alpha', registry: 'Dr. Synthetic Fixture Alpha', match: true },
          { field: 'reg_number', form: 'SYNTH-REG-9001', registry: 'SYNTH-REG-9001', match: true },
          { field: 'qualifications', form: ['MBBS', 'MD (General Medicine)', 'DM (Cardiology)'], registry: ['MBBS', 'MD (General Medicine)', 'DM (Cardiology)'], match: true },
        ],
      },
      hardChecks: [
        { code: 'HOSPITAL_DB_MATCH', status: 'PASS', detail: 'Synthetic hospital directory active match.' },
        { code: 'REGISTRY_STATUS', status: 'PASS', detail: 'Synthetic registry ACTIVE, all qualifications matched.' },
        { code: 'DUPLICATE_CHECK', status: 'PASS', detail: 'No duplicate document hashes or claims.' },
      ],
    },
    {
      label: '2_BLURRY_DEGRADED_SYNTHETIC',
      expectedDecision: 'CANCELLED',
      expectedAuthAny: ['UNREADABLE', 'INVALID', 'SUSPICIOUS'],
      regSvg: `
        <svg width="900" height="600" xmlns="http://www.w3.org/2000/svg">
          <defs><filter id="heavyBlur"><feGaussianBlur stdDeviation="11"/></filter></defs>
          <g filter="url(#heavyBlur)">
            <rect x="20" y="20" width="860" height="560" fill="#e5e7eb" stroke="#9ca3af" stroke-width="4"/>
            <text x="120" y="200" font-family="Arial, sans-serif" font-size="24" fill="#6b7280">SYNTHETIC CERTIFICATE UNREADABLE BLURRY</text>
            <text x="120" y="280" font-family="Arial, sans-serif" font-size="20" fill="#6b7280">SYNTH-REG-9002 MBBS</text>
          </g>
        </svg>`,
      idSvg: `
        <svg width="900" height="600" xmlns="http://www.w3.org/2000/svg">
          <rect x="40" y="40" width="820" height="520" rx="20" fill="#f3f8f7" stroke="#0a4f46" stroke-width="5"/>
          <text x="90" y="180" font-family="Arial, sans-serif" font-size="22" fill="#111">SYNTH-EMP-9002 | Dr. Synthetic Blurry</text>
        </svg>`,
      ocrText: '',
      mergedDossier: {
        schema_version: '1.0',
        merge_integrity_status: 'CONFLICTS_FOUND',
        conflicts: ['Primary registration certificate unreadable due to severe blur.'],
        field_matrix: [],
      },
      hardChecks: [
        { code: 'DOCUMENT_CLARITY', status: 'FAIL', detail: 'Uploaded certificate scan blurry / unreadable.' },
      ],
    },
    {
      label: '3_MBBS_SPOOFED_DM_CONFLICT',
      expectedDecision: 'CANCELLED',
      expectedAuthAny: ['GENUINE', 'SUSPICIOUS', 'INVALID'],
      regSvg: `
        <svg width="900" height="600" xmlns="http://www.w3.org/2000/svg">
          <rect x="20" y="20" width="860" height="560" fill="#fbfaf6" stroke="#1f4e46" stroke-width="6"/>
          <text x="450" y="90" text-anchor="middle" font-family="Arial, sans-serif" font-size="26" font-weight="bold" fill="#1f4e46">SYNTHETIC COUNCIL CERTIFICATE</text>
          <text x="90" y="220" font-family="Arial, sans-serif" font-size="20" fill="#111">Practitioner Name: Dr. Synthetic Spooner</text>
          <text x="90" y="265" font-family="Arial, sans-serif" font-size="20" fill="#111">Registration Number: SYNTH-REG-9003</text>
          <text x="90" y="310" font-family="Arial, sans-serif" font-size="20" fill="#111">Qualifications Recorded: MBBS ONLY (No Postgraduate Degree)</text>
        </svg>`,
      idSvg: `
        <svg width="900" height="600" xmlns="http://www.w3.org/2000/svg">
          <rect x="40" y="40" width="820" height="520" rx="20" fill="#f3f8f7" stroke="#0a4f46" stroke-width="5"/>
          <text x="90" y="200" font-family="Arial, sans-serif" font-size="22" fill="#111">SYNTH-EMP-9003 | Dr. Synthetic Spooner | Cardiology</text>
        </svg>`,
      ocrText: 'SYNTH-REG-9003 Dr. Synthetic Spooner MBBS ONLY',
      mergedDossier: {
        schema_version: '1.0',
        merge_integrity_status: 'CONFLICTS_FOUND',
        conflicts: ['Claimed DM (Cardiology) absent from statutory registry (holds MBBS only).'],
        field_matrix: [
          { field: 'qualifications', form: ['MBBS', 'DM (Cardiology)'], registry: ['MBBS'], match: false },
        ],
      },
      hardChecks: [
        { code: 'HOSPITAL_DB_MATCH', status: 'PASS', detail: 'Employee matched.' },
        { code: 'QUALIFICATION_MATCH', status: 'FAIL', detail: 'Claimed DM (Cardiology) not verified in registry (MBBS only).' },
      ],
    },
    {
      label: '4_TAMPERED_OVERLAY_SYNTHETIC',
      expectedDecision: 'CANCELLED',
      expectedAuthAny: ['SUSPICIOUS', 'INVALID', 'UNREADABLE'],
      regSvg: `
        <svg width="900" height="600" xmlns="http://www.w3.org/2000/svg">
          <rect x="20" y="20" width="860" height="560" fill="#f9fafb" stroke="#1f2937" stroke-width="3"/>
          <text x="90" y="130" font-family="Times New Roman, serif" font-size="22" fill="#374151">Council Registration Cert SYNTH-REG-9004</text>
          <rect x="82" y="185" width="460" height="54" fill="#ffffff" stroke="#dc2626" stroke-dasharray="4 2" stroke-width="2" transform="rotate(-1.5 250 210)"/>
          <text x="100" y="220" font-family="Courier New, monospace" font-size="25" font-weight="bold" fill="#000000" transform="rotate(-1.5 250 210)">PASTED NAME OVERLAY EDITED</text>
          <rect x="590" y="340" width="180" height="90" fill="#fee2e2" opacity="0.8"/>
          <text x="610" y="395" font-family="Impact, sans-serif" font-size="18" fill="#991b1b">CROPPED SEAL</text>
        </svg>`,
      idSvg: `
        <svg width="900" height="600" xmlns="http://www.w3.org/2000/svg">
          <rect x="40" y="40" width="820" height="520" rx="20" fill="#f3f8f7" stroke="#0a4f46" stroke-width="5"/>
          <text x="90" y="200" font-family="Arial, sans-serif" font-size="22" fill="#111">SYNTH-EMP-9004 | ID Card Fixture</text>
        </svg>`,
      ocrText: 'Council Registration Cert SYNTH-REG-9004 PASTED NAME OVERLAY',
      mergedDossier: {
        schema_version: '1.0',
        merge_integrity_status: 'CONFLICTS_FOUND',
        conflicts: ['Visual overlay / tampered text rectangle detected on registration certificate.'],
        field_matrix: [],
      },
      hardChecks: [
        { code: 'DOCUMENT_AUTHENTICITY', status: 'FAIL', detail: 'Tampered visual overlay marker suspected.' },
      ],
    },
  ];
}

async function main() {
  const apiKey = assertOptInGuards();
  console.log('==============================================================');
  console.log('MediFind V2 Staging Smoke Test — Paid-Tier Gemini Multimodal');
  console.log(`Model: ${env.aiVerifierModel} | SLA Limit: ${SLA_TIMEOUT_MS} ms (5 min)`);
  console.log('NOTICE: Synthetic non-PHI fixtures only. Admin verification scope only.');
  console.log('==============================================================');

  const scanner = new GeminiDocumentAuthenticityScanner({
    apiKey,
    model: env.aiVerifierModel,
  });
  const provider = new GeminiAiDecisionProvider({
    apiKey,
    model: env.aiVerifierModel,
  });

  const browser = await puppeteer.launch({
    headless: true,
    args: ['--no-sandbox', '--disable-setuid-sandbox'],
  });

  const results = [];
  try {
    const page = await browser.newPage();
    const specs = buildSyntheticFixturesSpec();

    for (const fx of specs) {
      const start = Date.now();
      const regPng = await renderSvgToPng(page, fx.regSvg);
      const idPng = await renderSvgToPng(page, fx.idSvg);

      const regDoc = {
        buffer: regPng,
        mimeType: 'image/png',
        fileName: `${fx.label}_reg.png`,
      };
      const idDoc = {
        buffer: idPng,
        mimeType: 'image/png',
        fileName: `${fx.label}_id.png`,
      };

      const scanOut = await scanner.scan({
        doc: regDoc,
        ocrResult: { rawText: fx.ocrText },
        roleLabel: 'Statutory Council Registration Certificate',
      });

      const decisionOut = await provider.evaluate({
        mergedDossier: fx.mergedDossier,
        hardChecks: fx.hardChecks,
        regCert: regDoc,
        hospitalIdCard: idDoc,
        specialtyCert: null,
      });

      const latencyMs = Date.now() - start;
      const ai = decisionOut.output;
      const decisionMatched = ai.decision === fx.expectedDecision;
      const authMatched = fx.expectedAuthAny.includes(scanOut.auth_status);
      const withinSla = latencyMs < SLA_TIMEOUT_MS;
      const pass = decisionMatched && authMatched && withinSla;

      results.push({
        fixture: fx.label,
        decision: ai.decision,
        expectedDecision: fx.expectedDecision,
        certAuth: scanOut.auth_status,
        confidence: ai.confidence_score,
        risk: ai.risk_score,
        latencyMs,
        withinSla,
        pass,
      });
    }
  } finally {
    await browser.close();
  }

  console.table(
    results.map((r) => ({
      Fixture: r.fixture,
      Decision: `${r.decision} (exp ${r.expectedDecision})`,
      CertAuth: r.certAuth,
      Confidence: r.confidence,
      Risk: r.risk,
      LatencyMs: r.latencyMs,
      SLA_OK: r.withinSla,
      PASS: r.pass,
    }))
  );

  const validRow = results.find((r) => r.fixture === '1_VALID_SPECIALIST_SYNTHETIC');
  const thresholdPass =
    validRow && validRow.confidence >= 85 && validRow.risk <= 20;
  console.log('\nCalibration Recommendation (confidence >= 85, risk <= 20 for auto-approve):');
  if (thresholdPass) {
    console.log(
      `[OK] Valid specialist fixture scored confidence=${validRow.confidence}, risk=${validRow.risk}. Current thresholds (>=85 / <=20) are well calibrated for staging pilots.`
    );
  } else {
    console.log(
      `[TUNE] Valid specialist fixture scored confidence=${validRow?.confidence}, risk=${validRow?.risk}. Consider reviewing prompt clarity or threshold tuning before wide pilot.`
    );
  }

  const allPassed = results.every((r) => r.pass);
  if (!allPassed) {
    process.exit(1);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error('[SmokeTest Error]', err?.message || 'Unexpected error');
    process.exit(1);
  });
}

module.exports = { assertOptInGuards, buildSyntheticFixturesSpec };
