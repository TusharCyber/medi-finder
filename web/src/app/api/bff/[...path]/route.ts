import { NextRequest, NextResponse } from 'next/server';
import {
  ADMIN_TOKEN_COOKIE,
  PORTAL_TOKEN_COOKIE,
  getBackendBaseUrl,
  getCookieToken,
} from '@/lib/backend';

async function handleProxy(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  const { path } = await context.params;
  if (!Array.isArray(path) || path.length === 0 || path[0] !== 'v1') {
    return NextResponse.json(
      { error: { code: 'FORBIDDEN_PROXY_PATH', message: 'Invalid API proxy path' } },
      { status: 403 }
    );
  }

  const reqUrl = new URL(req.url);
  const portalOverride = reqUrl.searchParams.get('portal');
  const isAdminPath = path[1] === 'admin' || portalOverride === 'admin';

  // Forward original query params except internal ?portal=... hint
  const forwardParams = new URLSearchParams(reqUrl.searchParams);
  forwardParams.delete('portal');
  const qs = forwardParams.toString();
  const targetUrl = `${getBackendBaseUrl()}/api/${path.join('/')}${qs ? `?${qs}` : ''}`;

  const token = await getCookieToken(
    isAdminPath ? ADMIN_TOKEN_COOKIE : PORTAL_TOKEN_COOKIE
  );

  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const contentType = req.headers.get('content-type');
  if (contentType) {
    headers['Content-Type'] = contentType;
  }

  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  const rawBody = hasBody ? await req.text() : undefined;

  const upstream = await fetch(targetUrl, {
    method: req.method,
    headers,
    body: rawBody,
    cache: 'no-store',
  });

  const MAX_BINARY_BYTES = 25 * 1024 * 1024;
  const contentLength = Number(upstream.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BINARY_BYTES) {
    return NextResponse.json(
      { error: { code: 'PAYLOAD_TOO_LARGE', message: 'Upstream response exceeds maximum size.' } },
      { status: 502 }
    );
  }

  const upContentType = upstream.headers.get('content-type') || '';
  if (
    upContentType.includes('application/pdf') ||
    upContentType.includes('application/octet-stream') ||
    upContentType.startsWith('image/')
  ) {
    const resHeaders = new Headers();
    resHeaders.set('Content-Type', upContentType);
    const disp = upstream.headers.get('content-disposition');
    if (disp) resHeaders.set('Content-Disposition', disp);
    if (contentLength > 0) resHeaders.set('Content-Length', String(contentLength));
    resHeaders.set('X-Content-Type-Options', 'nosniff');
    resHeaders.set('Cache-Control', 'private, no-store');
    if (req.method === 'HEAD') {
      return new NextResponse(null, { status: upstream.status, headers: resHeaders });
    }
    return new NextResponse(upstream.body, { status: upstream.status, headers: resHeaders });
  }

  const text = await upstream.text();
  let json: unknown = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { error: { code: 'BAD_GATEWAY', message: text || 'Invalid upstream response' } };
  }

  return NextResponse.json(json, { status: upstream.status });
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  return handleProxy(req, context);
}

export async function HEAD(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  return handleProxy(req, context);
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  return handleProxy(req, context);
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  return handleProxy(req, context);
}

export async function PUT(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  return handleProxy(req, context);
}

export async function DELETE(
  req: NextRequest,
  context: { params: Promise<{ path: string[] }> }
) {
  return handleProxy(req, context);
}
