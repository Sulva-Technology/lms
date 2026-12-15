"use client";

/**
 * "Save for offline" on a lesson. States: idle → saving (spinner) → saved
 * (check, success tint, tap again to remove) or error (inline, polite live
 * region). The icon cross-fades between states; the button scales on tap.
 * Tailwind: rounded-pill border px-4 py-2 text-sm font-semibold; min-h-11 for
 * a comfortable touch target.
 */

import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import { CheckCircle2, CloudDownload, Loader2 } from "lucide-react";
import { isLessonSaved, offlineSupportStore, removeSavedLesson, saveLessonOffline } from "@/lib/pwa/offline-store";

type State = "idle" | "saving" | "saved";

export function SaveOfflineButton({ url, title, course, owner }: { url: string; title: string; course: string; owner: string }) {
  const supported = React.useSyncExternalStore(...offlineSupportStore);
  const [state, setState] = React.useState<State>("idle");
  const [error, setError] = React.useState("");

  React.useEffect(() => {
    if (!supported) return;
    let live = true;
    void isLessonSaved(url).then((saved) => live && setState(saved ? "saved" : "idle"));
    return () => {
      live = false;
    };
  }, [url, supported]);

  if (!supported) return null;

  async function toggle() {
    setError("");
    if (state === "saved") {
      await removeSavedLesson(url);
      setState("idle");
      return;
    }
    setState("saving");
    try {
      await saveLessonOffline({ url, title, course, owner });
      setState("saved");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save this lesson.");
      setState("idle");
    }
  }

  const saved = state === "saved";
  const Icon = state === "saving" ? Loader2 : saved ? CheckCircle2 : CloudDownload;

  return (
    <div className="flex flex-col items-start gap-1.5">
      <motion.button
        type="button"
        whileTap={{ scale: 0.96 }}
        onClick={toggle}
        disabled={state === "saving"}
        aria-pressed={saved}
        title={saved ? "Saved on this device. Tap to remove." : undefined}
        className={`inline-flex min-h-11 items-center gap-2 rounded-pill border px-4 py-2 text-sm font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 disabled:opacity-70 ${
          saved
            ? "border-success/30 bg-success/10 text-success hover:bg-success/15"
            : "border-line bg-surface text-ink hover:border-primary hover:text-primary"
        }`}
      >
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={state}
            initial={{ opacity: 0, scale: 0.6 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.6 }}
            transition={{ duration: 0.15 }}
            className="inline-flex"
          >
            <Icon size={16} className={state === "saving" ? "animate-spin" : undefined} aria-hidden />
          </motion.span>
        </AnimatePresence>
        {state === "saving" ? "Saving…" : saved ? "Saved for offline" : "Save for offline"}
      </motion.button>
      <p aria-live="polite" className="text-xs text-danger">
        {error}
      </p>
    </div>
  );
}
