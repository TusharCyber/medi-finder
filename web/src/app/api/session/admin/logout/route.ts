import { NextResponse } from 'next/server';
import {
  ADMIN_CHALLENGE_COOKIE,
  ADMIN_TOKEN_COOKIE,
  getCookieToken,
  proxyBackendJson,
} from '@/lib/backend';

export async function POST() {
  const token = await getCookieToken(ADMIN_TOKEN_COOKIE);
  if (token) {
    await proxyBackendJson('/api/v1/auth/admin/logout', {
      method: 'POST',
      token,
      body: {},
    }).catch(() => {});
  }

  const response = NextResponse.json({ logged_out: true });
  response.cookies.delete(ADMIN_TOKEN_COOKIE);
  response.cookies.delete(ADMIN_CHALLENGE_COOKIE);
  return response;
}
