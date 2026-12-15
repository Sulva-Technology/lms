import { INDEX_KEY, LESSON_CACHE, STATIC_CACHE } from './offline-index';

/**
 * The service worker, served from /sw.js so it controls the whole origin.
 *
 * What it caches, and what it deliberately does not:
 * - /_next/static/*: cache-first. Content-hashed, immutable, no user data.
 * - Lessons the student chose to save: served when the network is down, and
 *   refreshed in the background whenever they are visited online.
 * - Every other page: network only. Dashboards, grades and messages are never
 *   kept, so a shared phone does not leak them.
 * - When a page cannot load offline, the worker renders an offline page from
 *   the saved-lesson index itself, needing none of the app's JavaScript.
 */
export function serviceWorkerSource(version: string) {
  return `/* Sulva LMS service worker ${version} */
const VERSION = ${JSON.stringify(version)};
const LESSONS = ${JSON.stringify(LESSON_CACHE)};
const STATIC = ${JSON.stringify(STATIC_CACHE)};
const INDEX = ${JSON.stringify(INDEX_KEY)};

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([LESSONS, STATIC]);
    for (const name of await caches.keys()) {
      if (name.startsWith('sulva-') && !keep.has(name)) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'sulva:clear') {
    event.waitUntil(caches.delete(LESSONS));
  }
});

async function readIndex() {
  try {
    const cache = await caches.open(LESSONS);
    const hit = await cache.match(INDEX);
    return hit ? await hit.json() : { owner: null, lessons: [] };
  } catch (error) {
    return { owner: null, lessons: [] };
  }
}

const escape = (value) => String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

async function offlinePage() {
  const index = await readIndex();
  const items = (index.lessons || []).map((lesson) =>
    '<li><a href="' + escape(lesson.url) + '"><strong>' + escape(lesson.title) + '</strong><span>' + escape(lesson.course || '') + '</span></a></li>'
  ).join('');
  const body = items
    ? '<p>These lessons are saved on this device and open without a connection.</p><ul>' + items + '</ul>'
    : '<p>No lessons are saved on this device yet. Next time you are online, open a lesson and tap <em>Save for offline</em>.</p>';
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<title>You are offline</title><style>'
    + 'body{margin:0;font:16px/1.6 system-ui,sans-serif;background:#f6f4fa;color:#1a1523;padding:24px}'
    + 'main{max-width:560px;margin:8vh auto;background:#fff;border:1px solid #e6e1ee;border-radius:24px;padding:28px;box-shadow:0 20px 50px -20px rgba(40,10,70,.25)}'
    + 'h1{font-size:22px;margin:0 0 8px}ul{list-style:none;padding:0;margin:16px 0 0;display:grid;gap:10px}'
    + 'a{display:flex;flex-direction:column;padding:14px 16px;border:1px solid #e6e1ee;border-radius:16px;color:inherit;text-decoration:none}'
    + 'a:hover,a:focus-visible{border-color:#690dab;outline:none}span{font-size:13px;color:#5d5668}'
    + 'button{margin-top:20px;font:inherit;font-weight:600;color:#fff;background:#690dab;border:0;border-radius:12px;padding:10px 18px;cursor:pointer}'
    + '@media (prefers-color-scheme:dark){body{background:#0d0a12;color:#f2eef7}main,a{background:#17121f;border-color:#2c2438}span{color:#b7aec4}}'
    + '</style></head><body><main><h1>You are offline</h1>' + body
    + '<button onclick="location.reload()">Try again</button></main></body></html>';
  return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

async function isSaved(path) {
  const index = await readIndex();
  return (index.lessons || []).some((lesson) => lesson.url === path);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith((async () => {
      const cache = await caches.open(STATIC);
      const hit = await cache.match(request);
      if (hit) return hit;
      const response = await fetch(request);
      if (response.ok) cache.put(request, response.clone());
      return response;
    })());
    return;
  }

  if (request.mode !== 'navigate') return;

  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      // Keep a saved lesson fresh, but never store a redirect to sign-in.
      if (response.ok && !response.redirected && (await isSaved(url.pathname))) {
        const cache = await caches.open(LESSONS);
        cache.put(url.pathname, response.clone());
      }
      return response;
    } catch (error) {
      const cache = await caches.open(LESSONS);
      const saved = await cache.match(url.pathname, { ignoreSearch: true });
      return saved || offlinePage();
    }
  })());
});
`;
}
