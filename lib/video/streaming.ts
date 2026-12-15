import { createHmac, createSign, timingSafeEqual } from 'node:crypto';

/**
 * Adaptive streaming providers. Each takes a URL to the uploaded MP4, returns
 * its own asset id, and later calls our webhook when the HLS renditions are
 * ready. Field names follow the providers' current API references (Mux:
 * `inputs`, `playback_policies`, `video_quality`; the singular forms are
 * deprecated).
 */

export type StreamProviderName = 'mux' | 'cloudflare';

export interface StreamStart {
  assetId: string;
  playbackId: string | null;
  hlsUrl: string | null;
}

export interface StreamEvent {
  assetId: string;
  state: 'ready' | 'errored' | 'other';
  playbackId: string | null;
  hlsUrl: string | null;
  thumbnailUrl: string | null;
  durationSeconds: number | null;
  error: string | null;
}

export class WebhookSignatureError extends Error {}

type Fetch = typeof fetch;
type Env = Record<string, string | undefined>;

/** Header value pairs like `t=123,v1=abc` or `time=123,sig1=abc`. */
function parsePairs(header: string | null) {
  const pairs = new Map<string, string[]>();
  for (const part of (header || '').split(',')) {
    const [key, ...rest] = part.trim().split('=');
    if (!key || rest.length === 0) continue;
    pairs.set(key, [...(pairs.get(key) ?? []), rest.join('=')]);
  }
  return pairs;
}

function safeEqualHex(a: string, b: string) {
  const left = Buffer.from(a, 'hex');
  const right = Buffer.from(b, 'hex');
  return left.length > 0 && left.length === right.length && timingSafeEqual(left, right);
}

/** Both providers sign `${timestamp}.${rawBody}` with HMAC-SHA256, hex. */
function verifyTimestamped(input: {
  rawBody: string;
  timestamp: string | undefined;
  signatures: string[];
  secret: string;
  now: Date;
  toleranceSeconds?: number;
}) {
  const stamp = Number(input.timestamp);
  if (!Number.isFinite(stamp)) throw new WebhookSignatureError('Missing webhook timestamp.');
  if (Math.abs(input.now.getTime() / 1000 - stamp) > (input.toleranceSeconds ?? 300)) {
    throw new WebhookSignatureError('Webhook timestamp is outside the allowed window.');
  }
  const expected = createHmac('sha256', input.secret).update(`${input.timestamp}.${input.rawBody}`).digest('hex');
  if (!input.signatures.some((signature) => safeEqualHex(signature, expected))) {
    throw new WebhookSignatureError('Webhook signature does not match.');
  }
}

export interface StreamingProvider {
  name: StreamProviderName;
  start(input: { sourceUrl: string; passthrough: string; title: string }): Promise<StreamStart>;
  parseWebhook(rawBody: string, headers: Headers, now?: Date): StreamEvent;
  /** A URL the player can load right now, signed if the provider requires it. */
  playbackUrl(asset: { playbackId: string | null; hlsUrl: string | null }, now?: Date): string | null;
}

// ---------------------------------------------------------------------------
// Mux

function muxToken(env: Env, playbackId: string, audience: 'v' | 't', now: Date) {
  const keyId = env.MUX_SIGNING_KEY_ID;
  const privateKey = env.MUX_SIGNING_PRIVATE_KEY;
  if (!keyId || !privateKey) return null;
  const pem = privateKey.includes('BEGIN') ? privateKey : Buffer.from(privateKey, 'base64').toString('utf8');
  const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'RS256', typ: 'JWT', kid: keyId });
  // Four hours: long enough for a lecture, short enough that a shared link dies.
  const payload = encode({ sub: playbackId, aud: audience, exp: Math.floor(now.getTime() / 1000) + 4 * 3600, kid: keyId });
  const signature = createSign('RSA-SHA256').update(`${header}.${payload}`).sign(pem).toString('base64url');
  return `${header}.${payload}.${signature}`;
}

export function muxProvider(env: Env, fetcher: Fetch = fetch): StreamingProvider {
  const signed = Boolean(env.MUX_SIGNING_KEY_ID && env.MUX_SIGNING_PRIVATE_KEY);
  const auth = `Basic ${Buffer.from(`${env.MUX_TOKEN_ID}:${env.MUX_TOKEN_SECRET}`).toString('base64')}`;

  return {
    name: 'mux',
    async start({ sourceUrl, passthrough, title }) {
      const response = await fetcher('https://api.mux.com/video/v1/assets', {
        method: 'POST',
        headers: { Authorization: auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inputs: [{ url: sourceUrl }],
          playback_policies: [signed ? 'signed' : 'public'],
          // Basic quality keeps encoding free and renditions light for
          // mobile data; 1080p is the ceiling.
          video_quality: 'basic',
          max_resolution_tier: '1080p',
          passthrough: passthrough.slice(0, 255),
          meta: { title: title.slice(0, 512) },
        }),
      });
      const body: any = await response.json().catch(() => null);
      if (!response.ok || !body?.data?.id) {
        throw new Error(`Mux refused the video (${response.status}): ${body?.error?.messages?.join(' ') || 'no detail'}`);
      }
      return { assetId: body.data.id, playbackId: body.data.playback_ids?.[0]?.id ?? null, hlsUrl: null };
    },
    parseWebhook(rawBody, headers, now = new Date()) {
      const secret = env.MUX_WEBHOOK_SECRET;
      if (!secret) throw new WebhookSignatureError('MUX_WEBHOOK_SECRET is not set.');
      const pairs = parsePairs(headers.get('mux-signature'));
      verifyTimestamped({ rawBody, timestamp: pairs.get('t')?.[0], signatures: pairs.get('v1') ?? [], secret, now });

      const event = JSON.parse(rawBody);
      const data = event.data ?? {};
      const playbackId = data.playback_ids?.[0]?.id ?? null;
      const state = event.type === 'video.asset.ready' ? 'ready' : event.type === 'video.asset.errored' ? 'errored' : 'other';
      return {
        assetId: event.object?.id ?? data.id,
        state,
        playbackId,
        hlsUrl: playbackId ? `https://stream.mux.com/${playbackId}.m3u8` : null,
        thumbnailUrl: playbackId && !signed ? `https://image.mux.com/${playbackId}/thumbnail.webp?width=640` : null,
        durationSeconds: typeof data.duration === 'number' ? Math.round(data.duration) : null,
        error: state === 'errored' ? data.errors?.messages?.join(' ') || data.errors?.type || 'Transcoding failed' : null,
      };
    },
    playbackUrl({ playbackId }, now = new Date()) {
      if (!playbackId) return null;
      const base = `https://stream.mux.com/${playbackId}.m3u8`;
      if (!signed) return base;
      const token = muxToken(env, playbackId, 'v', now);
      return token ? `${base}?token=${token}` : null;
    },
  };
}

// ---------------------------------------------------------------------------
// Cloudflare Stream

export function cloudflareProvider(env: Env, fetcher: Fetch = fetch): StreamingProvider {
  return {
    name: 'cloudflare',
    async start({ sourceUrl, passthrough, title }) {
      const response = await fetcher(
        `https://api.cloudflare.com/client/v4/accounts/${env.CLOUDFLARE_ACCOUNT_ID}/stream/copy`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${env.CLOUDFLARE_STREAM_TOKEN}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: sourceUrl, meta: { name: title, sulva: passthrough } }),
        },
      );
      const body: any = await response.json().catch(() => null);
      if (!response.ok || !body?.success || !body?.result?.uid) {
        throw new Error(`Cloudflare Stream refused the video (${response.status}): ${body?.errors?.[0]?.message || 'no detail'}`);
      }
      return { assetId: body.result.uid, playbackId: body.result.uid, hlsUrl: body.result.playback?.hls ?? null };
    },
    parseWebhook(rawBody, headers, now = new Date()) {
      const secret = env.CLOUDFLARE_STREAM_WEBHOOK_SECRET;
      if (!secret) throw new WebhookSignatureError('CLOUDFLARE_STREAM_WEBHOOK_SECRET is not set.');
      const pairs = parsePairs(headers.get('webhook-signature'));
      verifyTimestamped({ rawBody, timestamp: pairs.get('time')?.[0], signatures: pairs.get('sig1') ?? [], secret, now });

      const event = JSON.parse(rawBody);
      const status = event.status?.state;
      const state = event.readyToStream === true || status === 'ready' ? 'ready' : status === 'error' ? 'errored' : 'other';
      return {
        assetId: event.uid,
        state,
        playbackId: event.uid ?? null,
        hlsUrl: event.playback?.hls ?? null,
        thumbnailUrl: event.thumbnail ?? null,
        durationSeconds: typeof event.duration === 'number' && event.duration > 0 ? Math.round(event.duration) : null,
        // The docs spell this both ways; accept either.
        error:
          state === 'errored'
            ? event.status?.errReasonText || event.status?.errorReasonText || event.status?.errReasonCode || 'Transcoding failed'
            : null,
      };
    },
    playbackUrl({ hlsUrl }) {
      return hlsUrl;
    },
  };
}

/** The configured provider, or null to keep playing the uploaded MP4. */
export function streamingProvider(env: Env = process.env, fetcher: Fetch = fetch): StreamingProvider | null {
  const choice = env.VIDEO_PROVIDER?.trim().toLowerCase();
  if (choice === 'mux' && env.MUX_TOKEN_ID && env.MUX_TOKEN_SECRET) return muxProvider(env, fetcher);
  if (choice === 'cloudflare' && env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_STREAM_TOKEN) return cloudflareProvider(env, fetcher);
  return null;
}

export function providerByName(name: string, env: Env = process.env, fetcher: Fetch = fetch): StreamingProvider | null {
  if (name === 'mux') return muxProvider(env, fetcher);
  if (name === 'cloudflare') return cloudflareProvider(env, fetcher);
  return null;
}
