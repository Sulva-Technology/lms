import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createSupabaseStub } from './helpers/supabase-stub';
import {
  flutterwaveProvider,
  formatMoney,
  paymentProvider,
  paystackProvider,
  stripeProvider,
  WebhookSignatureError,
} from '@/lib/payments/providers';
import { JoinCodeService } from '@/lib/services/join-code.service';
import { newReference, PaymentService } from '@/lib/services/payment.service';

type Call = { url: string; init: RequestInit };

/** A fetch that answers by URL prefix and records what was sent. */
function fakeFetch(routes: Array<[string, (call: Call) => { status?: number; body: any }]>) {
  const calls: Call[] = [];
  const fetcher = (async (input: any, init: RequestInit = {}) => {
    const url = String(input);
    const call = { url, init };
    calls.push(call);
    const route = routes.find(([prefix]) => url.startsWith(prefix));
    if (!route) return new Response(JSON.stringify({ message: 'no route' }), { status: 404 });
    const { status = 200, body } = route[1](call);
    return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return { fetcher, calls };
}

const headers = (values: Record<string, string>) => new Headers(values);

describe('Paystack', () => {
  it('initializes in kobo with our reference and a callback', async () => {
    const { fetcher, calls } = fakeFetch([
      ['https://api.paystack.co/transaction/initialize', () => ({
        body: { status: true, data: { authorization_url: 'https://checkout.paystack.com/x', reference: 'sulva-abc12345' } },
      })],
    ]);
    const start = await paystackProvider('sk_test_1', fetcher).createCheckout({
      reference: 'sulva-abc12345',
      amountMinor: 500000,
      currency: 'NGN',
      email: 'ada@example.com',
      customerName: 'Ada Obi',
      description: 'CSC101 · Intro',
      returnUrl: 'https://vui.sulva.app/join/paid/sulva-abc12345',
      cancelUrl: 'https://vui.sulva.app/join',
      metadata: { reference: 'sulva-abc12345' },
    });
    expect(start).toEqual({ url: 'https://checkout.paystack.com/x', providerRef: 'sulva-abc12345' });
    const sent = JSON.parse(String(calls[0].init.body));
    expect(sent).toMatchObject({ email: 'ada@example.com', amount: 500000, currency: 'NGN', reference: 'sulva-abc12345' });
    expect(sent.callback_url).toContain('/join/paid/sulva-abc12345');
    expect((calls[0].init.headers as any).Authorization).toBe('Bearer sk_test_1');
  });

  it('verifies a successful charge and treats an unknown reference as pending', async () => {
    const paid = fakeFetch([
      ['https://api.paystack.co/transaction/verify/', () => ({
        body: { status: true, data: { status: 'success', amount: 500000, currency: 'NGN', reference: 'sulva-abc12345', id: 99 } },
      })],
    ]);
    expect(await paystackProvider('sk', paid.fetcher).verify({ reference: 'sulva-abc12345', providerRef: null })).toMatchObject({
      status: 'paid',
      amountMinor: 500000,
      currency: 'NGN',
    });
    const unknown = fakeFetch([['https://api.paystack.co/transaction/verify/', () => ({ status: 400, body: { status: false } })]]);
    expect((await paystackProvider('sk', unknown.fetcher).verify({ reference: 'sulva-abc12345', providerRef: null })).status).toBe(
      'pending',
    );
  });

  it('accepts only webhooks signed with HMAC-SHA512 of the raw body', () => {
    const provider = paystackProvider('sk_live_secret');
    const body = JSON.stringify({ event: 'charge.success', data: { reference: 'sulva-abc12345', id: 7 } });
    const signature = createHmac('sha512', 'sk_live_secret').update(body).digest('hex');
    expect(provider.readWebhook(body, headers({ 'x-paystack-signature': signature }))).toMatchObject({ reference: 'sulva-abc12345' });
    expect(() => provider.readWebhook(body, headers({ 'x-paystack-signature': 'f'.repeat(128) }))).toThrow(WebhookSignatureError);
    expect(() => provider.readWebhook(body + ' ', headers({ 'x-paystack-signature': signature }))).toThrow(WebhookSignatureError);
    const other = JSON.stringify({ event: 'transfer.success', data: {} });
    const otherSig = createHmac('sha512', 'sk_live_secret').update(other).digest('hex');
    expect(provider.readWebhook(other, headers({ 'x-paystack-signature': otherSig }))).toBeNull();
  });
});

describe('Flutterwave', () => {
  it('sends the amount in major units and returns the hosted link', async () => {
    const { fetcher, calls } = fakeFetch([
      ['https://api.flutterwave.com/v3/payments', () => ({ body: { status: 'success', data: { link: 'https://checkout.flutterwave.com/v3/hosted/pay/x' } } })],
    ]);
    const start = await flutterwaveProvider('FLWSECK-1', 'hash', fetcher).createCheckout({
      reference: 'sulva-abc12345',
      amountMinor: 500050,
      currency: 'GHS',
      email: 'ada@example.com',
      customerName: 'Ada Obi',
      description: 'CSC101',
      returnUrl: 'https://x/join/paid/sulva-abc12345',
      cancelUrl: 'https://x/join',
      metadata: {},
    });
    expect(start.url).toContain('flutterwave.com');
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ tx_ref: 'sulva-abc12345', amount: 5000.5, currency: 'GHS' });
  });

  it('refuses a transaction id that belongs to another payment', async () => {
    const { fetcher } = fakeFetch([
      ['https://api.flutterwave.com/v3/transactions/123/verify', () => ({
        body: { status: 'success', data: { id: 123, tx_ref: 'someone-else-0001', status: 'successful', amount: 5000, currency: 'NGN' } },
      })],
    ]);
    const result = await flutterwaveProvider('k', 'h', fetcher).verify({ reference: 'sulva-abc12345', providerRef: null, transactionId: '123' });
    expect(result.status).toBe('pending');
  });

  it('checks verif-hash and reads charge.completed', () => {
    const provider = flutterwaveProvider('k', 'my-secret-hash');
    const body = JSON.stringify({ event: 'charge.completed', data: { id: 55, tx_ref: 'sulva-abc12345', status: 'successful' } });
    expect(provider.readWebhook(body, headers({ 'verif-hash': 'my-secret-hash' }))).toMatchObject({
      reference: 'sulva-abc12345',
      transactionId: '55',
    });
    expect(() => provider.readWebhook(body, headers({ 'verif-hash': 'guess' }))).toThrow(WebhookSignatureError);
    expect(() => flutterwaveProvider('k', undefined).readWebhook(body, headers({ 'verif-hash': '' }))).toThrow(WebhookSignatureError);
  });
});

describe('Stripe', () => {
  const sign = (body: string, secret: string, t: number) =>
    `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')},v0=ignored`;

  it('creates a form-encoded Checkout Session with our reference', async () => {
    const { fetcher, calls } = fakeFetch([
      ['https://api.stripe.com/v1/checkout/sessions', () => ({ body: { id: 'cs_test_1', url: 'https://checkout.stripe.com/c/pay/cs_test_1' } })],
    ]);
    const start = await stripeProvider('sk_test_s', 'whsec_x', fetcher).createCheckout({
      reference: 'sulva-abc12345',
      amountMinor: 4999,
      currency: 'USD',
      email: 'ada@example.com',
      customerName: null,
      description: 'CSC101 · Intro',
      returnUrl: 'https://x/join/paid/sulva-abc12345',
      cancelUrl: 'https://x/join/paid/sulva-abc12345?cancelled=1',
      metadata: { reference: 'sulva-abc12345' },
    });
    expect(start).toEqual({ url: 'https://checkout.stripe.com/c/pay/cs_test_1', providerRef: 'cs_test_1' });
    const form = new URLSearchParams(String(calls[0].init.body));
    expect(form.get('mode')).toBe('payment');
    expect(form.get('line_items[0][price_data][currency]')).toBe('usd');
    expect(form.get('line_items[0][price_data][unit_amount]')).toBe('4999');
    expect(form.get('client_reference_id')).toBe('sulva-abc12345');
    expect(form.get('metadata[reference]')).toBe('sulva-abc12345');
    expect((calls[0].init.headers as any).Authorization).toBe(`Basic ${Buffer.from('sk_test_s:').toString('base64')}`);
  });

  it('verifies the v1 signature and rejects stale or forged events', () => {
    const now = new Date('2026-12-15T12:00:00Z');
    const t = Math.floor(now.getTime() / 1000);
    const provider = stripeProvider('sk', 'whsec_test');
    const body = JSON.stringify({
      id: 'evt_1',
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_1', client_reference_id: 'sulva-abc12345', payment_status: 'paid' } },
    });
    expect(provider.readWebhook(body, headers({ 'stripe-signature': sign(body, 'whsec_test', t) }), now)).toMatchObject({
      reference: 'sulva-abc12345',
      providerRef: 'cs_1',
    });
    expect(() => provider.readWebhook(body, headers({ 'stripe-signature': sign(body, 'whsec_other', t) }), now)).toThrow(
      WebhookSignatureError,
    );
    expect(() => provider.readWebhook(body, headers({ 'stripe-signature': sign(body, 'whsec_test', t - 301) }), now)).toThrow(
      'Stale',
    );
    const ignored = JSON.stringify({ type: 'invoice.paid', data: { object: {} } });
    expect(provider.readWebhook(ignored, headers({ 'stripe-signature': sign(ignored, 'whsec_test', t) }), now)).toBeNull();
  });
});

describe('provider selection and formatting', () => {
  it('uses PAYMENT_PROVIDER only when its keys are present', () => {
    expect(paymentProvider({ PAYMENT_PROVIDER: 'paystack' })).toBeNull();
    expect(paymentProvider({ PAYMENT_PROVIDER: 'paystack', PAYSTACK_SECRET_KEY: 'sk' })?.name).toBe('paystack');
    expect(paymentProvider({ PAYMENT_PROVIDER: 'Stripe', STRIPE_SECRET_KEY: 'sk' })?.name).toBe('stripe');
    expect(paymentProvider({ PAYMENT_PROVIDER: 'paypal', PAYSTACK_SECRET_KEY: 'sk' })).toBeNull();
  });

  it('formats minor units and makes references every provider accepts', () => {
    expect(formatMoney(500000, 'NGN')).toBe('₦5,000.00');
    expect(newReference()).toMatch(/^sulva-[0-9a-f]{32}$/);
  });
});

const SCHOOL = 'uni-school';
const SECTION = 'section-1';
const ADA = 'user-ada';
const ada = { id: ADA, email: 'ada@example.com', metadata: { full_name: 'Ada Obi' } };

const world = (overrides: Record<string, any[]> = {}) =>
  createSupabaseStub({
    section_join_codes: [{ course_section_id: SECTION, university_id: SCHOOL, code: 'ABC2DEF', enabled: true }],
    course_sections: [
      {
        id: SECTION,
        name: 'Group A',
        university_id: SCHOOL,
        course_id: 'course-1',
        capacity: null,
        courses: { id: 'course-1', code: 'CSC101', title: 'Intro to Computing' },
        course_lecturers: [],
      },
    ],
    section_prices: [{ course_section_id: SECTION, university_id: SCHOOL, amount_minor: 500000, currency: 'NGN', active: true }],
    profiles: [],
    memberships: [],
    course_enrollments: [],
    payments: [],
    ...overrides,
  });

const paystackEnv = { PAYMENT_PROVIDER: 'paystack', PAYSTACK_SECRET_KEY: 'sk_test_key' };

function paystackApi(verify: { status: string; amount: number; currency?: string }) {
  return fakeFetch([
    ['https://api.paystack.co/transaction/initialize', (call) => {
      const sent = JSON.parse(String(call.init.body));
      return { body: { status: true, data: { authorization_url: 'https://checkout.paystack.com/abc', reference: sent.reference } } };
    }],
    ['https://api.paystack.co/transaction/verify/', (call) => ({
      body: {
        status: true,
        data: {
          status: verify.status,
          amount: verify.amount,
          currency: verify.currency ?? 'NGN',
          reference: decodeURIComponent(call.url.split('/').pop()!),
          id: 4242,
        },
      },
    })],
  ]);
}

describe('paid classes', () => {
  it('a priced class asks for payment and writes nothing on join', async () => {
    const stub = world();
    const result = await new JoinCodeService(stub.client).join({ code: 'ABC2DEF', tenantId: SCHOOL, user: ada });
    expect(result.price).toEqual({ amountMinor: 500000, currency: 'NGN' });
    expect(stub.inserted.course_enrollments).toBeUndefined();
    expect(stub.inserted.memberships).toBeUndefined();
  });

  it('a switched-off price leaves the class free', async () => {
    const stub = world({
      section_prices: [{ course_section_id: SECTION, university_id: SCHOOL, amount_minor: 500000, currency: 'NGN', active: false }],
    });
    const result = await new JoinCodeService(stub.client).join({ code: 'ABC2DEF', tenantId: SCHOOL, user: ada });
    expect(result.price).toBeNull();
    expect(stub.inserted.course_enrollments?.[0]).toMatchObject({ student_id: ADA, status: 'active' });
  });

  it('checkout records a pending payment at the stored price and opens the provider page', async () => {
    const stub = world();
    const api = paystackApi({ status: 'success', amount: 500000 });
    const result = await new PaymentService(stub.client, { env: paystackEnv, fetch: api.fetcher }).startClassCheckout({
      code: 'ABC2DEF',
      tenantId: SCHOOL,
      user: ada,
      origin: 'https://vui.sulva.app',
    });
    expect(result).toMatchObject({ alreadyEnrolled: false, url: 'https://checkout.paystack.com/abc' });
    const payment = stub.tables.payments[0];
    expect(payment).toMatchObject({ student_id: ADA, amount_minor: 500000, currency: 'NGN', status: 'pending', provider: 'paystack' });
    expect(payment.checkout_url).toBe('https://checkout.paystack.com/abc');
    expect(stub.inserted.profiles?.[0]).toMatchObject({ id: ADA, first_name: 'Ada' });
    expect(stub.inserted.course_enrollments).toBeUndefined();
  });

  it('refuses checkout when payments are not configured', async () => {
    const stub = world();
    await expect(
      new PaymentService(stub.client, { env: {} }).startClassCheckout({ code: 'ABC2DEF', tenantId: SCHOOL, user: ada, origin: 'https://x' }),
    ).rejects.toThrow('not switched on');
    expect(stub.tables.payments).toHaveLength(0);
  });

  it('admits the student once the provider confirms, and only once', async () => {
    const stub = world();
    const api = paystackApi({ status: 'success', amount: 500000 });
    const service = new PaymentService(stub.client, { env: paystackEnv, fetch: api.fetcher });
    const start = await service.startClassCheckout({ code: 'ABC2DEF', tenantId: SCHOOL, user: ada, origin: 'https://x' });
    if (start.alreadyEnrolled) throw new Error('unexpected');

    const first = await service.confirm(start.reference);
    expect(first.status).toBe('paid');
    expect(first.status === 'paid' && first.courseId).toBe('course-1');
    expect(stub.tables.payments[0]).toMatchObject({ status: 'paid', provider_ref: '4242' });
    expect(stub.tables.memberships).toHaveLength(1);
    expect(stub.tables.course_enrollments).toHaveLength(1);
    expect(stub.tables.course_enrollments[0]).toMatchObject({ student_id: ADA, status: 'active' });

    const verifyCalls = api.calls.filter((call) => call.url.includes('/verify/')).length;
    const again = await service.confirm(start.reference);
    expect(again.status).toBe('paid');
    expect(api.calls.filter((call) => call.url.includes('/verify/')).length).toBe(verifyCalls);
    expect(stub.tables.course_enrollments).toHaveLength(1);
    expect(stub.tables.memberships).toHaveLength(1);
  });

  it('never admits on a short payment or the wrong currency', async () => {
    for (const verify of [{ status: 'success', amount: 100000 }, { status: 'success', amount: 500000, currency: 'USD' }]) {
      const stub = world();
      const api = paystackApi(verify);
      const service = new PaymentService(stub.client, { env: paystackEnv, fetch: api.fetcher });
      const start = await service.startClassCheckout({ code: 'ABC2DEF', tenantId: SCHOOL, user: ada, origin: 'https://x' });
      if (start.alreadyEnrolled) throw new Error('unexpected');
      const result = await service.confirm(start.reference);
      expect(result.status).toBe('failed');
      expect(stub.tables.payments[0].status).toBe('failed');
      expect(stub.tables.course_enrollments).toHaveLength(0);
    }
  });

  it('leaves an unfinished checkout pending', async () => {
    const stub = world();
    const api = paystackApi({ status: 'abandoned', amount: 500000 });
    const service = new PaymentService(stub.client, { env: paystackEnv, fetch: api.fetcher });
    const start = await service.startClassCheckout({ code: 'ABC2DEF', tenantId: SCHOOL, user: ada, origin: 'https://x' });
    if (start.alreadyEnrolled) throw new Error('unexpected');
    expect((await service.confirm(start.reference)).status).toBe('pending');
    expect(stub.tables.payments[0].status).toBe('pending');
  });

  it('a signed webhook settles the payment; a forged one changes nothing', async () => {
    const stub = world();
    const api = paystackApi({ status: 'success', amount: 500000 });
    const service = new PaymentService(stub.client, { env: paystackEnv, fetch: api.fetcher });
    const start = await service.startClassCheckout({ code: 'ABC2DEF', tenantId: SCHOOL, user: ada, origin: 'https://x' });
    if (start.alreadyEnrolled) throw new Error('unexpected');

    const body = JSON.stringify({ event: 'charge.success', data: { reference: start.reference, amount: 500000 } });
    await expect(service.handleWebhook('paystack', body, headers({ 'x-paystack-signature': 'a'.repeat(128) }))).rejects.toBeInstanceOf(
      WebhookSignatureError,
    );
    expect(stub.tables.payments[0].status).toBe('pending');

    const signature = createHmac('sha512', 'sk_test_key').update(body).digest('hex');
    const result = await service.handleWebhook('paystack', body, headers({ 'x-paystack-signature': signature }));
    expect(result).toEqual({ handled: true, status: 'paid' });
    expect(stub.tables.course_enrollments).toHaveLength(1);

    const stranger = JSON.stringify({ event: 'charge.success', data: { reference: 'not-ours-123456' } });
    const strangerSig = createHmac('sha512', 'sk_test_key').update(stranger).digest('hex');
    expect(await service.handleWebhook('paystack', stranger, headers({ 'x-paystack-signature': strangerSig }))).toEqual({ handled: false });
  });

  it('a student already in the class is not charged', async () => {
    const stub = world({
      profiles: [{ id: ADA }],
      memberships: [{ user_id: ADA, university_id: SCHOOL, role: 'student', deleted_at: null }],
      course_enrollments: [{ id: 'e1', course_section_id: SECTION, student_id: ADA, status: 'active' }],
    });
    const result = await new PaymentService(stub.client, { env: paystackEnv, fetch: paystackApi({ status: 'success', amount: 1 }).fetcher })
      .startClassCheckout({ code: 'ABC2DEF', tenantId: SCHOOL, user: ada, origin: 'https://x' });
    expect(result).toEqual({ alreadyEnrolled: true, courseId: 'course-1' });
    expect(stub.tables.payments).toHaveLength(0);
  });
});
