// The "Ortho pay" form on the Team page (Settings tab): what the owner types, turned into the
// `staff.orthoPay` value the ortho payment route reads with readOrthoPay (./share.ts).
//
// The form refuses anything readOrthoPay would not read back as the same setting (empty, negative,
// over 100%, not a number), so a mistyped box is shown as an error and never saved.
import type { OrthoPay } from "./share";

/** The form's boxes, as typed. `mode` is the Percent | Fixed amount choice. */
export type OrthoPayFormState = {
  mode: "percent" | "fixed";
  pct: string;
  fromDown: string;
  perInstalment: string;
};

/** A typed amount: a finite number >= 0, or null when the box is empty or not a number. */
function amount(text: string): number | null {
  const t = String(text ?? "").trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** What to save as `staff.orthoPay`, or null when the form is not filled in correctly. */
export function toOrthoPay(f: OrthoPayFormState): OrthoPay | null {
  if (f.mode === "percent") {
    const pct = amount(f.pct);
    return pct !== null && pct <= 100 ? { mode: "percent", pct } : null;
  }
  if (f.mode === "fixed") {
    const fromDown = amount(f.fromDown);
    const perInstalment = amount(f.perInstalment);
    return fromDown !== null && perInstalment !== null ? { mode: "fixed", fromDown, perInstalment } : null;
  }
  return null;
}

/** The form opened on the saved setting (nothing saved: an empty percent form). */
export function orthoPayFormFrom(pay: OrthoPay | null): OrthoPayFormState {
  if (pay?.mode === "fixed") {
    return { mode: "fixed", pct: "", fromDown: String(pay.fromDown), perInstalment: String(pay.perInstalment) };
  }
  return { mode: "percent", pct: pay ? String(pay.pct) : "", fromDown: "", perInstalment: "" };
}

const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** The saved setting in one line, shown when the form is closed. */
export function orthoPayLine(pay: OrthoPay | null, isAr: boolean): string {
  if (!pay) return isAr ? "مش متحدد" : "Not set";
  if (pay.mode === "percent") return isAr ? `${fmt(pay.pct)}% من كل دفعة` : `${fmt(pay.pct)}% of each payment`;
  return isAr
    ? `${fmt(pay.fromDown)} من المقدم · ${fmt(pay.perInstalment)} من كل قسط`
    : `${fmt(pay.fromDown)} from the down payment · ${fmt(pay.perInstalment)} from each instalment`;
}
