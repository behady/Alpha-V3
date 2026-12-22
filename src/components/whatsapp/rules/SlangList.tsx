"use client";

import { useCallback, useEffect, useState } from "react";
import { X } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { slangKey, type SlangEntry } from "@/lib/bot/slang/types";
import { rulesCall } from "./rulesApi";

/**
 * The patients' words the bot has learned (this clinic's, then the shared ones). They are added
 * on their own every week; the owner only removes a wrong one.
 */
export default function SlangList({ clinicId, canEdit }: { clinicId: string; canEdit: boolean }) {
  const { language } = useLanguage();
  const isAr = language === "ar";
  const [entries, setEntries] = useState<SlangEntry[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { body } = await rulesCall(`/api/whatsapp/rules/slang?clinicId=${encodeURIComponent(clinicId)}`, "GET");
    const list = (k: string) => (Array.isArray(body[k]) ? (body[k] as SlangEntry[]) : []);
    const removed = new Set((Array.isArray(body.removed) ? (body.removed as string[]) : []).map(slangKey));
    const seen = new Set<string>();
    // This clinic's own words first, then the shared ones; one row per word.
    setEntries(
      [...list("local"), ...list("shared")].filter((e) => {
        const k = slangKey(e.phrase);
        if (removed.has(k) || seen.has(k)) return false;
        seen.add(k);
        return true;
      })
    );
  }, [clinicId]);

  useEffect(() => {
    void load();
  }, [load]);

  const remove = async (phrase: string) => {
    setBusy(phrase);
    try {
      await rulesCall("/api/whatsapp/rules/slang", "DELETE", { clinicId, phrase });
      await load();
    } finally {
      setBusy(null);
    }
  };

  if (entries === null) return null;
  return (
    <details className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <summary className="cursor-pointer text-sm font-black text-ink">
        {isAr ? "كلام المرضى اللي البوت فهمه" : "Patient words the bot understands"}{" "}
        <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-black text-ink-body">{entries.length}</span>
      </summary>
      <p className="mb-3 mt-2 text-xs font-bold text-ink-muted">
        {isAr ? "بيتعلمها لوحده كل أسبوع. امسح أي كلمة معناها غلط." : "It learns these on its own every week. Remove any with a wrong meaning."}
      </p>
      <ul className="grid gap-1.5 sm:grid-cols-2">
        {entries.map((e) => (
          <li key={e.phrase} className="flex items-center gap-2 rounded-xl bg-surface-subtle px-3 py-1.5 text-sm" dir="auto">
            <span className="font-black text-ink">{e.phrase}</span>
            <span className="text-ink-muted">=</span>
            <span className="flex-1 text-ink-body">{e.meaning}</span>
            {canEdit && (
              <button type="button" aria-label={isAr ? "امسح" : "Remove"} disabled={busy === e.phrase} onClick={() => remove(e.phrase)} className="shrink-0 rounded-lg p-1 text-ink-muted hover:text-ink disabled:opacity-40">
                <X size={13} />
              </button>
            )}
          </li>
        ))}
      </ul>
    </details>
  );
}
