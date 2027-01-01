import { NextResponse } from 'next/server';
import {
  PORTAL_CHALLENGE_COOKIE,
  PORTAL_TOKEN_COOKIE,
  cookieOptions,
  getCookieToken,
  proxyBackendJson,
} from '@/lib/backend';

export async function POST() {
  const token = await getCookieToken(PORTAL_TOKEN_COOKIE);
  const challenge = await getCookieToken(PORTAL_CHALLENGE_COOKIE);

  const upstream = await proxyBackendJson('/api/v1/auth/doctor/mfa/setup', {
    method: 'POST',
    token,
    body: challenge ? { mfa_challenge_token: challenge } : {},
  });

  const data = { ...upstream.data };
  const nextChallenge =
    typeof data.mfa_challenge_token === 'string' ? data.mfa_challenge_token : null;
  delete data.mfa_challenge_token;

  const response = NextResponse.json(data, { status: upstream.status });
  if (upstream.ok && nextChallenge) {
    response.cookies.set(PORTAL_CHALLENGE_COOKIE, nextChallenge, cookieOptions(300));
  }
  return response;
}
