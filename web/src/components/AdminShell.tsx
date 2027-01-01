'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import {
  Bot,
  Inbox,
  Building2,
  KeyRound,
  FileClock,
  ShieldAlert,
  LogOut,
  ShieldCheck,
} from 'lucide-react';

const DOCTOR_NAV_ITEMS = [
  { href: '/admin/ai-decisions', label: 'AI Decisions Log', icon: Bot },
  { href: '/admin/review-queue', label: 'Cancelled Review Queue', icon: Inbox },
  { href: '/admin/hospitals', label: 'Hospitals & Staff', icon: Building2 },
  { href: '/admin/mfa-recovery', label: 'MFA Recovery', icon: KeyRound },
];

const CORE_NAV_ITEMS = [
  { href: '/admin/audit-logs', label: 'Audit Logs', icon: FileClock },
  { href: '/admin/dpdp-incidents', label: 'DPDP 72h & Grievances', icon: ShieldAlert },
];

export default function AdminShell({
  children,
  doctorPortalEnabled = false,
}: {
  children: React.ReactNode;
  doctorPortalEnabled?: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const navItems = doctorPortalEnabled
    ? [...DOCTOR_NAV_ITEMS, ...CORE_NAV_ITEMS]
    : CORE_NAV_ITEMS;

  async function handleLogout() {
    await fetch('/api/session/admin/logout', { method: 'POST' });
    router.push('/admin/login');
  }

  return (
    <div className="min-h-screen flex flex-col md:flex-row">
      <aside className="w-full md:w-64 bg-slate-900 text-slate-100 flex flex-col justify-between p-5">
        <div className="space-y-6">
          <div>
            <div className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-300 bg-emerald-950/70 border border-emerald-800 px-2.5 py-1 rounded-full">
              <ShieldCheck className="w-3.5 h-3.5" /> Platform Admin (2FA)
            </div>
            <div className="text-sm font-bold mt-2">MediFind Governance</div>
          </div>

          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-sm font-medium transition ${
                    active
                      ? 'bg-[#0a4f46] text-white'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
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
          className="mt-6 flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold text-slate-300 hover:bg-red-950/70 hover:text-red-200 transition"
        >
          <LogOut className="w-4 h-4" /> Sign Out Admin
        </button>
      </aside>

      <div className="flex-1 p-6 md:p-8 max-w-6xl w-full mx-auto">{children}</div>
    </div>
  );
}
