"use client";

/**
 * Lesson video that adapts to the connection.
 *
 * - HLS (Mux / Cloudflare Stream): Safari and iOS play it natively; elsewhere
 *   hls.js is loaded on demand (kept out of the page bundle). Quality follows
 *   bandwidth and is capped to the player's size.
 * - Data saver: on by default when the phone asks for it (Save-Data) or the
 *   connection is 2G/3G. It starts on the lowest rendition and caps at 480p.
 *   The choice is remembered on the device.
 * - If streaming fails, it falls back to the uploaded MP4 without a reload.
 *
 * Controls sit in a glass bar over the top-right of the video (backdrop-blur,
 * white text on black/55 for contrast over any frame). The quality menu
 * fades and scales in from the button.
 */

import * as React from "react";
import { AnimatePresence, motion } from "motion/react";
import { Gauge, Leaf } from "lucide-react";
import type HlsType from "hls.js";

const SAVER_KEY = "sulva:data-saver";
const SAVER_EVENT = "sulva:data-saver-changed";
const SAVER_MAX_HEIGHT = 480;

function connectionIsSlow() {
  const connection = (navigator as any).connection;
  return Boolean(connection?.saveData) || ["slow-2g", "2g", "3g"].includes(connection?.effectiveType);
}

function readSaver() {
  const stored = localStorage.getItem(SAVER_KEY);
  return stored === null ? connectionIsSlow() : stored === "1";
}

function subscribeSaver(onChange: () => void) {
  window.addEventListener(SAVER_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(SAVER_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

function setSaver(on: boolean) {
  localStorage.setItem(SAVER_KEY, on ? "1" : "0");
  window.dispatchEvent(new Event(SAVER_EVENT));
}

type Level = { index: number; height: number };

export function AdaptivePlayer({
  hlsUrl,
  mp4Url,
  mp4Type,
  poster,
  onEnded,
}: {
  hlsUrl: string | null;
  mp4Url: string | null;
  mp4Type?: string | null;
  poster?: string | null;
  onEnded?: () => void;
}) {
  const videoRef = React.useRef<HTMLVideoElement>(null);
  const hlsRef = React.useRef<HlsType | null>(null);
  const saver = React.useSyncExternalStore(subscribeSaver, readSaver, () => false);
  const [mode, setMode] = React.useState<"hls" | "mp4">(hlsUrl ? "hls" : "mp4");
  const [levels, setLevels] = React.useState<Level[]>([]);
  const [chosen, setChosen] = React.useState(-1);
  const [playing, setPlaying] = React.useState<number | null>(null);
  const [menuOpen, setMenuOpen] = React.useState(false);

  // Attach the stream. Re-runs only when the source changes, not on saver
  // toggles, which are applied to the live player below.
  React.useEffect(() => {
    const video = videoRef.current;
    if (!video || mode !== "hls" || !hlsUrl) return;
    let cancelled = false;

    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = hlsUrl;
      return () => {
        video.removeAttribute("src");
        video.load();
      };
    }

    void import("hls.js").then(({ default: Hls }) => {
      if (cancelled) return;
      if (!Hls.isSupported()) {
        setMode("mp4");
        return;
      }
      const hls = new Hls({ capLevelToPlayerSize: true, startLevel: readSaver() ? 0 : -1 });
      hlsRef.current = hls;
      hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
        const found = data.levels.map((level, index) => ({ index, height: level.height })).filter((level) => level.height > 0);
        setLevels(found);
        applySaver(hls, readSaver(), found);
      });
      hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => setPlaying(hls.levels[data.level]?.height ?? null));
      hls.on(Hls.Events.ERROR, (_event, data) => {
        if (!data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && navigator.onLine) {
          hls.startLoad();
          return;
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
          return;
        }
        hls.destroy();
        hlsRef.current = null;
        if (mp4Url) setMode("mp4");
      });
      hls.loadSource(hlsUrl);
      hls.attachMedia(video);
    });

    return () => {
      cancelled = true;
      hlsRef.current?.destroy();
      hlsRef.current = null;
    };
  }, [hlsUrl, mode, mp4Url]);

  React.useEffect(() => {
    if (hlsRef.current) applySaver(hlsRef.current, saver, levels);
  }, [saver, levels]);

  function choose(index: number) {
    setChosen(index);
    setMenuOpen(false);
    const hls = hlsRef.current;
    if (!hls) return;
    hls.currentLevel = index;
  }

  const showControls = mode === "hls" && levels.length > 0;
  const label = chosen === -1 ? `Auto${playing ? ` · ${playing}p` : ""}` : `${levels.find((l) => l.index === chosen)?.height ?? ""}p`;

  return (
    <div className="relative h-full w-full bg-black">
      <video
        ref={videoRef}
        controls
        playsInline
        preload="metadata"
        controlsList="nodownload"
        className="h-full w-full object-contain"
        poster={poster || undefined}
        onEnded={onEnded}
      >
        {mode === "mp4" && mp4Url ? <source src={mp4Url} type={mp4Type || undefined} /> : null}
        Your browser cannot play this video.
      </video>

      {showControls && (
        <div className="absolute right-3 top-3 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setSaver(!saver)}
            aria-pressed={saver}
            className={`inline-flex items-center gap-1.5 rounded-pill px-3 py-1.5 text-xs font-semibold backdrop-blur-md transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 ${
              saver ? "bg-emerald-500/90 text-white" : "bg-black/55 text-white hover:bg-black/70"
            }`}
          >
            <Leaf size={13} aria-hidden /> Data saver {saver ? "on" : "off"}
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((open) => !open)}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              className="inline-flex items-center gap-1.5 rounded-pill bg-black/55 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-md transition hover:bg-black/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
            >
              <Gauge size={13} aria-hidden /> {label}
            </button>
            <AnimatePresence>
              {menuOpen && (
                <motion.ul
                  role="menu"
                  initial={{ opacity: 0, scale: 0.95, y: -4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95, y: -4 }}
                  transition={{ duration: 0.12 }}
                  className="absolute right-0 mt-2 min-w-32 origin-top-right overflow-hidden rounded-xl bg-black/80 py-1 text-sm text-white shadow-xl backdrop-blur-md"
                >
                  {[{ index: -1, height: 0 }, ...[...levels].sort((a, b) => b.height - a.height)].map((level) => {
                    const blocked = saver && level.height > SAVER_MAX_HEIGHT;
                    return (
                      <li key={level.index} role="none">
                        <button
                          type="button"
                          role="menuitemradio"
                          aria-checked={chosen === level.index}
                          disabled={blocked}
                          onClick={() => choose(level.index)}
                          className="flex w-full items-center justify-between gap-4 px-3 py-2 text-left hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          {level.index === -1 ? "Auto" : `${level.height}p`}
                          {chosen === level.index && <span aria-hidden>✓</span>}
                        </button>
                      </li>
                    );
                  })}
                </motion.ul>
              )}
            </AnimatePresence>
          </div>
        </div>
      )}
    </div>
  );
}

/** Caps automatic quality at 480p in data-saver mode, and lifts the cap otherwise. */
function applySaver(hls: HlsType, saver: boolean, levels: Level[]) {
  if (!levels.length) return;
  if (saver) {
    const allowed = levels.filter((level) => level.height <= SAVER_MAX_HEIGHT);
    const cap = allowed.length ? Math.max(...allowed.map((level) => level.index)) : 0;
    hls.autoLevelCapping = cap;
    if (hls.currentLevel > cap) hls.currentLevel = -1;
  } else {
    hls.autoLevelCapping = -1;
  }
}
