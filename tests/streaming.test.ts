import { describe, expect, it, vi } from 'vitest';
import { createHmac, createVerify, generateKeyPairSync } from 'node:crypto';
import { createSupabaseStub } from './helpers/supabase-stub';
import {
  cloudflareProvider,
  muxProvider,
  streamingProvider,
  WebhookSignatureError,
} from '@/lib/video/streaming';
import { VideoAssetService } from '@/lib/services/video.service';

const NOW = new Date('2026-12-15T09:00:00Z');
const stamp = String(Math.floor(NOW.getTime() / 1000));
const sign = (secret: string, body: string, time = stamp) => createHmac('sha256', secret).update(`${time}.${body}`).digest('hex');

const muxEnv = { MUX_TOKEN_ID: 'id', MUX_TOKEN_SECRET: 'secret', MUX_WEBHOOK_SECRET: 'whsec' };

function recordingFetch(response: unknown, status = 201) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetcher = vi.fn(async (url: any, init: any) => {
    calls.push({ url: String(url), init });
    return new Response(JSON.stringify(response), { status });
  }) as unknown as typeof fetch;
  return { fetcher, calls };
}

describe('Mux', () => {
  it('creates an asset with the current field names, light quality and a basic-auth token', async () => {
    const { fetcher, calls } = recordingFetch({ data: { id: 'asset1', playback_ids: [{ id: 'play1' }], status: 'preparing' } });
    const started = await muxProvider(muxEnv, fetcher).start({ sourceUrl: 'https://files/v.mp4', passthrough: 'row1', title: 'Lecture 1' });

    expect(started).toEqual({ assetId: 'asset1', playbackId: 'play1', hlsUrl: null });
    expect(calls[0].url).toBe('https://api.mux.com/video/v1/assets');
    expect((calls[0].init.headers as any).Authorization).toBe(`Basic ${Buffer.from('id:secret').toString('base64')}`);
    const body = JSON.parse(String(calls[0].init.body));
    expect(body).toMatchObject({
      inputs: [{ url: 'https://files/v.mp4' }],
      playback_policies: ['public'],
      video_quality: 'basic',
      max_resolution_tier: '1080p',
      passthrough: 'row1',
    });
    // The deprecated names must not creep back in.
    expect(body).not.toHaveProperty('input');
    expect(body).not.toHaveProperty('playback_policy');
  });

  it('reports why Mux refused a video', async () => {
    const { fetcher } = recordingFetch({ error: { messages: ['Invalid input URL'] } }, 400);
    await expect(muxProvider(muxEnv, fetcher).start({ sourceUrl: 'x', passthrough: 'r', title: 't' })).rejects.toThrow(
      /Invalid input URL/,
    );
  });

  it('accepts a correctly signed ready event and reads the playback id', () => {
    const body = JSON.stringify({
      type: 'video.asset.ready',
      object: { type: 'asset', id: 'asset1' },
      data: { id: 'asset1', duration: 612.4, playback_ids: [{ id: 'play1', policy: 'public' }] },
    });
    const headers = new Headers({ 'mux-signature': `t=${stamp},v1=${sign('whsec', body)}` });
    expect(muxProvider(muxEnv).parseWebhook(body, headers, NOW)).toMatchObject({
      assetId: 'asset1',
      state: 'ready',
      playbackId: 'play1',
      hlsUrl: 'https://stream.mux.com/play1.m3u8',
      durationSeconds: 612,
    });
  });

  it('rejects a forged or replayed webhook', () => {
    const body = JSON.stringify({ type: 'video.asset.ready', object: { id: 'a' }, data: {} });
    const provider = muxProvider(muxEnv);
    expect(() => provider.parseWebhook(body, new Headers({ 'mux-signature': `t=${stamp},v1=${sign('wrong', body)}` }), NOW)).toThrow(
      WebhookSignatureError,
    );
    const old = String(Number(stamp) - 3600);
    expect(() => provider.parseWebhook(body, new Headers({ 'mux-signature': `t=${old},v1=${sign('whsec', body, old)}` }), NOW)).toThrow(
      /outside the allowed window/,
    );
    expect(() => provider.parseWebhook(body, new Headers(), NOW)).toThrow(WebhookSignatureError);
  });

  it('signs playback when signing keys are configured, so links expire', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
    const env = {
      ...muxEnv,
      MUX_SIGNING_KEY_ID: 'key1',
      MUX_SIGNING_PRIVATE_KEY: Buffer.from(privateKey.export({ type: 'pkcs8', format: 'pem' })).toString('base64'),
    };
    const { fetcher, calls } = recordingFetch({ data: { id: 'a', playback_ids: [{ id: 'p' }] } });
    const provider = muxProvider(env, fetcher);
    await provider.start({ sourceUrl: 'u', passthrough: 'r', title: 't' });
    expect(JSON.parse(String(calls[0].init.body)).playback_policies).toEqual(['signed']);

    const url = provider.playbackUrl({ playbackId: 'p', hlsUrl: null }, NOW)!;
    const token = new URL(url).searchParams.get('token')!;
    const [header, payload, signature] = token.split('.');
    const verified = createVerify('RSA-SHA256').update(`${header}.${payload}`).verify(publicKey, Buffer.from(signature, 'base64url'));
    expect(verified).toBe(true);
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    expect(claims).toMatchObject({ sub: 'p', aud: 'v', kid: 'key1' });
    expect(claims.exp).toBe(Math.floor(NOW.getTime() / 1000) + 4 * 3600);
  });
});

describe('Cloudflare Stream', () => {
  const env = { CLOUDFLARE_ACCOUNT_ID: 'acct', CLOUDFLARE_STREAM_TOKEN: 'tok', CLOUDFLARE_STREAM_WEBHOOK_SECRET: 'cfsec' };

  it('copies from a URL and keeps the HLS manifest', async () => {
    const { fetcher, calls } = recordingFetch({
      success: true,
      result: { uid: 'uid1', readyToStream: false, playback: { hls: 'https://cf/uid1/manifest/video.m3u8' } },
    });
    const started = await cloudflareProvider(env, fetcher).start({ sourceUrl: 'https://files/v.mp4', passthrough: 'row1', title: 'L1' });
    expect(calls[0].url).toBe('https://api.cloudflare.com/client/v4/accounts/acct/stream/copy');
    expect((calls[0].init.headers as any).Authorization).toBe('Bearer tok');
    expect(JSON.parse(String(calls[0].init.body)).url).toBe('https://files/v.mp4');
    expect(started).toEqual({ assetId: 'uid1', playbackId: 'uid1', hlsUrl: 'https://cf/uid1/manifest/video.m3u8' });
  });

  it('verifies Webhook-Signature and reads errors under either spelling', () => {
    const provider = cloudflareProvider(env);
    const ready = JSON.stringify({ uid: 'uid1', readyToStream: true, status: { state: 'ready' }, playback: { hls: 'h' }, duration: 30 });
    expect(provider.parseWebhook(ready, new Headers({ 'webhook-signature': `time=${stamp},sig1=${sign('cfsec', ready)}` }), NOW)).toMatchObject({
      assetId: 'uid1',
      state: 'ready',
      hlsUrl: 'h',
    });
    const failed = JSON.stringify({ uid: 'uid1', readyToStream: false, status: { state: 'error', errReasonCode: 'ERR_NON_VIDEO' } });
    expect(provider.parseWebhook(failed, new Headers({ 'webhook-signature': `time=${stamp},sig1=${sign('cfsec', failed)}` }), NOW)).toMatchObject({
      state: 'errored',
      error: 'ERR_NON_VIDEO',
    });
    expect(() => provider.parseWebhook(ready, new Headers({ 'webhook-signature': `time=${stamp},sig1=00` }), NOW)).toThrow(WebhookSignatureError);
  });
});

describe('provider choice', () => {
  it('is off unless chosen and fully configured, so MP4 playback stays the default', () => {
    expect(streamingProvider({})).toBeNull();
    expect(streamingProvider({ VIDEO_PROVIDER: 'mux' })).toBeNull();
    expect(streamingProvider({ VIDEO_PROVIDER: 'mux', ...muxEnv })?.name).toBe('mux');
    expect(streamingProvider({ VIDEO_PROVIDER: 'Cloudflare', CLOUDFLARE_ACCOUNT_ID: 'a', CLOUDFLARE_STREAM_TOKEN: 't' })?.name).toBe('cloudflare');
  });
});

describe('VideoAssetService streaming', () => {
  it('records a provider failure instead of failing the upload', async () => {
    const { client, updated } = createSupabaseStub({ video_assets: [{ id: 'row1' }] });
    const { fetcher } = recordingFetch({ error: { messages: ['quota exceeded'] } }, 429);
    const result = await new VideoAssetService(client).startStreaming({
      assetRowId: 'row1',
      provider: muxProvider(muxEnv, fetcher),
      sourceUrl: 'u',
      title: 't',
    });
    expect(result.ok).toBe(false);
    expect(updated.video_assets[0]).toMatchObject({ stream_status: 'errored', stream_provider: 'mux' });
  });

  it('marks the matching asset ready from a webhook and ignores unknown ones', async () => {
    const { client, updated } = createSupabaseStub({
      video_assets: [{ id: 'row1', stream_provider: 'mux', stream_asset_id: 'asset1', stream_status: 'processing' }],
    });
    const service = new VideoAssetService(client);
    const ready = { assetId: 'asset1', state: 'ready' as const, playbackId: 'p', hlsUrl: 'h', thumbnailUrl: null, durationSeconds: 60, error: null };
    expect(await service.applyStreamEvent('mux', ready)).toEqual({ updated: true });
    expect(updated.video_assets[0]).toMatchObject({ stream_status: 'ready', stream_playback_id: 'p', duration: 60 });
    expect(await service.applyStreamEvent('cloudflare', ready)).toEqual({ updated: false });
  });
});
