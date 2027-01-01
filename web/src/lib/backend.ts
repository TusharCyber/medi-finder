import { cookies } from 'next/headers';

export const PORTAL_TOKEN_COOKIE = 'mfr_portal_token';
export const PORTAL_CHALLENGE_COOKIE = 'mfr_portal_challenge';
export const ADMIN_TOKEN_COOKIE = 'mfr_admin_token';
export const ADMIN_CHALLENGE_COOKIE = 'mfr_admin_challenge';

export function getBackendBaseUrl(): string {
  return (
    process.env.API_INTERNAL_URL ||
    process.env.NEXT_PUBLIC_API_URL ||
    'http://127.0.0.1:5001'
  ).replace(/\/+$/, '');
}

export function cookieOptions(maxAgeSeconds = 1800) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: maxAgeSeconds,
  };
}

export async function proxyBackendJson(
  backendPath: string,
  options: {
    method?: string;
    body?: unknown;
    token?: string | null;
    cache?: RequestCache;
  } = {}
) {
  const url = `${getBackendBaseUrl()}${backendPath}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const res = await fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    cache: options.cache || 'no-store',
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { error: { code: 'BAD_GATEWAY', message: text || 'Invalid backend response' } };
  }

  return { ok: res.ok, status: res.status, data: json };
}

export async function getCookieToken(name: string): Promise<string | null> {
  const store = await cookies();
  return store.get(name)?.value || null;
}
