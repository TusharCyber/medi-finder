'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  Clock,
  Loader2,
  XCircle,
  RefreshCw,
  ArrowRight,
  ShieldCheck,
} from 'lucide-react';
import type { VerificationStageProgress } from '@/lib/types';

interface StatusResponse {
  application_ref: string;
  verification_status: string;
  next_step: string;
  doctor_login_id: string | null;
  role_code: string;
  clinical_subtype: string;
  hospital_code: string;
  hospital_name: string;
  current_stage: string | null;
  stages: VerificationStageProgress[];
  estimated_seconds: number;
  deadline_at: string | null;
  summary_reason: string | null;
  cancellation_reason: string | null;
  failed_check_labels: string[];
  admin_review_status: string | null;
  can_resubmit: boolean;
  resubmit_cooldown_until: string | null;
  attempts_in_last_24h: number;
}

const STAGE_LABELS: Record<string, string> = {
  SCAN_DOCUMENTS: '1. Certificate & ID Scan',
  COLLECT_RECORDS: '2. Collect Hospital & Registry Records',
  MERGE_DOSSIER: '3. Merge Into One Dossier',
  CROSS_CHECK_AND_VERIFY: '4. Final AI Cross-Check',
  FINAL_DECISION: '5. Approve or Cancel',
};

export default function VerificationStatusPage() {
  const [statusData, setStatusData] = useState<StatusResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [resubmitNote, setResubmitNote] = useState('');
  const [resubmitting, setResubmitting] = useState(false);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/bff/v1/auth/doctor/verification-status', {
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || 'Unable to load verification status. Please sign in.');
        return;
      }
      setStatusData(data);
    } catch {
      setError('Failed to check verification status.');
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void fetchStatus();
    }, 0);
    return () => clearTimeout(t);
  }, [fetchStatus]);

  useEffect(() => {
    if (!statusData) return;
    if (statusData.next_step !== 'VERIFICATION_IN_PROGRESS') return;

    const timer = setInterval(fetchStatus, 4000);
    return () => clearInterval(timer);
  }, [statusData, fetchStatus]);

  async function handleResubmit(e: React.FormEvent) {
    e.preventDefault();
    setResubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/session/resubmit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          resubmitNote.trim() ? { invite_code: resubmitNote.trim() } : {}
        ),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || 'Resubmission blocked.');
        return;
      }
      await fetchStatus();
    } catch {
      setError('Network error while resubmitting.');
    } finally {
      setResubmitting(false);
    }
  }

  return (
    <main className="min-h-screen py-12 px-4">
      <div className="max-w-2xl mx-auto bg-white rounded-2xl border border-slate-200 shadow-sm p-8 space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0a4f46] bg-[#e6f2ee] px-3 py-1 rounded-full">
              <ShieldCheck className="w-3.5 h-3.5" /> Live Credential Verification
            </span>
            <h1 className="text-2xl font-bold text-slate-900 mt-2">Application Status</h1>
          </div>
          <button
            type="button"
            onClick={fetchStatus}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900 border border-slate-300 rounded-lg px-3 py-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh
          </button>
        </div>

        {error && (
          <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800">
            {error}{' '}
            <Link href="/login" className="underline font-semibold ml-1">
              Sign In
            </Link>
          </div>
        )}

        {statusData && (
          <>
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 grid grid-cols-2 gap-3 text-xs">
              <div>
                <div className="text-slate-500">Hospital</div>
                <div className="font-semibold text-slate-900">
                  {statusData.hospital_name} ({statusData.hospital_code})
                </div>
              </div>
              <div>
                <div className="text-slate-500">Requested Role</div>
                <div className="font-semibold text-slate-900">
                  {statusData.role_code} / {statusData.clinical_subtype}
                </div>
              </div>
              {statusData.deadline_at && statusData.next_step === 'VERIFICATION_IN_PROGRESS' && (
                <div className="col-span-2 flex items-center gap-1.5 text-amber-800 font-medium">
                  <Clock className="w-3.5 h-3.5" />
                  SLA Deadline: {new Date(statusData.deadline_at).toLocaleTimeString()} (target ~{statusData.estimated_seconds}s)
                </div>
              )}
            </div>

            <div className="space-y-3">
              <h2 className="text-xs font-bold uppercase tracking-wide text-slate-500">
                5-Stage Verification Pipeline
              </h2>
              <div className="space-y-2.5">
                {(statusData.stages || []).map((st) => (
                  <div
                    key={st.stage}
                    className="flex items-start justify-between rounded-xl border border-slate-200 px-4 py-3"
                  >
                    <div className="flex items-start gap-3">
                      {st.status === 'DONE' ? (
                        <CheckCircle2 className="w-5 h-5 text-[#0a4f46] mt-0.5" />
                      ) : st.status === 'RUNNING' ? (
                        <Loader2 className="w-5 h-5 text-amber-600 animate-spin mt-0.5" />
                      ) : st.status === 'FAILED' ? (
                        <XCircle className="w-5 h-5 text-red-600 mt-0.5" />
                      ) : (
                        <Clock className="w-5 h-5 text-slate-400 mt-0.5" />
                      )}
                      <div>
                        <div className="text-sm font-semibold text-slate-900">
                          {STAGE_LABELS[st.stage] || st.stage}
                        </div>
                        {st.detail && <div className="text-xs text-slate-500 mt-0.5">{st.detail}</div>}
                      </div>
                    </div>
                    <span className="text-[11px] font-semibold uppercase px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                      {st.status}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {(statusData.next_step === 'MFA_SETUP_REQUIRED' ||
              statusData.next_step === 'MFA_CHALLENGE' ||
              statusData.verification_status === 'APPROVED') && (
              <div className="rounded-xl border border-emerald-200 bg-[#e6f2ee] p-5 space-y-3">
                <div className="text-sm font-bold text-[#0a4f46]">
                  Verification Approved! Hospital Login ID Issued:
                </div>
                <div className="font-mono text-lg font-bold bg-white border border-emerald-300 rounded-lg px-4 py-2 text-slate-900">
                  {statusData.doctor_login_id}
                </div>
                {statusData.summary_reason && (
                  <p className="text-xs text-slate-700">{statusData.summary_reason}</p>
                )}
                <Link
                  href={statusData.next_step === 'MFA_SETUP_REQUIRED' ? '/mfa-setup' : '/login'}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#0a4f46] text-white px-5 py-2.5 text-sm font-semibold hover:bg-[#083d36]"
                >
                  {statusData.next_step === 'MFA_SETUP_REQUIRED'
                    ? 'Continue to 2FA Setup'
                    : 'Sign In to Portal'}
                  <ArrowRight className="w-4 h-4" />
                </Link>
              </div>
            )}

            {statusData.next_step === 'REQUEST_CANCELLED' && (
              <div className="rounded-xl border border-red-200 bg-red-50 p-5 space-y-4">
                <div className="space-y-1">
                  <div className="text-sm font-bold text-red-900">
                    Request Cancelled &amp; Routed to Admin Review Queue
                  </div>
                  <p className="text-sm text-red-800">{statusData.cancellation_reason}</p>
                  <div className="text-xs text-red-700">
                    Admin Review Status: <strong>{statusData.admin_review_status || 'OPEN'}</strong> ·
                    Attempts (24h): <strong>{statusData.attempts_in_last_24h}/3</strong>
                  </div>
                </div>

                {statusData.failed_check_labels?.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {statusData.failed_check_labels.map((lbl, idx) => (
                      <span
                        key={idx}
                        className="text-[11px] bg-white border border-red-200 text-red-800 px-2 py-0.5 rounded-md"
                      >
                        {lbl}
                      </span>
                    ))}
                  </div>
                )}

                {statusData.resubmit_cooldown_until && !statusData.can_resubmit && (
                  <div className="text-xs font-semibold text-red-800">
                    Resubmit cooldown active until{' '}
                    {new Date(statusData.resubmit_cooldown_until).toLocaleTimeString()}.
                  </div>
                )}

                {statusData.can_resubmit && (
                  <form onSubmit={handleResubmit} className="space-y-3 pt-2 border-t border-red-200">
                    <label className="block text-xs font-semibold text-red-900">
                      Updated Invite Code (optional) &amp; Resubmit
                    </label>
                    <input
                      type="text"
                      value={resubmitNote}
                      onChange={(e) => setResubmitNote(e.target.value)}
                      placeholder="Optional corrected hospital invite code"
                      className="w-full rounded-xl border border-red-200 bg-white px-3 py-2 text-sm"
                    />
                    <button
                      type="submit"
                      disabled={resubmitting}
                      className="rounded-xl bg-red-700 text-white px-4 py-2 text-sm font-semibold hover:bg-red-800 disabled:opacity-50"
                    >
                      {resubmitting ? 'Resubmitting...' : 'Resubmit for Verification'}
                    </button>
                  </form>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </main>
  );
}
