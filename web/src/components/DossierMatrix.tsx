import type { MergedDossier } from '@/lib/types';

export default function DossierMatrix({ dossier }: { dossier?: MergedDossier | null }) {
  if (!dossier || !Array.isArray(dossier.field_matrix)) {
    return (
      <div className="text-xs text-slate-500 italic">No merged dossier comparison matrix available.</div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2 text-xs">
        <span className="px-2.5 py-0.5 rounded bg-slate-100 text-slate-800 font-semibold">
          Integrity: {dossier.merge_integrity_status || '-'}
        </span>
        <span className="px-2.5 py-0.5 rounded bg-slate-100 text-slate-800 font-semibold">
          Cert Scan: {dossier.certificate_scan_summary?.auth_status || '-'} (Clarity{' '}
          {dossier.certificate_scan_summary?.clarity_score ?? '-'}%)
        </span>
        <span className="px-2.5 py-0.5 rounded bg-slate-100 text-slate-800 font-semibold">
          Blacklist: {dossier.blacklist_status || '-'}
        </span>
        {dossier.duplicate_check?.doc_hash_reused && (
          <span className="px-2.5 py-0.5 rounded bg-red-100 text-red-800 font-bold">
            DUPLICATE FILE HASH REUSE
          </span>
        )}
      </div>

      {Array.isArray(dossier.conflicts) && dossier.conflicts.length > 0 && (
        <div className="rounded-lg bg-red-50 border border-red-200 p-2.5 text-xs text-red-800 space-y-1">
          <div className="font-bold">Detected Conflicts:</div>
          <ul className="list-disc pl-4 space-y-0.5">
            {dossier.conflicts.map((c, idx) => (
              <li key={idx}>{c}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="overflow-x-auto border border-slate-200 rounded-xl">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200 text-left text-slate-600 uppercase">
              <th className="py-2 px-3">Field</th>
              <th className="py-2 px-3">Form</th>
              <th className="py-2 px-3">Cert Scan</th>
              <th className="py-2 px-3">Hospital DB</th>
              <th className="py-2 px-3">Council Registry</th>
              <th className="py-2 px-3">Match</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {dossier.field_matrix.map((row) => {
              const isConflict = row.match_status === 'CONFLICT' || row.match_status === 'MISSING';
              return (
                <tr key={row.field} className={isConflict ? 'bg-red-50/70' : 'bg-white'}>
                  <td className="py-2 px-3 font-mono font-semibold text-slate-800">{row.field}</td>
                  <td className="py-2 px-3">{formatCell(row.form_value)}</td>
                  <td className="py-2 px-3">{formatCell(row.certificate_scan_value)}</td>
                  <td className="py-2 px-3">{formatCell(row.hospital_db_value)}</td>
                  <td className="py-2 px-3">{formatCell(row.council_registry_value)}</td>
                  <td className="py-2 px-3">
                    <span
                      className={`px-2 py-0.5 rounded font-bold ${
                        row.match_status === 'CONFLICT'
                          ? 'bg-red-100 text-red-800'
                          : row.match_status === 'MISSING'
                            ? 'bg-amber-100 text-amber-800'
                            : row.match_status === 'MATCH'
                              ? 'bg-[#e6f2ee] text-[#0a4f46]'
                              : 'bg-slate-100 text-slate-500'
                      }`}
                    >
                      {row.match_status}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function formatCell(val: unknown): string {
  if (val === null || val === undefined || val === '') return '—';
  if (Array.isArray(val)) return val.length ? val.join(', ') : '—';
  return String(val);
}
