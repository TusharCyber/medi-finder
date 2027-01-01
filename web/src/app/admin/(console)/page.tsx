import { redirect } from 'next/navigation';
import { isDoctorPortalEnabledServer } from '@/lib/featureFlags';

export const dynamic = 'force-dynamic';

export default function AdminIndexRedirect() {
  redirect(
    isDoctorPortalEnabledServer() ? '/admin/ai-decisions' : '/admin/audit-logs'
  );
}
