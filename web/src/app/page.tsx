import Link from 'next/link';
import {
  ShieldCheck,
  Stethoscope,
  Building2,
  ArrowRight,
  Search,
  BellRing,
  Store,
  FileText,
} from 'lucide-react';
import { isDoctorPortalEnabledServer } from '@/lib/featureFlags';

export const dynamic = 'force-dynamic';

export default function HomePage() {
  const doctorPortalEnabled = isDoctorPortalEnabledServer();

  if (!doctorPortalEnabled) {
    return (
      <main className="min-h-screen flex flex-col justify-center items-center px-6 py-12 bg-[#f2f6f7]">
        <div className="max-w-4xl w-full space-y-8">
          <div className="text-center space-y-3">
            <span className="inline-flex items-center gap-2 rounded-full bg-[#e6f2ee] px-4 py-1.5 text-xs font-semibold text-[#0a4f46] tracking-wide uppercase">
              <ShieldCheck className="w-4 h-4" />
              MediFind &amp; Remind — Pharmacy Finder &amp; Pill Reminders
            </span>
            <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-slate-900">
              Find Verified Medicines Nearby &amp; Never Miss a Dose
            </h1>
            <p className="text-slate-600 max-w-2xl mx-auto text-sm md:text-base">
              Real-time pan-India pharmacy stock lookup, 2-hour holds, offline-capable medication
              reminders, and DPDP-compliant privacy controls for patients and caregivers.
            </p>
          </div>

          <div className="grid md:grid-cols-2 gap-6">
            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 flex flex-col justify-between space-y-5">
              <div className="space-y-3">
                <div className="w-11 h-11 rounded-xl bg-[#e6f2ee] text-[#0a4f46] flex items-center justify-center">
                  <Search className="w-6 h-6" />
                </div>
                <h2 className="text-xl font-bold text-slate-900">
                  Patient App: Stock Finder &amp; Pill Alarms
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Search medicines across verified Indian pharmacy hubs, compare generic options,
                  reserve stock for 2 hours, and schedule reboot-safe medication reminders in
                  English, Tamil, and Hindi.
                </p>
              </div>
              <div className="flex items-center gap-2 text-xs font-semibold text-[#0a4f46]">
                <BellRing className="w-4 h-4" /> Offline-first dose logging &amp; caregiver alerts
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 flex flex-col justify-between space-y-5">
              <div className="space-y-3">
                <div className="w-11 h-11 rounded-xl bg-amber-50 text-amber-800 flex items-center justify-center">
                  <Store className="w-6 h-6" />
                </div>
                <h2 className="text-xl font-bold text-slate-900">
                  Retail Pharmacy Partner Network
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Licensed retail pharmacies publish live inventory, verify drug license documents,
                  manage 2-hour patient holds, and sync fulfilled prescriptions directly with
                  patient medication cabinets.
                </p>
              </div>
              <div className="text-xs text-slate-500">
                Retail onboarding &amp; inventory management runs via the MediFind &amp; Remind app.
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-sm font-bold text-slate-900">
                DPDP Privacy Notice &amp; Governance
              </div>
              <div className="text-xs text-slate-600">
                Grievance Officer: <strong>medifindsupport@gmail.com</strong> · Standalone multilingual notices &amp; instant erasure controls.
              </div>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link
                href="/privacy"
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white text-slate-800 px-4 py-2 text-xs font-semibold hover:bg-slate-50 transition"
              >
                <FileText className="w-3.5 h-3.5" /> Privacy Policy &amp; DPDP Notice
              </Link>
              <Link
                href="/admin/login"
                className="inline-flex items-center gap-2 rounded-xl bg-slate-900 text-white px-4 py-2 text-xs font-semibold hover:bg-slate-800 transition"
              >
                Governance Admin 2FA
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen flex flex-col justify-center items-center px-6 py-12">
      <div className="max-w-4xl w-full space-y-8">
        <div className="text-center space-y-3">
          <span className="inline-flex items-center gap-2 rounded-full bg-[#e6f2ee] px-4 py-1.5 text-xs font-semibold text-[#0a4f46] tracking-wide uppercase">
            <ShieldCheck className="w-4 h-4" />
            MediFind Reminder V2 — Connected Care Ecosystem
          </span>
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight text-slate-900">
            Hospital Clinical Portal &amp; Platform Governance
          </h1>
          <p className="text-slate-600 max-w-2xl mx-auto text-sm md:text-base">
            Isolated role-scoped access for verified physicians, dentists, clinical support teams,
            hospital pharmacists, hospital directory admins, and MediFind governance administrators.
          </p>
        </div>

        <div className="grid md:grid-cols-2 gap-6">
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 flex flex-col justify-between space-y-6">
            <div className="space-y-3">
              <div className="w-11 h-11 rounded-xl bg-[#e6f2ee] text-[#0a4f46] flex items-center justify-center">
                <Stethoscope className="w-6 h-6" />
              </div>
              <h2 className="text-xl font-bold text-slate-900">Doctor &amp; Hospital Staff Portal</h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Under-30s prescription builder, deterministic Telemedicine Guidelines (2020) &amp;
                Rule 65(10)/65(11) checks, Tamil/Hindi/English signed PDF + opaque QR, adherence
                monitoring, and hospital pharmacy dispensing.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link
                href="/login"
                className="inline-flex items-center gap-2 rounded-xl bg-[#0a4f46] text-white px-5 py-2.5 text-sm font-semibold hover:bg-[#083d36] transition"
              >
                Sign In with Hospital ID
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                href="/register"
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white text-slate-800 px-4 py-2.5 text-sm font-semibold hover:bg-slate-50 transition"
              >
                New Staff Onboarding
              </Link>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm p-6 flex flex-col justify-between space-y-6">
            <div className="space-y-3">
              <div className="w-11 h-11 rounded-xl bg-amber-50 text-amber-800 flex items-center justify-center">
                <Building2 className="w-6 h-6" />
              </div>
              <h2 className="text-xl font-bold text-slate-900">Platform Admin Console</h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                Isolated 2FA governance console for auditing AI credential verification dossiers,
                overriding cancelled applications, managing hospital directories, MFA recovery,
                append-only audit logs, and 72-hour DPDP incident tracking.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link
                href="/admin/login"
                className="inline-flex items-center gap-2 rounded-xl bg-slate-900 text-white px-5 py-2.5 text-sm font-semibold hover:bg-slate-800 transition"
              >
                Admin 2FA Sign In
                <ArrowRight className="w-4 h-4" />
              </Link>
              <Link
                href="/privacy"
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white text-slate-800 px-4 py-2.5 text-sm font-semibold hover:bg-slate-50 transition"
              >
                Privacy Policy
              </Link>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
