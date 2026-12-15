'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { requireUser } from '@/lib/auth/guards';
import { createAdminClient } from '@/lib/supabase/admin';
import { rateLimit } from '@/lib/rate-limit';
import { getTenantContext } from '@/lib/tenant/context';
import { textSender } from '@/lib/messaging/providers';
import { ContactError, ContactService } from '@/lib/services/contact.service';

const service = () => new ContactService(createAdminClient(), textSender());
const country = () => process.env.DEFAULT_PHONE_COUNTRY || 'NG';

function failure(error: unknown, fallback: string) {
  if (error instanceof ContactError) return { error: error.message };
  console.error('[contacts]', error);
  return { error: fallback };
}

/** Texts a six-digit code to the number; texts cost money, so this is tightly limited. */
export async function requestPhoneCodeAction(phone: string) {
  const session = await requireUser();
  const limit = await rateLimit(`phone-code:${session.user.id}`, 3, 15 * 60_000);
  if (!limit.success) return { error: 'Too many codes requested. Wait 15 minutes and try again.' };

  try {
    const tenant = await getTenantContext();
    const result = await service().requestCode({
      userId: session.user.id,
      phone: z.string().max(32).parse(phone),
      defaultCountry: country(),
      schoolName: tenant?.name || 'Sulva',
    });
    return { success: true as const, masked: result.masked };
  } catch (error) {
    return failure(error, 'Could not send a code. Check the number and try again.');
  }
}

export async function verifyPhoneCodeAction(code: string) {
  const session = await requireUser();
  const limit = await rateLimit(`phone-verify:${session.user.id}`, 10, 15 * 60_000);
  if (!limit.success) return { error: 'Too many tries. Wait a few minutes.' };
  try {
    await service().verifyCode(session.user.id, String(code).slice(0, 12));
    revalidatePath('/student/settings');
    return { success: true as const };
  } catch (error) {
    return failure(error, 'Could not check the code. Try again.');
  }
}

export async function setTextOptInsAction(optIns: { sms: boolean; whatsapp: boolean }) {
  const session = await requireUser();
  try {
    await service().setOptIns(session.user.id, { sms: Boolean(optIns.sms), whatsapp: Boolean(optIns.whatsapp) });
    revalidatePath('/student/settings');
    return { success: true as const };
  } catch (error) {
    return failure(error, 'Could not save your choice.');
  }
}

export async function removePhoneAction() {
  const session = await requireUser();
  await service().remove(session.user.id);
  revalidatePath('/student/settings');
  return { success: true as const };
}
