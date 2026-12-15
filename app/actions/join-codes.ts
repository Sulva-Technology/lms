'use server'

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireRole } from '@/lib/auth/guards';
import { getTenantContext } from '@/lib/tenant/context';
import { rateLimit } from '@/lib/rate-limit';
import { generateJoinCode, JoinCodeService, JoinError } from '@/lib/services/join-code.service';
import { formatMoney, paymentsConfigured } from '@/lib/payments/providers';

const joinSchema = z.object({
  code: z.string().trim().min(1, 'Enter the class code your teacher shared.').max(20),
  firstName: z.string().trim().max(80).optional(),
  lastName: z.string().trim().max(80).optional(),
});

/**
 * A student joins a class with its code. Any signed-in account may call this,
 * including one with no profile yet, which is the point: it is how a person
 * arriving through Google gets a place at the school.
 */
export async function joinClassAction(formData: FormData) {
  const parsed = joinSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'Sign in first, then join with your code.' };

  // Codes are short; the limit is what makes guessing one hopeless.
  const limit = await rateLimit(`join-class:${user.id}`, 10, 10 * 60_000);
  if (!limit.success) return { error: 'Too many attempts. Wait a few minutes and try again.' };

  const tenant = await getTenantContext();
  const service = new JoinCodeService(createAdminClient());

  try {
    const result = await service.join({
      code: parsed.data.code,
      tenantId: tenant?.universityId ?? null,
      user: { id: user.id, email: user.email ?? null, metadata: user.user_metadata },
      firstName: parsed.data.firstName,
      lastName: parsed.data.lastName,
    });
    if (result.price) {
      return {
        paymentRequired: true,
        price: result.price,
        priceLabel: formatMoney(result.price.amountMinor, result.price.currency),
        courseTitle: result.courseTitle,
        paymentsReady: paymentsConfigured(),
      };
    }
    revalidatePath('/student', 'layout');
    return {
      success: true,
      alreadyEnrolled: result.alreadyEnrolled,
      courseTitle: result.courseTitle,
      redirectTo: `/student/courses/${result.courseId}`,
    };
  } catch (error) {
    if (error instanceof JoinError) return { error: error.message };
    console.error('Join class failed:', error);
    return { error: 'We could not add you to that class. Please try again.' };
  }
}

const sectionId = z.string().uuid();

export async function rotateJoinCodeAction(rawSectionId: string) {
  const parsed = sectionId.safeParse(rawSectionId);
  if (!parsed.success) return { error: 'Unknown class.' };
  await requireRole('lecturer');
  const supabase = await createClient();

  // A collision is vanishingly rare, but the unique index makes it an error,
  // so a fresh code is simply drawn again.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = generateJoinCode();
    const { data, error } = await supabase
      .from('section_join_codes')
      .update({ code, rotated_at: new Date().toISOString() })
      .eq('course_section_id', parsed.data)
      .select('code')
      .maybeSingle();
    if (error?.code === '23505') continue;
    if (error) return { error: error.message };
    if (!data) return { error: 'Only a lecturer of this class can change its code.' };
    revalidatePath(`/lecturer/courses/${parsed.data}`);
    return { success: true, code: data.code };
  }
  return { error: 'Could not draw a new code. Please try again.' };
}

export async function setJoinCodeEnabledAction(rawSectionId: string, enabled: boolean) {
  const parsed = sectionId.safeParse(rawSectionId);
  if (!parsed.success) return { error: 'Unknown class.' };
  await requireRole('lecturer');
  const supabase = await createClient();

  const { data, error } = await supabase
    .from('section_join_codes')
    .update({ enabled: Boolean(enabled) })
    .eq('course_section_id', parsed.data)
    .select('enabled')
    .maybeSingle();
  if (error) return { error: error.message };
  if (!data) return { error: 'Only a lecturer of this class can change its code.' };
  revalidatePath(`/lecturer/courses/${parsed.data}`);
  return { success: true, enabled: data.enabled };
}
