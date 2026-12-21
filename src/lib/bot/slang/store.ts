import { FieldValue } from "firebase-admin/firestore";
import { adminDb } from "@/lib/firebaseAdmin";
import { adminClinicDoc } from "@/lib/adminClinicDb";
import { sanitizeSlang } from "./sanitize";
import { SLANG_SEED } from "./seed";
import { slangKey, type SlangEntry } from "./types";

/** The shared glossary (seed + what two or more clinics' patients used), and one clinic's own. */
const sharedRef = () => adminDb().collection("system_config").doc("bot_slang");
const localRef = (clinicId: string) => adminClinicDoc(clinicId, "bot_slang", "current");

/** Two different clinics' patients used a word before it joins every clinic's glossary. */
export const SHARED_AFTER_CLINICS = 2;

const clean = (raw: unknown): SlangEntry[] => (Array.isArray(raw) ? raw.map(sanitizeSlang).filter((e): e is SlangEntry => e !== null) : []);
const strings = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((s): s is string => typeof s === "string" && s.trim() !== "") : []);

export async function loadSlang(clinicId: string): Promise<{ shared: SlangEntry[]; local: SlangEntry[]; removed: string[] }> {
  const [shared, local] = await Promise.all([sharedRef().get(), localRef(clinicId).get()]);
  return {
    shared: [...SLANG_SEED, ...clean(shared.data()?.entries)],
    local: clean(local.data()?.entries),
    removed: strings(local.data()?.removed),
  };
}

/** Adds this clinic's words (the owner approved them); a word already there gets the new meaning. */
export async function addLocalSlang(clinicId: string, entries: unknown[], nowMs = Date.now()): Promise<SlangEntry[]> {
  const fresh = clean(entries).map((e) => ({ ...e, firstSeenMs: e.firstSeenMs ?? nowMs }));
  if (!fresh.length) return [];
  const ref = localRef(clinicId);
  await adminDb().runTransaction(async (tx) => {
    const d = (await tx.get(ref)).data() || {};
    const byKey = new Map(clean(d.entries).map((e) => [slangKey(e.phrase), e]));
    for (const e of fresh) byKey.set(slangKey(e.phrase), { ...byKey.get(slangKey(e.phrase)), ...e });
    const back = new Set(fresh.map((e) => slangKey(e.phrase)));
    tx.set(ref, { entries: [...byKey.values()], removed: strings(d.removed).filter((p) => !back.has(slangKey(p))), updatedAtMs: nowMs }, { merge: true });
  });
  return fresh;
}

/** The owner took a word out: gone from this clinic's own list, and hidden if it is a shared one. */
export async function removeSlang(clinicId: string, phrase: string): Promise<void> {
  const key = slangKey(phrase);
  if (!key) return;
  const ref = localRef(clinicId);
  await adminDb().runTransaction(async (tx) => {
    const d = (await tx.get(ref)).data() || {};
    const removed = strings(d.removed);
    tx.set(
      ref,
      {
        entries: clean(d.entries).filter((e) => slangKey(e.phrase) !== key),
        removed: removed.some((p) => slangKey(p) === key) ? removed : [...removed, phrase.trim()],
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true }
    );
  });
}

/**
 * Counts which clinics' patients used each word; at SHARED_AFTER_CLINICS distinct clinics it joins
 * the shared glossary. Candidates hold clinic ids only, never patient text.
 */
export async function promoteShared(entries: Array<{ phrase: string; meaning: string; clinicId: string }>, nowMs = Date.now()): Promise<string[]> {
  const promoted: string[] = [];
  const seedKeys = new Set(SLANG_SEED.map((e) => slangKey(e.phrase)));
  await adminDb().runTransaction(async (tx) => {
    const ref = sharedRef();
    const d = (await tx.get(ref)).data() || {};
    const shared = clean(d.entries);
    const sharedKeys = new Set(shared.map((e) => slangKey(e.phrase)));
    const candidates: Record<string, { phrase: string; meaning: string; clinicIds: string[] }> = { ...(d.candidates || {}) };
    for (const raw of entries) {
      const e = sanitizeSlang(raw);
      const key = e ? slangKey(e.phrase) : "";
      if (!e || !key || !raw.clinicId || seedKeys.has(key) || sharedKeys.has(key)) continue;
      const c = candidates[key] || { phrase: e.phrase, meaning: e.meaning, clinicIds: [] };
      if (!c.clinicIds.includes(raw.clinicId)) c.clinicIds = [...c.clinicIds, raw.clinicId];
      if (c.clinicIds.length >= SHARED_AFTER_CLINICS) {
        shared.push({ phrase: c.phrase, meaning: c.meaning, clinics: c.clinicIds.length, firstSeenMs: nowMs });
        sharedKeys.add(key);
        delete candidates[key];
        promoted.push(c.phrase);
      } else candidates[key] = c;
    }
    tx.set(ref, { entries: shared, candidates, updatedAtMs: nowMs }, { merge: false });
  });
  return promoted;
}
