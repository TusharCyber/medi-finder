'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { ShieldCheck, ArrowRight } from 'lucide-react';
import { NEXT_PUBLIC_ENABLE_DOCTOR_PORTAL } from '@/lib/featureFlags';

export default function AdminLoginPage() {
  const router = useRouter();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [step, setStep] = useState<'login' | 'enroll' | 'verify'>('login');
  const [qrUrl, setQrUrl] = useState<string | null>(null);
  const [manualKey, setManualKey] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/session/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ identifier, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || 'Admin login failed.');
        return;
      }
      if (data.mfa_setup_required) {
        const enrRes = await fetch('/api/session/admin/mfa-enroll', { method: 'POST' });
        const enrData = await enrRes.json();
        if (!enrRes.ok) {
          setError(enrData?.error?.message || 'Failed to start Admin 2FA setup.');
          return;
        }
        setManualKey(enrData.manual_key || null);
        if (enrData.otpauth_uri) {
          setQrUrl(await QRCode.toDataURL(enrData.otpauth_uri, { width: 200, margin: 1 }));
        }
        setStep('enroll');
      } else {
        setStep('verify');
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/session/admin/mfa-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || 'Invalid 2FA code.');
        return;
      }
      router.push(
        NEXT_PUBLIC_ENABLE_DOCTOR_PORTAL
          ? '/admin/ai-decisions'
          : '/admin/audit-logs'
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="min-h-screen flex items-center justify-center px-4 py-12 bg-slate-900">
      <div className="w-full max-w-md bg-white rounded-2xl p-8 space-y-6 shadow-xl">
        <div>
          <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0a4f46] bg-[#e6f2ee] px-3 py-1 rounded-full">
            <ShieldCheck className="w-3.5 h-3.5" /> Isolated Platform Admin 2FA
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mt-2">Admin Console Sign In</h1>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        {step === 'login' ? (
          <form onSubmit={handleLogin} className="space-y-4">
            <input
              type="text"
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="Admin email"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
            />
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Admin password"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
            />
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-slate-900 text-white py-2.5 text-sm font-semibold flex items-center justify-center gap-2"
            >
              {loading ? 'Checking...' : 'Continue to 2FA'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerify} className="space-y-4">
            {step === 'enroll' && qrUrl && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 flex flex-col items-center space-y-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={qrUrl} alt="Admin 2FA QR" className="w-40 h-40 bg-white p-1 rounded" />
                {manualKey && <div className="font-mono text-xs break-all">{manualKey}</div>}
              </div>
            )}
            <input
              type="text"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="6-digit TOTP or backup code"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono tracking-widest"
            />
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-xl bg-[#0a4f46] text-white py-2.5 text-sm font-semibold"
            >
              {loading ? 'Verifying...' : 'Open Admin Console'}
            </button>
          </form>
        )}
      </div>
    </main>
  );
}
