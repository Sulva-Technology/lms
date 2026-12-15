"use client";

/**
 * Lessons saved on this device. Solid cards (rounded-2xl bg-surface) in a
 * 1 → sm:2 column grid, staggering in at 40ms; removing one collapses it out
 * with `layout`. Listens for `sulva:offline-changed` so saves elsewhere show.
 */

import * as React from "react";
import Link from "next/link";
import { AnimatePresence, motion } from "motion/react";
import { BookOpenCheck, Trash2, WifiOff } from "lucide-react";
import type { SavedLesson } from "@/lib/pwa/offline-index";
import { clearOfflineData, listSavedLessons, offlineSupportStore, removeSavedLesson } from "@/lib/pwa/offline-store";

export function SavedLessons() {
  const [lessons, setLessons] = React.useState<SavedLesson[] | null>(null);
  const supported = React.useSyncExternalStore(...offlineSupportStore);

  const refresh = React.useCallback(() => {
    void listSavedLessons().then(setLessons);
  }, []);

  React.useEffect(() => {
    refresh();
    window.addEventListener("sulva:offline-changed", refresh);
    return () => window.removeEventListener("sulva:offline-changed", refresh);
  }, [refresh]);

  if (!supported) {
    return (
      <p className="rounded-2xl border border-line bg-surface p-6 text-sm text-ink-muted">
        This browser cannot keep lessons offline. Chrome, Edge, Samsung Internet and Safari 15+ can.
      </p>
    );
  }

  if (lessons === null) {
    return (
      <div className="grid gap-3 sm:grid-cols-2" aria-busy="true">
        {[0, 1].map((key) => (
          <div key={key} className="h-24 animate-pulse rounded-2xl bg-canvas-sunken" />
        ))}
      </div>
    );
  }

  if (lessons.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-line-strong bg-surface p-8 text-center">
        <WifiOff className="mx-auto text-ink-subtle" size={28} aria-hidden />
        <p className="mt-3 font-semibold text-ink">No lessons saved yet</p>
        <p className="mt-1 text-sm text-ink-muted">
          Open any lesson while you have data or Wi-Fi and tap <strong>Save for offline</strong>. It will open here with no connection.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <motion.ul
        initial="hidden"
        animate="show"
        variants={{ hidden: {}, show: { transition: { staggerChildren: 0.04 } } }}
        className="grid gap-3 sm:grid-cols-2"
      >
        <AnimatePresence initial={false}>
          {lessons.map((lesson) => (
            <motion.li
              key={lesson.url}
              layout
              variants={{ hidden: { opacity: 0, y: 8 }, show: { opacity: 1, y: 0 } }}
              exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.15 } }}
              className="flex items-center gap-3 rounded-2xl border border-line bg-surface p-4 shadow-sm"
            >
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-success/10 text-success">
                <BookOpenCheck size={18} aria-hidden />
              </span>
              <Link href={lesson.url} className="min-w-0 flex-1 hover:text-primary">
                <span className="block truncate font-semibold text-ink">{lesson.title}</span>
                <span className="block text-xs text-ink-muted">
                  {lesson.course} · saved {new Date(lesson.savedAt).toLocaleDateString()}
                </span>
              </Link>
              <button
                type="button"
                onClick={() => void removeSavedLesson(lesson.url)}
                className="rounded-lg p-2 text-ink-subtle transition hover:bg-danger/10 hover:text-danger"
                aria-label={`Remove ${lesson.title} from this device`}
              >
                <Trash2 size={16} />
              </button>
            </motion.li>
          ))}
        </AnimatePresence>
      </motion.ul>
      <button
        type="button"
        onClick={() => void clearOfflineData()}
        className="text-sm font-semibold text-ink-muted underline-offset-4 hover:text-danger hover:underline"
      >
        Remove everything from this device
      </button>
    </div>
  );
}
