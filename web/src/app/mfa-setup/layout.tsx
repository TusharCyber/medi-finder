import { notFound } from 'next/navigation';
import { isDoctorPortalEnabledServer } from '@/lib/featureFlags';

export const dynamic = 'force-dynamic';

export default function DoctorPortalFeatureGateLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (!isDoctorPortalEnabledServer()) {
    notFound();
  }
  return <>{children}</>;
}
