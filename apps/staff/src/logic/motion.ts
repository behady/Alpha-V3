/**
 * Moving drawings — design/prototype/AnimSettings.dc.html ("Me · Chart animations").
 *
 * Ongoing work moves gently on the chart, the Today scenes move, the patient file has small
 * movements of its own. The person can switch all of it off, follow the phone's "reduce motion",
 * or switch single drawings off. Saved on the person's own profile as one list
 * (`users/{uid}.animationsOff`): "*" = everything still, "!phone" = do not follow the phone, and
 * the ids switched off. Nothing saved means everything moves and the phone is followed.
 *
 * Pure: no React, no Firebase.
 */
import type { Lang } from "./format";
import type { Layer, ToothKind } from "./toothArt";

export type MotionPrefs = { master: boolean; phone: boolean; off: string[] };
type Item = { id: string; en: string; ar: string };
type Group = { id: "teeth" | "file"; en: string; ar: string; items: Item[] };

/** Only what the phone really draws moving: the chart's six moving treatments, then the patient file. */
const GROUPS: Group[] = [
  {
    id: "teeth",
    en: "Single teeth",
    ar: "الأسنان",
    items: [
      { id: "tooth:rct", en: "Root canal", ar: "حشو عصب" },
      { id: "tooth:fill", en: "Filling", ar: "حشو" },
      { id: "tooth:temp", en: "Temporary filling", ar: "حشو مؤقت" },
      { id: "tooth:crown", en: "Crown", ar: "طربوش" },
      { id: "tooth:veneer", en: "Veneer", ar: "فينير" },
      { id: "tooth:implant", en: "Implant", ar: "امبلانت" },
    ],
  },
  {
    id: "file",
    en: "Patient file",
    ar: "ملف المريض",
    items: [
      { id: "file:alert", en: "Medical alert pulse", ar: "نبض التنبيه الطبي" },
      { id: "file:visits", en: "Visits slide in", ar: "الزيارات بتنزل واحدة واحدة" },
      { id: "file:chart", en: "Chart fills in", ar: "الشارت بيترسم" },
      { id: "file:xray", en: "X-ray scanner light", ar: "ضوء الأشعة" },
      { id: "file:ring", en: "Plan progress ring", ar: "دايرة تقدّم الخطة" },
      { id: "file:wave", en: "New patient wave", ar: "تحية المريض الجديد" },
      { id: "file:cake", en: "Birthday cake", ar: "تورتة عيد الميلاد" },
      { id: "file:saved", en: "Saved tooth glow", ar: "لمعة السنة بعد الحفظ" },
    ],
  },
];
const ALL = GROUPS.flatMap((g) => g.items);
const KNOWN = new Set(ALL.map((i) => i.id));

export function motionItems(): Item[] {
  return ALL;
}

export function readMotion(raw: unknown): MotionPrefs {
  const list = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  return { master: !list.includes("*"), phone: !list.includes("!phone"), off: ALL.map((i) => i.id).filter((id) => list.includes(id)) };
}

export function writeMotion(p: MotionPrefs): string[] {
  return [...(p.master ? [] : ["*"]), ...(p.phone ? [] : ["!phone"]), ...ALL.map((i) => i.id).filter((id) => p.off.includes(id))];
}

/** Does this drawing move? `id` "" is a drawing with no switch of its own (a Today scene, a page sliding in). */
export function moves(p: MotionPrefs, id: string, phoneReduces: boolean): boolean {
  if (!p.master) return false;
  if (p.phone && phoneReduces) return false;
  return !id || !p.off.includes(id);
}

const TOOTH: Partial<Record<ToothKind, string>> = { rct: "tooth:rct", fill: "tooth:fill", temp: "tooth:temp", crown: "tooth:crown", veneer: "tooth:veneer", implant: "tooth:implant" };
/** The switch a kind of tooth work answers to; "" for work that never moves. */
export function toothMotion(kind: ToothKind | null | undefined): string {
  return (kind && TOOTH[kind]) || "";
}

export function toggleItem(p: MotionPrefs, id: string): MotionPrefs {
  if (!KNOWN.has(id)) return p;
  return { ...p, off: p.off.includes(id) ? p.off.filter((x) => x !== id) : [...p.off, id] };
}

/** "All on" / "All off" for one group. */
export function setGroup(p: MotionPrefs, groupId: string, on: boolean): MotionPrefs {
  const ids = (GROUPS.find((g) => g.id === groupId)?.items ?? []).map((i) => i.id);
  const rest = p.off.filter((x) => !ids.includes(x));
  return { ...p, off: on ? rest : [...rest, ...ids] };
}

export type MotionRow = { id: string; name: string; on: boolean; state: string };
export type MotionView = {
  countLine: string;
  groups: Array<{ id: string; title: string; locked: boolean; rows: MotionRow[] }>;
  preview: { moving: boolean; title: string; text: string };
};

/** The settings page. `last` is the drawing switched most recently: the preview shows that one. */
export function motionView(p: MotionPrefs, lang: Lang, last: string): MotionView {
  const ar = lang === "ar";
  const on = (id: string) => p.master && !p.off.includes(id);
  const count = ALL.filter((i) => on(i.id)).length;
  const shown = ALL.find((i) => i.id === last) ?? ALL[0];
  const moving = on(shown.id);
  const name = ar ? shown.ar : shown.en;
  return {
    countLine: !p.master ? (ar ? "كله ثابت" : "All still") : ar ? `${count} من ${ALL.length} بتتحرك` : `${count} of ${ALL.length} moving`,
    groups: GROUPS.map((g) => ({
      id: g.id,
      title: ar ? g.ar : g.en,
      locked: !p.master,
      rows: g.items.map((i) => ({ id: i.id, name: ar ? i.ar : i.en, on: on(i.id), state: on(i.id) ? (ar ? "بتتحرك" : "Moving") : ar ? "ثابتة" : "Still" })),
    })),
    preview: {
      moving,
      title: `${name}: ${moving ? (ar ? "بتتحرك" : "moving") : ar ? "ثابتة" : "still"}`,
      text: moving
        ? ar
          ? "الشغل اللي لسه ماخلصش بيتحرك بهدوء على الشارت، زي حشو العصب ده."
          : "Ongoing work moves gently on the chart, like this root canal."
        : ar
          ? "الشغل اللي لسه ماخلصش بيفضل ثابت ومعاه نقطة صفرا صغيرة، عشان تفضل شايف إنه شغال."
          : "Ongoing work stands still with a small yellow dot, so you still see it is in progress.",
    },
  };
}

export type LayerMove = { prop: "opacity" | "dash"; values: number[]; ms: number };
/** A tooth layer's movement as numbers: which property, the values it passes through, one round in ms. */
export function layerMove(layer: Pick<Layer, "a" | "an" | "av" | "dur">): LayerMove | null {
  if (!layer.a || layer.a === "none") return null;
  const values = layer.av.split(";").map(Number);
  const seconds = Number(String(layer.dur).replace(/s$/, ""));
  if (values.length < 2 || values.some((v) => !Number.isFinite(v)) || !(seconds > 0)) return null;
  return { prop: layer.an === "stroke-dashoffset" ? "dash" : "opacity", values, ms: Math.round(seconds * 1000) };
}
