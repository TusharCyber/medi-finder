'use client';

import { useCallback, useEffect, useState } from 'react';

interface RecoveryRow {
  id: string;
  full_name: string;
  email: string;
  doctor_login_id: string | null;
  hospital_code: string | null;
  reason: string;
  status: string;
  created_at: string;
}

export default function AdminMfaRecoveryPage() {
  const [rows, setRows] = useState<RecoveryRow[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadRows = useCallback(async () => {
    const res = await fetch('/api/bff/v1/admin/mfa-recovery-requests', { cache: 'no-store' });
    const data = await res.json();
    if (res.ok && Array.isArray(data.mfa_recovery_requests)) {
      setRows(data.mfa_recovery_requests);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadRows();
    }, 0);
    return () => clearTimeout(t);
  }, [loadRows]);

  async function resolveRequest(id: string, decision: 'APPROVED_RESET' | 'DENIED') {
    setError(null);
    setMsg(null);
    const admin_notes = (notes[id] || '').trim();
    if (admin_notes.length < 4) {
      setError('Admin notes (>= 4 chars) required.');
      return;
    }
    const res = await fetch(`/api/bff/v1/admin/mfa-recovery-requests/${id}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision, admin_notes }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data?.error?.message || 'Failed to resolve request.');
      return;
    }
    setMsg(`MFA recovery request marked ${decision}.`);
    await loadRows();
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-slate-900">MFA Recovery Queue</h1>
      {error && <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>}
      {msg && <div className="rounded-xl border border-emerald-200 bg-[#e6f2ee] px-4 py-3 text-sm text-[#0a4f46]">{msg}</div>}

      <div className="space-y-3">
        {rows.length === 0 ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
            No MFA recovery requests found.
          </div>
        ) : (
          rows.map((r) => (
            <div key={r.id} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
              <div className="flex justify-between text-sm">
                <div>
                  <strong>{r.full_name}</strong> ({r.doctor_login_id || r.email}) · {r.hospital_code || '-'}
                  <div className="text-xs text-slate-600 mt-1">{r.reason}</div>
                </div>
                <span className="text-xs font-bold">{r.status}</span>
              </div>
              {r.status === 'OPEN' && (
                <div className="flex flex-wrap gap-2 pt-2">
                  <input
                    type="text"
                    value={notes[r.id] || ''}
                    onChange={(e) => setNotes((prev) => ({ ...prev, [r.id]: e.target.value }))}
                    placeholder="Admin verification note"
                    className="flex-1 min-w-[200px] rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => resolveRequest(r.id, 'APPROVED_RESET')}
                    className="rounded-xl bg-[#0a4f46] text-white px-4 py-1.5 text-xs font-semibold"
                  >
                    Approve MFA Reset
                  </button>
                  <button
                    type="button"
                    onClick={() => resolveRequest(r.id, 'DENIED')}
                    className="rounded-xl bg-red-700 text-white px-4 py-1.5 text-xs font-semibold"
                  >
                    Deny
                  </button>
                </div>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
