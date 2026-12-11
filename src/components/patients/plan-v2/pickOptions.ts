/**
 * The treatment list's rows, shared by the sheet's treatment cell (LinePicker) and the phone's
 * full-screen Add screen (AddPicker), so both read exactly the same: the price on the line's list,
 * the visits, and the wait after.
 */

import { resolveListPrice } from "@/lib/discountMath";
import { lineDefaults } from "@/lib/plansV2";
import type { PickOption } from "./LinePicker";
import type { BuilderCtx, ServiceLike } from "./builderState";

const fmt = (n: number) => (Number(n) || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });

/** "1 week", "2 months"… (Arabic: أسبوع، شهرين…). */
export function waitWord(d: number, ar: boolean): string {
  return d === 0
    ? ar ? "مفيش" : "None"
    : d === 7 ? (ar ? "أسبوع" : "1 week")
    : d === 14 ? (ar ? "أسبوعين" : "2 weeks")
    : d === 30 ? (ar ? "شهر" : "1 month")
    : d === 60 ? (ar ? "شهرين" : "2 months")
    : d === 90 ? (ar ? "3 شهور" : "3 months")
    : d === 180 ? (ar ? "6 شهور" : "6 months")
    : ar ? `${d} يوم` : `${d} days`;
}

/** One row per treatment: its name, then "price · visits · then wait". `payerId` picks the price list. */
export function treatmentOptions(services: readonly ServiceLike[], ctx: BuilderCtx, payerId: string, currencyLabel: string, selectedId = ""): PickOption[] {
  const ar = ctx.lang === "ar";
  return services.map((s) => {
    const d = lineDefaults(s);
    return {
      key: String(s.id),
      label: (ar && s.nameAr) || s.name,
      sub: `${fmt(resolveListPrice(s, ctx.listForPayer(payerId)))} ${currencyLabel} · ${
        d.visits > 1 ? (ar ? `${d.visits} زيارات` : `${d.visits} visits`) : ar ? "زيارة" : "1 visit"
      }${d.waitDays ? (ar ? ` · استنى ${waitWord(d.waitDays, ar)}` : ` · then wait ${waitWord(d.waitDays, ar)}`) : ""}`,
      on: String(s.id) === selectedId,
      find: `${s.name} ${s.nameAr || ""}`,
    };
  });
}
