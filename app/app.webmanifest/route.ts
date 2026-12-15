import { NextResponse } from 'next/server';
import { getTenantContext } from '@/lib/tenant/context';
import { buildManifest } from '@/lib/pwa/manifest';

export const dynamic = 'force-dynamic';

/** Each school installs as its own app: its name, its colour, its icon. */
export async function GET() {
  const tenant = await getTenantContext();
  return NextResponse.json(buildManifest({ name: tenant?.name, color: tenant?.primaryColor }), {
    headers: {
      'Content-Type': 'application/manifest+json',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}
