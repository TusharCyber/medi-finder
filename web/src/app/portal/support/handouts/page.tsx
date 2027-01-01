'use client';

import { useEffect, useState } from 'react';
import { Printer, Download } from 'lucide-react';
import { toBffDownloadUrl } from '@/lib/urls';

interface HandoutRow {
  id: string;
  rx_number: string;
  patient_name: string;
  language: string;
  consultation_mode: string;
  signed_at: string;
  doctor_name: string;
  department: string | null;
}

interface HandoutDetail {
  handout: HandoutRow;
  pdf_download: { url: string } | null;
  qr: { qr_data_url: string | null; token_prefix: string } | null;
}

export default function ClinicalSupportHandoutsPage() {
  const [rows, setRows] = useState<HandoutRow[]>([]);
  const [selected, setSelected] = useState<HandoutDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/bff/v1/clinical-support/rx/handouts', { cache: 'no-store' })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d?.error?.message || 'Unable to load handouts');
        setRows(Array.isArray(d.handouts) ? d.handouts : []);
      })
      .catch((err) => setError(err.message));
  }, []);

  async function inspectHandout(id: string) {
    setError(null);
    const res = await fetch(`/api/bff/v1/clinical-support/rx/${id}/handout`, {
      cache: 'no-store',
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data?.error?.message || 'Failed to load handout details.');
      return;
    }
    setSelected(data);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Discharge QR &amp; Multilingual Handouts</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Read-only nurse &amp; front-desk print queue for signed hospital prescriptions (Tamil / Hindi / English).
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      <div className="grid md:grid-cols-2 gap-6">
        <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
          <div className="px-5 py-3.5 font-semibold text-sm text-slate-800">Signed Hospital Rx Queue</div>
          {rows.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">No signed handouts available yet.</div>
          ) : (
            rows.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => inspectHandout(r.id)}
                className="w-full text-left px-5 py-3.5 hover:bg-slate-50 flex items-center justify-between"
              >
                <div>
                  <div className="font-semibold text-sm text-slate-900">
                    {r.rx_number} — {r.patient_name}
                  </div>
                  <div className="text-xs text-slate-500">
                    {r.doctor_name} · Lang: {r.language.toUpperCase()}
                  </div>
                </div>
                <span className="text-xs font-semibold text-[#0a4f46]">Open</span>
              </button>
            ))
          )}
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-6">
          {!selected ? (
            <div className="text-sm text-slate-500">Select a signed prescription on the left to print QR or PDF.</div>
          ) : (
            <div className="space-y-4">
              <div>
                <div className="font-mono text-sm font-bold text-[#0a4f46]">
                  {selected.handout.rx_number}
                </div>
                <div className="text-lg font-bold text-slate-900">{selected.handout.patient_name}</div>
                <div className="text-xs text-slate-600">
                  Doctor: {selected.handout.doctor_name} · Language: {selected.handout.language.toUpperCase()}
                </div>
              </div>

              {selected.qr?.qr_data_url && (
                <div className="flex flex-col items-center border border-slate-200 rounded-xl p-4 bg-slate-50">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={selected.qr.qr_data_url} alt="Discharge Claim QR" className="w-36 h-36 bg-white p-1 rounded" />
                  <div className="text-[11px] text-slate-500 mt-1">
                    Token Prefix: <code>{selected.qr.token_prefix}</code>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap gap-2">
                {selected.pdf_download?.url && (
                  <a
                    href={toBffDownloadUrl(selected.pdf_download.url, false) || '#'}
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
                  <Printer className="w-4 h-4" /> Print Discharge Card
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
