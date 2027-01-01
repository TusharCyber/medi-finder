import { NextResponse } from 'next/server';
import {
  PORTAL_CHALLENGE_COOKIE,
  PORTAL_TOKEN_COOKIE,
  cookieOptions,
  getCookieToken,
  proxyBackendJson,
} from '@/lib/backend';

export async function POST(req: Request) {
  const challenge = await getCookieToken(PORTAL_CHALLENGE_COOKIE);
  if (!challenge) {
    return NextResponse.json(
      { error: { code: 'INVALID_MFA_CHALLENGE', message: 'MFA challenge session expired.' } },
      { status: 401 }
    );
  }

  const body = await req.json().catch(() => ({}));
  const upstream = await proxyBackendJson('/api/v1/auth/doctor/mfa/verify', {
    method: 'POST',
    body: {
      mfa_challenge_token: challenge,
      code: String(body.code || '').trim(),
    },
  });

  const data = { ...upstream.data };
  const activeToken = typeof data.token === 'string' ? data.token : null;
  delete data.token;

  const response = NextResponse.json(data, { status: upstream.status });
  if (upstream.ok && activeToken) {
    response.cookies.set(PORTAL_TOKEN_COOKIE, activeToken, cookieOptions(1800));
    response.cookies.delete(PORTAL_CHALLENGE_COOKIE);
  }
  return response;
}
