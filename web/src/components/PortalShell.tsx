'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  LayoutDashboard,
  FilePlus2,
  Activity,
  Printer,
  Pill,
  Users,
  LogOut,
  ShieldCheck,
} from 'lucide-react';
import type { PortalStaffProfile } from '@/lib/types';

export default function PortalShell({
  profile,
  children,
}: {
  profile: PortalStaffProfile;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();

  const canWriteRx = ['FULL_RX', 'DENTAL_RX', 'DRAFT_ONLY'].includes(profile.rx_authority);
  const canViewAdherence = ['CLINICAL_RX', 'CLINICAL_DENTAL', 'NURSING_VIEW'].includes(
    profile.portal_access_scope
  );
  const canViewHandouts = [
    'NURSING_VIEW',
    'FRONT_OFFICE',
    'CLINICAL_RX',
    'CLINICAL_DENTAL',
    'CLINICAL_ASSIST',
  ].includes(profile.portal_access_scope);
  const isPharmacist = profile.portal_access_scope === 'PHARMACY_OPS';
  const isHospitalAdmin = profile.portal_access_scope === 'HOSPITAL_DIRECTORY_ADMIN';

  const navItems = [
    { href: '/portal', label: 'Overview', icon: LayoutDashboard, show: true },
    { href: '/portal/rx/new', label: 'New Rx Builder', icon: FilePlus2, show: canWriteRx },
    { href: '/portal/adherence', label: 'Patient Adherence', icon: Activity, show: canViewAdherence },
    { href: '/portal/support/handouts', label: 'Discharge Handouts', icon: Printer, show: canViewHandouts },
    { href: '/portal/pharmacy', label: 'Hospital Pharmacy', icon: Pill, show: isPharmacist },
    { href: '/portal/hospital-admin', label: 'Hospital Directory', icon: Users, show: isHospitalAdmin },
  ].filter((n) => n.show);

  async function handleLogout() {
    await fetch('/api/session/logout', { method: 'POST' });
    router.push('/login');
  }

  return (
    <div className="min-h-screen flex flex-col md:flex-row">
      <aside className="no-print w-full md:w-64 bg-white border-b md:border-b-0 md:border-r border-slate-200 flex flex-col justify-between p-5">
        <div className="space-y-6">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0a4f46] bg-[#e6f2ee] px-2.5 py-1 rounded-full">
              <ShieldCheck className="w-3.5 h-3.5" />
              {profile.role_code} · {profile.clinical_subtype}
            </div>
            <div className="mt-2 font-mono text-xs font-bold text-slate-800 break-all">
              {profile.doctor_login_id}
            </div>
            <div className="text-[11px] text-slate-500 mt-0.5">
              Rx Authority: <strong>{profile.rx_authority}</strong>
            </div>
          </div>

          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active =
                item.href === '/portal'
                  ? pathname === '/portal'
                  : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium transition ${
                    active
                      ? 'bg-[#0a4f46] text-white'
                      : 'text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <button
          type="button"
          onClick={handleLogout}
          className="mt-6 flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-red-50 hover:text-red-700 transition"
        >
          <LogOut className="w-4 h-4" />
          Sign Out
        </button>
      </aside>

      <div className="flex-1 p-6 md:p-8 max-w-6xl w-full mx-auto">{children}</div>
    </div>
  );
}
