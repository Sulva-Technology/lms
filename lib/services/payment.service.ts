import { randomUUID } from 'node:crypto';
import type { SupabaseLike } from '@/lib/auth/membership';
import { JoinCodeService, JoinError, type JoinInput } from '@/lib/services/join-code.service';
import {
  paymentProvider,
  paymentProviderByName,
  type Currency,
  type PaymentProvider,
  type PaymentWebhook,
  type Verified,
} from '@/lib/payments/providers';

type Env = Record<string, string | undefined>;

export interface PaymentRow {
  id: string;
  university_id: string;
  student_id: string;
  course_section_id: string | null;
  provider: string;
  reference: string;
  provider_ref: string | null;
  amount_minor: number;
  currency: string;
  status: 'pending' | 'paid' | 'failed';
  checkout_url: string | null;
  paid_at: string | null;
}

export type ConfirmResult =
  | { status: 'paid'; payment: PaymentRow; courseId: string | null }
  | { status: 'pending' | 'failed'; payment: PaymentRow; reason?: string };

export class PaymentError extends Error {}

/** `sulva-` and 32 hex characters: legal for all three providers' references. */
export function newReference() {
  return `sulva-${randomUUID().replace(/-/g, '')}`;
}

const COLUMNS =
  'id, university_id, student_id, course_section_id, provider, reference, provider_ref, amount_minor, currency, status, checkout_url, paid_at';

/**
 * Paid classes, end to end.
 *
 * 1. startClassCheckout: the same checks as a free join, then a pending
 *    payment row and a hosted checkout at the school's provider.
 * 2. confirm: asks the provider, server to server, whether the money arrived,
 *    in the right amount and currency, for this reference. Only then is the
 *    row marked paid (once, from pending) and the student admitted.
 * 3. handleWebhook: checks the provider's signature, then calls confirm. The
 *    webhook body itself is never trusted for amounts or status.
 *
 * Every step is safe to repeat: the return page, a webhook and its retries
 * can all arrive, in any order, and the student is admitted exactly once.
 */
export class PaymentService {
  private env: Env;
  private fetcher: typeof fetch;
  private now: () => Date;
  private joins: JoinCodeService;

  constructor(
    private admin: SupabaseLike,
    options: { env?: Env; fetch?: typeof fetch; now?: () => Date } = {},
  ) {
    this.env = options.env ?? process.env;
    this.fetcher = options.fetch ?? fetch;
    this.now = options.now ?? (() => new Date());
    this.joins = new JoinCodeService(admin);
  }

  private provider(name?: string): PaymentProvider | null {
    return name ? paymentProviderByName(name, this.env, this.fetcher) : paymentProvider(this.env, this.fetcher);
  }

  async startClassCheckout(
    input: JoinInput & { origin: string },
  ): Promise<{ alreadyEnrolled: true; courseId: string } | { alreadyEnrolled: false; url: string; reference: string }> {
    const { preview, isMember, alreadyEnrolled } = await this.joins.check(input);
    if (alreadyEnrolled) return { alreadyEnrolled: true, courseId: preview.courseId };

    const price = await this.joins.priceFor(preview.sectionId);
    if (!price) throw new JoinError('This class is free. Join it with the code.');
    if (!input.user.email) throw new JoinError('Your account has no email address, which the payment page needs.');

    const provider = this.provider();
    if (!provider) throw new JoinError('This class takes payment, but payments are not switched on yet. Tell your teacher.');
    if (!(provider.currencies as readonly string[]).includes(price.currency)) {
      throw new JoinError(`Payments in ${price.currency} are not available here yet. Tell your teacher.`);
    }

    // The profile is made now so the paid-for admission later needs nothing from the student.
    if (!isMember) await this.joins.ensureProfile(input);

    const reference = newReference();
    const id = randomUUID();
    const { error: insertError } = await this.admin.from('payments').insert({
      id,
      university_id: preview.universityId,
      student_id: input.user.id,
      course_section_id: preview.sectionId,
      purpose: 'class_enrollment',
      provider: provider.name,
      reference,
      amount_minor: price.amountMinor,
      currency: price.currency,
      status: 'pending',
    });
    if (insertError) throw new Error(insertError.message);

    const meta = input.user.metadata || {};
    const customerName =
      [input.firstName, input.lastName].filter(Boolean).join(' ') || String(meta.full_name || meta.name || '') || null;
    const checkout = await provider.createCheckout({
      reference,
      amountMinor: price.amountMinor,
      currency: price.currency as Currency,
      email: input.user.email,
      customerName,
      description: `${preview.courseCode} · ${preview.courseTitle}`.slice(0, 120),
      returnUrl: `${input.origin}/join/paid/${reference}`,
      cancelUrl: `${input.origin}/join/paid/${reference}?cancelled=1`,
      metadata: { reference, payment_id: id, section_id: preview.sectionId },
    });

    const { error: updateError } = await this.admin
      .from('payments')
      .update({ checkout_url: checkout.url, provider_ref: checkout.providerRef, updated_at: this.now().toISOString() })
      .eq('id', id);
    if (updateError) throw new Error(updateError.message);

    return { alreadyEnrolled: false, url: checkout.url, reference };
  }

  async byReference(reference: string): Promise<PaymentRow | null> {
    const { data, error } = await this.admin.from('payments').select(COLUMNS).eq('reference', reference).maybeSingle();
    if (error) throw new Error(error.message);
    return (data as PaymentRow) ?? null;
  }

  /**
   * Settles one payment against the provider's own records. `transactionId`
   * (Flutterwave's redirect or webhook) is a hint the provider must confirm
   * belongs to this reference.
   */
  async confirm(reference: string, hint: { transactionId?: string | null } = {}): Promise<ConfirmResult> {
    const payment = await this.byReference(reference);
    if (!payment) throw new PaymentError('Unknown payment reference');

    if (payment.status === 'paid') {
      await this.admitFor(payment);
      return { status: 'paid', payment, courseId: await this.courseIdFor(payment) };
    }

    const provider = this.provider(payment.provider);
    if (!provider) throw new PaymentError(`${payment.provider} keys are not configured`);

    const verified = await provider.verify({
      reference: payment.reference,
      providerRef: payment.provider_ref,
      transactionId: hint.transactionId ?? null,
    });

    if (verified.status === 'pending') return { status: 'pending', payment, reason: verified.reason };
    if (verified.status === 'failed') {
      await this.markFailed(payment, verified.reason || 'failed');
      return { status: 'failed', payment: { ...payment, status: 'failed' }, reason: verified.reason };
    }

    const mismatch = this.mismatch(payment, verified);
    if (mismatch) {
      console.error('[payments] amount or currency mismatch', { reference, mismatch });
      await this.markFailed(payment, mismatch);
      return { status: 'failed', payment: { ...payment, status: 'failed' }, reason: mismatch };
    }

    const paidAt = this.now().toISOString();
    // Conditional on pending: two confirmations racing record the payment once.
    const { error } = await this.admin
      .from('payments')
      .update({ status: 'paid', paid_at: paidAt, provider_ref: verified.providerRef ?? payment.provider_ref, updated_at: paidAt })
      .eq('id', payment.id)
      .eq('status', 'pending');
    if (error) throw new Error(error.message);

    const settled = { ...payment, status: 'paid' as const, paid_at: paidAt };
    await this.admitFor(settled);
    return { status: 'paid', payment: settled, courseId: await this.courseIdFor(settled) };
  }

  async handleWebhook(providerName: string, rawBody: string, headers: Headers) {
    const provider = this.provider(providerName);
    if (!provider) throw new PaymentError(`${providerName} keys are not configured`);
    const event: PaymentWebhook | null = provider.readWebhook(rawBody, headers, this.now());
    if (!event?.reference) return { handled: false as const };

    const payment = await this.byReference(event.reference);
    // Someone else's transaction on the same account (another app, a test).
    if (!payment || payment.provider !== provider.name) return { handled: false as const };

    // Stripe's session id is ours already; Flutterwave's transaction id is new.
    const result = await this.confirm(event.reference, { transactionId: event.transactionId });
    return { handled: true as const, status: result.status };
  }

  private mismatch(payment: PaymentRow, verified: Verified): string | null {
    if (verified.amountMinor === null || verified.currency === null) return 'amount_unknown';
    if (verified.currency !== payment.currency) return 'currency_mismatch';
    if (verified.amountMinor < Number(payment.amount_minor)) return 'amount_short';
    return null;
  }

  private async markFailed(payment: PaymentRow, reason: string) {
    const { error } = await this.admin
      .from('payments')
      .update({ status: 'failed', failure_reason: reason.slice(0, 200), updated_at: this.now().toISOString() })
      .eq('id', payment.id)
      .eq('status', 'pending');
    if (error) throw new Error(error.message);
  }

  private async admitFor(payment: PaymentRow) {
    if (!payment.course_section_id) return;
    await this.joins.admit({
      userId: payment.student_id,
      universityId: payment.university_id,
      sectionId: payment.course_section_id,
    });
  }

  private async courseIdFor(payment: PaymentRow): Promise<string | null> {
    if (!payment.course_section_id) return null;
    const { data } = await this.admin
      .from('course_sections')
      .select('course_id')
      .eq('id', payment.course_section_id)
      .maybeSingle();
    return data?.course_id ?? null;
  }
}
