import { NextResponse } from 'next/server';
import {
  ADMIN_CHALLENGE_COOKIE,
  ADMIN_TOKEN_COOKIE,
  cookieOptions,
  getCookieToken,
  proxyBackendJson,
} from '@/lib/backend';

export async function POST(req: Request) {
  const challenge = await getCookieToken(ADMIN_CHALLENGE_COOKIE);
  if (!challenge) {
    return NextResponse.json(
      { error: { code: 'INVALID_MFA_CHALLENGE', message: 'Admin MFA challenge missing.' } },
      { status: 401 }
    );
  }

  const body = await req.json().catch(() => ({}));
  const upstream = await proxyBackendJson('/api/v1/auth/admin/mfa/verify', {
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
    response.cookies.set(ADMIN_TOKEN_COOKIE, activeToken, cookieOptions(900));
    response.cookies.delete(ADMIN_CHALLENGE_COOKIE);
  }
  return response;
}
