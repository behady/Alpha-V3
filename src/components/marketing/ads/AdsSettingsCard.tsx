"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { DEFAULT_TUNED, type AdsSettings, type TunedValues } from "@/lib/ads/settings";
import { adsApi } from "./api";

const TUNED_NAME: Record<keyof TunedValues, [string, string]> = {
  judgeAfterX: ["نحكم على الإعلان بعد ما يصرف (× الهدف)", "Judge after spending (× target)"],
  weakAtX: ["ضعيف لو صرف ومفيش حجز (× الهدف)", "Weak after spending with no booking (× target)"],
  winnerMinDays: ["الكسبان: أقل عدد أيام", "Winner: fewest days"],
  winnerMinBookings: ["الكسبان: أقل عدد حجوزات", "Winner: fewest bookings"],
  minAgeDays: ["مفيش حكم قبل (أيام)", "No verdict before (days)"],
  fatigueFrequency: ["زهق: الشخص شافه أكتر من (مرة في الأسبوع)", "Tired: seen more than (times a week)"],
  fatigueCtrDrop: ["زهق: الضغطات قلت بنسبة", "Tired: clicks down by"],
  windowDays: ["بنحسب آخر (يوم)", "Look back (days)"],
};

/** Target cost per booking, the money caps (kept for later parts) and the advanced numbers. */
export default function AdsSettingsCard({ clinicId, settings, isAr, open, onSaved }: { clinicId: string; settings: AdsSettings; isAr: boolean; open: boolean; onSaved: (s: AdsSettings) => void }) {
  const [draft, setDraft] = useState<AdsSettings>(settings);
  const [show, setShow] = useState(open);
  const [advanced, setAdvanced] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const num = (v: string) => (v.trim() === "" ? null : Number(v));

  const save = async () => {
    setSaving(true);
    setFailed(false);
    const r = await adsApi("/api/marketing/ads/settings", { clinicId, settings: draft });
    setSaving(false);
    if (r.status === 200 && r.json.ok) { onSaved(r.json.settings as AdsSettings); setShow(false); }
    else setFailed(true);
  };

  const money = (key: "targetCpb" | "monthlyCap" | "dailyCap", ar: string, en: string, hint?: [string, string]) => (
    <label className="block">
      <span className="text-[12px] font-black text-ink-muted">{isAr ? ar : en}</span>
      <input
        inputMode="decimal"
        value={draft[key] ?? ""}
        onChange={(e) => setDraft({ ...draft, [key]: num(e.target.value) })}
        className="mt-1 w-full rounded-lg border border-line bg-surface-subtle px-2.5 py-2 text-end font-figure text-[14px] font-bold text-ink outline-none focus:border-line-strong max-lg:min-h-10"
      />
      {hint && <span className="mt-1 block text-[11px] font-semibold text-ink-faint">{isAr ? hint[0] : hint[1]}</span>}
    </label>
  );

  return (
    <div className="rounded-2xl border border-line bg-surface p-5">
      <div className="flex items-center justify-between gap-3">
        <div className="text-sm font-black tracking-tight text-ink">{isAr ? "إعدادات الإعلانات" : "Ads settings"}</div>
        <button type="button" onClick={() => setShow((v) => !v)} className="rounded-lg px-3 py-1.5 text-xs font-black text-ink-muted hover:bg-slate-50 max-lg:min-h-10">
          {show ? (isAr ? "اقفل" : "Close") : isAr ? "تعديل" : "Edit"}
        </button>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <span className="text-[12px] font-black text-ink-muted">{isAr ? "طريقة الشغل:" : "Mode:"}</span>
        <span className="rounded-md bg-slate-900 px-2 py-0.5 text-[11px] font-black text-white">{isAr ? "قياس بس" : "Measure only"}</span>
        <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-500">{isAr ? "مستشار / طيار آلي — قريباً" : "Advisor / Autopilot — coming soon (قريباً)"}</span>
      </div>
      {show && (
        <div className="mt-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            {money("targetCpb", "الحجز يتكلف كام بالظبط؟ (الهدف)", "Target cost per booking", ["الرقم ده هو اللي بنحكم بيه على كل إعلان", "Every ad is judged against this"])}
            {money("monthlyCap", "أقصى صرف في الشهر", "Monthly cap", ["محفوظ للمرحلة الجاية", "Kept for the next part"])}
            {money("dailyCap", "أقصى صرف في اليوم", "Daily cap", ["محفوظ للمرحلة الجاية", "Kept for the next part"])}
          </div>
          <button type="button" onClick={() => setAdvanced((v) => !v)} className="text-[12px] font-black text-ink-muted underline">
            {isAr ? "أرقام متقدمة" : "Advanced numbers"}
          </button>
          {advanced && (
            <div className="grid gap-3 sm:grid-cols-2">
              {(Object.keys(DEFAULT_TUNED) as (keyof TunedValues)[]).map((k) => (
                <label key={k} className="flex items-center justify-between gap-3 border-b border-line py-2">
                  <span className="text-[12px] font-bold text-ink-body">{TUNED_NAME[k][isAr ? 0 : 1]}</span>
                  <input
                    inputMode="decimal"
                    value={draft.tuned[k]}
                    onChange={(e) => setDraft({ ...draft, tuned: { ...draft.tuned, [k]: Number(e.target.value) } })}
                    className="w-20 rounded-lg border border-line bg-surface-subtle px-2 py-1.5 text-end font-figure text-[13px] font-bold text-ink outline-none max-lg:min-h-10"
                  />
                </label>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2">
            <button type="button" onClick={save} disabled={saving} className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-black text-white disabled:opacity-60">
              {saving && <Loader2 size={13} className="animate-spin" />} {isAr ? "احفظ" : "Save"}
            </button>
            {failed && <span className="text-[12px] font-bold text-rose-700">{isAr ? "محصلش حفظ، جرب تاني" : "Not saved, try again"}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
