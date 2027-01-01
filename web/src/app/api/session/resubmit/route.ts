import { NextResponse } from 'next/server';
import {
  PORTAL_TOKEN_COOKIE,
  getCookieToken,
  proxyBackendJson,
} from '@/lib/backend';

export async function POST(req: Request) {
  const token = await getCookieToken(PORTAL_TOKEN_COOKIE);
  if (!token) {
    return NextResponse.json(
      { error: { code: 'UNAUTHORIZED', message: 'Status session missing.' } },
      { status: 401 }
    );
  }
  const body = await req.json().catch(() => ({}));
  const upstream = await proxyBackendJson('/api/v1/auth/doctor/resubmit', {
    method: 'POST',
    body,
    token,
  });
  return NextResponse.json(upstream.data, { status: upstream.status });
}
