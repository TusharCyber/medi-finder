'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertTriangle, Plus, Trash2, CheckCircle2, FileText } from 'lucide-react';

interface MedicineHit {
  medicine_id: number | null;
  generic_name: string;
  brand_name: string | null;
  form: string;
  strength: string;
  regulatory_category: 'OTC' | 'SCHEDULE_H' | 'SCHEDULE_H1' | 'NDPS' | 'SCHEDULE_X';
  teleconsult_status: 'LIST_O' | 'LIST_A' | 'LIST_B' | 'PROHIBITED';
}

interface RxItemDraft {
  medicine_id?: number | null;
  generic_name: string;
  brand_name: string;
  strength: string;
  dosage_form: string;
  dose_instruction: string;
  meal_timing: 'BEFORE_FOOD' | 'AFTER_FOOD' | 'WITH_FOOD' | 'EMPTY_STOMACH' | 'BEDTIME' | 'ANYTIME';
  duration_days: number;
  total_quantity: string;
  patient_note_localized: string;
  regulatory_category?: string;
}

interface TemplateRow {
  id: string;
  title: string;
  specialty: string | null;
  language: 'en' | 'ta' | 'hi';
  items_json: RxItemDraft[];
}

const PROHIBITED_CATS = new Set(['SCHEDULE_H1', 'NDPS', 'SCHEDULE_X']);

function scheduleBadgeClass(cat?: string) {
  if (cat && PROHIBITED_CATS.has(cat)) return 'bg-red-100 text-red-800 border-red-300';
  if (cat === 'SCHEDULE_H') return 'bg-amber-50 text-amber-800 border-amber-200';
  return 'bg-emerald-50 text-emerald-800 border-emerald-200';
}

export default function NewRxBuilderPage() {
  const router = useRouter();
  const [rxAuthority, setRxAuthority] = useState<string>('FULL_RX');
  const [templates, setTemplates] = useState<TemplateRow[]>([]);
  const [lastSignedId, setLastSignedId] = useState<string | null>(null);

  const [patientName, setPatientName] = useState('');
  const [patientAge, setPatientAge] = useState('');
  const [patientSex, setPatientSex] = useState('M');
  const [patientAddress, setPatientAddress] = useState('');
  const [consultationMode, setConsultationMode] = useState<'IN_PERSON' | 'TELECONSULT'>('IN_PERSON');
  const [diagnosisSummary, setDiagnosisSummary] = useState('');
  const [language, setLanguage] = useState<'en' | 'ta' | 'hi'>('en');
  const [allowRepeats, setAllowRepeats] = useState(false);
  const [maxRepeats, setMaxRepeats] = useState(0);

  const [items, setItems] = useState<RxItemDraft[]>([
    {
      generic_name: 'PARACETAMOL',
      brand_name: 'Dolo 650',
      strength: '650 mg',
      dosage_form: 'TABLET',
      dose_instruction: '1-0-1',
      meal_timing: 'AFTER_FOOD',
      duration_days: 3,
      total_quantity: '6 tablets',
      patient_note_localized: '',
      regulatory_category: 'OTC',
    },
  ]);

  const [medQuery, setMedQuery] = useState('');
  const [medHits, setMedHits] = useState<MedicineHit[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    fetch('/api/bff/v1/doctor/verified-status')
      .then((r) => r.json())
      .then((d) => {
        if (d.rx_authority) setRxAuthority(d.rx_authority);
      })
      .catch(() => {});

    fetch('/api/bff/v1/doctor/rx/templates')
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.templates)) setTemplates(d.templates);
      })
      .catch(() => {});

    fetch('/api/bff/v1/doctor/rx?status=SIGNED')
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.prescriptions) && d.prescriptions[0]?.id) {
          setLastSignedId(d.prescriptions[0].id);
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (medQuery.trim().length < 2) {
      return;
    }
    const t = setTimeout(() => {
      fetch(`/api/bff/v1/doctor/rx/medicines/search?q=${encodeURIComponent(medQuery.trim())}`)
        .then((r) => r.json())
        .then((d) => {
          if (Array.isArray(d.medicines)) setMedHits(d.medicines);
        })
        .catch(() => {});
    }, 180);
    return () => clearTimeout(t);
  }, [medQuery]);

  const teleconsultBlockedItems =
    consultationMode === 'TELECONSULT'
      ? items.filter((it) => it.regulatory_category && PROHIBITED_CATS.has(it.regulatory_category))
      : [];

  const isDraftOnly = rxAuthority === 'DRAFT_ONLY';

  function addMedicineFromHit(hit: MedicineHit) {
    setItems((prev) => [
      ...prev,
      {
        medicine_id: hit.medicine_id,
        generic_name: hit.generic_name.toUpperCase(),
        brand_name: hit.brand_name || '',
        strength: hit.strength,
        dosage_form: hit.form,
        dose_instruction: '1-0-1',
        meal_timing: 'AFTER_FOOD',
        duration_days: 5,
        total_quantity: '10 tablets',
        patient_note_localized: '',
        regulatory_category: hit.regulatory_category,
      },
    ]);
    setMedQuery('');
    setMedHits([]);
  }

  function loadTemplate(tpl: TemplateRow) {
    setLanguage(tpl.language || 'en');
    setItems(
      (tpl.items_json || []).map((it) => ({
        medicine_id: it.medicine_id || null,
        generic_name: String(it.generic_name || '').toUpperCase(),
        brand_name: it.brand_name || '',
        strength: it.strength || '500 mg',
        dosage_form: it.dosage_form || 'TABLET',
        dose_instruction: it.dose_instruction || '1-0-1',
        meal_timing: it.meal_timing || 'AFTER_FOOD',
        duration_days: Number(it.duration_days || 5),
        total_quantity: String(it.total_quantity || '10 tablets'),
        patient_note_localized: it.patient_note_localized || '',
        regulatory_category: it.regulatory_category || 'SCHEDULE_H',
      }))
    );
  }

  async function handleRepeatLast() {
    if (!lastSignedId) return;
    setError(null);
    const res = await fetch(`/api/bff/v1/doctor/rx/${lastSignedId}/repeat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data?.error?.message || 'Unable to clone last Rx.');
      return;
    }
    router.push(`/portal/rx/${data.prescription.id}`);
  }

  async function handleSaveOrSign(signImmediately: boolean) {
    setError(null);
    setSubmitting(true);
    try {
      const draftRes = await fetch('/api/bff/v1/doctor/rx/draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patient_name: patientName,
          patient_age: patientAge ? Number(patientAge) : undefined,
          patient_sex: patientSex,
          patient_address: patientAddress,
          consultation_mode: consultationMode,
          diagnosis_summary: diagnosisSummary,
          allow_repeats: allowRepeats,
          max_repeats: allowRepeats ? Number(maxRepeats) : 0,
          language,
          items: items.map((it) => ({
            medicine_id: it.medicine_id || undefined,
            generic_name: it.generic_name,
            brand_name: it.brand_name || undefined,
            strength: it.strength,
            dosage_form: it.dosage_form,
            dose_instruction: it.dose_instruction,
            meal_timing: it.meal_timing,
            duration_days: Number(it.duration_days),
            total_quantity: it.total_quantity,
            patient_note_localized: it.patient_note_localized || undefined,
          })),
        }),
      });
      const draftData = await draftRes.json();
      if (!draftRes.ok) {
        setError(draftData?.error?.message || 'Failed to save draft prescription.');
        return;
      }

      const rxId = draftData.prescription.id;
      if (!signImmediately || isDraftOnly) {
        router.push(`/portal/rx/${rxId}`);
        return;
      }

      const signRes = await fetch(`/api/bff/v1/doctor/rx/${rxId}/sign`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const signData = await signRes.json();
      if (!signRes.ok) {
        setError(signData?.error?.message || 'Draft saved, but signing was blocked by compliance checks.');
        return;
      }
      router.push(`/portal/rx/${rxId}`);
    } catch {
      setError('Network error communicating with prescription engine.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Under-30s Prescription Builder</h1>
          <p className="text-xs text-slate-600 mt-0.5">
            Enforces Telemedicine Guidelines (2020), Drugs Rules 65(10)/65(11), and IMC Clause 1.5 uppercase generics.
          </p>
        </div>
        {lastSignedId && (
          <button
            type="button"
            onClick={handleRepeatLast}
            className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            Repeat Last Rx (as Draft)
          </button>
        )}
      </div>

      {templates.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2">
          <div className="text-xs font-bold uppercase text-slate-500">Quick Specialty Templates</div>
          <div className="flex flex-wrap gap-2">
            {templates.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => loadTemplate(t)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:border-[#0a4f46] hover:bg-[#e6f2ee]"
              >
                {t.title} {t.specialty ? `(${t.specialty})` : ''}
              </button>
            ))}
          </div>
        </div>
      )}

      {teleconsultBlockedItems.length > 0 && (
        <div className="rounded-2xl border-2 border-red-400 bg-red-50 p-4 text-sm text-red-900 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold">Teleconsult Prohibition Blocker (Telemedicine Practice Guidelines 2020)</div>
            <p className="text-xs mt-1">
              {teleconsultBlockedItems.map((b) => `${b.generic_name} (${b.regulatory_category})`).join(', ')}{' '}
              cannot be prescribed during TELECONSULT. Switch to In-Person Consultation or remove restricted drugs.
            </p>
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
        <div className="grid md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Patient Full Name *</label>
            <input
              type="text"
              required
              value={patientName}
              onChange={(e) => setPatientName(e.target.value)}
              placeholder="Aarav Mehta"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Age / Sex</label>
            <div className="flex gap-2">
              <input
                type="number"
                value={patientAge}
                onChange={(e) => setPatientAge(e.target.value)}
                placeholder="34"
                className="w-24 rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
              <select
                value={patientSex}
                onChange={(e) => setPatientSex(e.target.value)}
                className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
              >
                <option value="M">Male</option>
                <option value="F">Female</option>
                <option value="OTHER">Other</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Consultation Mode</label>
            <div className="grid grid-cols-2 gap-2">
              {(['IN_PERSON', 'TELECONSULT'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setConsultationMode(m)}
                  className={`rounded-xl py-2 text-xs font-bold border transition ${
                    consultationMode === m
                      ? 'bg-[#0a4f46] text-white border-[#0a4f46]'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  {m === 'IN_PERSON' ? 'In-Person' : 'Teleconsult'}
                </button>
              ))}
            </div>
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Patient Address * (Rule 65(10))
            </label>
            <input
              type="text"
              value={patientAddress}
              onChange={(e) => setPatientAddress(e.target.value)}
              placeholder="42 RS Puram, Coimbatore, Tamil Nadu"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Handout Language</label>
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value as 'en' | 'ta' | 'hi')}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="en">English</option>
              <option value="ta">தமிழ் (Tamil)</option>
              <option value="hi">हिन्दी (Hindi)</option>
            </select>
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Diagnosis Summary</label>
            <input
              type="text"
              value={diagnosisSummary}
              onChange={(e) => setDiagnosisSummary(e.target.value)}
              placeholder="Acute viral fever"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
            />
          </div>
          <div className="flex items-center gap-3 pt-5">
            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={allowRepeats}
                onChange={(e) => setAllowRepeats(e.target.checked)}
              />
              Allow Repeats (Rule 65(11))
            </label>
            {allowRepeats && (
              <input
                type="number"
                min={0}
                max={6}
                value={maxRepeats}
                onChange={(e) => setMaxRepeats(Number(e.target.value))}
                className="w-16 rounded-lg border border-slate-300 px-2 py-1 text-xs"
              />
            )}
          </div>
        </div>

        <div className="border-t border-slate-200 pt-4 space-y-3">
          <div className="relative">
            <label className="block text-xs font-bold uppercase text-slate-600 mb-1">
              Quick Medicine Autocomplete (DB Schedule Verified)
            </label>
            <input
              type="text"
              value={medQuery}
              onChange={(e) => {
                const next = e.target.value;
                setMedQuery(next);
                if (next.trim().length < 2) setMedHits([]);
              }}
              placeholder="Type generic or brand (e.g. Paracetamol, Alprazolam, Amoxicillin)..."
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2 text-sm"
            />
            {medHits.length > 0 && (
              <div className="absolute z-10 mt-1 w-full bg-white border border-slate-200 rounded-xl shadow-lg max-h-60 overflow-y-auto divide-y divide-slate-100">
                {medHits.map((hit, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => addMedicineFromHit(hit)}
                    className="w-full text-left px-4 py-2.5 hover:bg-slate-50 flex items-center justify-between text-xs"
                  >
                    <div>
                      <strong className="text-slate-900">{hit.generic_name.toUpperCase()}</strong>{' '}
                      <span className="text-slate-500">
                        {hit.brand_name ? `(${hit.brand_name})` : ''} · {hit.strength} · {hit.form}
                      </span>
                    </div>
                    <span className={`px-2 py-0.5 rounded border font-bold ${scheduleBadgeClass(hit.regulatory_category)}`}>
                      {hit.regulatory_category}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-3">
            {items.map((it, idx) => (
              <div key={idx} className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-500">#{idx + 1}</span>
                    {it.regulatory_category && (
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded border ${scheduleBadgeClass(it.regulatory_category)}`}>
                        {it.regulatory_category}
                      </span>
                    )}
                  </div>
                  {items.length > 1 && (
                    <button
                      type="button"
                      onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-red-600 hover:text-red-800"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>

                <div className="grid md:grid-cols-6 gap-2.5">
                  <input
                    type="text"
                    value={it.generic_name}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, generic_name: e.target.value.toUpperCase() } : row
                        )
                      )
                    }
                    placeholder="GENERIC NAME"
                    className="md:col-span-2 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold"
                  />
                  <input
                    type="text"
                    value={it.strength}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, strength: e.target.value } : row))
                      )
                    }
                    placeholder="Strength"
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={it.dose_instruction}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, dose_instruction: e.target.value } : row
                        )
                      )
                    }
                    placeholder="1-0-1"
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <input
                    type="text"
                    value={it.total_quantity}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((row, i) =>
                          i === idx ? { ...row, total_quantity: e.target.value } : row
                        )
                      )
                    }
                    placeholder="10 tablets"
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                  <select
                    value={it.meal_timing}
                    onChange={(e) =>
                      setItems((prev) =>
                        prev.map((row, i) =>
                          i === idx
                            ? { ...row, meal_timing: e.target.value as RxItemDraft['meal_timing'] }
                            : row
                        )
                      )
                    }
                    className="rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs"
                  >
                    <option value="AFTER_FOOD">After Food</option>
                    <option value="BEFORE_FOOD">Before Food</option>
                    <option value="WITH_FOOD">With Food</option>
                    <option value="BEDTIME">Bedtime</option>
                    <option value="ANYTIME">Anytime</option>
                  </select>
                </div>

                <input
                  type="text"
                  value={it.patient_note_localized}
                  onChange={(e) =>
                    setItems((prev) =>
                      prev.map((row, i) =>
                        i === idx ? { ...row, patient_note_localized: e.target.value } : row
                      )
                    )
                  }
                  placeholder="Localized patient instruction (English / தமிழ் / हिन्दी)"
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
            ))}
          </div>

          <button
            type="button"
            onClick={() =>
              setItems((prev) => [
                ...prev,
                {
                  generic_name: '',
                  brand_name: '',
                  strength: '500 mg',
                  dosage_form: 'TABLET',
                  dose_instruction: '1-0-1',
                  meal_timing: 'AFTER_FOOD',
                  duration_days: 5,
                  total_quantity: '10 tablets',
                  patient_note_localized: '',
                },
              ])
            }
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0a4f46] hover:underline"
          >
            <Plus className="w-3.5 h-3.5" /> Add Another Medicine Row
          </button>
        </div>

        <div className="flex flex-wrap justify-end gap-3 border-t border-slate-200 pt-4">
          <button
            type="button"
            disabled={submitting || teleconsultBlockedItems.length > 0}
            onClick={() => handleSaveOrSign(false)}
            className="rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center gap-2"
          >
            <FileText className="w-4 h-4" />
            {isDraftOnly ? 'Save Draft for Doctor Sign-off' : 'Save Draft'}
          </button>

          {!isDraftOnly && (
            <button
              type="button"
              disabled={submitting || teleconsultBlockedItems.length > 0}
              onClick={() => handleSaveOrSign(true)}
              className="rounded-xl bg-[#0a4f46] text-white px-6 py-2.5 text-sm font-semibold hover:bg-[#083d36] disabled:opacity-50 inline-flex items-center gap-2"
            >
              <CheckCircle2 className="w-4 h-4" />
              {submitting ? 'Signing & Locking...' : 'Sign, Lock & Generate PDF/QR'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
