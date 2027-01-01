'use client';

import { useEffect, useState } from 'react';

interface AuditRow {
  id: string;
  actor_user_id: number | null;
  actor_role: string;
  action: string;
  target_type: string;
  target_id: string | null;
  metadata_json: Record<string, unknown>;
  created_at: string;
}

export default function AdminAuditLogsPage() {
  const [logs, setLogs] = useState<AuditRow[]>([]);
  const [actionFilter, setActionFilter] = useState('');

  useEffect(() => {
    const qs = actionFilter.trim()
      ? `?action=${encodeURIComponent(actionFilter.trim())}`
      : '';
    fetch(`/api/bff/v1/admin/audit-logs${qs}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.audit_logs)) setLogs(d.audit_logs);
      })
      .catch(() => {});
  }, [actionFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Append-Only Audit Logs (1-Year Retention)</h1>
          <p className="text-xs text-slate-600">Immutable DPDP audit history with scrubbed metadata.</p>
        </div>
        <input
          type="text"
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          placeholder="Filter action (e.g. RX_SIGNED)"
          className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-mono"
        />
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-left uppercase text-slate-600">
              <th className="py-2.5 px-4">Timestamp</th>
              <th className="py-2.5 px-4">Action</th>
              <th className="py-2.5 px-4">Actor</th>
              <th className="py-2.5 px-4">Target</th>
              <th className="py-2.5 px-4">Metadata</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {logs.map((l) => (
              <tr key={l.id}>
                <td className="py-2.5 px-4 whitespace-nowrap text-slate-500">
                  {new Date(l.created_at).toLocaleString()}
                </td>
                <td className="py-2.5 px-4 font-mono font-bold text-slate-900">{l.action}</td>
                <td className="py-2.5 px-4">
                  {l.actor_role} (#{l.actor_user_id ?? '-'})
                </td>
                <td className="py-2.5 px-4 font-mono">
                  {l.target_type}:{l.target_id || '-'}
                </td>
                <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600 max-w-md truncate">
                  {JSON.stringify(l.metadata_json)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
