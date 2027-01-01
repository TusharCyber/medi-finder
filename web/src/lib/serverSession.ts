import { cookies } from 'next/headers';
import {
  ADMIN_TOKEN_COOKIE,
  PORTAL_TOKEN_COOKIE,
  proxyBackendJson,
} from './backend';
import type { PortalStaffProfile } from './types';

export async function getPortalSession(): Promise<PortalStaffProfile | null> {
  const store = await cookies();
  const token = store.get(PORTAL_TOKEN_COOKIE)?.value;
  if (!token) return null;

  const res = await proxyBackendJson('/api/v1/doctor/verified-status', {
    method: 'GET',
    token,
  });
  if (!res.ok || !res.data || res.data.verified !== true) {
    return null;
  }
  return res.data as unknown as PortalStaffProfile;
}

export async function getAdminSession(): Promise<boolean> {
  const store = await cookies();
  const token = store.get(ADMIN_TOKEN_COOKIE)?.value;
  if (!token) return false;

  const res = await proxyBackendJson('/api/v1/admin/audit-logs?limit=1', {
    method: 'GET',
    token,
  });
  return res.ok;
}
