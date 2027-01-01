'use client';

import { useEffect, useState } from 'react';
import { Activity, AlertCircle } from 'lucide-react';

interface AdherenceRow {
  patient_profile_id: string;
  patient_code: string;
  patient_name: string;
  adherence_7d_percent: number;
  adherence_30d_percent: number;
  total_7d: number;
  taken_7d: number;
  total_30d: number;
  taken_30d: number;
  missed_30d: number;
  skipped_30d: number;
}

export default function AdherenceMonitorPage() {
  const [rows, setRows] = useState<AdherenceRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/bff/v1/doctor/adherence/summary', { cache: 'no-store' })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d?.error?.message || 'Unable to load consented adherence');
        setRows(Array.isArray(d.summaries) ? d.summaries : []);
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Consented Patient Adherence</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Shows 7-day and 30-day adherence strictly for patients with active DPDP <code>DOCTOR_SHARE</code> consent.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {loading ? (
        <div className="text-sm text-slate-500">Loading adherence summaries...</div>
      ) : rows.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
          No patients have active <code>DOCTOR_SHARE</code> consent linked right now.
        </div>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {rows.map((r) => (
            <div key={r.patient_profile_id} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
              <div className="flex items-start justify-between">
                <div>
                  <div className="font-bold text-slate-900">{r.patient_name}</div>
                  <div className="font-mono text-xs text-slate-500">{r.patient_code}</div>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-full bg-[#e6f2ee] text-[#0a4f46]">
                  <Activity className="w-3.5 h-3.5" /> {r.adherence_30d_percent}% (30d)
                </span>
              </div>

              <div className="space-y-2 text-xs">
                <div>
                  <div className="flex justify-between mb-1">
                    <span>7-Day Adherence ({r.taken_7d}/{r.total_7d} doses)</span>
                    <strong>{r.adherence_7d_percent}%</strong>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-[#0a4f46]"
                      style={{ width: `${Math.min(100, r.adherence_7d_percent)}%` }}
                    />
                  </div>
                </div>
                <div>
                  <div className="flex justify-between mb-1">
                    <span>30-Day Adherence ({r.taken_30d}/{r.total_30d} doses)</span>
                    <strong>{r.adherence_30d_percent}%</strong>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full bg-emerald-600"
                      style={{ width: `${Math.min(100, r.adherence_30d_percent)}%` }}
                    />
                  </div>
                </div>
              </div>

              {(r.missed_30d > 0 || r.skipped_30d > 0) && (
                <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  Missed: <strong>{r.missed_30d}</strong> · Skipped: <strong>{r.skipped_30d}</strong> in last 30 days
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
