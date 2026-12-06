import * as baileys from "@whiskeysockets/baileys";

/**
 * Which WhatsApp Web version we tell WhatsApp we are.
 *
 * 2026-12-05 ~21:45 UTC every QR line started failing with "405 Connection Failure":
 * Baileys moved its repo into a monorepo, so `fetchLatestBaileysVersion()` 404s and quietly
 * returns the version baked into the package, which WhatsApp now refuses
 * (WhiskeySockets/Baileys#2987). So ask WhatsApp Web itself first, then the new JSON file,
 * and only then the old lookup. The answer is cached so a reconnect loop doesn't refetch it
 * every time.
 */
const NEW_VERSION_JSON =
  "https://raw.githubusercontent.com/WhiskeySockets/Baileys/master/packages/baileys/src/Defaults/baileys-version.json";
const CACHE_MS = 30 * 60 * 1000;

let cached = null; // { version, source, at }

function isVersion(v) {
  return Array.isArray(v) && v.length === 3 && v.every((n) => Number.isInteger(n) && n >= 0);
}

async function fromWaWeb() {
  if (typeof baileys.fetchLatestWaWebVersion !== "function") return null;
  const r = await baileys.fetchLatestWaWebVersion({});
  return r?.isLatest !== false && isVersion(r?.version) ? r.version : null;
}

async function fromJson() {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(NEW_VERSION_JSON, { signal: ctrl.signal });
    if (!res.ok) return null;
    const body = await res.json();
    return isVersion(body?.version) ? body.version : null;
  } finally {
    clearTimeout(t);
  }
}

async function fromBaileys() {
  const r = await baileys.fetchLatestBaileysVersion();
  return r?.isLatest && isVersion(r?.version) ? r.version : null;
}

/** Returns `{ version, source }`; `version` is undefined only when every lookup failed. */
export async function resolveWaVersion(log) {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached;
  for (const [source, fn] of [["wa-web", fromWaWeb], ["baileys-json", fromJson], ["baileys", fromBaileys]]) {
    try {
      const version = await fn();
      if (version) {
        if (!cached || cached.version.join(".") !== version.join(".")) {
          log?.info({ version: version.join("."), source }, "whatsapp web version");
        }
        cached = { version, source, at: Date.now() };
        return cached;
      }
    } catch (e) {
      log?.warn({ source, err: e?.message }, "whatsapp version lookup failed");
    }
  }
  // Every lookup failed: keep the last good answer rather than fall back to the stale bundled one.
  if (cached) return cached;
  log?.warn("no whatsapp version found; using the one bundled with baileys");
  return { version: undefined, source: "bundled" };
}
