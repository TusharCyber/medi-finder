import { notFound, redirect } from 'next/navigation';
import { getPortalSession } from '@/lib/serverSession';
import { isDoctorPortalEnabledServer } from '@/lib/featureFlags';
import PortalShell from '@/components/PortalShell';

export const dynamic = 'force-dynamic';

export default async function PortalLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!isDoctorPortalEnabledServer()) {
    notFound();
  }

  const session = await getPortalSession();
  if (!session) {
    redirect('/login');
  }

  return <PortalShell profile={session}>{children}</PortalShell>;
}
