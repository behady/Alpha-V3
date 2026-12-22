import { cleanLabels, type AdLabels } from "./labels";
import { cleanSettings, type AdsSettings } from "./settings";

/** Reading the ads API's request bodies. Pure. */

type Fail = { ok: false; error: string };

const clinicOf = (b: Record<string, unknown>) => (typeof b.clinicId === "string" ? b.clinicId.trim() : "");

/** A Meta ad id (digits) or a `name:<name>` key; never a slash, which would break the document id. */
const AD_ID = /^(\d{1,40}|name:[^/]{1,120})$/;

export function readLabelsBody(raw: unknown): { ok: true; clinicId: string; adId: string; labels: AdLabels } | Fail {
  const b = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const clinicId = clinicOf(b);
  const adId = typeof b.adId === "string" ? b.adId.trim() : "";
  if (!clinicId || !AD_ID.test(adId)) return { ok: false, error: "clinicId and a valid adId are required" };
  return { ok: true, clinicId, adId, labels: cleanLabels(b.labels) };
}

export function readSettingsBody(raw: unknown): { ok: true; clinicId: string; settings: AdsSettings } | Fail {
  const b = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const clinicId = clinicOf(b);
  if (!clinicId || !b.settings || typeof b.settings !== "object") return { ok: false, error: "clinicId and settings are required" };
  return { ok: true, clinicId, settings: cleanSettings(b.settings) };
}
