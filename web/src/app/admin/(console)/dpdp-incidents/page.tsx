'use client';

import { useCallback, useEffect, useState } from 'react';
import { ShieldAlert, Clock } from 'lucide-react';

interface IncidentRow {
  id: string;
  title: string;
  severity: string;
  description: string;
  status: string;
  dpb_report_deadline: string;
  initial_intimation_sent_at: string | null;
  dpb_detailed_report_sent_at: string | null;
  principals_notified_at: string | null;
}

interface GrievanceRow {
  id: string;
  category: string;
  description: string;
  status: string;
  due_at: string;
}

export default function AdminDpdpIncidentsPage() {
  const [incidents, setIncidents] = useState<IncidentRow[]>([]);
  const [grievances, setGrievances] = useState<GrievanceRow[]>([]);
  const [title, setTitle] = useState('');
  const [severity, setSeverity] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>('HIGH');
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    const [incRes, grvRes] = await Promise.all([
      fetch('/api/bff/v1/admin/incidents', { cache: 'no-store' }),
      fetch('/api/bff/v1/admin/grievances', { cache: 'no-store' }),
    ]);
    const incData = await incRes.json();
    const grvData = await grvRes.json();
    if (incRes.ok) setIncidents(incData.incidents || []);
    if (grvRes.ok) setGrievances(grvData.grievances || []);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadAll();
    }, 0);
    return () => clearTimeout(t);
  }, [loadAll]);

  async function handleCreateIncident(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch('/api/bff/v1/admin/incidents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, severity, description, initial_intimation_sent: true }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data?.error?.message || 'Failed to log incident.');
      return;
    }
    setTitle('');
    setDescription('');
    await loadAll();
  }

  async function markStage(id: string, field: 'mark_dpb_detailed_report_sent' | 'mark_principals_notified') {
    await fetch(`/api/bff/v1/admin/incidents/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ [field]: true, status: 'REPORTED' }),
    });
    await loadAll();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">DPDP Rule 7 (72h Breach) &amp; Grievances</h1>
        <p className="text-xs text-slate-600 mt-0.5">
          Track 72-hour Data Protection Board reporting deadlines and 90-day Data Principal grievances.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
      )}

      <form onSubmit={handleCreateIncident} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
        <div className="text-sm font-bold flex items-center gap-2 text-red-800">
          <ShieldAlert className="w-4 h-4" /> Log Security Incident (Starts 72h DPB Clock)
        </div>
        <div className="grid sm:grid-cols-3 gap-3">
          <input
            type="text"
            required
            minLength={4}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Incident Title"
            className="sm:col-span-2 rounded-xl border border-slate-300 px-3 py-2 text-xs"
          />
          <select
            value={severity}
            onChange={(e) => setSeverity(e.target.value as typeof severity)}
            className="rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white"
          >
            <option value="LOW">LOW</option>
            <option value="MEDIUM">MEDIUM</option>
            <option value="HIGH">HIGH</option>
            <option value="CRITICAL">CRITICAL</option>
          </select>
        </div>
        <textarea
          required
          minLength={10}
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Incident scope and containment description..."
          className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs"
        />
        <button type="submit" className="rounded-xl bg-red-700 text-white px-4 py-2 text-xs font-semibold">
          Log Incident
        </button>
      </form>

      <div className="space-y-3">
        {incidents.map((inc) => (
          <div key={inc.id} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-sm text-slate-900">
                [{inc.severity}] {inc.title}
              </div>
              <div className="inline-flex items-center gap-1 text-red-700 font-semibold">
                <Clock className="w-3.5 h-3.5" />
                72h Deadline: {new Date(inc.dpb_report_deadline).toLocaleString()}
              </div>
            </div>
            <p className="text-slate-700">{inc.description}</p>
            <div className="flex flex-wrap gap-2 pt-1">
              <span className="px-2 py-0.5 rounded bg-slate-100">
                Initial Intimation: {inc.initial_intimation_sent_at ? 'SENT' : 'PENDING'}
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-100">
                DPB Report: {inc.dpb_detailed_report_sent_at ? 'SENT' : 'PENDING'}
              </span>
              <span className="px-2 py-0.5 rounded bg-slate-100">
                Principals Notified: {inc.principals_notified_at ? 'YES' : 'NO'}
              </span>
              {!inc.dpb_detailed_report_sent_at && (
                <button
                  type="button"
                  onClick={() => markStage(inc.id, 'mark_dpb_detailed_report_sent')}
                  className="rounded bg-slate-900 text-white px-2.5 py-0.5 font-semibold"
                >
                  Mark DPB Report Sent
                </button>
              )}
              {!inc.principals_notified_at && (
                <button
                  type="button"
                  onClick={() => markStage(inc.id, 'mark_principals_notified')}
                  className="rounded bg-[#0a4f46] text-white px-2.5 py-0.5 font-semibold"
                >
                  Mark Principals Notified
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 font-semibold text-sm text-slate-900">
          DPDP Grievance Tickets ({grievances.length})
        </div>
        <div className="divide-y divide-slate-100">
          {grievances.map((g) => (
            <div key={g.id} className="px-5 py-3 text-xs flex justify-between gap-4">
              <div>
                <strong>{g.category}</strong> — {g.description}
              </div>
              <div className="whitespace-nowrap">
                <strong>{g.status}</strong> · Due {new Date(g.due_at).toLocaleDateString()}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
