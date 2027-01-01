'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import QRCode from 'qrcode';
import { ShieldCheck, AlertTriangle, ArrowRight } from 'lucide-react';

export default function MfaSetupPage() {
  const router = useRouter();
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [manualKey, setManualKey] = useState<string | null>(null);
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);

  useEffect(() => {
    async function initSetup() {
      try {
        const res = await fetch('/api/session/mfa-setup', { method: 'POST' });
        const data = await res.json();
        if (!res.ok) {
          setError(data?.error?.message || 'Unable to start MFA enrollment. Please sign in first.');
          setLoading(false);
          return;
        }
        setManualKey(data.manual_key || null);
        setBackupCodes(Array.isArray(data.backup_codes) ? data.backup_codes : []);
        if (data.otpauth_uri) {
          const url = await QRCode.toDataURL(data.otpauth_uri, { width: 220, margin: 1 });
          setQrDataUrl(url);
        }
      } catch {
        setError('Network error initializing MFA enrollment.');
      } finally {
        setLoading(false);
      }
    }
    initSetup();
  }, []);

  async function handleVerify(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setVerifying(true);
    try {
      const res = await fetch('/api/session/mfa-verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: code.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || 'Invalid authenticator code.');
        return;
      }
      router.push('/portal');
    } catch {
      setError('Failed to verify authenticator code.');
    } finally {
      setVerifying(false);
    }
  }

  return (
    <main className="min-h-screen py-12 px-4">
      <div className="max-w-lg mx-auto bg-white rounded-2xl border border-slate-200 shadow-sm p-8 space-y-6">
        <div className="space-y-1">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0a4f46] bg-[#e6f2ee] px-3 py-1 rounded-full">
            <ShieldCheck className="w-3.5 h-3.5" /> Mandatory TOTP 2FA Enrollment
          </div>
          <h1 className="text-2xl font-bold text-slate-900 mt-2">Configure Authenticator App</h1>
          <p className="text-sm text-slate-600">
            Scan the QR code below with Google Authenticator, Authy, or 1Password before accessing clinical tools.
          </p>
        </div>

        {loading && <div className="text-sm text-slate-500">Generating 2FA enrollment secret...</div>}

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        {!loading && qrDataUrl && (
          <div className="space-y-5">
            <div className="flex flex-col items-center bg-slate-50 border border-slate-200 rounded-xl p-5 space-y-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qrDataUrl} alt="TOTP MFA QR Code" className="w-44 h-44 rounded-lg border border-slate-200 bg-white p-2" />
              {manualKey && (
                <div className="text-center">
                  <div className="text-[11px] uppercase font-semibold text-slate-500">Manual Base32 Key</div>
                  <div className="font-mono text-xs font-bold text-slate-900 mt-0.5 break-all">{manualKey}</div>
                </div>
              )}
            </div>

            {backupCodes.length > 0 && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 space-y-2">
                <div className="flex items-center gap-2 text-xs font-bold text-amber-900 uppercase">
                  <AlertTriangle className="w-4 h-4" /> Save One-Time Printable Backup Codes Now
                </div>
                <p className="text-xs text-amber-800">
                  These single-use codes are shown ONLY once. Store them securely offline.
                </p>
                <div className="grid grid-cols-2 gap-2 font-mono text-xs bg-white border border-amber-200 rounded-lg p-3">
                  {backupCodes.map((bc) => (
                    <div key={bc}>{bc}</div>
                  ))}
                </div>
              </div>
            )}

            <form onSubmit={handleVerify} className="space-y-3">
              <label className="block text-xs font-semibold text-slate-700 uppercase">
                Enter First 6-Digit Code to Activate
              </label>
              <input
                type="text"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="123456"
                className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono tracking-widest"
              />
              <button
                type="submit"
                disabled={verifying}
                className="w-full rounded-xl bg-[#0a4f46] text-white py-2.5 text-sm font-semibold hover:bg-[#083d36] disabled:opacity-50 flex items-center justify-center gap-2"
              >
                {verifying ? 'Activating 2FA...' : 'Verify & Open Portal'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </div>
        )}
      </div>
    </main>
  );
}
