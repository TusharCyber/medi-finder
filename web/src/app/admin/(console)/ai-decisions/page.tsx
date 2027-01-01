'use client';

import { useCallback, useEffect, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import DossierMatrix from '@/components/DossierMatrix';
import type { MergedDossier } from '@/lib/types';

interface AiDecisionRow {
  id: string;
  doctor_name: string;
  doctor_login_id: string | null;
  role_code: string | null;
  clinical_subtype: string | null;
  hospital_code: string | null;
  decision: string;
  decision_source: string;
  confidence_score: string | number;
  risk_score: string | number;
  summary_reason: string;
  processing_ms: number | null;
  model_version: string;
  certificate_auth_status: string | null;
  hospital_db_status: string | null;
  registry_status: string;
  merge_integrity_status: string | null;
  checks_json: Array<{ code: string; status: string; detail: string }>;
  merged_dossier_json: MergedDossier;
  decided_at: string;
}

export default function AdminAiDecisionsPage() {
  const [filter, setFilter] = useState<'ALL' | 'APPROVED' | 'CANCELLED'>('ALL');
  const [rows, setRows] = useState<AiDecisionRow[]>([]);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadDecisions = useCallback(async () => {
    const res = await fetch(`/api/bff/v1/admin/ai-decisions?decision=${filter}`, {
      cache: 'no-store',
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data?.error?.message || 'Unable to load AI verification decisions.');
      return;
    }
    setError(null);
    setRows(Array.isArray(data.ai_decisions) ? data.ai_decisions : []);
  }, [filter]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadDecisions();
    }, 0);
    return () => clearTimeout(t);
  }, [loadDecisions]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">AI Verification Decisions Log</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Append-only audit log of every APPROVED and CANCELLED credential verification dossier.
          </p>
        </div>

        <div className="inline-flex rounded-xl border border-slate-300 bg-white p-1">
          {(['ALL', 'APPROVED', 'CANCELLED'] as const).map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => setFilter(opt)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                filter === opt ? 'bg-slate-900 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {opt}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      <div className="space-y-3">
        {rows.map((row) => {
          const isExpanded = expandedId === row.id;
          return (
            <div key={row.id} className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
              <div className="p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900">{row.doctor_name}</span>
                      <span
                        className={`text-xs font-bold px-2.5 py-0.5 rounded-full ${
                          row.decision === 'APPROVED'
                            ? 'bg-[#e6f2ee] text-[#0a4f46]'
                            : 'bg-red-100 text-red-800'
                        }`}
                      >
                        {row.decision} ({row.decision_source})
                      </span>
                      {row.doctor_login_id && (
                        <span className="font-mono text-xs bg-slate-100 px-2 py-0.5 rounded">
                          {row.doctor_login_id}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500 mt-1">
                      Hospital: {row.hospital_code || '-'} · Role: {row.role_code}/{row.clinical_subtype} ·{' '}
                      Model: <code>{row.model_version}</code> · {row.processing_ms ?? '-'}ms
                    </div>
                  </div>

                  <div className="text-right text-xs">
                    <div>
                      Confidence: <strong>{row.confidence_score}%</strong> · Risk:{' '}
                      <strong>{row.risk_score}%</strong>
                    </div>
                    <div className="text-slate-500">{new Date(row.decided_at).toLocaleString()}</div>
                  </div>
                </div>

                <p className="text-sm text-slate-800 bg-slate-50 rounded-xl p-3 border border-slate-100">
                  {row.summary_reason}
                </p>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {(row.checks_json || []).map((c, idx) => (
                      <span
                        key={idx}
                        className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                          c.status === 'PASS'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : c.status === 'FAIL'
                              ? 'bg-red-50 text-red-800 border-red-200'
                              : 'bg-amber-50 text-amber-800 border-amber-200'
                        }`}
                      >
                        {c.code}: {c.status}
                      </span>
                    ))}
                  </div>

                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : row.id)}
                    className="text-xs font-semibold text-[#0a4f46] hover:underline inline-flex items-center gap-1"
                  >
                    {isExpanded ? (
                      <>
                        Hide 4-Source Dossier <ChevronUp className="w-4 h-4" />
                      </>
                    ) : (
                      <>
                        Inspect 4-Source Dossier <ChevronDown className="w-4 h-4" />
                      </>
                    )}
                  </button>
                </div>
              </div>

              {isExpanded && (
                <div className="border-t border-slate-200 bg-slate-50 p-5">
                  <DossierMatrix dossier={row.merged_dossier_json} />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
