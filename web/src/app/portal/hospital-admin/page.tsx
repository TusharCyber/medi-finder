'use client';

import { useCallback, useEffect, useState } from 'react';
import { UserPlus, RefreshCw, UserX, AlertTriangle } from 'lucide-react';

interface StaffRow {
  id: string;
  staff_employee_id: string;
  full_name: string;
  role_code: string;
  clinical_subtype: string;
  designation_title: string;
  department: string;
  employment_status: string;
  council_reg_number: string | null;
}

interface MfaReqRow {
  id: string;
  full_name: string;
  email: string;
  doctor_login_id: string | null;
  reason: string;
  status: string;
  created_at: string;
}

export default function HospitalAdminDirectoryPage() {
  const [staff, setStaff] = useState<StaffRow[]>([]);
  const [mfaRequests, setMfaRequests] = useState<MfaReqRow[]>([]);
  const [empId, setEmpId] = useState('');
  const [fullName, setFullName] = useState('');
  const [roleCombo, setRoleCombo] = useState('DOCTOR::PHYSICIAN');
  const [designation, setDesignation] = useState('Consultant');
  const [department, setDepartment] = useState('General Medicine');
  const [regNo, setRegNo] = useState('');
  const [newInvite, setNewInvite] = useState('');
  const [rotatedPlaintext, setRotatedPlaintext] = useState<string | null>(null);
  const [offboardTarget, setOffboardTarget] = useState<StaffRow | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    const [sRes, mRes] = await Promise.all([
      fetch('/api/bff/v1/hospital-admin/staff', { cache: 'no-store' }),
      fetch('/api/bff/v1/hospital-admin/mfa-recovery-requests', { cache: 'no-store' }),
    ]);
    const sData = await sRes.json();
    const mData = await mRes.json();
    if (!sRes.ok) {
      setError(sData?.error?.message || 'Unable to load hospital staff directory.');
      return;
    }
    setStaff(Array.isArray(sData.staff) ? sData.staff : []);
    setMfaRequests(Array.isArray(mData.mfa_recovery_requests) ? mData.mfa_recovery_requests : []);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      void loadData();
    }, 0);
    return () => clearTimeout(t);
  }, [loadData]);

  async function handleAddStaff(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const [role_code, clinical_subtype] = roleCombo.split('::');
    const res = await fetch('/api/bff/v1/hospital-admin/staff', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        staff_employee_id: empId,
        full_name: fullName,
        role_code,
        clinical_subtype,
        designation_title: designation,
        department,
        council_reg_number: regNo || null,
        employment_status: 'ACTIVE',
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data?.error?.message || 'Failed to add staff member.');
      return;
    }
    setEmpId('');
    setFullName('');
    setRegNo('');
    await loadData();
  }

  async function confirmOffboard(statusValue: 'RESIGNED' | 'TERMINATED') {
    if (!offboardTarget) return;
    setError(null);
    const res = await fetch(`/api/bff/v1/hospital-admin/staff/${offboardTarget.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ employment_status: statusValue }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data?.error?.message || 'Offboarding failed.');
      return;
    }
    setOffboardTarget(null);
    await loadData();
  }

  async function handleRotateInvite(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch('/api/bff/v1/hospital-admin/invite-code/rotate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invite_code: newInvite }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data?.error?.message || 'Invite rotation failed.');
      return;
    }
    setRotatedPlaintext(newInvite);
    setNewInvite('');
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Hospital Staff Directory &amp; Offboarding</h1>
        <p className="text-sm text-slate-600 mt-0.5">
          Strictly scoped to your own hospital. Marking staff RESIGNED or TERMINATED revokes active sessions immediately.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </div>
      )}

      <div className="grid md:grid-cols-3 gap-6">
        <form onSubmit={handleAddStaff} className="md:col-span-2 bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <UserPlus className="w-4 h-4 text-[#0a4f46]" /> Add / Update Staff Directory Entry
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <input
              type="text"
              required
              value={empId}
              onChange={(e) => setEmpId(e.target.value)}
              placeholder="Employee ID (e.g. KMCH-DOC-099)"
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono"
            />
            <input
              type="text"
              required
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Full Name"
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
            <select
              value={roleCombo}
              onChange={(e) => setRoleCombo(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white"
            >
              <option value="DOCTOR::PHYSICIAN">DOCTOR / PHYSICIAN</option>
              <option value="DOCTOR::DENTIST">DOCTOR / DENTIST</option>
              <option value="CLINICAL_SUPPORT::PA">CLINICAL_SUPPORT / PA</option>
              <option value="CLINICAL_SUPPORT::NURSE">CLINICAL_SUPPORT / NURSE</option>
              <option value="CLINICAL_SUPPORT::FRONT_DESK">CLINICAL_SUPPORT / FRONT_DESK</option>
              <option value="HOSPITAL_PHARMACIST::PHARMACIST">HOSPITAL_PHARMACIST / PHARMACIST</option>
              <option value="HOSPITAL_ADMIN::HOSPITAL_ADMIN">HOSPITAL_ADMIN</option>
            </select>
            <input
              type="text"
              required
              value={department}
              onChange={(e) => setDepartment(e.target.value)}
              placeholder="Department"
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
            <input
              type="text"
              required
              value={designation}
              onChange={(e) => setDesignation(e.target.value)}
              placeholder="Designation Title"
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs"
            />
            <input
              type="text"
              value={regNo}
              onChange={(e) => setRegNo(e.target.value)}
              placeholder="Council Reg No (if applicable)"
              className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono"
            />
          </div>
          <button
            type="submit"
            className="rounded-xl bg-[#0a4f46] text-white px-4 py-2 text-xs font-semibold"
          >
            Save Directory Entry
          </button>
        </form>

        <form onSubmit={handleRotateInvite} className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3">
          <div className="text-sm font-bold text-slate-900 flex items-center gap-2">
            <RefreshCw className="w-4 h-4 text-[#0a4f46]" /> Rotate Hospital Invite Code
          </div>
          <input
            type="text"
            required
            minLength={4}
            value={newInvite}
            onChange={(e) => setNewInvite(e.target.value)}
            placeholder="New secret invite code"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs font-mono"
          />
          <button
            type="submit"
            className="w-full rounded-xl bg-slate-900 text-white px-4 py-2 text-xs font-semibold"
          >
            Rotate Invite Code
          </button>
          {rotatedPlaintext && (
            <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900">
              <div className="font-bold">New Invite Code (shown once):</div>
              <div className="font-mono mt-1">{rotatedPlaintext}</div>
            </div>
          )}
        </form>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 font-semibold text-sm text-slate-900">
          Authoritative Hospital Staff Directory ({staff.length})
        </div>
        <div className="divide-y divide-slate-100">
          {staff.map((s) => (
            <div key={s.id} className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-bold text-slate-900 text-sm">
                  {s.full_name} <span className="font-mono text-xs text-slate-500">({s.staff_employee_id})</span>
                </div>
                <div className="text-slate-600">
                  {s.role_code}/{s.clinical_subtype} · {s.designation_title} · {s.department}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`px-2.5 py-0.5 rounded-full font-bold ${
                    s.employment_status === 'ACTIVE'
                      ? 'bg-[#e6f2ee] text-[#0a4f46]'
                      : 'bg-red-100 text-red-800'
                  }`}
                >
                  {s.employment_status}
                </span>
                {s.employment_status === 'ACTIVE' && (
                  <button
                    type="button"
                    onClick={() => setOffboardTarget(s)}
                    className="rounded-lg border border-red-300 bg-red-50 text-red-800 px-2.5 py-1 font-semibold inline-flex items-center gap-1"
                  >
                    <UserX className="w-3.5 h-3.5" /> Offboard
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {mfaRequests.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 font-semibold text-sm text-slate-900">
            Hospital MFA Recovery Requests
          </div>
          <div className="divide-y divide-slate-100">
            {mfaRequests.map((r) => (
              <div key={r.id} className="px-5 py-3 text-xs flex justify-between">
                <div>
                  <strong>{r.full_name}</strong> ({r.doctor_login_id || r.email}) — {r.reason}
                </div>
                <span className="font-bold">{r.status}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {offboardTarget && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-xl">
            <div className="flex items-center gap-2 text-red-700 font-bold">
              <AlertTriangle className="w-5 h-5" /> Confirm Immediate Offboarding
            </div>
            <p className="text-sm text-slate-700">
              Offboarding <strong>{offboardTarget.full_name}</strong> ({offboardTarget.staff_employee_id})
              will immediately revoke all active JWT sessions (`token_version` bump) and block Doctor Portal access.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setOffboardTarget(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => confirmOffboard('RESIGNED')}
                className="rounded-xl bg-amber-600 text-white px-4 py-2 text-xs font-semibold"
              >
                Mark RESIGNED
              </button>
              <button
                type="button"
                onClick={() => confirmOffboard('TERMINATED')}
                className="rounded-xl bg-red-700 text-white px-4 py-2 text-xs font-semibold"
              >
                Mark TERMINATED
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
