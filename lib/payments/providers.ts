import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Payment providers: Paystack, Flutterwave and Stripe.
 *
 * Each one does three things: start a hosted checkout, verify a payment
 * server-to-server, and read its webhook. A webhook is only ever a hint: the
 * service always re-verifies with the provider's API before it grants
 * anything, so a forged or replayed webhook cannot buy a seat.
 *
 * Request shapes follow the providers' current references:
 * - Paystack: POST /transaction/initialize, GET /transaction/verify/{reference},
 *   webhook header x-paystack-signature = hex HMAC-SHA512 of the raw body keyed
 *   with the secret key.
 * - Flutterwave v3: POST /v3/payments (amount in major units),
 *   GET /v3/transactions/{id}/verify, webhook header verif-hash = the secret
 *   hash set on the dashboard.
 * - Stripe: POST /v1/checkout/sessions (form encoded),
 *   GET /v1/checkout/sessions/{id}, Stripe-Signature `t=…,v1=…` = hex
 *   HMAC-SHA256 of `${t}.${rawBody}` with the endpoint's whsec_ secret.
 */

export type PaymentProviderName = 'paystack' | 'flutterwave' | 'stripe';
export const PAYMENT_PROVIDERS: PaymentProviderName[] = ['paystack', 'flutterwave', 'stripe'];

/** Every one of these has two decimal places on all three providers. */
export const CURRENCIES = ['NGN', 'GHS', 'KES', 'ZAR', 'USD', 'GBP', 'EUR'] as const;
export type Currency = (typeof CURRENCIES)[number];

const PROVIDER_CURRENCIES: Record<PaymentProviderName, readonly Currency[]> = {
  paystack: ['NGN', 'GHS', 'KES', 'ZAR', 'USD'],
  flutterwave: CURRENCIES,
  stripe: CURRENCIES,
};

export interface CheckoutInput {
  reference: string;
  amountMinor: number;
  currency: Currency;
  email: string;
  customerName: string | null;
  description: string;
  returnUrl: string;
  cancelUrl: string;
  metadata: Record<string, string>;
}

export interface CheckoutStart {
  url: string;
  providerRef: string | null;
}

export interface VerifyInput {
  reference: string;
  providerRef: string | null;
  /** Flutterwave's transaction id from a redirect or webhook. Untrusted until verified. */
  transactionId?: string | null;
}

export interface Verified {
  status: 'paid' | 'pending' | 'failed';
  amountMinor: number | null;
  currency: string | null;
  providerRef: string | null;
  reason?: string;
}

export interface PaymentWebhook {
  reference: string | null;
  providerRef: string | null;
  transactionId: string | null;
  type: string;
}

export interface PaymentProvider {
  name: PaymentProviderName;
  currencies: readonly Currency[];
  createCheckout(input: CheckoutInput): Promise<CheckoutStart>;
  verify(input: VerifyInput): Promise<Verified>;
  /** Null for events we do not act on. Throws WebhookSignatureError when unsigned. */
  readWebhook(rawBody: string, headers: Headers, now?: Date): PaymentWebhook | null;
}

export class WebhookSignatureError extends Error {}
export class PaymentProviderError extends Error {}

type Fetch = typeof fetch;
type Env = Record<string, string | undefined>;

/** 500000 kobo → "5000.00" for providers that take major units. */
export function toMajor(amountMinor: number): number {
  return Math.round(amountMinor) / 100;
}

export function toMinor(amountMajor: number | string): number {
  return Math.round(Number(amountMajor) * 100);
}

export function formatMoney(amountMinor: number, currency: string, locale = 'en') {
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(
      amountMinor / 100,
    );
  } catch {
    return `${currency} ${(amountMinor / 100).toFixed(2)}`;
  }
}

function safeEqual(a: string, b: string) {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length > 0 && left.length === right.length && timingSafeEqual(left, right);
}

function parseJson(raw: string): any {
  try {
    return JSON.parse(raw);
  } catch {
    throw new PaymentProviderError('Malformed webhook body');
  }
}

async function readJson(response: Response, provider: string) {
  const body: any = await response.json().catch(() => null);
  if (!response.ok) {
    const message = body?.message || body?.error?.message || `HTTP ${response.status}`;
    throw new PaymentProviderError(`${provider}: ${message}`);
  }
  return body;
}

export function paystackProvider(secretKey: string, fetcher: Fetch = fetch): PaymentProvider {
  const base = 'https://api.paystack.co';
  const headers = { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/json' };
  return {
    name: 'paystack',
    currencies: PROVIDER_CURRENCIES.paystack,
    async createCheckout(input) {
      const response = await fetcher(`${base}/transaction/initialize`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          email: input.email,
          amount: Math.round(input.amountMinor),
          currency: input.currency,
          reference: input.reference,
          callback_url: input.returnUrl,
          metadata: { ...input.metadata, description: input.description },
        }),
      });
      const body = await readJson(response, 'Paystack');
      if (!body?.status || !body.data?.authorization_url) throw new PaymentProviderError('Paystack: no checkout link');
      return { url: body.data.authorization_url, providerRef: body.data.reference || input.reference };
    },
    async verify(input) {
      const response = await fetcher(`${base}/transaction/verify/${encodeURIComponent(input.reference)}`, {
        headers: { Authorization: headers.Authorization },
      });
      // Before the student pays, Paystack does not know the reference yet.
      if (response.status === 400 || response.status === 404) {
        return { status: 'pending', amountMinor: null, currency: null, providerRef: null };
      }
      const body = await readJson(response, 'Paystack');
      const data = body?.data || {};
      if (data.reference && data.reference !== input.reference) {
        return { status: 'failed', amountMinor: null, currency: null, providerRef: null, reason: 'reference_mismatch' };
      }
      const status = data.status === 'success' ? 'paid' : data.status === 'failed' || data.status === 'reversed' ? 'failed' : 'pending';
      return {
        status,
        amountMinor: typeof data.amount === 'number' ? data.amount : null,
        currency: data.currency ? String(data.currency).toUpperCase() : null,
        providerRef: data.id != null ? String(data.id) : input.reference,
        reason: status === 'failed' ? `paystack_${data.status}` : undefined,
      };
    },
    readWebhook(rawBody, requestHeaders) {
      const signature = requestHeaders.get('x-paystack-signature') || '';
      const expected = createHmac('sha512', secretKey).update(rawBody).digest('hex');
      if (!safeEqual(signature.toLowerCase(), expected)) throw new WebhookSignatureError('Bad Paystack signature');
      const event = parseJson(rawBody);
      if (event?.event !== 'charge.success') return null;
      return {
        type: event.event,
        reference: event.data?.reference ?? null,
        providerRef: event.data?.id != null ? String(event.data.id) : null,
        transactionId: null,
      };
    },
  };
}

export function flutterwaveProvider(secretKey: string, webhookHash: string | undefined, fetcher: Fetch = fetch): PaymentProvider {
  const base = 'https://api.flutterwave.com/v3';
  const headers = { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/json' };
  return {
    name: 'flutterwave',
    currencies: PROVIDER_CURRENCIES.flutterwave,
    async createCheckout(input) {
      const response = await fetcher(`${base}/payments`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          tx_ref: input.reference,
          amount: toMajor(input.amountMinor),
          currency: input.currency,
          redirect_url: input.returnUrl,
          customer: { email: input.email, name: input.customerName || undefined },
          customizations: { title: input.description.slice(0, 60) },
          meta: input.metadata,
        }),
      });
      const body = await readJson(response, 'Flutterwave');
      if (body?.status !== 'success' || !body.data?.link) throw new PaymentProviderError('Flutterwave: no checkout link');
      return { url: body.data.link, providerRef: null };
    },
    async verify(input) {
      const id = input.providerRef || input.transactionId;
      if (!id || !/^\d{1,20}$/.test(id)) return { status: 'pending', amountMinor: null, currency: null, providerRef: null };
      const response = await fetcher(`${base}/transactions/${id}/verify`, { headers: { Authorization: headers.Authorization } });
      const body = await readJson(response, 'Flutterwave');
      const data = body?.data || {};
      // The id came from a query string: it must be this payment's transaction.
      if (data.tx_ref !== input.reference) {
        return { status: 'pending', amountMinor: null, currency: null, providerRef: null, reason: 'reference_mismatch' };
      }
      const status = data.status === 'successful' ? 'paid' : data.status === 'failed' ? 'failed' : 'pending';
      return {
        status,
        amountMinor: data.amount != null ? toMinor(data.amount) : null,
        currency: data.currency ? String(data.currency).toUpperCase() : null,
        providerRef: String(data.id ?? id),
        reason: status === 'failed' ? 'flutterwave_failed' : undefined,
      };
    },
    readWebhook(rawBody, requestHeaders) {
      if (!webhookHash) throw new WebhookSignatureError('FLW_WEBHOOK_HASH is not set');
      const given = requestHeaders.get('verif-hash') || '';
      if (!safeEqual(given, webhookHash)) throw new WebhookSignatureError('Bad Flutterwave hash');
      const event = parseJson(rawBody);
      if (event?.event !== 'charge.completed') return null;
      return {
        type: event.event,
        reference: event.data?.tx_ref ?? null,
        providerRef: null,
        transactionId: event.data?.id != null ? String(event.data.id) : null,
      };
    },
  };
}

const STRIPE_EVENTS = new Set([
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
]);

export function stripeProvider(
  secretKey: string,
  webhookSecret: string | undefined,
  fetcher: Fetch = fetch,
  toleranceSeconds = 300,
): PaymentProvider {
  const base = 'https://api.stripe.com/v1';
  const auth = `Basic ${Buffer.from(`${secretKey}:`).toString('base64')}`;
  return {
    name: 'stripe',
    currencies: PROVIDER_CURRENCIES.stripe,
    async createCheckout(input) {
      const form = new URLSearchParams();
      form.set('mode', 'payment');
      form.set('line_items[0][price_data][currency]', input.currency.toLowerCase());
      form.set('line_items[0][price_data][unit_amount]', String(Math.round(input.amountMinor)));
      form.set('line_items[0][price_data][product_data][name]', input.description.slice(0, 250));
      form.set('line_items[0][quantity]', '1');
      form.set('success_url', input.returnUrl);
      form.set('cancel_url', input.cancelUrl);
      form.set('client_reference_id', input.reference);
      form.set('customer_email', input.email);
      for (const [key, value] of Object.entries(input.metadata)) form.set(`metadata[${key}]`, value);
      const response = await fetcher(`${base}/checkout/sessions`, {
        method: 'POST',
        headers: { Authorization: auth, 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': input.reference },
        body: form.toString(),
      });
      const body = await readJson(response, 'Stripe');
      if (!body?.url || !body.id) throw new PaymentProviderError('Stripe: no checkout link');
      return { url: body.url, providerRef: body.id };
    },
    async verify(input) {
      if (!input.providerRef) return { status: 'pending', amountMinor: null, currency: null, providerRef: null };
      const response = await fetcher(`${base}/checkout/sessions/${encodeURIComponent(input.providerRef)}`, {
        headers: { Authorization: auth },
      });
      const body = await readJson(response, 'Stripe');
      if (body?.client_reference_id !== input.reference) {
        return { status: 'failed', amountMinor: null, currency: null, providerRef: null, reason: 'reference_mismatch' };
      }
      const status = body.payment_status === 'paid' ? 'paid' : body.status === 'expired' ? 'failed' : 'pending';
      return {
        status,
        amountMinor: typeof body.amount_total === 'number' ? body.amount_total : null,
        currency: body.currency ? String(body.currency).toUpperCase() : null,
        providerRef: body.id,
        reason: status === 'failed' ? 'stripe_expired' : undefined,
      };
    },
    readWebhook(rawBody, requestHeaders, now = new Date()) {
      if (!webhookSecret) throw new WebhookSignatureError('STRIPE_WEBHOOK_SECRET is not set');
      let timestamp: string | undefined;
      const signatures: string[] = [];
      for (const part of (requestHeaders.get('stripe-signature') || '').split(',')) {
        const [key, ...rest] = part.trim().split('=');
        const value = rest.join('=');
        if (key === 't') timestamp = value;
        else if (key === 'v1' && value) signatures.push(value);
      }
      const stamp = Number(timestamp);
      if (!timestamp || !Number.isFinite(stamp) || signatures.length === 0) {
        throw new WebhookSignatureError('Missing Stripe signature');
      }
      const expected = createHmac('sha256', webhookSecret).update(`${timestamp}.${rawBody}`).digest('hex');
      if (!signatures.some((candidate) => safeEqual(candidate, expected))) throw new WebhookSignatureError('Bad Stripe signature');
      if (Math.abs(now.getTime() / 1000 - stamp) > toleranceSeconds) throw new WebhookSignatureError('Stale Stripe signature');
      const event = parseJson(rawBody);
      if (!STRIPE_EVENTS.has(event?.type)) return null;
      const session = event.data?.object || {};
      return { type: event.type, reference: session.client_reference_id ?? null, providerRef: session.id ?? null, transactionId: null };
    },
  };
}

export function providerName(env: Env = process.env): PaymentProviderName | null {
  const name = (env.PAYMENT_PROVIDER || '').trim().toLowerCase();
  return (PAYMENT_PROVIDERS as string[]).includes(name) ? (name as PaymentProviderName) : null;
}

/** A provider by name, or null when its keys are missing. */
export function paymentProviderByName(name: string, env: Env = process.env, fetcher: Fetch = fetch): PaymentProvider | null {
  if (name === 'paystack' && env.PAYSTACK_SECRET_KEY) return paystackProvider(env.PAYSTACK_SECRET_KEY, fetcher);
  if (name === 'flutterwave' && env.FLW_SECRET_KEY) return flutterwaveProvider(env.FLW_SECRET_KEY, env.FLW_WEBHOOK_HASH, fetcher);
  if (name === 'stripe' && env.STRIPE_SECRET_KEY) return stripeProvider(env.STRIPE_SECRET_KEY, env.STRIPE_WEBHOOK_SECRET, fetcher);
  return null;
}

/** The provider new checkouts go to: PAYMENT_PROVIDER, if its keys are set. */
export function paymentProvider(env: Env = process.env, fetcher: Fetch = fetch): PaymentProvider | null {
  const name = providerName(env);
  return name ? paymentProviderByName(name, env, fetcher) : null;
}

export function paymentsConfigured(env: Env = process.env) {
  return paymentProvider(env) !== null;
}
