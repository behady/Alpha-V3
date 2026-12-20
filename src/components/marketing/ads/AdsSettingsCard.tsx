"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { DEFAULT_TUNED, modeChange, type AdsSettings, type TunedValues } from "@/lib/ads/settings";
import { adsApi } from "./api";
import { TUNED_NAME } from "./adsText";


type Campaign = { id: string; name: string; status: string; adsets: number };

/** The mode, which campaigns the system may touch, the target, the money caps and the advanced numbers. */
export default function AdsSettingsCard({ clinicId, settings, isAr, open, onSaved }: { clinicId: string; settings: AdsSettings; isAr: boolean; open: boolean; onSaved: (s: AdsSettings) => void }) {
  const [draft, setDraft] = useState<AdsSettings>(settings);
  const [show, setShow] = useState(open);
  const [advanced, setAdvanced] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const [campaigns, setCampaigns] = useState<Campaign[] | null>(null);
  const [campaignsFailed, setCampaignsFailed] = useState(false);
  const num = (v: string) => (v.trim() === "" ? null : Number(v));

  // The campaign list is read from Meta only when the card is open (set in the callback, not the effect).
  useEffect(() => {
    if (!show || campaigns) return;
    void adsApi(`/api/marketing/ads/structure?clinicId=${encodeURIComponent(clinicId)}`).then((r) => {
      if (r.status === 200 && r.json.ok) setCampaigns(r.json.campaigns as Campaign[]);
      else setCampaignsFailed(true);
    });
  }, [show, campaigns, clinicId]);

  // Autopilot opens a week after advisor started; the server checks again on save.
  const [now] = useState(() => Date.now());
  const autopilot = modeChange(settings, "autopilot", now);
  const [lockedNote, setLockedNote] = useState<number | null>(null);
  const advisorBlocked = draft.mode !== "off" && (draft.targetCpb === null || draft.managedCampaignIds.length === 0);
  const toggleCampaign = (id: string) =>
    setDraft({ ...draft, managedCampaignIds: draft.managedCampaignIds.includes(id) ? draft.managedCampaignIds.filter((x) => x !== id) : [...draft.managedCampaignIds, id] });

  const save = async () => {
    if (advisorBlocked) return;
    setSaving(true);
    setFailed(false);
    const r = await adsApi("/api/marketing/ads/settings", { clinicId, settings: draft });
    setSaving(false);
    if (r.status === 200 && r.json.ok) { onSaved(r.json.settings as AdsSettings); setShow(false); }
    else if (r.json.reason === "autopilot_locked") setLockedNote(Number(r.json.daysLeft) || 7);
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
        <span className="rounded-md bg-slate-900 px-2 py-0.5 text-[11px] font-black text-white">
          {settings.mode === "autopilot" ? (isAr ? "الطيار الآلي" : "Autopilot") : settings.mode === "advisor" ? (isAr ? "مستشار" : "Advisor") : isAr ? "قياس بس" : "Measure only"}
        </span>
      </div>
      {show && (
        <div className="mt-4 space-y-4">
          <div>
            <div className="text-[12px] font-black text-ink-muted">{isAr ? "طريقة الشغل" : "Mode"}</div>
            <div className="mt-1 grid gap-2 sm:grid-cols-3">
              {([
                ["off", "قياس بس", "Measure only", "بنحسب كل إعلان ومش بنقترح حاجة", "Scores only, no suggestions"],
                ["advisor", "مستشار", "Advisor", "كل يوم الصبح اقتراحات، ومفيش حاجة تتنفذ غير لما توافق", "Morning suggestions; nothing happens until you approve"],
                ["autopilot", "الطيار الآلي", "Autopilot", "نفس الاقتراحات بس بتتنفذ لوحدها، وبنبعتلك رسالة باللي حصل", "The same moves, applied by themselves; you get a message"],
              ] as const).map(([m, ar, en, dar, den]) => {
                const locked = m === "autopilot" && !autopilot.ok && settings.mode !== "autopilot";
                const days = !autopilot.ok ? autopilot.daysLeft : 0;
                return (
                  <button
                    key={m}
                    type="button"
                    disabled={locked}
                    onClick={() => setDraft({ ...draft, mode: m })}
                    className={`rounded-xl border p-3 text-start disabled:opacity-60 max-lg:min-h-12 ${draft.mode === m ? "border-slate-900 bg-slate-900 text-white" : "border-line bg-surface text-ink"}`}
                  >
                    <div className="text-[13px] font-black">{isAr ? ar : en}</div>
                    <div className={`mt-0.5 text-[11px] font-semibold ${draft.mode === m ? "text-white/80" : "text-ink-muted"}`}>
                      {locked ? (isAr ? `بيفتح بعد أسبوع على المستشار (فاضل ${days} يوم)` : `Opens after a week in Advisor (${days} days left)`) : isAr ? dar : den}
                    </div>
                  </button>
                );
              })}
            </div>
            {lockedNote !== null && (
              <div className="mt-2 text-[12px] font-bold text-ink-muted">
                {isAr ? `الطيار الآلي بيفتح بعد أسبوع على المستشار (فاضل ${lockedNote} يوم).` : `Autopilot opens after a week in Advisor (${lockedNote} days left).`}
              </div>
            )}
          </div>
          <div>
            <div className="text-[12px] font-black text-ink-muted">{isAr ? "الحملات اللي السيستم يقدر يلمسها" : "Campaigns the system may touch"}</div>
            <div className="mt-0.5 text-[11px] font-semibold text-ink-faint">{isAr ? "أي حملة مش متعلّم عليها، عمرنا ما هنغير فيها حاجة." : "Unticked campaigns are never changed."}</div>
            {campaignsFailed ? (
              <div className="mt-2 text-[12px] font-bold text-ink-muted">{isAr ? "مقدرناش نجيب الحملات من ميتا." : "Could not read the campaigns from Meta."}</div>
            ) : !campaigns ? (
              <Loader2 size={16} className="mt-2 animate-spin text-ink-faint" />
            ) : campaigns.length === 0 ? (
              <div className="mt-2 text-[12px] font-bold text-ink-muted">{isAr ? "مفيش حملات في حساب الإعلانات." : "No campaigns in the ad account."}</div>
            ) : (
              <div className="mt-2 max-h-64 space-y-1 overflow-y-auto">
                {campaigns.map((c) => (
                  <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-slate-50 max-lg:min-h-10">
                    <input type="checkbox" checked={draft.managedCampaignIds.includes(c.id)} onChange={() => toggleCampaign(c.id)} className="size-4" />
                    <span className="min-w-0 flex-1 truncate text-[13px] font-bold text-ink">{c.name}</span>
                    <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-black ${c.status === "ACTIVE" ? "bg-emerald-600 text-white" : "bg-slate-200 text-slate-600"}`}>
                      {c.status === "ACTIVE" ? (isAr ? "شغالة" : "On") : isAr ? "واقفة" : "Off"}
                    </span>
                  </label>
                ))}
              </div>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            {money("targetCpb", "الحجز يتكلف كام بالظبط؟ (الهدف)", "Target cost per booking", ["الرقم ده هو اللي بنحكم بيه على كل إعلان", "Every ad is judged against this"])}
            {money("monthlyCap", "أقصى صرف في الشهر", "Monthly cap", ["السيستم مش هيقترح حاجة تعدّيه", "No suggestion may pass it"])}
            {money("dailyCap", "أقصى صرف في اليوم", "Daily cap", ["في الطيار الآلي: لو وصلناله الإعلانات بتقف لحد بكرة", "In Autopilot: reaching it stops the ads until tomorrow"])}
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
            <button type="button" onClick={save} disabled={saving || advisorBlocked} className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-black text-white disabled:opacity-60">
              {saving && <Loader2 size={13} className="animate-spin" />} {isAr ? "احفظ" : "Save"}
            </button>
            {advisorBlocked && (
              <span className="text-[12px] font-bold text-ink-muted">
                {isAr ? "المستشار محتاج الهدف وحملة واحدة على الأقل" : "Advisor needs a target and at least one campaign"}
              </span>
            )}
            {failed && <span className="text-[12px] font-bold text-rose-700">{isAr ? "محصلش حفظ، جرب تاني" : "Not saved, try again"}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
