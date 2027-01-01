import { redirect } from 'next/navigation';
import { getPortalSession } from '@/lib/serverSession';
import PortalShell from '@/components/PortalShell';

export default async function PortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getPortalSession();
  if (!session) {
    redirect('/login');
  }

  return <PortalShell profile={session}>{children}</PortalShell>;
}
