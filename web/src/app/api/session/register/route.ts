import { NextResponse } from 'next/server';
import {
  PORTAL_TOKEN_COOKIE,
  cookieOptions,
  proxyBackendJson,
} from '@/lib/backend';

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  const upstream = await proxyBackendJson('/api/v1/auth/doctor/register', {
    method: 'POST',
    body,
  });

  const data = { ...upstream.data };
  const rawToken = typeof data.token === 'string' ? data.token : null;
  delete data.token;
  delete data.application_status_token;

  const response = NextResponse.json(data, { status: upstream.status });
  if (upstream.ok && rawToken) {
    response.cookies.set(PORTAL_TOKEN_COOKIE, rawToken, cookieOptions(3600 * 24));
  }
  return response;
}
