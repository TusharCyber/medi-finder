'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, KeyRound } from 'lucide-react';

export default function ForgotPasswordPage() {
  const [identifier, setIdentifier] = useState('');
  const [token, setToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [mode, setMode] = useState<'request' | 'reset'>('request');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleRequest(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch('/api/bff/v1/auth/doctor/forgot-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data?.error?.message || 'Unable to process request.');
      return;
    }
    setMessage(data.message || 'If an eligible account exists, reset instructions were sent.');
    setMode('reset');
  }

  async function handleReset(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch('/api/bff/v1/auth/doctor/reset-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, new_password: newPassword }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data?.error?.message || 'Reset failed.');
      return;
    }
    setMessage('Password updated cleanly. Your existing MFA remains active. Sign in now.');
  }

  return (
    <main className="min-h-screen flex items-center justify-center px-4 py-12">
      <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-sm p-8 space-y-5">
        <div className="flex items-center gap-2 text-sm font-semibold text-[#0a4f46]">
          <KeyRound className="w-4 h-4" /> Hospital Account Password Recovery
        </div>
        <h1 className="text-xl font-bold text-slate-900">
          {mode === 'request' ? 'Request Password Reset' : 'Complete Password Reset'}
        </h1>

        {message && (
          <div className="rounded-xl bg-[#e6f2ee] text-[#0a4f46] px-4 py-3 text-sm">{message}</div>
        )}
        {error && (
          <div className="rounded-xl bg-red-50 text-red-800 px-4 py-3 text-sm">{error}</div>
        )}

        {mode === 'request' ? (
          <form onSubmit={handleRequest} className="space-y-4">
            <input
              type="text"
              required
              value={identifier}
              onChange={(e) => setIdentifier(e.target.value)}
              placeholder="Hospital Login ID or Email"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
            />
            <button
              type="submit"
              className="w-full rounded-xl bg-[#0a4f46] text-white py-2.5 text-sm font-semibold"
            >
              Send Reset Token
            </button>
          </form>
        ) : (
          <form onSubmit={handleReset} className="space-y-4">
            <input
              type="text"
              required
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="Paste password reset token"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm font-mono"
            />
            <input
              type="password"
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="New strong password (12+ chars recommended)"
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
            />
            <button
              type="submit"
              className="w-full rounded-xl bg-[#0a4f46] text-white py-2.5 text-sm font-semibold"
            >
              Reset Password
            </button>
          </form>
        )}

        <div className="flex justify-between text-xs text-slate-600 pt-2">
          <Link href="/login" className="inline-flex items-center gap-1 hover:underline">
            <ArrowLeft className="w-3.5 h-3.5" /> Back to Sign In
          </Link>
          <button
            type="button"
            onClick={() => setMode(mode === 'request' ? 'reset' : 'request')}
            className="text-[#0a4f46] font-semibold hover:underline"
          >
            {mode === 'request' ? 'Have a token?' : 'Request new token'}
          </button>
        </div>
      </div>
    </main>
  );
}
