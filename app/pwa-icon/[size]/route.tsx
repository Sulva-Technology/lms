import { ImageResponse } from 'next/og';
import type { NextRequest } from 'next/server';
import { getTenantContext } from '@/lib/tenant/context';
import { initials, PLATFORM_APP_NAME, safeColor } from '@/lib/pwa/manifest';

const SIZES = new Set([180, 192, 512]);

/**
 * The home-screen icon, drawn from the school's name and colour so a new
 * school installs with a real icon on day one. `?maskable=1` keeps the mark
 * inside the safe zone Android crops to.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ size: string }> }) {
  const { size: raw } = await params;
  const size = SIZES.has(Number(raw)) ? Number(raw) : 192;
  const maskable = request.nextUrl.searchParams.get('maskable') === '1';
  const tenant = await getTenantContext();
  const color = safeColor(tenant?.primaryColor);
  const letters = initials(tenant?.name || PLATFORM_APP_NAME);

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: `linear-gradient(145deg, ${color}, #12051f)`,
          borderRadius: maskable ? 0 : size * 0.22,
        }}
      >
        <div
          style={{
            color: '#ffffff',
            fontSize: size * (maskable ? 0.3 : 0.4),
            fontWeight: 700,
            letterSpacing: -size * 0.01,
          }}
        >
          {letters}
        </div>
      </div>
    ),
    { width: size, height: size, headers: { 'Cache-Control': 'public, max-age=86400' } },
  );
}
