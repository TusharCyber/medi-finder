'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ShieldAlert,
  KeyRound,
  Stethoscope,
  ArrowRight,
  Lock,
  CheckCircle2,
} from 'lucide-react';

export default function PortalLoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [mfaStep, setMfaStep] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [useBackupCode, setUseBackupCode] = useState(false);
  const [doctorLoginId, setDoctorLoginId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [portalHint, setPortalHint] = useState<string | null>(null);
  const [revokedNotice, setRevokedNotice] = useState<string | null>(null);
  const [lockoutSeconds, setLockoutSeconds] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleLoginSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setPortalHint(null);
    setRevokedNotice(null);
    setLockoutSeconds(null);
    setLoading(true);

    try {
      const res = await fetch('/api/session/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password }),
      });
      const data = await res.json();

      if (!res.ok) {
        const code = data?.error?.code;
        const msg = data?.error?.message || 'Sign in failed';
        if (code === 'NON_DOCTOR_FORBIDDEN') {
          setPortalHint(data?.error?.details?.portal_hint || 'MAIN_PORTAL');
          setErrorMsg(msg);
          return;
        }
        if (code === 'ACCESS_REVOKED_HOSPITAL_DIRECTORY' || code === 'ACCOUNT_SUSPENDED' || code === 'HOSPITAL_SUSPENDED') {
          setRevokedNotice(msg);
          return;
        }
        if (code === 'ACCOUNT_TEMPORARILY_LOCKED') {
          setLockoutSeconds(data?.error?.details?.retry_after_seconds || 60);
          setErrorMsg(msg);
          return;
        }
        setErrorMsg(msg);
        return;
      }

      if (data.next_step === 'VERIFICATION_IN_PROGRESS' || data.next_step === 'REQUEST_CANCELLED') {
        router.push('/verification-status');
        return;
      }

      if (data.next_step === 'MFA_SETUP_REQUIRED') {
        router.push('/mfa-setup');
        return;
      }

      if (data.next_step === 'MFA_CHALLENGE') {
        setDoctorLoginId(data.doctor_login_id || null);
        setMfaStep(true);
        return;
      }

      if (data.next_step === 'PORTAL_HOME') {
        router.push('/portal');
      }
    } catch {
      setErrorMsg('Unable to reach authentication service.');
    } finally {
      setLoading(false);
    }
  }

  async function handleMfaVerify(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    setLoading(true);
    try {
      const res = await fetch('/api/session/mfa-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: totpCode.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setErrorMsg(data?.error?.message || 'Invalid MFA verification code.');
        return;
      }
      router.push('/portal');
    } catch {
      setErrorMsg('MFA verification request failed.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-sm p-8 space-y-6">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-[#0a4f46] bg-[#e6f2ee] px-3 py-1 rounded-full">
            <Stethoscope className="w-3.5 h-3.5" />
            Hospital Staff &amp; Doctor Portal
          </div>
          <h1 className="text-2xl font-bold text-slate-900">
            {mfaStep ? 'Two-Factor Verification' : 'Sign In to Clinical Portal'}
          </h1>
          <p className="text-sm text-slate-600">
            {mfaStep
              ? 'Enter the 6-digit authenticator code or a single-use backup code.'
              : 'Use your Hospital-Issued Login ID (e.g. MFR-DOC-...) or registered email.'}
          </p>
        </div>

        {revokedNotice && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900 space-y-1">
            <div className="font-semibold flex items-center gap-2">
              <Lock className="w-4 h-4" /> Hospital Access Revoked
            </div>
            <p>{revokedNotice}</p>
          </div>
        )}

        {portalHint && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 space-y-2">
            <div className="font-semibold flex items-center gap-2">
              <ShieldAlert className="w-4 h-4" /> Wrong Portal Account ({portalHint})
            </div>
            <p>{errorMsg}</p>
            {portalHint === 'ADMIN_CONSOLE' && (
              <Link href="/admin/login" className="inline-block font-semibold underline">
                Go to Platform Admin Console →
              </Link>
            )}
          </div>
        )}

        {errorMsg && !portalHint && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {errorMsg}
            {lockoutSeconds !== null && (
              <div className="text-xs mt-1 font-medium">Retry available in ~{lockoutSeconds}s.</div>
            )}
          </div>
        )}

        {!mfaStep ? (
          <form onSubmit={handleLoginSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wide mb-1.5">
                Hospital Login ID or Email
              </label>
              <input
                type="text"
                required
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder="MFR-DOC-HOSP-CBE-001-0001 or doctor@hospital.org"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#0a4f46]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wide mb-1.5">
                Password
              </label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-[#0a4f46]"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-[#0a4f46] text-white py-2.5 text-sm font-semibold hover:bg-[#083d36] disabled:opacity-50 flex items-center justify-center gap-2 transition"
            >
              {loading ? 'Verifying...' : 'Continue'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        ) : (
          <form onSubmit={handleMfaVerify} className="space-y-4">
            {doctorLoginId && (
              <div className="rounded-xl bg-[#e6f2ee] px-3.5 py-2.5 text-xs text-[#0a4f46] flex items-center gap-2 font-medium">
                <CheckCircle2 className="w-4 h-4" />
                Verified ID: <span className="font-mono font-bold">{doctorLoginId}</span>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wide mb-1.5">
                {useBackupCode ? 'Single-Use Backup Code' : '6-Digit Authenticator Code'}
              </label>
              <input
                type="text"
                required
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                placeholder={useBackupCode ? 'ABCD-1234' : '123456'}
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono tracking-widest focus:outline-none focus:ring-2 focus:ring-[#0a4f46]"
              />
            </div>

            <button
              type="button"
              onClick={() => {
                setUseBackupCode((v) => !v);
                setTotpCode('');
              }}
              className="text-xs font-semibold text-[#0a4f46] hover:underline flex items-center gap-1"
            >
              <KeyRound className="w-3.5 h-3.5" />
              {useBackupCode ? 'Use 6-digit Authenticator app instead' : 'Use a single-use backup code'}
            </button>

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-[#0a4f46] text-white py-2.5 text-sm font-semibold hover:bg-[#083d36] disabled:opacity-50 transition"
            >
              {loading ? 'Verifying 2FA...' : 'Verify & Enter Portal'}
            </button>
          </form>
        )}

        <div className="pt-4 border-t border-slate-200 flex flex-wrap justify-between gap-2 text-xs text-slate-600">
          <Link href="/register" className="font-semibold text-[#0a4f46] hover:underline">
            New Staff Registration
          </Link>
          <div className="flex gap-3">
            <Link href="/forgot-password" className="hover:underline">
              Forgot Password
            </Link>
            <Link href="/mfa-recovery" className="hover:underline">
              Lost MFA
            </Link>
          </div>
        </div>
      </div>
    </main>
  );
}
