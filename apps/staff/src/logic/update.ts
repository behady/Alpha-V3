/**
 * "A new version is ready": the apps come from our own website, not from a store, so nothing
 * updates them. The website's /apps.json says which build is the newest of each app; this decides
 * whether the build in the hand is behind it. No React and no network here.
 */
import type { AppKind } from "./access";
import type { Lang } from "./format";

export const APPS_URL = "https://home.alphadental.app/apps.json";
/** Ask again when the app comes back to the front, but not more often than this. */
export const ASK_EVERY_MS = 6 * 60 * 60 * 1000;
/** "Later" keeps the bar away for a day, or until an even newer build is out. */
export const LATER_MS = 24 * 60 * 60 * 1000;

export type Later = { code: number; until: number };

const whole = (v: unknown): number => {
  const n = typeof v === "number" ? v : typeof v === "string" && /^\d+$/.test(v.trim()) ? Number(v) : 0;
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
};

/**
 * The newer build's number, or 0 when there is nothing to say: this build is the newest, the file is
 * broken, or this build does not know its own number.
 */
export function newerBuild(file: unknown, app: AppKind, mine: unknown): number {
  const entry = file && typeof file === "object" ? (file as Record<string, unknown>)[app] : null;
  const latest = entry && typeof entry === "object" ? whole((entry as Record<string, unknown>).code) : 0;
  const own = whole(mine);
  return own && latest > own ? latest : 0;
}

/** Whether "Later" still holds for this build. */
export function putOff(later: unknown, code: number, now: number): boolean {
  if (!later || typeof later !== "object") return false;
  const l = later as Partial<Later>;
  return l.code === code && typeof l.until === "number" && now < l.until && l.until - now <= LATER_MS;
}

/** The website's download page, in the reader's language. */
export function downloadPage(app: AppKind, lang: Lang): string {
  return `https://home.alphadental.app${lang === "ar" ? "" : "/en"}/download#${app}`;
}
