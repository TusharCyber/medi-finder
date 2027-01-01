import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET() {
  const teamId = (process.env.APPLE_TEAM_ID || '').trim();
  const bundleId = (process.env.IOS_BUNDLE_ID || 'com.medifind.remind').trim();
  const qualifiedAppId = teamId ? `${teamId}.${bundleId}` : bundleId;

  const payload = {
    applinks: {
      apps: [],
      details: [
        {
          appID: qualifiedAppId,
          appIDs: [qualifiedAppId],
          paths: ['/rx/claim/*'],
          components: [{ '/': '/rx/claim/*' }],
        },
      ],
    },
  };

  return NextResponse.json(payload, {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
