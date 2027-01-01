import { NextResponse } from 'next/server';
import {
  PORTAL_CHALLENGE_COOKIE,
  PORTAL_TOKEN_COOKIE,
  cookieOptions,
  proxyBackendJson,
} from '@/lib/backend';

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const upstream = await proxyBackendJson('/api/v1/auth/doctor/login', {
    method: 'POST',
    body,
  });

  const data = { ...upstream.data };
  const rawToken = typeof data.token === 'string' ? data.token : null;
  const rawChallenge =
    typeof data.mfa_challenge_token === 'string' ? data.mfa_challenge_token : null;
  delete data.token;
  delete data.mfa_challenge_token;

  const response = NextResponse.json(
    {
      ...data,
      has_mfa_challenge: Boolean(rawChallenge),
    },
    { status: upstream.status }
  );

  if (upstream.ok && rawToken) {
    response.cookies.set(PORTAL_TOKEN_COOKIE, rawToken, cookieOptions(3600));
  }
  if (upstream.ok && rawChallenge) {
    response.cookies.set(PORTAL_CHALLENGE_COOKIE, rawChallenge, cookieOptions(300));
  }
  return response;
}
