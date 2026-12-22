"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Loader2, Pencil, X } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import type { CardKind, CardProof } from "@/lib/bot/learn/cards";
import { rulesCall } from "./rulesApi";

type OpenCard = { id: string; kind: CardKind; box: string; text: string; answers?: string[]; proof: CardProof[]; clashesWith?: string };
type Full = { id: string; box: string; lines: string[]; text?: string; answer?: string };

const BOX_NAMES: Record<string, { ar: string; en: string }> = {
  alwaysDo: { ar: "اعمل دايمًا", en: "Always do" },
  neverSay: { ar: "متقولش أبدًا", en: "Never say" },
  handoffWhen: { ar: "ابعت للفريق لما", en: "Send to the team when" },
};
const boxName = (box: string, isAr: boolean) =>
  box.startsWith("facts.") ? (isAr ? "معلومات العيادة" : "Clinic facts") : (BOX_NAMES[box]?.[isAr ? "ar" : "en"] ?? box);

/**
 * What the weekly learner suggests, one card each: the line, where it would go, and the chat
 * lines that prove it. Nothing reaches the bot until the owner presses Approve. A question card
 * offers the answers the learner thought likely; the owner picks one or writes their own.
 */
export default function SuggestionCards({ clinicId, canEdit, onApproved, onCount }: { clinicId: string; canEdit: boolean; onApproved: () => void; onCount?: (n: number) => void }) {
  const { language } = useLanguage();
  const { showToast } = useUI();
  const isAr = language === "ar";
  const [cards, setCards] = useState<OpenCard[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<Record<string, string>>({});
  const [full, setFull] = useState<Full | null>(null);

  const load = useCallback(async () => {
    const { body } = await rulesCall(`/api/whatsapp/rules/suggestions?clinicId=${encodeURIComponent(clinicId)}`, "GET");
    const list = Array.isArray(body.cards) ? (body.cards as OpenCard[]) : [];
    setCards(list);
    onCount?.(list.length);
  }, [clinicId, onCount]);

  useEffect(() => {
    void load();
  }, [load]);

  const decide = async (card: OpenCard, decision: "approve" | "reject", extra: { text?: string; answer?: string; replaceLine?: string } = {}) => {
    setBusy(card.id);
    try {
      const { status, body } = await rulesCall("/api/whatsapp/rules/suggestions", "POST", { clinicId, id: card.id, decision, ...extra });
      if (status === 409 && body.full) {
        setFull({ id: card.id, box: String(body.box), lines: (body.lines as string[]) ?? [], text: extra.text, answer: extra.answer });
        return;
      }
      if (!body.ok) {
        showToast(body.error || (isAr ? "محصلش حفظ" : "Not saved"), "error");
        return;
      }
      setFull(null);
      if (decision === "approve") {
        showToast(isAr ? "اتضاف للقواعد ✓" : "Added to the rules ✓", "success");
        onApproved();
      }
      await load();
    } finally {
      setBusy(null);
    }
  };

  if (cards === null) return null;
  if (cards.length === 0) {
    return (
      <p className="rounded-2xl border border-dashed border-line bg-surface p-4 text-center text-xs font-bold text-ink-muted">
        {isAr ? "مفيش اقتراحات جديدة. البوت بيراجع المحادثات كل أسبوع." : "No new suggestions. The bot reviews the chats every week."}
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {cards.map((card) => {
        const isQuestion = card.kind === "question";
        const edited = editing[card.id];
        const working = busy === card.id;
        return (
          <article key={card.id} className="rounded-2xl border border-line bg-surface p-4 shadow-sm">
            <p className="mb-1 text-[11px] font-black uppercase tracking-wide text-ink-muted">
              {isQuestion ? (isAr ? "سؤال ليك" : "A question for you") : `${isAr ? "يتضاف في" : "Goes into"}: ${boxName(card.box, isAr)}`}
            </p>
            {edited !== undefined ? (
              <textarea value={edited} onChange={(e) => setEditing((m) => ({ ...m, [card.id]: e.target.value }))} rows={2} dir="auto" className="w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink" />
            ) : (
              <p className="text-sm font-bold leading-relaxed text-ink" dir="auto">
                {card.text}
              </p>
            )}
            {card.clashesWith && (
              <p className="mt-2 rounded-lg bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800" dir="auto">
                {isAr ? "ده بيعارض سطر عندك: " : "This clashes with your line: "}«{card.clashesWith}»
              </p>
            )}
            {card.proof.length > 0 && (
              <ul className="mt-2 space-y-1">
                {card.proof.slice(0, 3).map((p, i) => (
                  <li key={i} className="border-s-2 border-line ps-2 text-xs text-ink-muted" dir="auto">
                    <span className="font-black">{p.by === "staff" ? (isAr ? "الفريق: " : "Team: ") : isAr ? "المريض: " : "Patient: "}</span>
                    {p.quote}
                  </li>
                ))}
              </ul>
            )}
            {canEdit && (
              <div className="mt-3 flex flex-wrap gap-2">
                {isQuestion ? (
                  <>
                    {(card.answers ?? []).map((a) => (
                      <button key={a} type="button" disabled={working} onClick={() => decide(card, "approve", { answer: a })} className="rounded-xl bg-ink-slab px-3 py-2 text-xs font-black text-white disabled:opacity-40" dir="auto">
                        {a}
                      </button>
                    ))}
                    {edited !== undefined ? (
                      <button type="button" disabled={working || !edited.trim()} onClick={() => decide(card, "approve", { answer: edited })} className="rounded-xl bg-ink-slab px-3 py-2 text-xs font-black text-white disabled:opacity-40">
                        {isAr ? "احفظ إجابتي" : "Save my answer"}
                      </button>
                    ) : (
                      <button type="button" onClick={() => setEditing((m) => ({ ...m, [card.id]: "" }))} className="rounded-xl border border-line px-3 py-2 text-xs font-black text-ink-body">
                        {isAr ? "إجابة تانية" : "Another answer"}
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={working || (edited !== undefined && !edited.trim())}
                      onClick={() => decide(card, "approve", edited !== undefined ? { text: edited } : {})}
                      className="inline-flex items-center gap-1 rounded-xl bg-ink-slab px-3 py-2 text-xs font-black text-white disabled:opacity-40"
                    >
                      {working ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                      {isAr ? "موافق" : "Approve"}
                    </button>
                    {edited === undefined && (
                      <button type="button" onClick={() => setEditing((m) => ({ ...m, [card.id]: card.text }))} className="inline-flex items-center gap-1 rounded-xl border border-line px-3 py-2 text-xs font-black text-ink-body">
                        <Pencil size={13} />
                        {isAr ? "عدّل" : "Edit"}
                      </button>
                    )}
                  </>
                )}
                <button type="button" disabled={working} onClick={() => decide(card, "reject")} className="inline-flex items-center gap-1 rounded-xl border border-line px-3 py-2 text-xs font-black text-ink-muted">
                  <X size={13} />
                  {isAr ? "لأ" : "Reject"}
                </button>
              </div>
            )}
            {full?.id === card.id && (
              <div className="mt-3 rounded-xl bg-surface-subtle p-3">
                <p className="mb-2 text-xs font-black text-ink">
                  {isAr ? `صندوق «${boxName(full.box, true)}» مليان. اختار سطر يتشال بدله:` : `The “${boxName(full.box, false)}” box is full. Pick a line to replace:`}
                </p>
                <div className="flex flex-col gap-1.5">
                  {full.lines.map((line) => (
                    <button key={line} type="button" disabled={working} onClick={() => decide(card, "approve", { text: full.text, answer: full.answer, replaceLine: line })} className="rounded-lg border border-line bg-surface px-3 py-1.5 text-start text-xs text-ink hover:border-ink" dir="auto">
                      {line}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
