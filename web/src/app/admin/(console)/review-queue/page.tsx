'use client';

import { useCallback, useEffect, useState } from 'react';
import { Download, CheckCircle2, XCircle } from 'lucide-react';
import DossierMatrix from '@/components/DossierMatrix';
import { toBffDownloadUrl } from '@/lib/urls';
import type { MergedDossier } from '@/lib/types';

interface QueueRow {
  id: string;
  doctor_profile_id: string;
  ai_decision_id: string;
  status: string;
  cancellation_reason: string;
  doctor_name: string;
  role_code: string;
  clinical_subtype: string;
  department: string | null;
  reg_number: string | null;
  state_council: string | null;
  hospital_code: string | null;
  hospital_name: string | null;
  hospital_staff_id_ref: string | null;
  merged_dossier_json: MergedDossier;
  reg_cert_download?: { url: string };
  hospital_id_card_download?: { url: string };
  specialty_cert_download?: { url: string };
}

export default function AdminReviewQueuePage() {
  const [items, setItems] = useState<QueueRow[]>([]);
  const [notesById, setNotesById] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const loadQueue = useCallback(async () => {
    const res = await fetch('/api/bff/v1/admin/review-queue?status=OPEN', {
      cache: 'no-store',
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data?.error?.message || 'Failed to load review queue.');
      return;
    }
    setItems(Array.isArray(data.review_queue) ? data.review_queue : []);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadQueue();
    }, 0);
    return () => clearTimeout(t);
  }, [loadQueue]);

  async function submitOverride(id: string, decision: 'APPROVED' | 'CANCELLED') {
    setError(null);
    setMessage(null);
    const admin_notes = (notesById[id] || '').trim();
    if (admin_notes.length < 5) {
      setError('Mandatory admin notes (>= 5 chars) are required for overrides.');
      return;
    }

    const res = await fetch(`/api/bff/v1/admin/review-queue/${id}/override`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision, admin_notes }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data?.error?.message || 'Override action failed.');
      return;
    }
    setMessage(
      decision === 'APPROVED'
        ? `Override approved. Issued Login ID: ${data.doctor_login_id}`
        : 'Confirmed cancellation recorded cleanly in append-only log.'
    );
    await loadQueue();
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Cancelled Verification Review Queue</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Inspect encrypted credential downloads &amp; 4-source dossiers, then confirm cancellation or override approve.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-xl border border-emerald-200 bg-[#e6f2ee] px-4 py-3 text-sm text-[#0a4f46]">
          {message}
        </div>
      )}

      {items.length === 0 ? (
        <div className="bg-white rounded-2xl border border-slate-200 p-8 text-center text-sm text-slate-500">
          No OPEN cancelled requests in the Admin Review Queue.
        </div>
      ) : (
        <div className="space-y-6">
          {items.map((item) => (
            <div key={item.id} className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="text-lg font-bold text-slate-900">{item.doctor_name}</div>
                  <div className="text-xs text-slate-600">
                    {item.role_code}/{item.clinical_subtype} · {item.hospital_code} ({item.hospital_staff_id_ref || '-'}) ·
                    Reg: {item.reg_number || '-'}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {item.hospital_id_card_download?.url && (
                    <a
                      href={toBffDownloadUrl(item.hospital_id_card_download.url, true) || '#'}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1 hover:bg-slate-50"
                    >
                      <Download className="w-3.5 h-3.5" /> Hospital ID
                    </a>
                  )}
                  {item.reg_cert_download?.url && (
                    <a
                      href={toBffDownloadUrl(item.reg_cert_download.url, true) || '#'}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1 hover:bg-slate-50"
                    >
                      <Download className="w-3.5 h-3.5" /> Council Cert
                    </a>
                  )}
                  {item.specialty_cert_download?.url && (
                    <a
                      href={toBffDownloadUrl(item.specialty_cert_download.url, true) || '#'}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1 hover:bg-slate-50"
                    >
                      <Download className="w-3.5 h-3.5" /> Specialty Cert
                    </a>
                  )}
                </div>
              </div>

              <div className="rounded-xl bg-red-50 border border-red-200 p-3.5 text-sm text-red-900">
                <strong>AI Cancellation Reason:</strong> {item.cancellation_reason}
              </div>

              <DossierMatrix dossier={item.merged_dossier_json} />

              <div className="border-t border-slate-200 pt-4 space-y-3">
                <textarea
                  rows={2}
                  value={notesById[item.id] || ''}
                  onChange={(e) =>
                    setNotesById((prev) => ({ ...prev, [item.id]: e.target.value }))
                  }
                  placeholder="Mandatory Admin review notes justifying Confirm Cancel or Override Approve..."
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
                <div className="flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => submitOverride(item.id, 'CANCELLED')}
                    className="rounded-xl bg-red-700 text-white px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <XCircle className="w-4 h-4" /> Confirm Cancellation
                  </button>
                  <button
                    type="button"
                    onClick={() => submitOverride(item.id, 'APPROVED')}
                    className="rounded-xl bg-[#0a4f46] text-white px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <CheckCircle2 className="w-4 h-4" /> Override &amp; Approve (Issue Login ID)
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
