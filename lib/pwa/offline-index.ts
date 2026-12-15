/**
 * The list of lessons saved for offline, stored as JSON inside the lessons
 * cache itself so the service worker can render the offline page without any
 * of the app's JavaScript. `owner` is the user who saved them: a different
 * user signing in on the same phone wipes the lot.
 */

export const LESSON_CACHE = 'sulva-lessons';
export const STATIC_CACHE = 'sulva-static-v1';
export const INDEX_KEY = '/__sulva/offline-index';

export interface SavedLesson {
  url: string;
  title: string;
  course: string;
  savedAt: string;
}

export interface OfflineIndex {
  owner: string | null;
  lessons: SavedLesson[];
}

export const emptyIndex = (owner: string | null = null): OfflineIndex => ({ owner, lessons: [] });

export function parseIndex(raw: unknown): OfflineIndex {
  if (!raw || typeof raw !== 'object') return emptyIndex();
  const value = raw as Partial<OfflineIndex>;
  const lessons = Array.isArray(value.lessons)
    ? value.lessons.filter(
        (lesson): lesson is SavedLesson =>
          Boolean(lesson) && typeof lesson.url === 'string' && lesson.url.startsWith('/') && typeof lesson.title === 'string',
      )
    : [];
  return { owner: typeof value.owner === 'string' ? value.owner : null, lessons };
}

/** Newest first, one entry per URL. */
export function withLesson(index: OfflineIndex, lesson: SavedLesson): OfflineIndex {
  return { ...index, lessons: [lesson, ...index.lessons.filter((item) => item.url !== lesson.url)] };
}

export function withoutLesson(index: OfflineIndex, url: string): OfflineIndex {
  return { ...index, lessons: index.lessons.filter((item) => item.url !== url) };
}

/** Saved lessons are only a student's own lesson pages, never arbitrary URLs. */
export function isSavableLessonPath(path: string) {
  return /^\/student\/courses\/[0-9a-f-]{36}\/lessons\/[0-9a-f-]{36}$/i.test(path);
}
