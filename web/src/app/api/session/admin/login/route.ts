import { NextResponse } from 'next/server';
import {
  ADMIN_CHALLENGE_COOKIE,
  cookieOptions,
  proxyBackendJson,
} from '@/lib/backend';

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const upstream = await proxyBackendJson('/api/v1/auth/admin/login', {
    method: 'POST',
    body,
  });

  const data = { ...upstream.data };
  const challenge =
    typeof data.mfa_challenge_token === 'string' ? data.mfa_challenge_token : null;
  delete data.mfa_challenge_token;

  const response = NextResponse.json(data, { status: upstream.status });
  if (upstream.ok && challenge) {
    response.cookies.set(ADMIN_CHALLENGE_COOKIE, challenge, cookieOptions(300));
  }
  return response;
}
