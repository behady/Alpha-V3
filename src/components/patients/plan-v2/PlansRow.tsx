"use client";

/**
 * PLANS: one card per plan the patient has (name, date, "x of y done", Draft / Active / Finished)
 * and "New plan". Several can be Active at once — the owner wants free plans, any size.
 */

import { Plus } from "lucide-react";
import type { Lang, PlanStatusV2 } from "@/lib/plansV2";

export type PlanCard = {
  id: string;
  name: string;
  sub: string;
  status: PlanStatusV2;
  unsaved?: boolean;
};

export function statusWord(st: PlanStatusV2, lang: Lang): string {
  const ar = lang === "ar";
  return st === "active" ? (ar ? "شغالة" : "Active") : st === "finished" ? (ar ? "خلصت" : "Finished") : ar ? "مسودة" : "Draft";
}

export function statusChipClass(st: PlanStatusV2): string {
  return st === "active" ? "bg-info-tint text-info" : st === "finished" ? "bg-ok-tint text-ok" : "bg-surface-muted text-ink-muted";
}

export default function PlansRow({
  cards,
  openId,
  onOpen,
  onNew,
  lang,
}: {
  cards: PlanCard[];
  openId: string | null;
  onOpen: (id: string) => void;
  onNew: () => void;
  lang: Lang;
}) {
  const ar = lang === "ar";
  return (
    <div className="flex items-stretch gap-2.5 overflow-x-auto pb-1 no-scrollbar" data-tour="plan-v2-plans">
      <span className="self-center pe-1 text-[11px] font-bold uppercase tracking-widest text-ink-muted">{ar ? "الخطط" : "Plans"}</span>
      {cards.map((c) => {
        const on = c.id === openId;
        return (
          <button
            key={c.id}
            type="button"
            onClick={() => onOpen(c.id)}
            aria-pressed={on}
            className={`flex min-w-[190px] max-w-[260px] shrink-0 flex-col items-start gap-1 rounded-2xl border px-3.5 py-2.5 text-start transition-all ${
              on ? "border-ink-slab bg-surface shadow-sm" : "border-line bg-surface-subtle hover:border-line-strong"
            }`}
          >
            <span className="flex w-full items-center gap-2">
              <span className="min-w-0 flex-1 truncate text-[14px] font-bold text-ink">{c.name}</span>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold ${statusChipClass(c.status)}`}>{statusWord(c.status, lang)}</span>
            </span>
            <span className="w-full truncate text-[12px] font-medium text-ink-muted">
              {c.sub}
              {c.unsaved ? (ar ? " · مش محفوظة" : " · not saved") : ""}
            </span>
          </button>
        );
      })}
      <button
        type="button"
        onClick={onNew}
        className="flex shrink-0 items-center gap-1.5 rounded-2xl border border-dashed border-line-strong px-4 text-[13px] font-bold text-ink-body transition-colors hover:bg-surface-subtle"
      >
        <Plus size={15} aria-hidden /> {ar ? "خطة جديدة" : "New plan"}
      </button>
    </div>
  );
}
