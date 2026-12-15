import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { PaymentService } from '@/lib/services/payment.service';
import { PAYMENT_PROVIDERS, PaymentProviderError, WebhookSignatureError } from '@/lib/payments/providers';

export const dynamic = 'force-dynamic';

/**
 * Payment notifications: /api/webhooks/payments/paystack, /flutterwave or
 * /stripe. The signature is checked against the raw body first; then the
 * payment is re-verified with the provider's API before anyone is admitted.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  if (!(PAYMENT_PROVIDERS as string[]).includes(provider)) {
    return NextResponse.json({ error: 'Unknown provider' }, { status: 404 });
  }

  const rawBody = await request.text();
  try {
    const result = await new PaymentService(createAdminClient() as any).handleWebhook(provider, rawBody, request.headers);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof WebhookSignatureError) return NextResponse.json({ error: error.message }, { status: 401 });
    if (error instanceof PaymentProviderError && error.message === 'Malformed webhook body') {
      return NextResponse.json({ error: 'Malformed webhook' }, { status: 400 });
    }
    console.error('[webhooks/payments] failed', error);
    // A 5xx makes the provider retry, which is what we want.
    return NextResponse.json({ error: 'Payment update failed' }, { status: 500 });
  }
}
