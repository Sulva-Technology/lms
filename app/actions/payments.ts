'use server'

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { requireRole } from '@/lib/auth/guards';
import { getTenantContext } from '@/lib/tenant/context';
import { getEmailLinkOrigin } from '@/lib/tenant/origin';
import { rateLimit } from '@/lib/rate-limit';
import { JoinError } from '@/lib/services/join-code.service';
import { PaymentService } from '@/lib/services/payment.service';
import { PaymentProviderError, CURRENCIES } from '@/lib/payments/providers';

const checkoutSchema = z.object({
  code: z.string().trim().min(1, 'Enter the class code your teacher shared.').max(20),
  firstName: z.string().trim().max(80).optional(),
  lastName: z.string().trim().max(80).optional(),
});

/**
 * Starts a hosted checkout for a paid class. Returns the provider's page to
 * send the student to; the seat is granted only once the provider confirms.
 */
export async function startClassCheckoutAction(formData: FormData) {
  const parsed = checkoutSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'Sign in first, then join with your code.' };

  const limit = await rateLimit(`checkout:${user.id}`, 8, 10 * 60_000);
  if (!limit.success) return { error: 'Too many attempts. Wait a few minutes and try again.' };

  const [tenant, origin] = await Promise.all([getTenantContext(), getEmailLinkOrigin()]);
  try {
    const result = await new PaymentService(createAdminClient()).startClassCheckout({
      code: parsed.data.code,
      tenantId: tenant?.universityId ?? null,
      user: { id: user.id, email: user.email ?? null, metadata: user.user_metadata },
      firstName: parsed.data.firstName,
      lastName: parsed.data.lastName,
      origin,
    });
    if (result.alreadyEnrolled) return { alreadyEnrolled: true, redirectTo: `/student/courses/${result.courseId}` };
    return { url: result.url };
  } catch (error) {
    if (error instanceof JoinError) return { error: error.message };
    if (error instanceof PaymentProviderError) {
      console.error('Checkout start failed:', error.message);
      return { error: 'The payment page did not open. Please try again in a minute.' };
    }
    console.error('Checkout start failed:', error);
    return { error: 'We could not start the payment. Please try again.' };
  }
}

const priceSchema = z.object({
  sectionId: z.string().uuid(),
  amount: z
    .string()
    .trim()
    .regex(/^\d{1,9}(\.\d{1,2})?$/, 'Enter an amount like 5000 or 49.99.'),
  currency: z.enum(CURRENCIES),
  active: z.boolean(),
});

/**
 * A lecturer sets (or switches off) the price to join their class. Runs on
 * the lecturer's own session: RLS (migration 055) is what limits it to their
 * classes and their school.
 */
export async function setClassPriceAction(input: { sectionId: string; amount: string; currency: string; active: boolean }) {
  const parsed = priceSchema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].message };
  const session = await requireRole('lecturer');
  const supabase = await createClient();

  const [whole, fraction = ''] = parsed.data.amount.split('.');
  const amountMinor = Number(whole) * 100 + Number((fraction + '00').slice(0, 2));
  if (parsed.data.active && amountMinor < 100) return { error: 'The lowest price is 1.00.' };

  const { data: section } = await supabase
    .from('course_sections')
    .select('id, university_id')
    .eq('id', parsed.data.sectionId)
    .maybeSingle();
  if (!section) return { error: 'Only a lecturer of this class can price it.' };

  const { data, error } = await supabase
    .from('section_prices')
    .upsert(
      {
        course_section_id: section.id,
        university_id: section.university_id,
        amount_minor: Math.max(amountMinor, 100),
        currency: parsed.data.currency,
        active: parsed.data.active,
        updated_by: session.user.id,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'course_section_id' },
    )
    .select('amount_minor, currency, active')
    .maybeSingle();
  if (error) {
    if (error.code === '42501') return { error: 'Only a lecturer of this class can price it.' };
    return { error: error.message };
  }
  revalidatePath(`/lecturer/courses/${parsed.data.sectionId}`);
  return { success: true, price: data };
}
