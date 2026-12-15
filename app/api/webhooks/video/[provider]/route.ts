import { NextResponse, type NextRequest } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { VideoAssetService } from '@/lib/services/video.service';
import { providerByName, WebhookSignatureError } from '@/lib/video/streaming';

export const dynamic = 'force-dynamic';

/**
 * Transcoding status from Mux (/api/webhooks/video/mux) or Cloudflare Stream
 * (/api/webhooks/video/cloudflare). The signature is checked against the raw
 * body before anything is parsed or written.
 */
export async function POST(request: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider: name } = await params;
  const provider = providerByName(name);
  if (!provider) return NextResponse.json({ error: 'Unknown provider' }, { status: 404 });

  const rawBody = await request.text();
  let event;
  try {
    event = provider.parseWebhook(rawBody, request.headers);
  } catch (error) {
    if (error instanceof WebhookSignatureError) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }
    return NextResponse.json({ error: 'Malformed webhook' }, { status: 400 });
  }

  try {
    const result = await new VideoAssetService(createAdminClient() as any).applyStreamEvent(provider.name, event);
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    console.error('[webhooks/video] update failed', error);
    // A 5xx makes the provider retry, which is what we want.
    return NextResponse.json({ error: 'Update failed' }, { status: 500 });
  }
}
