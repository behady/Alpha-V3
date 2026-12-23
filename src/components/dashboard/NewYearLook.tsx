"use client";

import { useSyncExternalStore } from "react";
import { Snowflake, X } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { isNewYearSeason, NEW_YEAR } from "@/lib/season";

/**
 * The New Year look. Two small things, both switched off by the date in lib/season.ts:
 *
 *   <BandSnow>         a few faint snowflakes in the black band, behind the menus
 *   <NewYearGreeting>  one line under the band on the home screen, with an X to put it away
 *
 * Nothing here sits over a page's work area, nothing can be pressed by mistake (the snow ignores
 * the pointer), and nothing touches receipts, prints or messages to patients.
 */

const never = () => () => {};

/** True only in the browser and only inside the season, so the server's HTML never disagrees. */
function useNewYearSeason(): boolean {
  return useSyncExternalStore(never, () => isNewYearSeason(), () => false);
}

/* Where each flake sits in the band: distance from the start edge (%), from the top (px), its
   size (px), how strong it is, and how slowly it breathes. Fixed, not random: a random layout
   would land a flake on top of a menu word on somebody's screen. These sit in the gaps. */
const FLAKES: Array<{ x: number; y: number; size: number; alpha: number; secs: number }> = [
  { x: 2, y: 44, size: 12, alpha: 0.3, secs: 7 },
  { x: 9, y: 4, size: 10, alpha: 0.42, secs: 9 },
  { x: 17, y: 50, size: 16, alpha: 0.24, secs: 8 },
  { x: 25, y: 3, size: 11, alpha: 0.45, secs: 6 },
  { x: 33, y: 54, size: 13, alpha: 0.3, secs: 10 },
  { x: 41, y: 6, size: 17, alpha: 0.26, secs: 7 },
  { x: 49, y: 46, size: 11, alpha: 0.42, secs: 9 },
  { x: 57, y: 4, size: 14, alpha: 0.32, secs: 8 },
  { x: 65, y: 52, size: 18, alpha: 0.22, secs: 6 },
  { x: 73, y: 5, size: 12, alpha: 0.4, secs: 10 },
  { x: 81, y: 48, size: 10, alpha: 0.45, secs: 7 },
  { x: 89, y: 3, size: 15, alpha: 0.28, secs: 9 },
  { x: 96, y: 50, size: 12, alpha: 0.36, secs: 8 },
];

export function BandSnow() {
  const on = useNewYearSeason();
  if (!on) return null;
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
      {FLAKES.map((f, i) => (
        <Snowflake
          key={i}
          size={f.size}
          strokeWidth={2}
          className="absolute animate-pulse motion-reduce:animate-none"
          style={{
            insetInlineStart: `${f.x}%`,
            top: f.y,
            color: `rgba(255,255,255,${f.alpha})`,
            animationDuration: `${f.secs}s`,
            animationDelay: `${-i * 0.9}s`,
          }}
        />
      ))}
    </div>
  );
}

const HIDDEN_KEY = `alpha-new-year-${NEW_YEAR}-hidden`;

/* The X is remembered on this device only. A tiny store rather than state set from an effect:
   the page reads the saved answer as it draws, and the button tells it when that changed. */
const watchers = new Set<() => void>();
const watchHidden = (onChange: () => void) => {
  watchers.add(onChange);
  return () => {
    watchers.delete(onChange);
  };
};
let putAwayNow = false;
const readHidden = () => {
  if (putAwayNow) return true;
  try {
    return window.localStorage.getItem(HIDDEN_KEY) === "1";
  } catch {
    return false;
  }
};
const putAway = () => {
  putAwayNow = true;
  try {
    window.localStorage.setItem(HIDDEN_KEY, "1");
  } catch {
    /* Private browsing: it comes back on the next visit, which is harmless. */
  }
  watchers.forEach((tell) => tell());
};

export function NewYearGreeting() {
  const on = useNewYearSeason();
  const { language } = useLanguage();
  const hidden = useSyncExternalStore(watchHidden, readHidden, () => true);

  if (!on || hidden) return null;

  const ar = language === "ar";
  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-accent-soft bg-accent-tint px-4 py-2 lg:px-7">
      <span className="grid size-7 shrink-0 place-items-center rounded-full bg-accent text-ink">
        <Snowflake size={15} strokeWidth={2.4} />
      </span>
      <p className="min-w-0 flex-1 text-[13.5px] font-bold leading-snug text-ink">
        {ar ? (
          <>
            كل سنة وأنتم طيبين
            <span className="font-medium text-ink-muted"> · سنة جديدة سعيدة {NEW_YEAR} من فريق ألفا</span>
          </>
        ) : (
          <>
            Happy New Year {NEW_YEAR}
            <span className="font-medium text-ink-muted"> · from the Alpha team</span>
          </>
        )}
      </p>
      <button
        type="button"
        onClick={putAway}
        aria-label={ar ? "إخفاء" : "Hide"}
        title={ar ? "إخفاء" : "Hide"}
        className="grid size-8 shrink-0 place-items-center rounded-full text-ink-muted transition-colors hover:bg-accent-soft hover:text-ink"
      >
        <X size={16} />
      </button>
    </div>
  );
}
