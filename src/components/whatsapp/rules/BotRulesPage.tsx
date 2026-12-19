"use client";

import { useCallback, useEffect, useState } from "react";
import { History, Loader2 } from "lucide-react";
import { useClinic } from "@/context/ClinicContext";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import { cairoTodayKey } from "@/lib/bot/rules/activeOffers";
import { RULE_LIMITS, type BotRules, type RulesPrices, type RulesTone } from "@/lib/bot/rules/types";
import OffersBox from "./OffersBox";
import RuleBox from "./RuleBox";
import SlangList from "./SlangList";
import SuggestionCards from "./SuggestionCards";
import { rulesCall } from "./rulesApi";

type Version = { n: number; atMs: number; by: string };
type Status = { live: boolean; switchedAtMs: number | null; rules: BotRules; versions: Version[] };

const UNDO_MS = 30 * 86_400_000;

async function fetchStatus(clinicId: string): Promise<Status | null> {
  const { body } = await rulesCall(`/api/whatsapp/rules?clinicId=${encodeURIComponent(clinicId)}`, "GET");
  if (!body.ok) return null;
  return {
    live: body.live === true,
    switchedAtMs: typeof body.switchedAtMs === "number" ? body.switchedAtMs : null,
    rules: body.rules as BotRules,
    versions: (body.versions as Version[]) ?? [],
  };
}

/** Is this clinic on the Bot rules page? Read from the server, which is where the switch is decided. */
export function useBotRulesStatus(clinicId: string | null | undefined) {
  const [status, setStatus] = useState<Status | null>(null);
  useEffect(() => {
    if (!clinicId) return;
    let alive = true;
    fetchStatus(clinicId).then((s) => {
      if (alive) setStatus(s);
    });
    return () => {
      alive = false;
    };
  }, [clinicId]);
  const reload = useCallback(async () => {
    if (clinicId) setStatus(await fetchStatus(clinicId));
  }, [clinicId]);
  return { status, reload };
}

const choice = (active: boolean) =>
  `rounded-xl border px-3 py-2 text-xs font-black ${active ? "border-ink-slab bg-ink-slab text-white" : "border-line bg-surface text-ink-body hover:border-ink"}`;

/**
 * The Bot rules page: everything both WhatsApp brains must follow, in one place. The clinic facts
 * and the ready replies keep their own steps above; this is the rest — offers with a last day,
 * always do, never say, when to send the chat to the team, tone and prices — plus the learner's
 * suggestions and the patient words it has picked up.
 */
export default function BotRulesPage({ status, reload }: { status: Status; reload: () => Promise<void> }) {
  const { clinicId, isAdmin } = useClinic();
  const { language } = useLanguage();
  const { showToast, confirm } = useUI();
  const isAr = language === "ar";
  const canEdit = isAdmin === true;
  const [rules, setRules] = useState<BotRules>(status.rules);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [clashes, setClashes] = useState<string[]>([]);
  const today = cairoTodayKey();

  useEffect(() => {
    if (!dirty) setRules(status.rules);
  }, [status.rules, dirty]);

  const edit = (patch: Partial<BotRules>) => {
    setRules((r) => ({ ...r, ...patch }));
    setDirty(true);
    setClashes([]);
  };

  const save = async (force = false) => {
    if (!clinicId) return;
    setSaving(true);
    try {
      const { body } = await rulesCall("/api/whatsapp/rules", "PUT", { clinicId, rules, ...(force ? { force: true } : {}) });
      if (!body.ok) return showToast(body.error || (isAr ? "محصلش حفظ" : "Not saved"), "error");
      const found = (body.clashes as string[]) ?? [];
      if (!body.saved && found.length) {
        setClashes(found);
        return;
      }
      setClashes([]);
      setDirty(false);
      showToast(isAr ? "اتحفظ ✓" : "Saved ✓", "success");
      await reload();
    } finally {
      setSaving(false);
    }
  };

  const restore = async (n: number) => {
    if (!clinicId || !(await confirm(isAr ? `ترجع القواعد زي ما كانت في النسخة ${n}؟` : `Put the rules back as they were in version ${n}?`))) return;
    const { body } = await rulesCall("/api/whatsapp/rules", "POST", { clinicId, restore: n });
    if (!body.ok) return showToast(body.error || "", "error");
    setDirty(false);
    await reload();
  };

  const undoSwitch = async () => {
    if (!clinicId || !(await confirm(isAr ? "البوت هيرجع يرد بالإعدادات القديمة." : "The bot goes back to the old settings.", { title: isAr ? "ترجع للقديم؟" : "Go back?" }))) return;
    const { body } = await rulesCall("/api/whatsapp/rules/switch", "POST", { clinicId, step: "undo" });
    if (!body.ok) return showToast(body.error || "", "error");
    await reload();
  };

  const canUndo = status.switchedAtMs !== null && Date.now() - status.switchedAtMs <= UNDO_MS;

  return (
    <div className="space-y-4">
      <section className="space-y-2">
        <h3 className="text-sm font-black text-ink">{isAr ? "اقتراحات من محادثات الأسبوع" : "Suggestions from this week's chats"}</h3>
        {clinicId && <SuggestionCards clinicId={clinicId} canEdit={canEdit} onApproved={() => void reload()} />}
      </section>

      <OffersBox offers={rules.offers} todayKey={today} readOnly={!canEdit} onChange={(offers) => edit({ offers })} />
      <RuleBox
        title={isAr ? "اعمل دايمًا" : "Always do"}
        hint={isAr ? "حاجات البوت يعملها في كل محادثة. سطر لكل حاجة." : "Things the bot does in every chat. One line each."}
        lines={rules.alwaysDo}
        limit={RULE_LIMITS.alwaysDo}
        readOnly={!canEdit}
        onChange={(alwaysDo) => edit({ alwaysDo })}
      />
      <RuleBox
        title={isAr ? "متقولش أبدًا" : "Never say"}
        hint={isAr ? "كلام ممنوع البوت يقوله. لو قاله، الرد بيتشال قبل ما يتبعت." : "Words the bot must never say. If it does, the reply is cut before it is sent."}
        lines={rules.neverSay}
        limit={RULE_LIMITS.neverSay}
        readOnly={!canEdit}
        onChange={(neverSay) => edit({ neverSay })}
      />
      <RuleBox
        title={isAr ? "ابعت للفريق لما" : "Send to the team when"}
        hint={isAr ? "خليها قليلة — كل سطر هنا معناه إن حد من الفريق لازم يرد." : "Keep it short — every line here means someone on the team has to answer."}
        lines={rules.handoffWhen}
        limit={RULE_LIMITS.handoffWhen}
        readOnly={!canEdit}
        onChange={(handoffWhen) => edit({ handoffWhen })}
      />

      <section className="grid gap-4 rounded-2xl border border-line bg-surface p-4 sm:grid-cols-2 sm:p-5">
        <div>
          <h3 className="mb-2 text-sm font-black text-ink">{isAr ? "طريقة الكلام" : "Tone"}</h3>
          <div className="flex flex-wrap gap-2">
            {(["warm", "formal"] as RulesTone[]).map((t) => (
              <button key={t} type="button" disabled={!canEdit} onClick={() => edit({ tone: t })} className={choice(rules.tone === t)}>
                {t === "warm" ? (isAr ? "ودود" : "Warm") : isAr ? "رسمي" : "Formal"}
              </button>
            ))}
          </div>
        </div>
        <div>
          <h3 className="mb-2 text-sm font-black text-ink">{isAr ? "الأسعار" : "Prices"}</h3>
          <div className="flex flex-wrap gap-2">
            {(["ranges", "exact", "consult"] as RulesPrices[]).map((p) => (
              <button key={p} type="button" disabled={!canEdit} onClick={() => edit({ prices: p })} className={choice(rules.prices === p)}>
                {p === "ranges" ? (isAr ? "من - إلى" : "A range") : p === "exact" ? (isAr ? "السعر بالظبط" : "Exact price") : isAr ? "بعد الكشف" : "After the check-up"}
              </button>
            ))}
          </div>
        </div>
      </section>

      {clashes.length > 0 && (
        <section className="rounded-2xl border border-amber-300 bg-amber-50 p-4">
          <p className="mb-2 text-sm font-black text-amber-900">{isAr ? "في سطور بتعارض بعض:" : "Some lines contradict each other:"}</p>
          <ul className="mb-3 list-disc space-y-1 ps-5 text-xs font-bold text-amber-900">
            {clashes.map((c) => (
              <li key={c} dir="auto">
                {c}
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <button type="button" onClick={() => setClashes([])} className="rounded-xl bg-ink-slab px-3 py-2 text-xs font-black text-white">
              {isAr ? "هصلّحها" : "Fix"}
            </button>
            <button type="button" onClick={() => save(true)} className="rounded-xl border border-amber-400 px-3 py-2 text-xs font-black text-amber-900">
              {isAr ? "احفظ كده" : "Save anyway"}
            </button>
          </div>
        </section>
      )}

      {canEdit && (
        <div className="sticky bottom-3 z-10 flex justify-end">
          <button
            type="button"
            disabled={!dirty || saving}
            onClick={() => save(false)}
            className="inline-flex items-center gap-2 rounded-xl bg-ink-slab px-5 py-2.5 text-sm font-black text-white shadow-lg disabled:opacity-40"
          >
            {saving && <Loader2 size={14} className="animate-spin" />}
            {dirty ? (isAr ? "احفظ القواعد" : "Save rules") : isAr ? "محفوظ" : "Saved"}
          </button>
        </div>
      )}

      {clinicId && <SlangList clinicId={clinicId} canEdit={canEdit} />}

      {status.versions.length > 0 && (
        <details className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
          <summary className="flex cursor-pointer items-center gap-2 text-sm font-black text-ink">
            <History size={14} />
            {isAr ? "النسخ القديمة" : "Earlier versions"}
          </summary>
          <ul className="mt-3 space-y-1.5">
            {status.versions.map((v) => (
              <li key={v.n} className="flex items-center gap-3 text-xs">
                <span className="font-black text-ink">#{v.n}</span>
                <span className="flex-1 text-ink-muted">
                  {new Date(v.atMs).toLocaleString(isAr ? "ar-EG" : "en-GB", { dateStyle: "medium", timeStyle: "short" })} · {v.by}
                </span>
                {canEdit && (
                  <button type="button" onClick={() => restore(v.n)} className="font-black text-ink-body underline">
                    {isAr ? "رجّعها" : "Restore"}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      )}

      {canEdit && canUndo && (
        <button type="button" onClick={undoSwitch} className="text-xs font-bold text-ink-muted underline">
          {isAr ? "ارجع للإعدادات القديمة (متاح 30 يوم)" : "Go back to the old settings (available for 30 days)"}
        </button>
      )}
    </div>
  );
}
