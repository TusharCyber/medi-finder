const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const QRCode = require('qrcode');
const env = require('../config/env');

function escapeHtml(val) {
  return String(val ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function canonicalRxPayload({ prescription, items, doctorProfile, hospitalRow }) {
  return {
    rx_number: prescription.rx_number,
    hospital_code: hospitalRow?.hospital_code || null,
    doctor_login_id: doctorProfile?.doctor_login_id || null,
    reg_number: doctorProfile?.reg_number || null,
    rx_authority: doctorProfile?.rx_authority || null,
    patient_name: prescription.patient_name,
    patient_address: prescription.patient_address,
    consultation_mode: prescription.consultation_mode,
    allow_repeats: Boolean(prescription.allow_repeats),
    max_repeats: Number(prescription.max_repeats || 0),
    language: prescription.language || 'en',
    signed_at: prescription.signed_at,
    items: (items || []).map((it) => ({
      generic_name_upper: it.generic_name_upper,
      brand_name: it.brand_name || null,
      strength: it.strength,
      dosage_form: it.dosage_form,
      dose_instruction: it.dose_instruction,
      meal_timing: it.meal_timing,
      duration_days: Number(it.duration_days || 0),
      total_quantity: String(it.total_quantity || ''),
      regulatory_category: it.regulatory_category,
    })),
  };
}

function signRxCanonicalPayload({ prescription, items, doctorProfile, hospitalRow }) {
  const canonical = canonicalRxPayload({ prescription, items, doctorProfile, hospitalRow });
  const canonicalJson = JSON.stringify(canonical);
  const contentSha256 = crypto.createHash('sha256').update(canonicalJson).digest('hex');
  const signatureHmac = crypto
    .createHmac('sha256', env.rxSigningSecret)
    .update(contentSha256)
    .digest('hex');
  return { contentSha256, signatureHmac, canonical };
}

function buildOpaqueQrUrl(opaqueToken) {
  return `https://${env.appDomain}/rx/claim/${opaqueToken}`;
}

async function generateQrAssets(opaqueToken) {
  const claimUrl = buildOpaqueQrUrl(opaqueToken);
  const [svg, dataUrl] = await Promise.all([
    QRCode.toString(claimUrl, { type: 'svg', margin: 1, width: 140 }),
    QRCode.toDataURL(claimUrl, { margin: 1, width: 200 }),
  ]);
  return { claimUrl, svg, dataUrl };
}

function findLocalNotoFontFacesCss() {
  const specs = [
    {
      family: 'MediFindNotoSans',
      pkg: '@fontsource/noto-sans',
      files: ['files/noto-sans-latin-400-normal.woff2', 'files/noto-sans-latin-700-normal.woff2'],
      weights: [400, 700],
    },
    {
      family: 'MediFindNotoTamil',
      pkg: '@fontsource/noto-sans-tamil',
      files: ['files/noto-sans-tamil-tamil-400-normal.woff2', 'files/noto-sans-tamil-tamil-700-normal.woff2'],
      weights: [400, 700],
    },
    {
      family: 'MediFindNotoDevanagari',
      pkg: '@fontsource/noto-sans-devanagari',
      files: ['files/noto-sans-devanagari-devanagari-400-normal.woff2', 'files/noto-sans-devanagari-devanagari-700-normal.woff2'],
      weights: [400, 700],
    },
  ];

  const blocks = [];
  for (const spec of specs) {
    try {
      const pkgDir = path.dirname(require.resolve(`${spec.pkg}/package.json`));
      spec.files.forEach((rel, idx) => {
        const full = path.join(pkgDir, rel);
        if (fs.existsSync(full)) {
          blocks.push(`
            @font-face {
              font-family: '${spec.family}';
              src: url('${pathToFileURL(full).href}') format('woff2');
              font-weight: ${spec.weights[idx]};
              font-style: normal;
            }
          `);
        }
      });
    } catch (_) {
      // Fall back to system Noto / Sangam fonts if fontsource package file layout differs
    }
  }
  return blocks.join('\n');
}

function localizeHeading(language) {
  switch (language) {
    case 'ta':
      return 'மருந்துச் சீட்டு / MEDICAL PRESCRIPTION';
    case 'hi':
      return 'चिकित्सा परामर्श पर्ची / MEDICAL PRESCRIPTION';
    default:
      return 'MEDICAL PRESCRIPTION';
  }
}

function buildPrintableRxHtml({
  prescription,
  items,
  doctorProfile,
  hospitalRow,
  qrSvg,
  contentSha256,
  signatureHmac,
}) {
  const isDental = doctorProfile?.rx_authority === 'DENTAL_RX';
  const fontCss = findLocalNotoFontFacesCss();
  const rowsHtml = (items || [])
    .map(
      (it, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td>
          <strong>${escapeHtml(it.generic_name_upper)}</strong>
          ${it.brand_name ? `<div class="muted">Optional brand: ${escapeHtml(it.brand_name)}</div>` : ''}
          <div class="badge">${escapeHtml(it.regulatory_category)}</div>
        </td>
        <td>${escapeHtml(it.strength)} · ${escapeHtml(it.dosage_form)}</td>
        <td>${escapeHtml(it.dose_instruction)} (${escapeHtml(it.meal_timing)})</td>
        <td>${escapeHtml(it.total_quantity)} (${escapeHtml(it.duration_days || '-')} days)</td>
        <td>${escapeHtml(it.patient_note_localized || '')}</td>
      </tr>`
    )
    .join('\n');

  return `<!DOCTYPE html>
<html lang="${escapeHtml(prescription.language || 'en')}">
<head>
<meta charset="UTF-8" />
<style>
  ${fontCss}
  body {
    font-family: 'MediFindNotoSans', 'MediFindNotoTamil', 'MediFindNotoDevanagari', 'Tamil Sangam MN', 'Devanagari Sangam MN', sans-serif;
    color: #0f172a;
    margin: 24px;
    font-size: 12px;
    line-height: 1.45;
  }
  .header { display: flex; justify-content: space-between; border-bottom: 2px solid #0a4f46; padding-bottom: 12px; margin-bottom: 14px; }
  .title { font-size: 17px; font-weight: 700; color: #0a4f46; }
  .dental-tag { display: inline-block; background: #fef3c7; color: #92400e; padding: 2px 8px; border-radius: 4px; font-weight: 700; margin-top: 4px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-bottom: 14px; }
  .box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; background: #f8fafc; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; }
  th, td { border: 1px solid #cbd5e1; padding: 7px; text-align: left; vertical-align: top; }
  th { background: #e6f2ee; color: #0a4f46; font-weight: 700; }
  .muted { color: #475569; font-size: 11px; }
  .badge { display: inline-block; background: #e2e8f0; color: #1e293b; font-size: 10px; padding: 1px 6px; border-radius: 4px; margin-top: 2px; }
  .footer { margin-top: 16px; border-top: 1px solid #cbd5e1; padding-top: 10px; display: flex; justify-content: space-between; align-items: center; gap: 16px; }
  .sig-meta { font-family: monospace; font-size: 10px; color: #334155; word-break: break-all; }
</style>
</head>
<body>
  <div class="header">
    <div>
      <div class="title">${escapeHtml(hospitalRow?.name || 'MediFind Partner Hospital')}</div>
      <div class="muted">${escapeHtml(hospitalRow?.address || '')} · Code: ${escapeHtml(hospitalRow?.hospital_code || '')}</div>
      <div style="margin-top:6px;font-weight:700;">${escapeHtml(localizeHeading(prescription.language))}</div>
      ${isDental ? '<div class="dental-tag">DENTAL PRESCRIPTION</div>' : ''}
    </div>
    <div style="text-align:right;">
      <div><strong>Rx No:</strong> ${escapeHtml(prescription.rx_number)}</div>
      <div><strong>Date:</strong> ${escapeHtml(new Date(prescription.signed_at).toISOString().slice(0, 10))}</div>
      <div><strong>Mode:</strong> ${escapeHtml(prescription.consultation_mode)}</div>
      <div><strong>Repeats:</strong> ${prescription.allow_repeats ? escapeHtml(String(prescription.max_repeats)) : '0 (No repeats)'}</div>
    </div>
  </div>

  <div class="grid">
    <div class="box">
      <div><strong>Prescriber:</strong> ${escapeHtml(doctorProfile?.full_name)}</div>
      <div><strong>Qualification:</strong> ${escapeHtml(doctorProfile?.qualification || doctorProfile?.primary_qualification)}</div>
      <div><strong>Council Reg No:</strong> ${escapeHtml(doctorProfile?.reg_number)} (${escapeHtml(doctorProfile?.state_council || '')})</div>
      <div><strong>Department:</strong> ${escapeHtml(doctorProfile?.department || 'General')}</div>
      <div><strong>Hospital Login ID:</strong> ${escapeHtml(doctorProfile?.doctor_login_id)}</div>
    </div>
    <div class="box">
      <div><strong>Patient:</strong> ${escapeHtml(prescription.patient_name)} (${escapeHtml(prescription.patient_age ?? '-')}y / ${escapeHtml(prescription.patient_sex || '-')})</div>
      <div><strong>Address:</strong> ${escapeHtml(prescription.patient_address)}</div>
      <div><strong>Diagnosis:</strong> ${escapeHtml(prescription.diagnosis_summary || '-')}</div>
      <div><strong>Notes:</strong> ${escapeHtml(prescription.clinical_notes || '-')}</div>
    </div>
  </div>

  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Generic Salt (Clause 1.5)</th>
        <th>Strength / Form</th>
        <th>Dosage &amp; Meal</th>
        <th>Total Quantity</th>
        <th>Patient Instructions (${escapeHtml(prescription.language)})</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>

  <div class="footer">
    <div>
      <div><strong>Cryptographic Verification Footer</strong></div>
      <div class="sig-meta">SHA-256: ${escapeHtml(contentSha256)}</div>
      <div class="sig-meta">HMAC-SHA256: ${escapeHtml(signatureHmac)}</div>
      <div class="muted" style="margin-top:4px;">Scan QR in MediFind Reminder app to load schedules or verify at hospital pharmacy. Zero PHI is encoded in QR.</div>
    </div>
    <div>${qrSvg}</div>
  </div>
</body>
</html>`;
}

function findChromeExecutable() {
  const candidates = [
    process.env.PUPPETEER_EXECUTABLE_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ].filter(Boolean);
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}

class PdfRendererAdapter {
  async render(/* html, meta */) {
    throw new Error('PdfRendererAdapter.render() not implemented');
  }
}

class PuppeteerChromiumPdfRenderer extends PdfRendererAdapter {
  async render(html) {
    const executablePath = findChromeExecutable();
    let puppeteer = null;
    try {
      const dynamicImport = new Function('mod', 'return import(mod);');
      const mod = await dynamicImport('puppeteer');
      puppeteer = mod.default || mod;
    } catch (_) {
      // Jest CommonJS VM blocks native ESM dynamic import without --experimental-vm-modules;
      // invoke Node natively in a child process to run genuine Puppeteer Chromium rendering.
      const { execFileSync } = require('child_process');
      const workerScript = `
        import puppeteer from 'puppeteer';
        const html = await new Promise((resolve) => {
          let buf = '';
          process.stdin.setEncoding('utf8');
          process.stdin.on('data', (c) => { buf += c; });
          process.stdin.on('end', () => resolve(buf));
        });
        const executablePath = process.env.MFR_CHROME_EXEC || undefined;
        const browser = await puppeteer.launch({
          headless: true,
          ...(executablePath ? { executablePath } : {}),
          args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
        });
        try {
          const page = await browser.newPage();
          await page.setJavaScriptEnabled(false);
          await page.setRequestInterception(true);
          page.on('request', (req) => {
            const url = req.url();
            if (url === 'about:blank' || url.startsWith('data:') || url.startsWith('file://')) {
              return req.continue();
            }
            return req.abort();
          });
          await page.setContent(html, { waitUntil: 'load' });
          const pdfUint8 = await page.pdf({ format: 'A4', printBackground: true });
          process.stdout.write(Buffer.from(pdfUint8).toString('base64'));
        } finally {
          await browser.close();
        }
      `;
      const pdfB64 = execFileSync(
        process.execPath,
        ['--input-type=module', '-e', workerScript],
        {
          input: html,
          encoding: 'utf8',
          maxBuffer: 25 * 1024 * 1024,
          cwd: path.resolve(__dirname, '../..'),
          env: { ...process.env, MFR_CHROME_EXEC: executablePath || '' },
        }
      );
      return Buffer.from(pdfB64, 'base64');
    }

    const browser = await puppeteer.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    try {
      const page = await browser.newPage();
      await page.setJavaScriptEnabled(false);
      await page.setRequestInterception(true);
      page.on('request', (req) => {
        const url = req.url();
        if (url === 'about:blank' || url.startsWith('data:') || url.startsWith('file://')) {
          return req.continue();
        }
        return req.abort();
      });
      await page.setContent(html, { waitUntil: 'load' });
      const pdfUint8 = await page.pdf({ format: 'A4', printBackground: true });
      return Buffer.from(pdfUint8);
    } finally {
      await browser.close();
    }
  }
}

class StubPdfRenderer extends PdfRendererAdapter {
  async render(html, { prescription, items, contentSha256, signatureHmac }) {
    const bodyText = [
      '%PDF-1.4',
      `% MediFind Signed Rx ${prescription.rx_number}`,
      `% Language: ${prescription.language}`,
      `% SHA256: ${contentSha256}`,
      `% HMAC: ${signatureHmac}`,
      ...items.map(
        (it) => `% ITEM: ${it.generic_name_upper} | ${it.total_quantity} | ${it.patient_note_localized || ''}`
      ),
      `1 0 obj << /Type /Catalog /Length ${html.length} >> endobj`,
      '%%EOF',
    ].join('\n');
    return Buffer.from(bodyText, 'utf8');
  }
}

function getPdfRendererAdapter() {
  if (env.pdfRenderer === 'stub') {
    return new StubPdfRenderer();
  }
  return new PuppeteerChromiumPdfRenderer();
}

async function generateSignedRxPdf({
  prescription,
  items,
  doctorProfile,
  hospitalRow,
  opaqueToken,
  renderer = getPdfRendererAdapter(),
}) {
  const { contentSha256, signatureHmac } = signRxCanonicalPayload({
    prescription,
    items,
    doctorProfile,
    hospitalRow,
  });
  const qrAssets = await generateQrAssets(opaqueToken);
  const html = buildPrintableRxHtml({
    prescription,
    items,
    doctorProfile,
    hospitalRow,
    qrSvg: qrAssets.svg,
    contentSha256,
    signatureHmac,
  });
  const pdfBuffer = await renderer.render(html, {
    prescription,
    items,
    contentSha256,
    signatureHmac,
  });

  return {
    pdfBuffer,
    contentSha256,
    signatureHmac,
    qrAssets,
    html,
  };
}

module.exports = {
  escapeHtml,
  signRxCanonicalPayload,
  buildOpaqueQrUrl,
  generateQrAssets,
  buildPrintableRxHtml,
  findChromeExecutable,
  PdfRendererAdapter,
  PuppeteerChromiumPdfRenderer,
  StubPdfRenderer,
  getPdfRendererAdapter,
  generateSignedRxPdf,
};
