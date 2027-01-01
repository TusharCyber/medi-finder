import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getPortalSession } from '@/lib/serverSession';
import { PORTAL_TOKEN_COOKIE, getCookieToken, proxyBackendJson } from '@/lib/backend';

interface RxSummaryRow {
  id: string;
  rx_number: string | null;
  patient_name: string;
  consultation_mode: string;
  status: string;
  created_at: string;
}

export default async function PortalOverviewPage() {
  const session = await getPortalSession();
  if (!session) redirect('/login');

  const token = await getCookieToken(PORTAL_TOKEN_COOKIE);
  const canWriteRx = ['FULL_RX', 'DENTAL_RX', 'DRAFT_ONLY'].includes(session.rx_authority);

  let rxList: RxSummaryRow[] = [];
  if (canWriteRx && token) {
    const res = await proxyBackendJson('/api/v1/doctor/rx', { token });
    if (res.ok && Array.isArray(res.data.prescriptions)) {
      rxList = res.data.prescriptions as RxSummaryRow[];
    }
  }

  const signedCount = rxList.filter((r) => r.status === 'SIGNED').length;
  const draftCount = rxList.filter((r) => r.status === 'DRAFT').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Hospital Workspace Overview</h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Active scope: <code className="font-semibold">{session.portal_access_scope}</code> ·
            Authority: <code className="font-semibold">{session.rx_authority}</code>
          </p>
        </div>
        {canWriteRx && (
          <Link
            href="/portal/rx/new"
            className="rounded-xl bg-[#0a4f46] text-white px-4 py-2.5 text-sm font-semibold hover:bg-[#083d36]"
          >
            + New Prescription
          </Link>
        )}
      </div>

      <div className="grid sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-2xl border border-slate-200 p-5">
          <div className="text-xs font-semibold uppercase text-slate-500">Hospital Login ID</div>
          <div className="font-mono text-sm font-bold text-slate-900 mt-1 break-all">
            {session.doctor_login_id}
          </div>
        </div>
        {canWriteRx && (
          <>
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <div className="text-xs font-semibold uppercase text-slate-500">Signed Prescriptions</div>
              <div className="text-2xl font-bold text-[#0a4f46] mt-1">{signedCount}</div>
            </div>
            <div className="bg-white rounded-2xl border border-slate-200 p-5">
              <div className="text-xs font-semibold uppercase text-slate-500">Pending Drafts</div>
              <div className="text-2xl font-bold text-amber-700 mt-1">{draftCount}</div>
            </div>
          </>
        )}
      </div>

      {canWriteRx && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 font-semibold text-sm text-slate-900">
            Recent Hospital Prescriptions
          </div>
          {rxList.length === 0 ? (
            <div className="p-6 text-sm text-slate-500">
              No prescriptions created yet. Launch the Under-30s Rx Builder to start.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {rxList.slice(0, 15).map((rx) => (
                <Link
                  key={rx.id}
                  href={`/portal/rx/${rx.id}`}
                  className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5 hover:bg-slate-50 transition"
                >
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      {rx.rx_number || 'Draft Rx'} — {rx.patient_name}
                    </div>
                    <div className="text-xs text-slate-500">
                      {rx.consultation_mode} · {new Date(rx.created_at).toLocaleString()}
                    </div>
                  </div>
                  <span
                    className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                      rx.status === 'SIGNED'
                        ? 'bg-[#e6f2ee] text-[#0a4f46]'
                        : rx.status === 'CANCELLED'
                          ? 'bg-red-50 text-red-700'
                          : 'bg-amber-50 text-amber-800'
                    }`}
                  >
                    {rx.status}
                  </span>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
