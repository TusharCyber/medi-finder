'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ShieldQuestion } from 'lucide-react';

export default function MfaRecoveryPage() {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [reason, setReason] = useState('');
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setResult(null);

    const res = await fetch('/api/bff/v1/auth/doctor/mfa-recovery-request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password, reason }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data?.error?.message || 'Unable to submit MFA recovery request.');
      return;
    }
    setResult(
      `MFA Recovery Request submitted (${data.request_id}). An administrator must approve your reset before re-enrolling 2FA.`
    );
  }

  return (
    <main className="min-h-screen flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-sm p-8 space-y-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#0a4f46]">
          <ShieldQuestion className="w-4 h-4" /> Lost Authenticator / Backup Codes
        </div>
        <h1 className="text-xl font-bold text-slate-900">Request MFA Reset</h1>
        <p className="text-xs text-slate-600">
          For security, MFA recovery requires verified credentials and explicit Admin approval.
        </p>

        {result && (
          <div className="rounded-xl bg-[#e6f2ee] text-[#0a4f46] px-4 py-3 text-sm">{result}</div>
        )}
        {error && (
          <div className="rounded-xl bg-red-50 text-red-800 px-4 py-3 text-sm">{error}</div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <input
            type="text"
            required
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            placeholder="Hospital Login ID or Email"
            className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
          />
          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Account Password"
            className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
          />
          <textarea
            required
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Explain why MFA needs resetting (e.g. lost hardware device)"
            className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
          />
          <button
            type="submit"
            className="w-full rounded-xl bg-[#0a4f46] text-white py-2.5 text-sm font-semibold"
          >
            Submit MFA Recovery Request
          </button>
        </form>

        <Link href="/login" className="inline-flex items-center gap-1 text-xs text-slate-600 hover:underline">
          <ArrowLeft className="w-3.5 h-3.5" /> Back to Sign In
        </Link>
      </div>
    </main>
  );
}
