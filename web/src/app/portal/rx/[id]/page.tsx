'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  Lock,
  Download,
  Printer,
  CopyPlus,
  Ban,
  CheckCircle2,
} from 'lucide-react';
import { toBffDownloadUrl } from '@/lib/urls';

interface RxDetail {
  id: string;
  rx_number: string | null;
  patient_name: string;
  patient_age: number | null;
  patient_sex: string | null;
  patient_address: string | null;
  consultation_mode: string;
  diagnosis_summary: string | null;
  allow_repeats: boolean;
  max_repeats: number;
  language: string;
  status: 'DRAFT' | 'SIGNED' | 'CANCELLED' | 'EXPIRED';
  content_sha256: string | null;
  signature_hmac: string | null;
  signed_at: string | null;
  valid_until: string | null;
  cancellation_reason: string | null;
  doctor_name: string | null;
  doctor_qualification: string | null;
  doctor_reg_number: string | null;
  doctor_login_id: string | null;
  hospital_name: string | null;
}

interface RxItemDetail {
  id: string;
  generic_name_upper: string;
  brand_name: string | null;
  strength: string;
  form: string;
  dose_instruction: string;
  meal_timing: string;
  total_quantity: string;
  regulatory_category: string;
  patient_note_localized: string | null;
}

export default function RxDetailPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const [rx, setRx] = useState<RxDetail | null>(null);
  const [items, setItems] = useState<RxItemDetail[]>([]);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
  const [rxAuthority, setRxAuthority] = useState<string>('NONE');
  const [cancelReason, setCancelReason] = useState('');
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadRx = useCallback(async () => {
    const [rxRes, statusRes] = await Promise.all([
      fetch(`/api/bff/v1/doctor/rx/${params.id}`, { cache: 'no-store' }),
      fetch('/api/bff/v1/doctor/verified-status', { cache: 'no-store' }),
    ]);
    const rxData = await rxRes.json();
    if (!rxRes.ok) {
      setError(rxData?.error?.message || 'Unable to load prescription.');
      return;
    }
    setRx(rxData.prescription);
    setItems(rxData.items || []);
    setPdfUrl(toBffDownloadUrl(rxData.pdf_download?.url, false));
    setQrDataUrl(rxData.qr?.qr_data_url || null);

    const statusData = await statusRes.json().catch(() => ({}));
    if (statusData.rx_authority) setRxAuthority(statusData.rx_authority);
  }, [params.id]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadRx();
    }, 0);
    return () => clearTimeout(t);
  }, [loadRx]);

  const canSign = ['FULL_RX', 'DENTAL_RX'].includes(rxAuthority);

  async function handleSign() {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/bff/v1/doctor/rx/${params.id}/sign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || 'Signing blocked.');
        return;
      }
      await loadRx();
    } finally {
      setBusy(false);
    }
  }

  async function handleRepeat() {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/bff/v1/doctor/rx/${params.id}/repeat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || 'Unable to clone Rx.');
        return;
      }
      router.push(`/portal/rx/${data.prescription.id}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/bff/v1/doctor/rx/${params.id}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: cancelReason }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || 'Cancellation failed.');
        return;
      }
      setShowCancelModal(false);
      await loadRx();
    } finally {
      setBusy(false);
    }
  }

  if (error && !rx) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
        {error}
      </div>
    );
  }

  if (!rx) return <div className="text-sm text-slate-500">Loading prescription...</div>;

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-bold text-slate-900">
            {rx.rx_number || 'Draft Prescription'}
          </h1>
          <span
            className={`inline-flex items-center gap-1 text-xs font-bold px-3 py-1 rounded-full ${
              rx.status === 'SIGNED'
                ? 'bg-[#e6f2ee] text-[#0a4f46]'
                : rx.status === 'CANCELLED'
                  ? 'bg-red-100 text-red-800'
                  : 'bg-amber-100 text-amber-800'
            }`}
          >
            {rx.status === 'SIGNED' && <Lock className="w-3.5 h-3.5" />}
            {rx.status}
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {rx.status === 'DRAFT' && canSign && (
            <button
              type="button"
              disabled={busy}
              onClick={handleSign}
              className="rounded-xl bg-[#0a4f46] text-white px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-4 h-4" /> Sign, Lock &amp; Generate PDF/QR
            </button>
          )}
          {pdfUrl && (
            <a
              href={pdfUrl}
              target="_blank"
              rel="noreferrer"
              className="rounded-xl bg-[#0a4f46] text-white px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Download className="w-4 h-4" /> Download Signed PDF
            </a>
          )}
          <button
            type="button"
            onClick={() => window.print()}
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <Printer className="w-4 h-4" /> Print Handout
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={handleRepeat}
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <CopyPlus className="w-4 h-4" /> Repeat as Draft
          </button>
          {rx.status === 'SIGNED' && canSign && (
            <button
              type="button"
              onClick={() => setShowCancelModal(true)}
              className="rounded-xl border border-red-300 bg-red-50 text-red-800 px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <Ban className="w-4 h-4" /> Cancel Rx
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      {rx.status === 'CANCELLED' && rx.cancellation_reason && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
          <strong>Cancelled:</strong> {rx.cancellation_reason}
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-6">
        <div className="grid md:grid-cols-2 gap-4 text-sm border-b border-slate-200 pb-4">
          <div>
            <div className="text-xs font-bold uppercase text-slate-500">Prescriber &amp; Hospital</div>
            <div className="font-semibold text-slate-900 mt-1">{rx.hospital_name}</div>
            <div>{rx.doctor_name || 'Drafting Clinician'} ({rx.doctor_qualification || '-'})</div>
            <div className="text-xs text-slate-600">
              Reg: {rx.doctor_reg_number || '-'} · Login ID: {rx.doctor_login_id || '-'}
            </div>
          </div>
          <div>
            <div className="text-xs font-bold uppercase text-slate-500">Patient &amp; Mode</div>
            <div className="font-semibold text-slate-900 mt-1">
              {rx.patient_name} ({rx.patient_age ?? '-'}y / {rx.patient_sex || '-'})
            </div>
            <div className="text-xs text-slate-600">{rx.patient_address || 'Address pending'}</div>
            <div className="text-xs text-slate-600 mt-0.5">
              Mode: <strong>{rx.consultation_mode}</strong> · Lang: <strong>{rx.language.toUpperCase()}</strong> ·
              Repeats: <strong>{rx.allow_repeats ? rx.max_repeats : 0}</strong>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-left text-xs uppercase text-slate-500">
                <th className="py-2 pr-4">Generic (Clause 1.5)</th>
                <th className="py-2 pr-4">Strength / Form</th>
                <th className="py-2 pr-4">Dosage &amp; Meal</th>
                <th className="py-2 pr-4">Total Qty</th>
                <th className="py-2">Localized Instruction</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((it) => (
                <tr key={it.id}>
                  <td className="py-3 pr-4">
                    <div className="font-bold text-slate-900">{it.generic_name_upper}</div>
                    {it.brand_name && <div className="text-xs text-slate-500">{it.brand_name}</div>}
                    <span className="inline-block mt-1 text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                      {it.regulatory_category}
                    </span>
                  </td>
                  <td className="py-3 pr-4 text-xs">{it.strength} · {it.form}</td>
                  <td className="py-3 pr-4 text-xs">{it.dose_instruction} ({it.meal_timing})</td>
                  <td className="py-3 pr-4 text-xs font-medium">{it.total_quantity}</td>
                  <td className="py-3 text-xs text-slate-700">{it.patient_note_localized || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {rx.status === 'SIGNED' && (
          <div className="border-t border-slate-200 pt-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1 text-[11px] font-mono text-slate-600 max-w-xl break-all">
              <div>SHA-256: {rx.content_sha256}</div>
              <div>HMAC-SHA256: {rx.signature_hmac}</div>
              <div className="text-slate-500 font-sans">
                Opaque QR token contains zero PHI or medication names.
              </div>
            </div>
            {qrDataUrl && (
              <div className="text-center">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={qrDataUrl} alt="Opaque Rx Claim QR" className="w-28 h-28 border border-slate-200 rounded-lg p-1" />
                <div className="text-[10px] text-slate-500 mt-1">Scan in MediFind App</div>
              </div>
            )}
          </div>
        )}
      </div>

      {showCancelModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <form
            onSubmit={handleCancelSubmit}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl"
          >
            <h2 className="text-lg font-bold text-slate-900">Cancel Signed Prescription</h2>
            <p className="text-xs text-slate-600">
              Cancelling revokes the active QR token immediately and logs the reason in audit history.
            </p>
            <textarea
              required
              minLength={5}
              rows={3}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Reason for cancellation (e.g. switched regimen)"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCancelModal(false)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold"
              >
                Keep Rx
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-red-700 text-white px-4 py-2 text-xs font-semibold"
              >
                Confirm Cancellation
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
