"use client";

import { useState } from "react";
import { ArrowLeftRight, Loader2 } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import type { BotRules } from "@/lib/bot/rules/types";
import { rulesCall } from "./rulesApi";

type Row = { question: string; oldReply: string; newReply: string; newKind?: "answer" | "handoff" | "none"; mark: "same" | "better" | "check" };

/** A flag from the draft in words an owner reads once and understands. */
function flagText(flag: string, isAr: boolean): string {
  if (flag === "offer_end_guessed") return isAr ? "العرض ملوش تاريخ نهاية، حطينا 30 يوم. غيّره لو محتاج." : "The offer had no last day; we set 30 days. Change it if needed.";
  if (flag === "offer_already_ended") return isAr ? "تاريخ العرض خلص. امسحه أو مدّ تاريخه." : "The offer's date has passed. Delete it or extend it.";
  if (flag.startsWith("handoff_not_carried:")) {
    const line = flag.slice("handoff_not_carried:".length);
    return isAr ? `السطر ده كان بيحوّل المريض للاستقبال، شلناه عشان البوت يرد أكتر: «${line}». رجّعه لو مهم.` : `This line sent patients to the desk; we left it out so the bot answers more: “${line}”. Add it back if it matters.`;
  }
  return flag;
}

const MARK = {
  same: { ar: "زي ما هو", en: "Same", cls: "bg-surface-muted text-ink-body" },
  better: { ar: "أحسن", en: "Better", cls: "bg-emerald-100 text-emerald-800" },
  check: { ar: "راجعه", en: "Check", cls: "bg-amber-100 text-amber-800" },
} as const;

/**
 * Moving one clinic to the Bot rules page, in three steps the owner can see: the draft built from
 * the old settings (with anything we changed said in plain words), the same patient questions
 * answered the old way and the new way, then the switch. Nothing changes for patients before the
 * last button.
 */
export default function SwitchWizard({ clinicId, onSwitched }: { clinicId: string; onSwitched: () => void }) {
  const { language } = useLanguage();
  const { showToast, confirm } = useUI();
  const isAr = language === "ar";
  const [step, setStep] = useState<"start" | "draft" | "replay">("start");
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<{ rules: BotRules; flags: string[] } | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const buildDraft = async () => {
    setBusy(true);
    try {
      const { body } = await rulesCall("/api/whatsapp/rules/switch", "POST", { clinicId, step: "draft" });
      if (!body.ok) return showToast(body.error || (isAr ? "حصلت مشكلة" : "Something went wrong"), "error");
      setDraft({ rules: body.rules as BotRules, flags: (body.flags as string[]) ?? [] });
      setStep("draft");
    } finally {
      setBusy(false);
    }
  };

  const runReplay = async () => {
    setBusy(true);
    setStep("replay");
    setRows([]);
    try {
      let offset: number | null = 0;
      while (offset !== null) {
        const res: { body: Record<string, unknown> } = await rulesCall("/api/whatsapp/rules/switch", "POST", { clinicId, step: "replay", offset });
        if (!res.body.ok) {
          showToast(String(res.body.error || (isAr ? "حصلت مشكلة" : "Something went wrong")), "error");
          break;
        }
        const chunk = (res.body.rows as Row[]) ?? [];
        setRows((r) => [...r, ...chunk]);
        const total = Number(res.body.total) || 0;
        offset = typeof res.body.next === "number" ? res.body.next : null;
        setProgress({ done: offset ?? total, total });
      }
    } finally {
      setBusy(false);
    }
  };

  const approve = async () => {
    const ok = await confirm(
      isAr ? "البوت هيرد بالقواعد دي من دلوقتي. تقدر ترجع للقديم خلال 30 يوم." : "The bot answers with these rules from now on. You can go back within 30 days.",
      { title: isAr ? "تشغّل صفحة القواعد الجديدة؟" : "Switch to the new rules page?" }
    );
    if (!ok) return;
    setBusy(true);
    try {
      const { body } = await rulesCall("/api/whatsapp/rules/switch", "POST", { clinicId, step: "approve" });
      if (!body.ok) return showToast(body.error || (isAr ? "حصلت مشكلة" : "Something went wrong"), "error");
      showToast(isAr ? "اشتغلت ✓" : "Switched ✓", "success");
      onSwitched();
    } finally {
      setBusy(false);
    }
  };

  const counts = rows.reduce((m, r) => ({ ...m, [r.mark]: (m[r.mark] ?? 0) + 1 }), {} as Record<string, number>);

  return (
    <section className="rounded-2xl border-2 border-ink-slab/20 bg-surface p-4 sm:p-5">
      <div className="mb-2 flex items-center gap-2">
        <ArrowLeftRight size={16} className="text-ink" />
        <h3 className="text-sm font-black text-ink">{isAr ? "انقل البوت لصفحة القواعد الجديدة" : "Move the bot to the new rules page"}</h3>
      </div>
      <p className="mb-3 text-xs font-bold leading-relaxed text-ink-muted">
        {isAr
          ? "صفحة واحدة فيها كل اللي البوت لازم يعمله. هنجمع إعداداتك القديمة فيها، ونوريك البوت هيرد إزاي قبل ما تشغّلها."
          : "One page with everything the bot must follow. We gather your old settings into it and show you how the bot would answer before you switch."}
      </p>

      {step === "start" && (
        <button type="button" disabled={busy} onClick={buildDraft} className="inline-flex items-center gap-2 rounded-xl bg-ink-slab px-4 py-2 text-xs font-black text-white disabled:opacity-40">
          {busy && <Loader2 size={14} className="animate-spin" />}
          {isAr ? "ابدأ" : "Start"}
        </button>
      )}

      {draft && step !== "start" && (
        <div className="space-y-3">
          <div className="grid gap-2 text-xs sm:grid-cols-4">
            {[
              [isAr ? "عروض" : "Offers", draft.rules.offers.length],
              [isAr ? "اعمل دايمًا" : "Always do", draft.rules.alwaysDo.length],
              [isAr ? "متقولش أبدًا" : "Never say", draft.rules.neverSay.length],
              [isAr ? "ابعت للفريق" : "Send to team", draft.rules.handoffWhen.length],
            ].map(([label, n]) => (
              <div key={String(label)} className="rounded-xl bg-surface-subtle px-3 py-2 font-bold text-ink-body">
                {label}: <span className="font-black text-ink">{n}</span>
              </div>
            ))}
          </div>
          {draft.flags.length > 0 && (
            <ul className="space-y-1.5">
              {draft.flags.map((f) => (
                <li key={f} className="rounded-lg bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-900" dir="auto">
                  {flagText(f, isAr)}
                </li>
              ))}
            </ul>
          )}
          {step === "draft" && (
            <button type="button" disabled={busy} onClick={runReplay} className="rounded-xl bg-ink-slab px-4 py-2 text-xs font-black text-white disabled:opacity-40">
              {isAr ? "جرّب على أسئلة مرضى حقيقية" : "Try it on real patient questions"}
            </button>
          )}
        </div>
      )}

      {step === "replay" && (
        <div className="mt-3 space-y-3">
          <p className="flex items-center gap-2 text-xs font-bold text-ink-muted">
            {busy && <Loader2 size={13} className="animate-spin" />}
            {progress ? `${progress.done}/${progress.total}` : isAr ? "بيجهز..." : "Preparing..."}
            {rows.length > 0 && (
              <span>
                · {isAr ? "أحسن" : "Better"} {counts.better ?? 0} · {isAr ? "زي ما هو" : "Same"} {counts.same ?? 0} · {isAr ? "راجعه" : "Check"} {counts.check ?? 0}
              </span>
            )}
          </p>
          <div className="overflow-x-auto rounded-xl border border-line">
            <table className="w-full text-xs">
              <thead className="bg-surface-subtle text-ink-muted">
                <tr>
                  <th className="p-2 text-start font-black">{isAr ? "المريض سأل" : "Patient asked"}</th>
                  <th className="p-2 text-start font-black">{isAr ? "البوت رد زمان" : "Old answer"}</th>
                  <th className="p-2 text-start font-black">{isAr ? "هيرد دلوقتي" : "New answer"}</th>
                  <th className="p-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className="border-t border-line align-top">
                    <td className="p-2 text-ink" dir="auto">{r.question}</td>
                    <td className="p-2 text-ink-muted" dir="auto">{r.oldReply}</td>
                    <td className="p-2 text-ink" dir="auto">{r.newReply || (r.newKind === "handoff" ? (isAr ? "(اتحوّل للفريق)" : "(sent to the team)") : isAr ? "(مردش — البوت مش شغال على الرقم)" : "(no answer — the bot is not running on this number)")}</td>
                    <td className="p-2">
                      <span className={`whitespace-nowrap rounded-full px-2 py-0.5 font-black ${MARK[r.mark].cls}`}>{isAr ? MARK[r.mark].ar : MARK[r.mark].en}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!busy && (
            <button type="button" onClick={approve} className="rounded-xl bg-ink-slab px-4 py-2 text-xs font-black text-white">
              {isAr ? "موافق، شغّلها" : "Approve and switch"}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
