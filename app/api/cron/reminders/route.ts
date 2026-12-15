import { NextResponse, type NextRequest } from 'next/server';
import { env } from '@/lib/env';
import { ContactService } from '@/lib/services/contact.service';
import { textSender } from '@/lib/messaging/providers';
import { createAdminClient } from '@/lib/supabase/admin';
import { ReminderService } from '@/lib/services/work.service';
import { cronAuthorized } from '@/lib/cron/auth';
import { RiskAlertService } from '@/lib/services/risk.service';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * Due-date reminders for every school. Vercel Cron calls this on the schedule
 * in vercel.json with `Authorization: Bearer $CRON_SECRET`. Safe to call more
 * often than scheduled: the reminder ledger sends each nudge once.
 *
 * `?hours=` widens or narrows the window (1–72, default 24). With a daily run
 * the 24-hour window reaches every deadline; an hourly run can use the same.
 *
 * On Mondays (UTC) the same run sends lecturers their weekly at-risk summary;
 * `?risk=1` forces it on another day. The alert ledger keeps it to once a week.
 */
export async function GET(request: NextRequest) {
  const secret = env.CRON_SECRET;
  if (!secret || secret.length < 16) {
    return NextResponse.json({ error: 'CRON_SECRET is not configured (16+ characters).' }, { status: 503 });
  }
  if (!cronAuthorized(request.headers.get('authorization'), secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const requested = Number(request.nextUrl.searchParams.get('hours') || 24);
  const hours = Number.isFinite(requested) ? Math.min(72, Math.max(1, requested)) : 24;

  try {
    const result = await new ReminderService(createAdminClient(), {
      rootDomain: env.NEXT_PUBLIC_ROOT_DOMAIN,
      appUrl: env.NEXT_PUBLIC_APP_URL,
      texts: textSender() ? new ContactService(createAdminClient(), textSender()) : null,
    }).sendDueSoon(hours);

    let risk: Awaited<ReturnType<RiskAlertService['sendWeekly']>> | { error: string } | null = null;
    if (new Date().getUTCDay() === 1 || request.nextUrl.searchParams.get('risk') === '1') {
      // A failed risk run must not hide that reminders went out.
      try {
        risk = await new RiskAlertService(createAdminClient(), {
          rootDomain: env.NEXT_PUBLIC_ROOT_DOMAIN,
          appUrl: env.NEXT_PUBLIC_APP_URL,
        }).sendWeekly();
      } catch (error) {
        console.error('[cron/reminders] risk alerts failed', error);
        risk = { error: 'Risk alerts failed' };
      }
    }
    return NextResponse.json({ ok: true, windowHours: hours, ...result, ...(risk ? { risk } : {}) });
  } catch (error) {
    console.error('[cron/reminders] failed', error);
    return NextResponse.json({ error: 'Reminder run failed' }, { status: 500 });
  }
}

