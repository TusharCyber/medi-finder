import { NextResponse } from 'next/server';
import {
  ADMIN_CHALLENGE_COOKIE,
  cookieOptions,
  getCookieToken,
  proxyBackendJson,
} from '@/lib/backend';

export async function POST() {
  const challenge = await getCookieToken(ADMIN_CHALLENGE_COOKIE);
  if (!challenge) {
    return NextResponse.json(
      { error: { code: 'INVALID_MFA_CHALLENGE', message: 'Admin MFA challenge missing.' } },
      { status: 401 }
    );
  }

  const upstream = await proxyBackendJson('/api/v1/auth/admin/mfa/enroll', {
    method: 'POST',
    body: { mfa_challenge_token: challenge },
  });

  const data = { ...upstream.data };
  const nextChallenge =
    typeof data.mfa_challenge_token === 'string' ? data.mfa_challenge_token : null;
  delete data.mfa_challenge_token;

  const response = NextResponse.json(data, { status: upstream.status });
  if (upstream.ok && nextChallenge) {
    response.cookies.set(ADMIN_CHALLENGE_COOKIE, nextChallenge, cookieOptions(300));
  }
  return response;
}
