import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import type { SupabaseLike } from '@/lib/auth/membership';
import { maskPhone, normalizePhone } from '@/lib/messaging/phone';
import type { Channel, TextSender } from '@/lib/messaging/providers';

export class ContactError extends Error {}

const CODE_TTL_MS = 10 * 60_000;
const MAX_ATTEMPTS = 5;

const hashCode = (userId: string, code: string) => createHash('sha256').update(`${userId}:${code}`).digest('hex');

export interface TextTarget {
  userId: string;
  phone: string;
  channels: Channel[];
}

/**
 * A person's phone number. Nothing is ever texted to a number until its owner
 * proves they hold it with a six-digit code, so a typo or a prank cannot turn
 * reminders on someone else's phone. Runs with the service role; callers pass
 * the signed-in user's own id.
 */
export class ContactService {
  constructor(
    private admin: SupabaseLike,
    private sender: TextSender | null,
    private now: () => Date = () => new Date(),
  ) {}

  async requestCode(input: { userId: string; phone: string; defaultCountry?: string; schoolName: string }) {
    if (!this.sender) throw new ContactError('Text messages are not switched on for this school yet.');
    const phone = normalizePhone(input.phone, input.defaultCountry);
    if (!phone) throw new ContactError('Enter a mobile number, for example 0803 123 4567 or +234 803 123 4567.');

    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const { data: existing } = await this.admin.from('contact_channels').select('phone_e164, verified_at').eq('user_id', input.userId).maybeSingle();
    const sameVerifiedNumber = existing?.phone_e164 === phone && existing?.verified_at;

    const { error } = await this.admin.from('contact_channels').upsert(
      {
        user_id: input.userId,
        phone_e164: phone,
        // A new number is unverified, and loses the old number's opt-ins.
        ...(sameVerifiedNumber ? {} : { verified_at: null, sms_opt_in: false, whatsapp_opt_in: false }),
        verify_code_hash: hashCode(input.userId, code),
        verify_expires_at: new Date(this.now().getTime() + CODE_TTL_MS).toISOString(),
        verify_attempts: 0,
        updated_at: this.now().toISOString(),
      },
      { onConflict: 'user_id' },
    );
    if (error) throw new Error(error.message);

    await this.sender.send({
      to: phone,
      channel: 'sms',
      body: `${input.schoolName}: your verification code is ${code}. It expires in 10 minutes. If you did not ask for it, ignore this message.`,
    });
    return { masked: maskPhone(phone) };
  }

  async verifyCode(userId: string, code: string) {
    const { data: row } = await this.admin
      .from('contact_channels')
      .select('verify_code_hash, verify_expires_at, verify_attempts')
      .eq('user_id', userId)
      .maybeSingle();
    if (!row?.verify_code_hash || !row.verify_expires_at) throw new ContactError('Ask for a new code first.');
    if (new Date(row.verify_expires_at).getTime() < this.now().getTime()) throw new ContactError('That code has expired. Ask for a new one.');
    if ((row.verify_attempts ?? 0) >= MAX_ATTEMPTS) throw new ContactError('Too many wrong codes. Ask for a new one.');

    const expected = Buffer.from(row.verify_code_hash, 'hex');
    const given = Buffer.from(hashCode(userId, code.replace(/\D/g, '')), 'hex');
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
      await this.admin.from('contact_channels').update({ verify_attempts: (row.verify_attempts ?? 0) + 1 }).eq('user_id', userId);
      throw new ContactError('That code is not right. Check the message and try again.');
    }

    await this.admin
      .from('contact_channels')
      .update({
        verified_at: this.now().toISOString(),
        // Verifying is asking for texts; they can be turned off any time.
        sms_opt_in: true,
        verify_code_hash: null,
        verify_expires_at: null,
        verify_attempts: 0,
        updated_at: this.now().toISOString(),
      })
      .eq('user_id', userId);
  }

  async setOptIns(userId: string, optIns: { sms: boolean; whatsapp: boolean }) {
    const { data: row } = await this.admin.from('contact_channels').select('verified_at').eq('user_id', userId).maybeSingle();
    if (!row?.verified_at) throw new ContactError('Verify your number first.');
    const whatsapp = optIns.whatsapp && Boolean(this.sender?.channels.includes('whatsapp'));
    const { error } = await this.admin
      .from('contact_channels')
      .update({ sms_opt_in: optIns.sms, whatsapp_opt_in: whatsapp, updated_at: this.now().toISOString() })
      .eq('user_id', userId);
    if (error) throw new Error(error.message);
  }

  async remove(userId: string) {
    await this.admin.from('contact_channels').delete().eq('user_id', userId);
  }

  /** Verified numbers that asked for texts, with the channels each wants. */
  async textTargets(userIds: string[]): Promise<TextTarget[]> {
    if (userIds.length === 0) return [];
    const { data } = await this.admin
      .from('contact_channels')
      .select('user_id, phone_e164, verified_at, sms_opt_in, whatsapp_opt_in')
      .in('user_id', userIds)
      .not('verified_at', 'is', null);
    const available = new Set(this.sender?.channels ?? []);
    return (data || [])
      .map((row: any) => ({
        userId: row.user_id,
        phone: row.phone_e164,
        channels: [
          ...(row.whatsapp_opt_in && available.has('whatsapp') ? (['whatsapp'] as Channel[]) : []),
          ...(row.sms_opt_in && available.has('sms') ? (['sms'] as Channel[]) : []),
        ],
      }))
      .filter((target: TextTarget) => target.phone && target.channels.length > 0);
  }

  /**
   * Texts each target once, on their preferred channel (WhatsApp if they chose
   * it, else SMS). A failed send is logged, never thrown.
   */
  async textEach(targets: TextTarget[], body: (userId: string) => string) {
    if (!this.sender) return 0;
    let sent = 0;
    for (const target of targets) {
      try {
        await this.sender.send({ to: target.phone, channel: target.channels[0]!, body: body(target.userId) });
        sent += 1;
      } catch (error) {
        console.error('[messaging] send failed', { provider: this.sender.name, error });
      }
    }
    return sent;
  }
}
