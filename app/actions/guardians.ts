'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireRole } from '@/lib/auth/guards';
import { createAdminClient } from '@/lib/supabase/admin';
import { rateLimit } from '@/lib/rate-limit';
import { env } from '@/lib/env';
import { GuardianError, GuardianService } from '@/lib/services/guardian.service';

const service = () =>
  new GuardianService(createAdminClient(), { rootDomain: env.NEXT_PUBLIC_ROOT_DOMAIN, appUrl: env.NEXT_PUBLIC_APP_URL });

const inviteSchema = z.object({
  name: z.string().trim().min(1, 'Enter their name.').max(120),
  email: z.string().trim().email('Enter a valid email address.'),
  phone: z.string().trim().max(32).optional(),
  relationship: z.string().trim().max(40).optional(),
});

function failure(error: unknown, fallback: string) {
  if (error instanceof GuardianError) return { error: error.message };
  console.error('[guardians]', error);
  return { error: fallback };
}

const studentName = (session: Awaited<ReturnType<typeof requireRole>>) =>
  [session.profile.first_name, session.profile.last_name].filter(Boolean).join(' ') || 'A student';

export async function inviteGuardianAction(payload: z.infer<typeof inviteSchema>) {
  const session = await requireRole('student');
  const parsed = inviteSchema.safeParse(payload);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  // Each invite emails someone outside the school; keep it from becoming a spam tool.
  const limit = await rateLimit(`guardian-invite:${session.user.id}`, 5, 60 * 60_000);
  if (!limit.success) return { error: 'Too many invitations. Try again in an hour.' };
  if (!session.universityId) return { error: 'Open this from your school address.' };

  try {
    await service().invite({
      universityId: session.universityId,
      studentId: session.user.id,
      studentName: studentName(session),
      createdBy: session.user.id,
      ...parsed.data,
      defaultCountry: process.env.DEFAULT_PHONE_COUNTRY || 'NG',
    });
    revalidatePath('/student/settings');
    return { success: true as const };
  } catch (error) {
    return failure(error, 'Could not send the invitation.');
  }
}

export async function resendGuardianInviteAction(guardianId: string) {
  const session = await requireRole('student');
  const limit = await rateLimit(`guardian-invite:${session.user.id}`, 5, 60 * 60_000);
  if (!limit.success) return { error: 'Too many invitations. Try again in an hour.' };
  try {
    await service().resend(z.string().uuid().parse(guardianId), session.user.id, studentName(session));
    return { success: true as const };
  } catch (error) {
    return failure(error, 'Could not send the invitation again.');
  }
}

export async function removeGuardianAction(guardianId: string) {
  const session = await requireRole('student');
  try {
    await service().remove(z.string().uuid().parse(guardianId), session.user.id);
    revalidatePath('/student/settings');
    return { success: true as const };
  } catch (error) {
    return failure(error, 'Could not remove that guardian.');
  }
}

/** Guardians have no account: the token from their email is the credential. */
export async function confirmGuardianAction(token: string, smsOptIn: boolean) {
  const limit = await rateLimit(`guardian-token:${token.slice(0, 12)}`, 10, 10 * 60_000);
  if (!limit.success) return { error: 'Too many tries. Wait a few minutes.' };
  try {
    const found = await service().confirm(token, smsOptIn);
    return { success: true as const, studentName: found.studentName };
  } catch (error) {
    return failure(error, 'Could not confirm. Try the link again.');
  }
}

export async function unsubscribeGuardianAction(token: string) {
  try {
    await service().unsubscribe(token);
    return { success: true as const };
  } catch (error) {
    return failure(error, 'Could not unsubscribe. Try the link again.');
  }
}
