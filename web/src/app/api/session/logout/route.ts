import { NextResponse } from 'next/server';
import {
  PORTAL_CHALLENGE_COOKIE,
  PORTAL_TOKEN_COOKIE,
  getCookieToken,
  proxyBackendJson,
} from '@/lib/backend';

export async function POST() {
  const token = await getCookieToken(PORTAL_TOKEN_COOKIE);
  if (token) {
    await proxyBackendJson('/api/v1/auth/doctor/logout', {
      method: 'POST',
      token,
      body: {},
    }).catch(() => {});
  }

  const response = NextResponse.json({ logged_out: true });
  response.cookies.delete(PORTAL_TOKEN_COOKIE);
  response.cookies.delete(PORTAL_CHALLENGE_COOKIE);
  return response;
}
