import { describe, expect, it } from 'vitest';
import { buildManifest, initials, safeColor, shortName } from '@/lib/pwa/manifest';
import {
  INDEX_KEY,
  LESSON_CACHE,
  STATIC_CACHE,
  emptyIndex,
  isSavableLessonPath,
  parseIndex,
  withLesson,
  withoutLesson,
} from '@/lib/pwa/offline-index';
import { serviceWorkerSource } from '@/lib/pwa/sw-source';

describe('install manifest', () => {
  it("installs as the school's own app", () => {
    const manifest = buildManifest({ name: 'University of Lagos', color: '#0a7d3b' });
    expect(manifest).toMatchObject({
      name: 'University of Lagos',
      short_name: 'UL',
      theme_color: '#0a7d3b',
      start_url: '/launch',
      display: 'standalone',
    });
    expect(manifest.icons.some((icon) => icon.purpose === 'maskable')).toBe(true);
  });

  it('falls back to the platform name and refuses anything but a hex colour', () => {
    expect(buildManifest({}).name).toBe('Sulva LMS');
    expect(safeColor('red; background:url(x)')).toBe('#690dab');
    expect(safeColor(' #ABC ')).toBe('#ABC');
  });

  it('keeps home-screen names short and icons to two letters', () => {
    expect(shortName('Covenant University')).toBe('CU');
    expect(shortName('Ife Tutors')).toBe('Ife Tutors');
    expect(initials('Federal University of Technology')).toBe('FU');
    expect(initials('Sulva')).toBe('SU');
    expect(initials('  ')).toBe('S');
  });
});

const lessonUrl = '/student/courses/11111111-1111-1111-1111-111111111111/lessons/22222222-2222-2222-2222-222222222222';

describe('offline index', () => {
  it('keeps one entry per lesson, newest first, and removes cleanly', () => {
    const lesson = { url: lessonUrl, title: 'Cells', course: 'BIO101', savedAt: '2026-12-15T00:00:00Z' };
    let index = withLesson(emptyIndex('stu-1'), lesson);
    index = withLesson(index, { ...lesson, title: 'Cells (updated)' });
    expect(index.lessons).toHaveLength(1);
    expect(index.lessons[0].title).toBe('Cells (updated)');
    expect(withoutLesson(index, lessonUrl).lessons).toEqual([]);
  });

  it('reads junk as empty and drops entries that are not local paths', () => {
    expect(parseIndex('nope')).toEqual(emptyIndex());
    expect(parseIndex({ owner: 'x', lessons: [{ url: 'https://evil.example', title: 'x' }] }).lessons).toEqual([]);
  });

  it('only lets lesson pages be saved', () => {
    expect(isSavableLessonPath(lessonUrl)).toBe(true);
    expect(isSavableLessonPath('/student/grades')).toBe(false);
    expect(isSavableLessonPath(`${lessonUrl}/../../grades`)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// The real service worker, run against a fake browser.

const ORIGIN = 'https://unilag.sulva.app';

function browser(network: (url: string) => Response | Promise<Response>) {
  const stores = new Map<string, Map<string, Response>>();
  const keyOf = (input: any, ignoreSearch = false) => {
    const url = new URL(typeof input === 'string' ? input : input.url, ORIGIN);
    return ignoreSearch ? url.pathname : url.pathname + url.search;
  };
  const caches = {
    async open(name: string) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = stores.get(name)!;
      return {
        async match(input: any, options?: { ignoreSearch?: boolean }) {
          const hit = store.get(keyOf(input, options?.ignoreSearch)) ?? store.get(keyOf(input, true));
          return hit ? hit.clone() : undefined;
        },
        async put(input: any, response: Response) {
          store.set(keyOf(input), response.clone());
        },
        async delete(input: any) {
          return store.delete(keyOf(input));
        },
      };
    },
    async keys() {
      return [...stores.keys()];
    },
    async delete(name: string) {
      return stores.delete(name);
    },
  };

  const listeners: Record<string, (event: any) => void> = {};
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (type: string, fn: (event: any) => void) => (listeners[type] = fn),
    skipWaiting: () => undefined,
    clients: { claim: async () => undefined },
  };
  let online = true;
  const fetchImpl = async (request: any) => {
    if (!online) throw new TypeError('Failed to fetch');
    return network(typeof request === 'string' ? request : request.url);
  };

  new Function('self', 'caches', 'fetch', serviceWorkerSource('test'))(self, caches, fetchImpl);

  return {
    stores,
    caches,
    goOffline: () => (online = false),
    async request(path: string, mode = 'navigate') {
      let pending: Promise<Response> | undefined;
      listeners.fetch({ request: { method: 'GET', url: ORIGIN + path, mode }, respondWith: (p: Promise<Response>) => (pending = p) });
      // Not intercepted: the browser goes to the network itself.
      return pending ?? fetchImpl(ORIGIN + path);
    },
    navigate(path: string) {
      return this.request(path);
    },
    async message(data: unknown) {
      let pending: Promise<unknown> | undefined;
      listeners.message({ data, waitUntil: (p: Promise<unknown>) => (pending = p) });
      await pending;
    },
    async saveLesson(path: string, html: string) {
      const cache = await caches.open(LESSON_CACHE);
      await cache.put(path, new Response(html));
      await cache.put(INDEX_KEY, new Response(JSON.stringify({ owner: 'stu-1', lessons: [{ url: path, title: 'Cells', course: 'BIO101' }] })));
    },
  };
}

const page = (body: string, init?: ResponseInit) => new Response(body, { status: 200, headers: { 'Content-Type': 'text/html' }, ...init });

describe('service worker', () => {
  it('opens a saved lesson with no connection', async () => {
    const sw = browser(() => page('fresh'));
    await sw.saveLesson(lessonUrl, 'saved copy');
    sw.goOffline();
    expect(await (await sw.navigate(lessonUrl)).text()).toBe('saved copy');
  });

  it('shows its own offline page, listing saved lessons, for anything else', async () => {
    const sw = browser(() => page('x'));
    await sw.saveLesson(lessonUrl, 'saved copy');
    sw.goOffline();
    const html = await (await sw.navigate('/student/grades')).text();
    expect(html).toContain('You are offline');
    expect(html).toContain('Cells');
    expect(html).toContain(lessonUrl);
  });

  it('never stores pages the student did not save', async () => {
    const sw = browser(() => page('grades'));
    await sw.navigate('/student/grades');
    const lessons = sw.stores.get(LESSON_CACHE);
    expect(lessons?.has('/student/grades') ?? false).toBe(false);
  });

  it('refreshes a saved lesson online, but never with a redirect to sign-in', async () => {
    let body = 'v2';
    let redirected = false;
    const sw = browser(() => {
      const response = page(body);
      if (redirected) Object.defineProperty(response, 'redirected', { value: true });
      return response;
    });
    await sw.saveLesson(lessonUrl, 'v1');
    await sw.navigate(lessonUrl);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await (await (await sw.caches.open(LESSON_CACHE)).match(lessonUrl))!.text()).toBe('v2');

    body = 'login form';
    redirected = true;
    await sw.navigate(lessonUrl);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(await (await (await sw.caches.open(LESSON_CACHE)).match(lessonUrl))!.text()).toBe('v2');
  });

  it('caches build assets on first load and serves them offline', async () => {
    let calls = 0;
    const sw = browser(() => (calls++, new Response('chunk')));
    const asset = '/_next/static/chunks/app-1a2b.js';
    expect(await (await sw.request(asset, 'no-cors')).text()).toBe('chunk');
    await new Promise((resolve) => setTimeout(resolve, 0));
    sw.goOffline();
    expect(await (await sw.request(asset, 'no-cors')).text()).toBe('chunk');
    expect(calls).toBe(1);
  });

  it('leaves data requests to the network', async () => {
    const sw = browser(() => new Response('{}'));
    sw.goOffline();
    await expect(sw.request('/api/notifications', 'cors')).rejects.toThrow('Failed to fetch');
  });

  it('forgets every saved lesson on sign-out', async () => {
    const sw = browser(() => page('x'));
    await sw.saveLesson(lessonUrl, 'saved copy');
    await sw.message({ type: 'sulva:clear' });
    expect(sw.stores.has(LESSON_CACHE)).toBe(false);
  });
});
