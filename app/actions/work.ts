'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireRole } from '@/lib/auth/guards';
import { rateLimit } from '@/lib/rate-limit';
import { env } from '@/lib/env';
import { ContactService } from '@/lib/services/contact.service';
import { textSender } from '@/lib/messaging/providers';
import { loadWorkItem, ReminderService } from '@/lib/services/work.service';

const nudgeSchema = z.object({
  kind: z.enum(['assignment', 'quiz']),
  id: z.string().uuid(),
  studentIds: z.array(z.string().uuid()).min(1).max(500),
});

/**
 * A lecturer reminds students who have not handed work in. Each student hears
 * at most once a day per piece of work, whatever is clicked.
 */
export async function nudgeStudentsAction(payload: z.infer<typeof nudgeSchema>) {
  const session = await requireRole('lecturer');
  const parsed = nudgeSchema.safeParse(payload);
  if (!parsed.success) return { error: 'Choose at least one student to remind.' };

  const limit = await rateLimit(`nudge:${session.user.id}`, 30, 10 * 60_000);
  if (!limit.success) return { error: 'That is a lot of reminders. Wait a few minutes and try again.' };

  // Read as the lecturer: RLS and the teaching check decide what they may touch.
  const supabase = await createClient();
  const item = await loadWorkItem(supabase, parsed.data.kind, parsed.data.id);
  if (!item) return { error: 'That work is no longer available.' };

  const { data: teaches } = await supabase
    .from('course_lecturers')
    .select('id')
    .eq('course_section_id', item.sectionId)
    .eq('lecturer_id', session.user.id)
    .maybeSingle();
  if (!teaches) return { error: 'You do not teach this class.' };

  const { data: me } = await supabase.from('profiles').select('first_name, last_name').eq('id', session.user.id).maybeSingle();
  const lecturerName = [me?.first_name, me?.last_name].filter(Boolean).join(' ') || 'Your teacher';

  try {
    const result = await new ReminderService(createAdminClient(), {
      rootDomain: env.NEXT_PUBLIC_ROOT_DOMAIN,
      appUrl: env.NEXT_PUBLIC_APP_URL,
      texts: textSender() ? new ContactService(createAdminClient(), textSender()) : null,
    }).nudge({ item, studentIds: parsed.data.studentIds, lecturerId: session.user.id, lecturerName });
    revalidatePath('/lecturer/missing');
    return { success: true as const, ...result };
  } catch (error) {
    console.error('[work] nudge failed', error);
    return { error: 'Could not send the reminder. Try again.' };
  }
}
