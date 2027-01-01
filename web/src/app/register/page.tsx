'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { UploadCloud, ArrowRight, CheckCircle2 } from 'lucide-react';
import type { LeanRoleSubtype } from '@/lib/types';

interface DocUploadState {
  file_name: string;
  mime_type: 'application/pdf' | 'image/jpeg' | 'image/png';
  data_base64: string;
}

function fileToBase64Payload(file: File): Promise<DocUploadState> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      const mime =
        file.type === 'application/pdf' || file.type === 'image/png'
          ? file.type
          : 'image/jpeg';
      resolve({
        file_name: file.name,
        mime_type: mime,
        data_base64: base64,
      });
    };
    reader.onerror = () => reject(new Error('Unable to read file'));
    reader.readAsDataURL(file);
  });
}

export default function RegisterStaffPage() {
  const router = useRouter();
  const [subtypes, setSubtypes] = useState<LeanRoleSubtype[]>([]);
  const [selectedCombo, setSelectedCombo] = useState('DOCTOR::PHYSICIAN');

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [password, setPassword] = useState('');
  const [department, setDepartment] = useState('');
  const [designationTitle, setDesignationTitle] = useState('');
  const [primaryQual, setPrimaryQual] = useState('MBBS');
  const [additionalQualsText, setAdditionalQualsText] = useState('');
  const [regNumber, setRegNumber] = useState('');
  const [stateCouncil, setStateCouncil] = useState('Tamil Nadu Medical Council');
  const [hospitalCode, setHospitalCode] = useState('HOSP-CBE-001');
  const [inviteCode, setInviteCode] = useState('');
  const [staffIdRef, setStaffIdRef] = useState('');

  const [hospitalIdDoc, setHospitalIdDoc] = useState<DocUploadState | null>(null);
  const [regCertDoc, setRegCertDoc] = useState<DocUploadState | null>(null);
  const [specialtyCertDoc, setSpecialtyCertDoc] = useState<DocUploadState | null>(null);

  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    fetch('/api/bff/v1/auth/doctor/roles')
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.subtypes)) {
          setSubtypes(d.subtypes);
        }
      })
      .catch(() => {});
  }, []);

  const currentSpec = subtypes.find(
    (s) => `${s.role_code}::${s.clinical_subtype}` === selectedCombo
  );

  const additionalQuals = additionalQualsText
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const needsSpecialtyCert =
    Boolean(currentSpec?.registry_required) &&
    (additionalQuals.length > 0 || /\b(MD|MS|DM|MCH|DNB|MDS)\b/i.test(primaryQual));

  async function onPickFile(
    e: React.ChangeEvent<HTMLInputElement>,
    setter: (val: DocUploadState | null) => void
  ) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const payload = await fileToBase64Payload(file);
      setter(payload);
    } catch {
      setError('Failed to read selected file.');
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (!hospitalIdDoc) {
      setError('Hospital Staff ID Card upload is mandatory for all roles.');
      return;
    }
    if (currentSpec?.registry_required && !regCertDoc) {
      setError(`Statutory Council Certificate (${currentSpec.registry_type}) is mandatory.`);
      return;
    }
    if (needsSpecialtyCert && !specialtyCertDoc) {
      setError('Specialty Degree Certificate (MD/MS/DM/MCh/MDS) is required.');
      return;
    }

    const [roleCode, clinicalSubtype] = selectedCombo.split('::');
    setSubmitting(true);
    try {
      const res = await fetch('/api/session/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: fullName,
          email,
          phone: phone || undefined,
          password,
          role_code: roleCode,
          clinical_subtype: clinicalSubtype,
          department: department || undefined,
          designation_title: designationTitle || undefined,
          primary_qualification: primaryQual || undefined,
          additional_qualifications: additionalQuals,
          reg_number: currentSpec?.registry_required ? regNumber : undefined,
          state_council: currentSpec?.registry_required ? stateCouncil : undefined,
          hospital_code: hospitalCode,
          invite_code: inviteCode,
          hospital_staff_id_ref: staffIdRef,
          hospital_id_card: hospitalIdDoc,
          reg_certificate: regCertDoc || undefined,
          specialty_cert: specialtyCertDoc || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data?.error?.message || 'Registration failed.');
        return;
      }
      router.push('/verification-status');
    } catch {
      setError('Network error submitting registration.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="min-h-screen py-10 px-4">
      <div className="max-w-3xl mx-auto bg-white rounded-2xl border border-slate-200 shadow-sm p-8 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Hospital Staff &amp; Doctor Onboarding</h1>
            <p className="text-sm text-slate-600 mt-1">
              All clinical roles undergo our 5-stage async AI verification against Hospital DB &amp; Statutory Council records.
            </p>
          </div>
          <Link href="/login" className="text-xs font-semibold text-[#0a4f46] hover:underline">
            Already registered? Sign In
          </Link>
        </div>

        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-6">
          <div className="space-y-2">
            <label className="block text-xs font-bold uppercase tracking-wide text-slate-700">
              1. Lean Hospital Role &amp; Subtype
            </label>
            <select
              value={selectedCombo}
              onChange={(e) => setSelectedCombo(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm bg-white"
            >
              {subtypes.map((s) => (
                <option
                  key={`${s.role_code}::${s.clinical_subtype}`}
                  value={`${s.role_code}::${s.clinical_subtype}`}
                >
                  {s.role_code} / {s.clinical_subtype} — {s.label} ({s.rx_authority})
                </option>
              ))}
            </select>
            {currentSpec && (
              <p className="text-xs text-slate-500">
                {currentSpec.description} · Registry: <strong>{currentSpec.registry_type}</strong> · Scope:{' '}
                <code>{currentSpec.portal_access_scope}</code>
              </p>
            )}
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Full Legal Name</label>
              <input
                type="text"
                required
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Dr. Meera Subramanian"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Official Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="doctor@hospital.org"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Phone (optional)</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+919876543210"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Strong Password</label>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Min 8+ chars with upper, lower, digit & symbol"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          <div className="grid md:grid-cols-3 gap-4 border-t border-slate-200 pt-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Hospital Code</label>
              <input
                type="text"
                required
                value={hospitalCode}
                onChange={(e) => setHospitalCode(e.target.value)}
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Hospital Invite Code</label>
              <input
                type="password"
                required
                value={inviteCode}
                onChange={(e) => setInviteCode(e.target.value)}
                placeholder="Provided by Hospital Admin"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Hospital Employee ID</label>
              <input
                type="text"
                required
                value={staffIdRef}
                onChange={(e) => setStaffIdRef(e.target.value)}
                placeholder="KMCH-EMP-441"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Department / Specialty</label>
              <input
                type="text"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="Cardiology, Nephrology..."
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Primary Qualification</label>
              <input
                type="text"
                value={primaryQual}
                onChange={(e) => setPrimaryQual(e.target.value)}
                placeholder="MBBS / BDS / B.Pharm"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Additional Qualifications (comma-separated)
              </label>
              <input
                type="text"
                value={additionalQualsText}
                onChange={(e) => setAdditionalQualsText(e.target.value)}
                placeholder="MD (General Medicine), DM (Cardiology)"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Designation Title</label>
              <input
                type="text"
                value={designationTitle}
                onChange={(e) => setDesignationTitle(e.target.value)}
                placeholder="Senior Consultant"
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            {currentSpec?.registry_required && (
              <>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Council Reg Number</label>
                  <input
                    type="text"
                    required
                    value={regNumber}
                    onChange={(e) => setRegNumber(e.target.value)}
                    placeholder="TNMC-2026-1001"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">State Statutory Council</label>
                  <input
                    type="text"
                    required
                    value={stateCouncil}
                    onChange={(e) => setStateCouncil(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              </>
            )}
          </div>

          <div className="space-y-3 border-t border-slate-200 pt-4">
            <div className="text-xs font-bold uppercase tracking-wide text-slate-700">
              Credential Document Uploads (Encrypted AES-256-GCM at rest · PDF/JPG/PNG)
            </div>
            <div className="grid md:grid-cols-3 gap-4">
              <label className="border-2 border-dashed border-slate-300 rounded-xl p-4 text-center cursor-pointer hover:border-[#0a4f46] transition">
                <UploadCloud className="w-5 h-5 mx-auto text-slate-500 mb-1" />
                <div className="text-xs font-semibold text-slate-800">Hospital ID Card *</div>
                <div className="text-[11px] text-slate-500 mt-1">
                  {hospitalIdDoc ? (
                    <span className="text-[#0a4f46] font-semibold inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> {hospitalIdDoc.file_name}
                    </span>
                  ) : (
                    'Mandatory for all roles'
                  )}
                </div>
                <input
                  type="file"
                  accept="application/pdf,image/jpeg,image/png"
                  onChange={(e) => onPickFile(e, setHospitalIdDoc)}
                  className="hidden"
                />
              </label>

              {currentSpec?.registry_required && (
                <label className="border-2 border-dashed border-slate-300 rounded-xl p-4 text-center cursor-pointer hover:border-[#0a4f46] transition">
                  <UploadCloud className="w-5 h-5 mx-auto text-slate-500 mb-1" />
                  <div className="text-xs font-semibold text-slate-800">Council Certificate *</div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {regCertDoc ? (
                      <span className="text-[#0a4f46] font-semibold inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" /> {regCertDoc.file_name}
                      </span>
                    ) : (
                      currentSpec.registry_type
                    )}
                  </div>
                  <input
                    type="file"
                    accept="application/pdf,image/jpeg,image/png"
                    onChange={(e) => onPickFile(e, setRegCertDoc)}
                    className="hidden"
                  />
                </label>
              )}

              {needsSpecialtyCert && (
                <label className="border-2 border-dashed border-slate-300 rounded-xl p-4 text-center cursor-pointer hover:border-[#0a4f46] transition">
                  <UploadCloud className="w-5 h-5 mx-auto text-slate-500 mb-1" />
                  <div className="text-xs font-semibold text-slate-800">Specialty Degree Cert *</div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {specialtyCertDoc ? (
                      <span className="text-[#0a4f46] font-semibold inline-flex items-center gap-1">
                        <CheckCircle2 className="w-3 h-3" /> {specialtyCertDoc.file_name}
                      </span>
                    ) : (
                      'MD / MS / DM / MCh / MDS'
                    )}
                  </div>
                  <input
                    type="file"
                    accept="application/pdf,image/jpeg,image/png"
                    onChange={(e) => onPickFile(e, setSpecialtyCertDoc)}
                    className="hidden"
                  />
                </label>
              )}
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full rounded-xl bg-[#0a4f46] text-white py-3 text-sm font-semibold hover:bg-[#083d36] disabled:opacity-50 flex items-center justify-center gap-2 transition"
          >
            {submitting ? 'Encrypting & Enqueuing...' : 'Submit for 5-Stage AI Verification'}
            <ArrowRight className="w-4 h-4" />
          </button>
        </form>
      </div>
    </main>
  );
}
