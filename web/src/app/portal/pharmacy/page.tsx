'use client';

import { useCallback, useEffect, useState } from 'react';
import { QrCode, CheckCircle2 } from 'lucide-react';

interface QueueRx {
  id: string;
  rx_number: string;
  patient_name: string;
  doctor_name: string;
  allow_repeats: boolean;
  max_repeats: number;
  dispensed_count: number;
}

interface LookupResult {
  prescription: {
    id: string;
    rx_number: string;
    patient_name: string;
    doctor_name: string;
    doctor_reg_number: string;
    allow_repeats: boolean;
    max_repeats: number;
    dispensed_count: number;
    remaining_dispenses: number;
  };
  items: Array<{
    id: string;
    generic_name_upper: string;
    strength: string;
    form: string;
    total_quantity: string;
    regulatory_category: string;
  }>;
}

export default function HospitalPharmacyPage() {
  const [queue, setQueue] = useState<QueueRx[]>([]);
  const [qrInput, setQrInput] = useState('');
  const [lookup, setLookup] = useState<LookupResult | null>(null);
  const [dispenseStatus, setDispenseStatus] = useState<'DISPENSED' | 'PARTIAL' | 'STOCKOUT' | 'FLAGGED_FOR_DOCTOR'>('DISPENSED');
  const [note, setNote] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadQueue = useCallback(async () => {
    const res = await fetch('/api/bff/v1/hospital-pharmacy/queue', { cache: 'no-store' });
    const data = await res.json();
    if (res.ok && Array.isArray(data.queue)) {
      setQueue(data.queue);
    }
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadQueue();
    }, 0);
    return () => clearTimeout(t);
  }, [loadQueue]);

  async function handleQrLookup(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch('/api/bff/v1/hospital-pharmacy/qr/lookup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ qr_token_or_url: qrInput }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data?.error?.message || 'QR verification failed.');
      setLookup(null);
      return;
    }
    setLookup(data);
  }

  async function handleDispense(rxId: string) {
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/bff/v1/hospital-pharmacy/rx/${rxId}/dispense`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dispense_status: dispenseStatus, pharmacist_note: note }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data?.error?.message || 'Dispense blocked.');
      return;
    }
    setMessage(`Recorded ${dispenseStatus} (repeat #${data.dispense_event.repeat_number}).`);
    setNote('');
    await loadQueue();
    if (qrInput.trim()) {
      const refRes = await fetch('/api/bff/v1/hospital-pharmacy/qr/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ qr_token_or_url: qrInput }),
      });
      if (refRes.ok) setLookup(await refRes.json());
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Hospital Pharmacy Dispensing</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Verify opaque Rx QR tokens and enforce Drugs Rules 65(11) repeat locks.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-xl border border-emerald-200 bg-[#e6f2ee] px-4 py-3 text-sm text-[#0a4f46] flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" /> {message}
        </div>
      )}

      <form onSubmit={handleQrLookup} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
        <label className="block text-xs font-bold uppercase text-slate-600">
          Scan / Paste Opaque QR Token or Claim URL
        </label>
        <div className="flex gap-2">
          <input
            type="text"
            required
            value={qrInput}
            onChange={(e) => setQrInput(e.target.value)}
            placeholder="https://medifind-remind.vercel.app/rx/claim/<token>"
            className="flex-1 rounded-xl border border-slate-300 px-3.5 py-2 text-sm font-mono"
          />
          <button
            type="submit"
            className="rounded-xl bg-[#0a4f46] text-white px-5 py-2 text-sm font-semibold inline-flex items-center gap-1.5"
          >
            <QrCode className="w-4 h-4" /> Verify QR
          </button>
        </div>
      </form>

      {lookup && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <div className="font-mono text-sm font-bold text-[#0a4f46]">{lookup.prescription.rx_number}</div>
              <div className="font-semibold text-slate-900">
                Patient: {lookup.prescription.patient_name} · Doctor: {lookup.prescription.doctor_name}
              </div>
            </div>
            <div className="text-xs font-semibold bg-slate-100 px-3 py-1 rounded-full">
              Remaining Dispenses: {lookup.prescription.remaining_dispenses}
            </div>
          </div>

          <div className="space-y-2">
            {lookup.items.map((it) => (
              <div key={it.id} className="text-xs border border-slate-200 rounded-lg px-3 py-2 flex justify-between">
                <div>
                  <strong>{it.generic_name_upper}</strong> · {it.strength} · {it.form}
                </div>
                <div>
                  Qty: <strong>{it.total_quantity}</strong> ({it.regulatory_category})
                </div>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <select
              value={dispenseStatus}
              onChange={(e) => setDispenseStatus(e.target.value as typeof dispenseStatus)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold bg-white"
            >
              <option value="DISPENSED">DISPENSED</option>
              <option value="PARTIAL">PARTIAL</option>
              <option value="STOCKOUT">STOCKOUT</option>
              <option value="FLAGGED_FOR_DOCTOR">FLAGGED_FOR_DOCTOR</option>
            </select>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Batch / pharmacist note"
              className="flex-1 min-w-[200px] rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
            <button
              type="button"
              onClick={() => handleDispense(lookup.prescription.id)}
              className="rounded-xl bg-[#0a4f46] text-white px-5 py-2 text-xs font-semibold"
            >
              Record Dispense
            </button>
          </div>
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 font-semibold text-sm text-slate-900">
          Active Hospital Dispensing Queue
        </div>
        <div className="divide-y divide-slate-100">
          {queue.map((q) => (
            <div key={q.id} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 text-sm">
              <div>
                <div className="font-semibold text-slate-900">
                  {q.rx_number} — {q.patient_name}
                </div>
                <div className="text-xs text-slate-500">{q.doctor_name}</div>
              </div>
              <div className="text-xs text-slate-700">
                Dispensed: <strong>{q.dispensed_count}</strong> / Max:{' '}
                <strong>{q.allow_repeats ? 1 + q.max_repeats : 1}</strong>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
