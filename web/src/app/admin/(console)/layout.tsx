import { redirect } from 'next/navigation';
import { getAdminSession } from '@/lib/serverSession';
import AdminShell from '@/components/AdminShell';

export default async function AdminConsoleLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const isAdmin = await getAdminSession();
  if (!isAdmin) {
    redirect('/admin/login');
  }

  return <AdminShell>{children}</AdminShell>;
}
