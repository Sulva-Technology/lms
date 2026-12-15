import { NextResponse, type NextRequest } from 'next/server';
import { env } from '@/lib/env';
import { createAdminClient } from '@/lib/supabase/admin';
import { cronAuthorized } from '@/lib/cron/auth';
import { GuardianService } from '@/lib/services/guardian.service';
import { textSender } from '@/lib/messaging/providers';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/** The weekly guardian summary. Safe to re-run: each guardian gets one per week. */
export async function GET(request: NextRequest) {
  const secret = env.CRON_SECRET;
  if (!secret || secret.length < 16) {
    return NextResponse.json({ error: 'CRON_SECRET is not configured (16+ characters).' }, { status: 503 });
  }
  if (!cronAuthorized(request.headers.get('authorization'), secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await new GuardianService(createAdminClient(), {
      rootDomain: env.NEXT_PUBLIC_ROOT_DOMAIN,
      appUrl: env.NEXT_PUBLIC_APP_URL,
    }).sendWeeklyDigests(textSender());
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error('[cron/guardian-digest] failed', error);
    return NextResponse.json({ error: 'Digest run failed' }, { status: 500 });
  }
}
