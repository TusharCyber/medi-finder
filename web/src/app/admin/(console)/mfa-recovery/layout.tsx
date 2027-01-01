import { notFound } from 'next/navigation';
import { isDoctorPortalEnabledServer } from '@/lib/featureFlags';

export const dynamic = 'force-dynamic';

export default function DoctorAdminSubRouteGate({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!isDoctorPortalEnabledServer()) {
    notFound();
  }
  return <>{children}</>;
}
