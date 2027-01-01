import { redirect } from 'next/navigation';
import { getAdminSession } from '@/lib/serverSession';
import { isDoctorPortalEnabledServer } from '@/lib/featureFlags';
import AdminShell from '@/components/AdminShell';

export const dynamic = 'force-dynamic';

export default async function AdminConsoleLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const isAdmin = await getAdminSession();
  if (!isAdmin) {
    redirect('/admin/login');
  }

  return (
    <AdminShell doctorPortalEnabled={isDoctorPortalEnabledServer()}>
      {children}
    </AdminShell>
  );
}
