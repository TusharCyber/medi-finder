import Link from 'next/link';
import { notFound } from 'next/navigation';
import { QrCode, Smartphone, ShieldCheck } from 'lucide-react';
import { isDoctorPortalEnabledServer } from '@/lib/featureFlags';

export const dynamic = 'force-dynamic';

export default async function RxClaimDeepLinkPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  if (!isDoctorPortalEnabledServer()) {
    notFound();
  }
  const { token } = await params;
  const safeToken = /^[A-Za-z0-9_-]{8,128}$/.test(token) ? token : '';
  const deepLink = safeToken ? `medifind://rx/claim/${safeToken}` : 'medifind://rx/claim';

  return (
    <main className="min-h-screen flex items-center justify-center px-4 py-12 bg-[#f2f6f7]">
      <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 shadow-sm p-8 space-y-6 text-center">
        <div className="w-12 h-12 rounded-2xl bg-[#e6f2ee] text-[#0a4f46] flex items-center justify-center mx-auto">
          <QrCode className="w-6 h-6" />
        </div>

        <div className="space-y-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0a4f46] bg-[#e6f2ee] px-3 py-1 rounded-full">
            <ShieldCheck className="w-3.5 h-3.5" /> MediFind Private Prescription Handoff
          </span>
          <h1 className="text-2xl font-bold text-slate-900">Open Prescription in App</h1>
          <p className="text-sm text-slate-600">
            For your privacy, no personal health or medicine information is stored in this QR link.
          </p>
        </div>

        {safeToken ? (
          <>
            <a
              href={deepLink}
              className="w-full rounded-xl bg-[#0a4f46] text-white py-3 px-5 text-sm font-semibold hover:bg-[#083d36] transition inline-flex items-center justify-center gap-2"
            >
              <Smartphone className="w-4 h-4" />
              Open in MediFind Reminder App
            </a>

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-1.5 text-left">
              <div className="text-[11px] font-bold uppercase text-slate-500">
                Manual Claim Code Fallback
              </div>
              <div className="font-mono text-xs break-all text-slate-900 select-all">
                {safeToken}
              </div>
              <div className="text-xs text-slate-600 pt-1">
                In the mobile app: open <strong>Doctor Rx → Claim Prescription</strong> and paste this code.
              </div>
            </div>
          </>
        ) : (
          <div className="rounded-xl bg-red-50 border border-red-200 p-4 text-sm text-red-800">
            Invalid or malformed prescription claim link. Please scan the original QR printed on your hospital handout.
          </div>
        )}

        <div className="pt-2 text-xs text-slate-500">
          Are you a hospital clinician?{' '}
          <Link href="/login" className="text-[#0a4f46] font-semibold hover:underline">
            Hospital Portal Sign In
          </Link>
        </div>
      </div>
    </main>
  );
}
