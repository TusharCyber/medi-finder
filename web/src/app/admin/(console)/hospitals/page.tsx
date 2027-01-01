'use client';

import { useCallback, useEffect, useState } from 'react';
import { Building2, UserPlus } from 'lucide-react';

interface HospitalRow {
  id: string;
  hospital_code: string;
  name: string;
  city: string;
  state: string;
  status: string;
  directory_source: string;
  next_doctor_seq: number;
}

export default function AdminHospitalsPage() {
  const [hospitals, setHospitals] = useState<HospitalRow[]>([]);
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [city, setCity] = useState('Coimbatore');
  const [stateVal, setStateVal] = useState('Tamil Nadu');
  const [address, setAddress] = useState('');
  const [inviteCode, setInviteCode] = useState('');

  const [targetHospitalId, setTargetHospitalId] = useState('');
  const [empId, setEmpId] = useState('');
  const [staffName, setStaffName] = useState('');
  const [roleCombo, setRoleCombo] = useState('DOCTOR::PHYSICIAN');
  const [department, setDepartment] = useState('Cardiology');
  const [designation, setDesignation] = useState('Consultant');
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadHospitals = useCallback(async () => {
    const res = await fetch('/api/bff/v1/admin/hospitals', { cache: 'no-store' });
    const data = await res.json();
    if (res.ok && Array.isArray(data.hospitals)) {
      setHospitals(data.hospitals);
      if (!targetHospitalId && data.hospitals[0]?.id) {
        setTargetHospitalId(data.hospitals[0].id);
      }
    }
  }, [targetHospitalId]);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadHospitals();
    }, 0);
    return () => clearTimeout(t);
  }, [loadHospitals]);

  async function handleCreateHospital(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setMsg(null);
    const res = await fetch('/api/bff/v1/admin/hospitals', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        hospital_code: code,
        name,
        city,
        state: stateVal,
        address,
        invite_code: inviteCode,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data?.error?.message || 'Unable to create hospital.');
      return;
    }
    setMsg(`Created hospital ${data.hospital.hospital_code}.`);
    setCode('');
    setName('');
    setAddress('');
    setInviteCode('');
    await loadHospitals();
  }

  async function toggleHospitalStatus(h: HospitalRow) {
    const nextStatus = h.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE';
    await fetch(`/api/bff/v1/admin/hospitals/${h.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: nextStatus }),
    });
    await loadHospitals();
  }

  async function handleAddStaff(e: React.FormEvent) {
    e.preventDefault();
    if (!targetHospitalId) return;
    setError(null);
    setMsg(null);
    const [role_code, clinical_subtype] = roleCombo.split('::');
    const res = await fetch(`/api/bff/v1/admin/hospitals/${targetHospitalId}/staff-directory`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        staff_employee_id: empId,
        full_name: staffName,
        role_code,
        clinical_subtype,
        designation_title: designation,
        department,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data?.error?.message || 'Failed to add staff record.');
      return;
    }
    setMsg(`Upserted ${data.staff_member.staff_employee_id}.`);
    setEmpId('');
    setStaffName('');
  }

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-slate-900">Hospitals &amp; Staff Directory Management</h1>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div>
      )}
      {msg && (
        <div className="rounded-xl border border-emerald-200 bg-[#e6f2ee] px-4 py-3 text-sm text-[#0a4f46]">{msg}</div>
      )}

      <div className="grid md:grid-cols-2 gap-6">
        <form onSubmit={handleCreateHospital} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <div className="text-sm font-bold flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#0a4f46]" /> Register Partner Hospital
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <input type="text" required value={code} onChange={(e) => setCode(e.target.value)} placeholder="HOSP-CHN-002" className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono" />
            <input type="text" required value={inviteCode} onChange={(e) => setInviteCode(e.target.value)} placeholder="Initial Invite Code" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
            <input type="text" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Hospital Name" className="col-span-2 rounded-xl border border-slate-300 px-3 py-2 text-xs" />
            <input type="text" required value={city} onChange={(e) => setCity(e.target.value)} placeholder="City" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
            <input type="text" required value={stateVal} onChange={(e) => setStateVal(e.target.value)} placeholder="State" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
            <input type="text" required value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street Address" className="col-span-2 rounded-xl border border-slate-300 px-3 py-2 text-xs" />
          </div>
          <button type="submit" className="rounded-xl bg-slate-900 text-white px-4 py-2 text-xs font-semibold">
            Create Hospital
          </button>
        </form>

        <form onSubmit={handleAddStaff} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <div className="text-sm font-bold flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-[#0a4f46]" /> Seed Hospital Staff Entry
          </div>
          <select value={targetHospitalId} onChange={(e) => setTargetHospitalId(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white">
            {hospitals.map((h) => (
              <option key={h.id} value={h.id}>
                {h.hospital_code} — {h.name}
              </option>
            ))}
          </select>
          <div className="grid grid-cols-2 gap-2.5">
            <input type="text" required value={empId} onChange={(e) => setEmpId(e.target.value)} placeholder="Employee ID" className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono" />
            <input type="text" required value={staffName} onChange={(e) => setStaffName(e.target.value)} placeholder="Full Name" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
            <select value={roleCombo} onChange={(e) => setRoleCombo(e.target.value)} className="rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white">
              <option value="DOCTOR::PHYSICIAN">DOCTOR / PHYSICIAN</option>
              <option value="DOCTOR::DENTIST">DOCTOR / DENTIST</option>
              <option value="CLINICAL_SUPPORT::PA">CLINICAL_SUPPORT / PA</option>
              <option value="CLINICAL_SUPPORT::NURSE">CLINICAL_SUPPORT / NURSE</option>
              <option value="CLINICAL_SUPPORT::FRONT_DESK">CLINICAL_SUPPORT / FRONT_DESK</option>
              <option value="HOSPITAL_PHARMACIST::PHARMACIST">HOSPITAL_PHARMACIST / PHARMACIST</option>
              <option value="HOSPITAL_ADMIN::HOSPITAL_ADMIN">HOSPITAL_ADMIN</option>
            </select>
            <input type="text" required value={department} onChange={(e) => setDepartment(e.target.value)} placeholder="Department" className="rounded-xl border border-slate-300 px-3 py-2 text-xs" />
            <input type="text" required value={designation} onChange={(e) => setDesignation(e.target.value)} placeholder="Designation" className="col-span-2 rounded-xl border border-slate-300 px-3 py-2 text-xs" />
          </div>
          <button type="submit" className="rounded-xl bg-[#0a4f46] text-white px-4 py-2 text-xs font-semibold">
            Save Staff Record
          </button>
        </form>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 divide-y divide-slate-100">
        {hospitals.map((h) => (
          <div key={h.id} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div>
              <div className="font-bold text-sm text-slate-900">
                {h.hospital_code} — {h.name}
              </div>
              <div className="text-slate-500">
                {h.city}, {h.state} · Source: {h.directory_source} · Next Seq: {h.next_doctor_seq}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className={`px-2.5 py-0.5 rounded-full font-bold ${h.status === 'ACTIVE' ? 'bg-[#e6f2ee] text-[#0a4f46]' : 'bg-red-100 text-red-800'}`}>
                {h.status}
              </span>
              <button
                type="button"
                onClick={() => toggleHospitalStatus(h)}
                className="rounded-lg border border-slate-300 px-3 py-1 font-semibold hover:bg-slate-50"
              >
                {h.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
