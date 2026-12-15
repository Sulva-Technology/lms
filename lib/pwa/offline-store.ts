'use client';

import {
  emptyIndex,
  INDEX_KEY,
  isSavableLessonPath,
  LESSON_CACHE,
  parseIndex,
  STATIC_CACHE,
  withLesson,
  withoutLesson,
  type OfflineIndex,
  type SavedLesson,
} from './offline-index';

export const offlineSupported = () => typeof window !== 'undefined' && 'caches' in window && 'serviceWorker' in navigator;

const noSubscribe = () => () => undefined;
/** For useSyncExternalStore: the server assumes support so the button never flashes in. */
export const offlineSupportStore = [noSubscribe, offlineSupported, () => true] as const;

async function readIndex(): Promise<OfflineIndex> {
  const cache = await caches.open(LESSON_CACHE);
  const hit = await cache.match(INDEX_KEY);
  return hit ? parseIndex(await hit.json().catch(() => null)) : emptyIndex();
}

async function writeIndex(index: OfflineIndex) {
  const cache = await caches.open(LESSON_CACHE);
  await cache.put(INDEX_KEY, new Response(JSON.stringify(index), { headers: { 'Content-Type': 'application/json' } }));
  window.dispatchEvent(new CustomEvent('sulva:offline-changed'));
}

export async function listSavedLessons(): Promise<SavedLesson[]> {
  if (!offlineSupported()) return [];
  return (await readIndex()).lessons;
}

export async function isLessonSaved(url: string) {
  return (await listSavedLessons()).some((lesson) => lesson.url === url);
}

/**
 * Saves the lesson page as the server renders it for this student, plus the
 * scripts, styles and fonts this page already loaded, so it opens offline even
 * when the service worker was installed after the page first loaded.
 */
export async function saveLessonOffline(input: { url: string; title: string; course: string; owner: string }) {
  if (!offlineSupported()) throw new Error('This browser cannot save lessons for offline use.');
  if (!isSavableLessonPath(input.url)) throw new Error('Only lesson pages can be saved.');

  const response = await fetch(input.url, { credentials: 'same-origin', cache: 'no-store' });
  if (!response.ok || response.redirected) throw new Error('Could not download this lesson. Check your connection and try again.');

  const lessons = await caches.open(LESSON_CACHE);
  await lessons.put(input.url, response);

  const assets = performance
    .getEntriesByType('resource')
    .map((entry) => entry.name)
    .filter((name) => {
      try {
        const url = new URL(name);
        return url.origin === location.origin && url.pathname.startsWith('/_next/static/');
      } catch {
        return false;
      }
    });
  const staticCache = await caches.open(STATIC_CACHE);
  await Promise.allSettled(
    [...new Set(assets)].map(async (asset) => {
      if (!(await staticCache.match(asset))) await staticCache.add(asset);
    }),
  );

  const index = await readIndex();
  // Someone else's saved lessons never sit alongside yours.
  const base = index.owner && index.owner !== input.owner ? emptyIndex(input.owner) : { ...index, owner: input.owner };
  await writeIndex(
    withLesson(base, { url: input.url, title: input.title, course: input.course, savedAt: new Date().toISOString() }),
  );
}

export async function removeSavedLesson(url: string) {
  if (!offlineSupported()) return;
  const cache = await caches.open(LESSON_CACHE);
  await cache.delete(url);
  await writeIndex(withoutLesson(await readIndex(), url));
}

/** Everything saved on this device. Called on sign-out and when the user changes. */
export async function clearOfflineData() {
  if (!offlineSupported()) return;
  await caches.delete(LESSON_CACHE).catch(() => undefined);
  navigator.serviceWorker.controller?.postMessage({ type: 'sulva:clear' });
  window.dispatchEvent(new CustomEvent('sulva:offline-changed'));
}

/** Wipes saved lessons that belong to someone other than the person signed in. */
export async function enforceOfflineOwner(userId: string) {
  if (!offlineSupported()) return;
  const index = await readIndex();
  if (index.owner && index.owner !== userId) await clearOfflineData();
}
