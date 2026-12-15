"use client";

/**
 * Registers the service worker, wipes saved lessons that belong to another
 * account, and offers to install the app.
 *
 * Install prompt layout: a floating glass card, bottom-centre on mobile
 * (inset-x-4 bottom-4) and bottom-right from sm (sm:right-6 sm:w-96). It
 * springs up from 24px below once the browser says the app is installable,
 * and is dismissed for 30 days. iOS Safari has no install event, so iOS gets
 * the "Share → Add to Home Screen" hint instead.
 */

import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import { Download, Share, X } from "lucide-react";
import { enforceOfflineOwner } from "@/lib/pwa/offline-store";

type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

const DISMISS_KEY = "sulva:install-dismissed";
const DISMISS_FOR_MS = 30 * 24 * 3_600_000;

export function PwaRegistrar({ userId, appName }: { userId: string; appName: string }) {
  const [installEvent, setInstallEvent] = React.useState<InstallEvent | null>(null);
  const [iosHint, setIosHint] = React.useState(false);

  React.useEffect(() => {
    void enforceOfflineOwner(userId);

    const enabled = process.env.NODE_ENV === "production" || process.env.NEXT_PUBLIC_ENABLE_SW === "1";
    if (enabled && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((error) => console.warn("[pwa] register failed", error));
    }
  }, [userId]);

  React.useEffect(() => {
    const dismissedAt = Number(localStorage.getItem(DISMISS_KEY) || 0);
    if (Date.now() - dismissedAt < DISMISS_FOR_MS) return;
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as any).standalone === true;
    if (standalone) return;

    const onPrompt = (event: Event) => {
      event.preventDefault();
      setInstallEvent(event as InstallEvent);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);

    const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && /safari/i.test(navigator.userAgent) && !/crios|fxios/i.test(navigator.userAgent);
    const timer = ios ? window.setTimeout(() => setIosHint(true), 4000) : undefined;

    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      if (timer) window.clearTimeout(timer);
    };
  }, []);

  function dismiss() {
    localStorage.setItem(DISMISS_KEY, String(Date.now()));
    setInstallEvent(null);
    setIosHint(false);
  }

  async function install() {
    if (!installEvent) return;
    await installEvent.prompt();
    await installEvent.userChoice.catch(() => undefined);
    dismiss();
  }

  const open = Boolean(installEvent) || iosHint;

  return (
    <AnimatePresence>
      {open && (
        <motion.aside
          role="dialog"
          aria-label={`Install ${appName}`}
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0, transition: { type: "spring", stiffness: 320, damping: 28 } }}
          exit={{ opacity: 0, y: 16, transition: { duration: 0.15 } }}
          className="glass fixed inset-x-4 bottom-4 z-50 rounded-panel border border-line p-4 shadow-2xl sm:inset-x-auto sm:right-6 sm:w-96"
        >
          <div className="flex items-start gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-contrast">
              {iosHint ? <Share size={18} aria-hidden /> : <Download size={18} aria-hidden />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold text-ink">Install {appName}</p>
              <p className="mt-0.5 text-sm text-ink-muted">
                {iosHint
                  ? "Tap Share, then “Add to Home Screen”, to open it like an app and read saved lessons offline."
                  : "Open it from your home screen, and read saved lessons without data."}
              </p>
              {installEvent && (
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.97 }}
                  onClick={install}
                  className="mt-3 inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-2 text-sm font-semibold text-primary-contrast transition hover:bg-primary-hover"
                >
                  <Download size={15} aria-hidden /> Install
                </motion.button>
              )}
            </div>
            <button
              type="button"
              onClick={dismiss}
              className="rounded-lg p-1.5 text-ink-subtle transition hover:bg-canvas-sunken hover:text-ink"
              aria-label="Not now"
            >
              <X size={16} />
            </button>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
