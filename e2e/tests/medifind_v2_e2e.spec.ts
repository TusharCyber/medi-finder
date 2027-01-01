import crypto from 'crypto';
import zlib from 'zlib';
import { test, expect, type Page, type BrowserContext } from '@playwright/test';

const BACKEND_URL = 'http://127.0.0.1:5001';
const PASSWORD = 'Password123!Aa';

let pngSeq = 1;

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

// Generate a valid 1x1 RGB PNG with unique pixel bytes so every document has a distinct SHA-256 hash
function makeUniquePngBuffer(): Buffer {
  const seq = pngSeq++;
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0); // width 1
  ihdr.writeUInt32BE(1, 4); // height 1
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const rawScanline = Buffer.from([0, seq & 0xff, (seq >> 8) & 0xff, (seq * 37) & 0xff]);
  const idat = zlib.deflateSync(rawScanline);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function generateTotp(base32Secret: string): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const cleaned = base32Secret.replace(/[^A-Z2-7]/gi, '').toUpperCase();
  let bits = '';
  for (const ch of cleaned) {
    const idx = alphabet.indexOf(ch);
    if (idx >= 0) bits += idx.toString(2).padStart(5, '0');
  }
  const bytes: number[] = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(parseInt(bits.slice(i, i + 8), 2));
  }
  const key = Buffer.from(bytes);
  const counter = Math.floor(Date.now() / 1000 / 30);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

async function uploadAllVisibleDocs(page: Page) {
  const fileInputs = page.locator('input[type="file"]');
  const count = await fileInputs.count();
  for (let i = 0; i < count; i++) {
    await fileInputs.nth(i).setInputFiles({
      name: `credential_${pngSeq}_${i + 1}.png`,
      mimeType: 'image/png',
      buffer: makeUniquePngBuffer(),
    });
  }
}

async function registerStaffOnPortal(
  page: Page,
  opts: {
    roleCombo: string;
    fullName: string;
    email: string;
    password?: string;
    staffIdRef: string;
    department: string;
    primaryQual: string;
    additionalQuals?: string;
    designation: string;
    regNumber?: string;
    stateCouncil?: string;
  }
) {
  await page.goto('/register');
  await page.locator('select').first().selectOption(opts.roleCombo);
  await page.getByPlaceholder('Dr. Meera Subramanian').fill(opts.fullName);
  await page.getByPlaceholder('doctor@hospital.org').fill(opts.email);
  await page
    .getByPlaceholder('Min 8+ chars with upper, lower, digit & symbol')
    .fill(opts.password || PASSWORD);
  await page.getByPlaceholder('Provided by Hospital Admin').fill('CBE-INVITE-2026');
  await page.getByPlaceholder('KMCH-EMP-441').fill(opts.staffIdRef);
  await page.getByPlaceholder('Cardiology, Nephrology...').fill(opts.department);
  await page.getByPlaceholder('MBBS / BDS / B.Pharm').fill(opts.primaryQual);
  await page
    .getByPlaceholder('MD (General Medicine), DM (Cardiology)')
    .fill(opts.additionalQuals || '');
  await page.getByPlaceholder('Senior Consultant').fill(opts.designation);

  if (opts.regNumber) {
    await page.getByPlaceholder('TNMC-2026-1001').fill(opts.regNumber);
  }
  if (opts.stateCouncil) {
    const councilInput = page
      .locator('label', { hasText: 'State Statutory Council' })
      .locator('..')
      .locator('input');
    await councilInput.fill(opts.stateCouncil);
  }

  await uploadAllVisibleDocs(page);
  await page.getByRole('button', { name: /Submit for 5-Stage AI Verification/i }).click();
  await page.waitForURL('**/verification-status');
}

async function loginAndEnrollOrVerifyMfa(
  page: Page,
  identifier: string,
  password: string,
  existingBase32Secret?: string
): Promise<string> {
  await page.goto('/login');
  await page.locator('input[type="text"]').first().fill(identifier);
  await page.locator('input[type="password"]').first().fill(password);
  await page.getByRole('button', { name: /Continue|Sign In/i }).click();

  await page.waitForFunction(() => {
    const url = window.location.pathname;
    const text = document.body.innerText;
    return (
      url.includes('/mfa-setup') ||
      url.includes('/portal') ||
      text.includes('Two-Factor Verification')
    );
  });

  if (page.url().includes('/mfa-setup')) {
    const keyEl = page.locator('div.font-mono.text-xs.font-bold').first();
    await expect(keyEl).toBeVisible();
    const secret = (await keyEl.innerText()).trim();
    const totp = generateTotp(secret);
    await page.getByPlaceholder('123456').fill(totp);
    await page.getByRole('button', { name: /Verify & Open Portal/i }).click();
    await page.waitForURL('**/portal**');
    return secret;
  }

  if (await page.getByText('Two-Factor Verification').isVisible().catch(() => false)) {
    if (!existingBase32Secret) {
      throw new Error(`MFA challenge encountered without saved secret for ${identifier}`);
    }
    const totp = generateTotp(existingBase32Secret);
    await page.locator('input[type="text"]').first().fill(totp);
    await page.getByRole('button', { name: /Verify|Sign In/i }).click();
    await page.waitForURL('**/portal**');
    return existingBase32Secret;
  }

  return existingBase32Secret || '';
}

async function loginAdminConsole(
  page: Page,
  existingSecret?: string
): Promise<string> {
  await page.goto('/admin/login');
  await page.getByPlaceholder('Admin email').fill('admin@medifind.local');
  await page.getByPlaceholder('Admin password').fill('Password123!');
  await page.getByRole('button', { name: /Continue to 2FA/i }).click();

  await expect(page.getByPlaceholder('6-digit TOTP or backup code')).toBeVisible();
  let secret = existingSecret || '';
  const manualKeyLocator = page.locator('div.font-mono.text-xs.break-all');
  if ((await manualKeyLocator.count()) > 0) {
    secret = (await manualKeyLocator.first().innerText()).trim();
  }
  const code = generateTotp(secret);
  await page.getByPlaceholder('6-digit TOTP or backup code').fill(code);
  await page.getByRole('button', { name: /Open Admin Console/i }).click();
  await page.waitForURL('**/admin/ai-decisions**');
  return secret;
}

test.describe('Core Web, DPDP Privacy & Parked Portal Gate Verification', () => {
  test('Landing page, /privacy multilingual DPDP notice, .well-known JSON, and parked doctor routes check', async ({
    page,
    request,
  }) => {
    const doctorEnabled = process.env.ENABLE_DOCTOR_PORTAL === 'true';

    // .well-known App Links routes remain active with JSON + no redirect
    for (const wk of [
      '/.well-known/assetlinks.json',
      '/.well-known/apple-app-site-association',
    ]) {
      const res = await request.get(wk, { maxRedirects: 0 });
      expect(res.status()).toBe(200);
      expect(res.headers()['content-type'] || '').toContain('application/json');
    }

    // Public non-PDF /privacy page renders en/ta/hi DPDP notice + disclaimer + Grievance Officer
    const privRes = await page.goto('/privacy');
    expect(privRes?.status()).toBe(200);
    await expect(page.getByText(/DPDP Act & Rules, 2025/i)).toBeVisible();
    await expect(page.getByText(/Non-Medical-Device Disclaimer/i)).toBeVisible();
    await expect(page.getByText('medifindsupport@gmail.com')).toBeVisible();

    const homeRes = await page.goto('/');
    expect(homeRes?.status()).toBe(200);

    if (!doctorEnabled) {
      await expect(
        page.getByText(/Pharmacy Finder & Pill Reminders/i)
      ).toBeVisible();
      await expect(page.getByRole('link', { name: /New Staff Onboarding/i })).toHaveCount(0);

      for (const parkedPath of [
        '/register',
        '/verification-status',
        '/mfa-setup',
        '/portal',
        '/rx/claim/TestOpaqueToken_1234',
      ]) {
        const res = await request.get(parkedPath);
        expect(res.status()).toBe(404);
      }

      // Admin console still logs in cleanly and hides doctor-only nav items
      await page.goto('/admin/login');
      await page.getByPlaceholder('Admin email').fill('admin@medifind.local');
      await page.getByPlaceholder('Admin password').fill('Password123!');
      await page.getByRole('button', { name: /Continue to 2FA/i }).click();
      await expect(page.getByPlaceholder('6-digit TOTP or backup code')).toBeVisible();
      const manualKey = (
        await page.locator('div.font-mono.text-xs.break-all').first().innerText()
      ).trim();
      await page.getByPlaceholder('6-digit TOTP or backup code').fill(generateTotp(manualKey));
      await page.getByRole('button', { name: /Open Admin Console/i }).click();
      await page.waitForURL('**/admin/audit-logs**');
      await expect(page.getByRole('link', { name: 'Audit Logs' })).toBeVisible();
      await expect(page.getByRole('link', { name: /DPDP 72h/i })).toBeVisible();
      await expect(page.getByRole('link', { name: 'AI Decisions Log' })).toHaveCount(0);
    }
  });
});

test.describe.serial('@doctor-portal MediFind & Remind V2 End-to-End Verification', () => {
  test.skip(
    process.env.ENABLE_DOCTOR_PORTAL !== 'true',
    'Doctor/Hospital Portal E2E scenarios are skipped while ENABLE_DOCTOR_PORTAL != true'
  );
  let siddharthEmail = '';
  let siddharthMfaSecret = '';
  let adminMfaSecret = '';
  let signedClaimUrl = '';
  let signedOpaqueToken = '';

  test('Scenario 1: Staff onboarding -> 5-stage AI auto-approve -> MFA -> Admin AI Decision Log', async ({
    browser,
  }) => {
    const suffix = Date.now();
    siddharthEmail = `siddharth.e2e.${suffix}@medifind.local`;

    const docContext = await browser.newContext();
    const docPage = await docContext.newPage();

    await registerStaffOnPortal(docPage, {
      roleCombo: 'DOCTOR::PHYSICIAN',
      fullName: 'Dr. Siddharth Rao',
      email: siddharthEmail,
      staffIdRef: 'KMCH-EMP-442',
      department: 'Nephrology',
      primaryQual: 'MBBS',
      additionalQuals: 'MD (General Medicine), DM (Nephrology)',
      designation: 'Consultant Nephrologist',
      regNumber: 'TNMC-2026-1002',
      stateCouncil: 'Tamil Nadu Medical Council',
    });

    await expect(docPage.getByText(/MFR-DOC-HOSP-CBE-001-/i)).toBeVisible({
      timeout: 30_000,
    });
    await expect(docPage.getByText(/APPROVED/i).first()).toBeVisible();

    siddharthMfaSecret = await loginAndEnrollOrVerifyMfa(
      docPage,
      siddharthEmail,
      PASSWORD
    );
    expect(siddharthMfaSecret.length).toBeGreaterThan(8);
    await expect(docPage).toHaveURL(/\/portal/);
    await docContext.close();

    // Admin signs in with isolated 2FA and inspects AI Verification Decisions Log
    const adminContext = await browser.newContext();
    const adminPage = await adminContext.newPage();
    adminMfaSecret = await loginAdminConsole(adminPage);

    await expect(adminPage.getByText('Dr. Siddharth Rao').first()).toBeVisible();
    await expect(adminPage.getByText('APPROVED').first()).toBeVisible();
    await adminContext.close();
  });

  test('Scenario 2: Qualification spoofing -> Auto-Cancel -> Admin Review Queue Confirm Cancel', async ({
    browser,
  }) => {
    const suffix = Date.now();
    const spoofEmail = `spoof.e2e.${suffix}@medifind.local`;

    const spoofContext = await browser.newContext();
    const spoofPage = await spoofContext.newPage();

    await registerStaffOnPortal(spoofPage, {
      roleCombo: 'DOCTOR::PHYSICIAN',
      fullName: 'Dr. Arjun Karthik',
      email: spoofEmail,
      staffIdRef: 'KMCH-EMP-SPOOF',
      department: 'Cardiology',
      primaryQual: 'MBBS',
      additionalQuals: 'DM (Cardiology)',
      designation: 'Consultant Cardiologist',
      regNumber: 'TNMC-99214',
      stateCouncil: 'Tamil Nadu Medical Council',
    });

    await expect(spoofPage.getByText(/CANCELLED|REQUEST_CANCELLED/i).first()).toBeVisible({
      timeout: 30_000,
    });

    // Attempting to visit protected /portal/rx/new must NOT grant portal access
    await spoofPage.goto('/portal/rx/new');
    await expect(spoofPage).not.toHaveURL(/\/portal\/rx\/new/);
    await spoofContext.close();

    // Admin opens Review Queue and confirms cancellation cleanly
    const adminContext = await browser.newContext();
    const adminPage = await adminContext.newPage();
    adminMfaSecret = await loginAdminConsole(adminPage, adminMfaSecret);

    await adminPage.goto('/admin/review-queue');
    await expect(adminPage.getByText('Dr. Arjun Karthik').first()).toBeVisible();
    await adminPage
      .getByPlaceholder(/Mandatory Admin review notes/i)
      .first()
      .fill('Verified registry lists MBBS only; DM Cardiology credential missing.');
    await adminPage.getByRole('button', { name: /Confirm Cancellation/i }).first().click();

    await expect(
      adminPage.getByText(/Confirmed cancellation recorded cleanly/i)
    ).toBeVisible();
    await adminContext.close();
  });

  test('Scenario 3: Doctor Rx Builder (Teleconsult block + Tamil PDF/QR) -> Pharmacist Dispense + Rule 65(11) lock', async ({
    browser,
  }) => {
    const suffix = Date.now();
    const pharmEmail = `karthik.pharm.e2e.${suffix}@medifind.local`;

    // 1. Register & verify KMCH-PHM-001 Hospital Pharmacist
    const pharmContext = await browser.newContext();
    const pharmPage = await pharmContext.newPage();
    await registerStaffOnPortal(pharmPage, {
      roleCombo: 'HOSPITAL_PHARMACIST::PHARMACIST',
      fullName: 'Karthik Pharmacist',
      email: pharmEmail,
      staffIdRef: 'KMCH-PHM-001',
      department: 'Hospital Pharmacy',
      primaryQual: 'B.Pharm',
      designation: 'Senior Clinical Pharmacist',
      regNumber: 'TNPC-2026-4001',
      stateCouncil: 'Tamil Nadu Pharmacy Council',
    });
    await expect(pharmPage.getByText(/APPROVED/i).first()).toBeVisible({
      timeout: 30_000,
    });
    await loginAndEnrollOrVerifyMfa(pharmPage, pharmEmail, PASSWORD);

    // 2. Doctor signs in on /portal/rx/new
    const docContext = await browser.newContext();
    const docPage = await docContext.newPage();
    await loginAndEnrollOrVerifyMfa(
      docPage,
      siddharthEmail,
      PASSWORD,
      siddharthMfaSecret
    );
    await docPage.goto('/portal/rx/new');

    await docPage.getByPlaceholder('Aarav Mehta').fill('Aarav Mehta');
    await docPage
      .getByPlaceholder('42 RS Puram, Coimbatore, Tamil Nadu')
      .fill('42 RS Puram, Coimbatore, Tamil Nadu');

    // Switch to TELECONSULT and pick MORPHINE SULFATE -> expect immediate blocker
    await docPage.getByRole('button', { name: 'Teleconsult' }).click();
    const medInput = docPage.getByPlaceholder(
      'Type generic or brand (e.g. Paracetamol, Alprazolam, Amoxicillin)...'
    );
    await medInput.fill('Morphine');
    const morphineHit = docPage.locator('button', { hasText: 'MORPHINE' }).first();
    await expect(morphineHit).toBeVisible();
    await morphineHit.click();

    await expect(
      docPage.getByText(/Teleconsult Prohibition Blocker/i)
    ).toBeVisible();
    await expect(
      docPage.getByRole('button', { name: /Sign, Lock & Generate PDF\/QR/i })
    ).toBeDisabled();

    // Remove Morphine row and switch to IN_PERSON + Tamil language (ta)
    await docPage.locator('button').filter({ has: docPage.locator('svg.lucide-trash-2') }).last().click();
    await docPage.getByRole('button', { name: 'In-Person' }).click();
    await docPage.locator('select').nth(1).selectOption('ta');

    // Sign & lock Rx and capture the signed QR claim URL from the API response
    const signResponsePromise = docPage.waitForResponse(
      (res) => res.url().includes('/sign') && res.request().method() === 'POST'
    );
    await docPage.getByRole('button', { name: /Sign, Lock & Generate PDF\/QR/i }).click();
    const signRes = await signResponsePromise;
    expect(signRes.status()).toBe(200);
    const signJson = await signRes.json();
    signedClaimUrl = signJson.qr.claim_url as string;
    signedOpaqueToken = signedClaimUrl.split('/rx/claim/')[1];
    expect(signedOpaqueToken.length).toBeGreaterThan(10);

    await docPage.waitForURL('**/portal/rx/**');
    await expect(docPage.getByText('SIGNED').first()).toBeVisible();
    await expect(docPage.locator('img[alt*="QR"], img[src^="data:image/png"]').first()).toBeVisible();

    // Verify signed PDF download returns valid application/pdf
    const pdfHref = await docPage.locator('a[href*="/v1/storage/download"]').first().getAttribute('href');
    expect(pdfHref).toBeTruthy();
    const pdfFetchRes = await docPage.request.get(pdfHref!);
    expect(pdfFetchRes.status()).toBe(200);
    expect(pdfFetchRes.headers()['content-type'] || '').toContain('application/pdf');
    expect((await pdfFetchRes.body()).byteLength).toBeGreaterThan(1000);
    await docContext.close();

    // 3. Hospital Pharmacist verifies QR -> dispense #1 succeeds -> dispense #2 hits Rule 65(11) cap
    await pharmPage.goto('/portal/pharmacy');
    await pharmPage
      .getByPlaceholder('https://medifind-remind.vercel.app/rx/claim/<token>')
      .fill(signedClaimUrl);
    await pharmPage.getByRole('button', { name: /Verify QR/i }).click();
    await expect(pharmPage.getByText('Patient: Aarav Mehta')).toBeVisible();

    await pharmPage.getByRole('button', { name: /Record Dispense/i }).click();
    await expect(pharmPage.getByText(/Recorded DISPENSED/i)).toBeVisible();

    // Second dispense must fail (Rule 65(11): allow_repeats=false -> max 1 dispense)
    await pharmPage.getByRole('button', { name: /Record Dispense/i }).click();
    await expect(pharmPage.getByText(/repeat|limit|maximum|exhausted|already/i)).toBeVisible();
    await pharmContext.close();
  });

  test('Scenario 4: Zero-PHI /rx/claim/[token] -> Patient Claim & Sync Deduplication -> DOCTOR_SHARE withdrawal hides adherence', async ({
    browser,
    request,
  }) => {
    // 1. Unauthenticated /rx/claim/[token] contains zero PHI/medicine names
    const publicContext = await browser.newContext();
    const publicPage = await publicContext.newPage();
    await publicPage.goto(`/rx/claim/${signedOpaqueToken}`);
    const bodyText = await publicPage.locator('body').innerText();
    expect(bodyText).toContain('Open Prescription in App');
    expect(bodyText).toContain(signedOpaqueToken);
    expect(bodyText).not.toContain('Aarav Mehta');
    expect(bodyText).not.toContain('PARACETAMOL');
    await publicContext.close();

    // 2. Patient logs in via isolated V2 patient auth, claims Rx with explicit DOCTOR_SHARE, and syncs offline UUID twice
    const pLogin = await request.post(`${BACKEND_URL}/api/v1/auth/patient/login`, {
      data: { identifier: 'patient@medifind.local', password: 'Password123!' },
    });
    expect(pLogin.status()).toBe(200);
    const { token: patientJwt } = await pLogin.json();
    expect(patientJwt).toBeTruthy();

    const claimRes = await request.post(`${BACKEND_URL}/api/v1/patient/rx/claim-qr`, {
      headers: { Authorization: `Bearer ${patientJwt}` },
      data: {
        qr_token_or_url: signedClaimUrl,
        grant_doctor_share: true,
        activate_alarms: true,
        language: 'ta',
      },
    });
    expect(claimRes.status()).toBe(200);
    const claimJson = await claimRes.json();
    const scheduleId = claimJson.schedules[0].id as string;

    const eventUuid = crypto.randomUUID();
    const eventPayload = {
      events: [
        {
          client_event_uuid: eventUuid,
          schedule_id: scheduleId,
          action: 'TAKEN',
          scheduled_at: new Date().toISOString(),
          acted_at: new Date().toISOString(),
        },
      ],
    };

    const sync1 = await request.post(`${BACKEND_URL}/api/v1/patient/adherence/sync`, {
      headers: { Authorization: `Bearer ${patientJwt}` },
      data: eventPayload,
    });
    expect(sync1.status()).toBe(200);
    expect((await sync1.json()).synced_count).toBe(1);

    const sync2 = await request.post(`${BACKEND_URL}/api/v1/patient/adherence/sync`, {
      headers: { Authorization: `Bearer ${patientJwt}` },
      data: eventPayload,
    });
    expect(sync2.status()).toBe(200);
    const sync2Json = await sync2.json();
    expect(sync2Json.synced_count).toBe(0);
    expect(sync2Json.deduplicated_count).toBe(1);

    // 3. Doctor /portal/adherence shows Aarav Mehta while DOCTOR_SHARE is active
    const docContext = await browser.newContext();
    const docPage = await docContext.newPage();
    await loginAndEnrollOrVerifyMfa(
      docPage,
      siddharthEmail,
      PASSWORD,
      siddharthMfaSecret
    );
    await docPage.goto('/portal/adherence');
    await expect(docPage.getByText('Aarav Mehta').first()).toBeVisible();

    // 4. Patient withdraws DOCTOR_SHARE -> Doctor /portal/adherence immediately hides patient
    const withdrawRes = await request.post(
      `${BACKEND_URL}/api/v1/patient/consents/DOCTOR_SHARE/withdraw`,
      {
        headers: { Authorization: `Bearer ${patientJwt}` },
        data: { channel: 'MOBILE_APP', language: 'ta' },
      }
    );
    expect(withdrawRes.status()).toBe(200);

    await docPage.reload();
    await expect(
      docPage.getByText(/No patients have active DOCTOR_SHARE consent/i)
    ).toBeVisible();
    await docContext.close();
  });

  test('Scenario 5: Hospital Admin marks Dr. Siddharth Rao RESIGNED -> live session immediately revoked', async ({
    browser,
  }) => {
    const suffix = Date.now();
    const hospAdminEmail = `hosp.admin.e2e.${suffix}@medifind.local`;

    // 1. Keep Dr. Siddharth Rao signed in on a live /portal session
    const docContext: BrowserContext = await browser.newContext();
    const docPage = await docContext.newPage();
    await loginAndEnrollOrVerifyMfa(
      docPage,
      siddharthEmail,
      PASSWORD,
      siddharthMfaSecret
    );
    await expect(docPage).toHaveURL(/\/portal/);

    // 2. Register & approve Hospital Admin KMCH-ADM-001
    const haContext = await browser.newContext();
    const haPage = await haContext.newPage();
    await registerStaffOnPortal(haPage, {
      roleCombo: 'HOSPITAL_ADMIN::HOSPITAL_ADMIN',
      fullName: 'Meenakshi Hospital Admin',
      email: hospAdminEmail,
      staffIdRef: 'KMCH-ADM-001',
      department: 'Administration',
      primaryQual: 'MHA',
      designation: 'Hospital Directory Administrator',
    });
    await expect(haPage.getByText(/APPROVED/i).first()).toBeVisible({
      timeout: 30_000,
    });
    await loginAndEnrollOrVerifyMfa(haPage, hospAdminEmail, PASSWORD);

    // 3. Hospital Admin marks KMCH-EMP-442 (Dr. Siddharth Rao) RESIGNED
    await haPage.goto('/portal/hospital-admin');
    const row = haPage
      .locator('div.divide-y > div', { hasText: 'KMCH-EMP-442' })
      .first();
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: 'Offboard' }).click();
    await haPage.getByRole('button', { name: 'Mark RESIGNED' }).click();
    await expect(row.getByText('RESIGNED')).toBeVisible();
    await haContext.close();

    // 4. Dr. Siddharth Rao's live session is immediately revoked
    const statusCheck = await docPage.request.get('/api/bff/v1/doctor/verified-status');
    expect(statusCheck.status()).toBe(401);

    await docPage.goto('/portal/rx/new');
    await expect(docPage).toHaveURL(/\/login/);
    await docContext.close();
  });

  test('Scenario 6 (Check 2): Live CSP, security headers, App Links, and BFF HEAD/stream check without CSP errors', async ({
    browser,
    request,
  }) => {
    // 1. Check .well-known App Links routes return 200 application/json with no redirect
    for (const wellKnownPath of [
      '/.well-known/assetlinks.json',
      '/.well-known/apple-app-site-association',
    ]) {
      const res = await request.get(wellKnownPath, { maxRedirects: 0 });
      expect(res.status()).toBe(200);
      expect(res.headers()['content-type'] || '').toContain('application/json');
    }

    // 2. Check security headers & CSP directives on /login, /register, /admin/ai-decisions, and /portal/rx/[id]
    const context = await browser.newContext();
    const page = await context.newPage();
    const cspViolations: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error' && /content security policy|csp/i.test(msg.text())) {
        cspViolations.push(msg.text());
      }
    });
    page.on('pageerror', (err) => cspViolations.push(err.message));

    for (const route of ['/login', '/register']) {
      const resp = await page.goto(route);
      expect(resp?.status()).toBe(200);
      const headers = resp!.headers();
      const csp = headers['content-security-policy'] || '';
      expect(csp).toContain('https://challenges.cloudflare.com');
      expect(csp).toContain('data: blob:');
      expect(csp).toContain("frame-ancestors 'none'");
      expect(csp).not.toContain("'unsafe-eval'");
      expect(csp).not.toMatch(/\s\*(;|$)/);
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(headers['x-frame-options']).toBe('DENY');
      expect(headers['strict-transport-security']).toContain('max-age=31536000');
    }

    // Check authenticated /admin/ai-decisions & /portal/rx/[id] render without CSP errors
    await loginAdminConsole(page, adminMfaSecret);
    await expect(
      page.getByRole('heading', { name: 'AI Verification Decisions Log' })
    ).toBeVisible();
    await context.close();

    const docContext = await browser.newContext();
    const docPage = await docContext.newPage();
    docPage.on('console', (msg) => {
      if (msg.type() === 'error' && /content security policy|csp/i.test(msg.text())) {
        cspViolations.push(msg.text());
      }
    });
    await loginAndEnrollOrVerifyMfa(docPage, 'doctor@medifind.local', 'Password123!');
    await docPage.goto('/portal/rx/new');
    const rxRes = await docPage.request.get('/api/bff/v1/doctor/rx?status=SIGNED');
    expect(rxRes.status()).toBe(200);
    const rxJson = await rxRes.json();
    const firstRxId = rxJson.prescriptions?.[0]?.id;
    if (firstRxId) {
      await docPage.goto(`/portal/rx/${firstRxId}`);
      await expect(docPage.locator('img[src^="data:image/png"]').first()).toBeVisible();
      const pdfHref = await docPage
        .locator('a[href*="/v1/storage/download"]')
        .first()
        .getAttribute('href');
      if (pdfHref) {
        const headRes = await docPage.request.head(pdfHref);
        expect(headRes.status()).toBe(200);
        expect(headRes.headers()['content-type'] || '').toContain('application/pdf');
      }
    }
    await docContext.close();

    expect(cspViolations).toEqual([]);
  });
});
