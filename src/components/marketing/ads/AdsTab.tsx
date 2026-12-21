"use client";

/**
 * Marketing → Ads (media buying). Every ad on cost per real booking, judged, with its labels; what
 * kind of ad works for this clinic; the ads settings. In Advisor mode, today's suggestions too: a
 * change on Meta happens only when a person presses approve (or Undo / Stop all).
 */
import { useCallback, useEffect, useState } from "react";
import { Loader2, Link2 } from "lucide-react";
import type { AdLabels } from "@/lib/ads/labels";
import { labelText } from "@/lib/ads/labels";
import type { ClinicScores, Judgement } from "@/lib/ads/scoring";
import type { AdsSettings } from "@/lib/ads/settings";
import AdRow from "./AdRow";
import AdsSettingsCard from "./AdsSettingsCard";
import AdvisorPanel, { type AdvisorData } from "./AdvisorPanel";
import { adsApi } from "./api";
import { bestAndWorst, moneyEGP } from "./adsText";

type Data = { connected: boolean; scores: ClinicScores | null; settings: AdsSettings; labels: Record<string, AdLabels> } & AdvisorData;

const GROUPS: Array<[Judgement, string, string]> = [
  ["winner", "الكسبانين", "Winners"],
  ["ok", "ماشيين", "OK"],
  ["too_early", "لسه بدري نحكم", "Too early to judge"],
  ["weak", "ضعاف", "Weak"],
];

export default function AdsTab({ clinicId, isAr }: { clinicId: string; isAr: boolean }) {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);

  // The answer is set in the promise callback, never synchronously in the effect.
  const fetchAds = useCallback(
    () =>
      adsApi(`/api/marketing/ads?clinicId=${encodeURIComponent(clinicId)}`).then((r) => {
        if (r.status === 200 && r.json.ok) { setData(r.json as unknown as Data); setFailed(false); }
        else setFailed(true);
      }),
    [clinicId],
  );
  useEffect(() => { void fetchAds(); }, [fetchAds]);
  const load = () => { setFailed(false); void fetchAds(); };

  if (failed) {
    return (
      <div className="rounded-2xl border border-line bg-surface p-5 text-sm font-bold text-ink-muted">
        {isAr ? "مقدرناش نجيب الإعلانات." : "Could not load the ads."}{" "}
        <button type="button" onClick={() => void load()} className="underline">{isAr ? "جرب تاني" : "Try again"}</button>
      </div>
    );
  }
  if (!data) return <div className="flex justify-center py-16"><Loader2 className="animate-spin text-ink-faint" /></div>;

  if (!data.connected) {
    return (
      <div className="rounded-2xl border border-line bg-surface p-6 text-center">
        <Link2 className="mx-auto text-ink-faint" />
        <div className="mt-2 text-sm font-black text-ink">{isAr ? "اربط حساب الإعلانات الأول" : "Connect your ad account first"}</div>
        <div className="mt-1 text-[12px] font-semibold text-ink-muted">
          {isAr ? "بعد الربط، كل ليلة هنحسب كل إعلان جاب كام حجز وبكام." : "Once connected, every night each ad is scored on bookings and cost."}
        </div>
      </div>
    );
  }

  const s = data.scores;
  const ads = (s?.ads ?? []).map((a) => ({ ...a, labels: data.labels[a.adId] ?? a.labels }));
  const setLabels = (adId: string, labels: AdLabels) => setData({ ...data, labels: { ...data.labels, [adId]: labels } });
  const angle = s ? bestAndWorst(s.labels, "angle") : { best: null, worst: null };
  const noTarget = data.settings.targetCpb === null;

  return (
    <div className="space-y-5">
      {noTarget && (
        <div className="rounded-2xl bg-accent p-4 text-[13px] font-black text-ink">
          {isAr ? "حدد الحجز المفروض يتكلف كام، عشان نقدر نقول مين الإعلان الكسبان ومين الضعيف." : "Set your target cost per booking so ads can be judged."}
        </div>
      )}
      <AdsSettingsCard
        key={JSON.stringify(data.settings)}
        clinicId={clinicId}
        settings={data.settings}
        isAr={isAr}
        open={noTarget}
        onSaved={(settings) => setData({ ...data, settings })}
      />
      {(data.settings.mode !== "off" || data.suggestions || data.actions.length > 0) && (
        <AdvisorPanel clinicId={clinicId} isAr={isAr} autopilot={data.settings.mode === "autopilot"} data={data} reload={() => void fetchAds()} />
      )}

      {!s ? (
        <div className="rounded-2xl border border-line bg-surface p-5 text-[13px] font-bold text-ink-muted">
          {isAr ? "أول حساب هيظهر بكرة الصبح (بنحسب كل ليلة)." : "The first scores appear tomorrow morning (scored nightly)."}
        </div>
      ) : (
        <>
          <div className="rounded-2xl border border-line bg-surface p-5">
            <div className="text-sm font-black tracking-tight text-ink">{isAr ? `آخر ${s.windowDays} يوم` : `Last ${s.windowDays} days`}</div>
            <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-5">
              {[
                [isAr ? "صرفت" : "Spent", moneyEGP(s.totals.spend, isAr)],
                [isAr ? "حجز" : "Booked", String(s.totals.booked)],
                [isAr ? "جه" : "Came", String(s.totals.came)],
                [isAr ? "دخل" : "Money in", moneyEGP(s.totals.money, isAr)],
                [isAr ? "تكلفة الحجز" : "Per booking", moneyEGP(s.totals.costPerBooking, isAr)],
              ].map(([k, v]) => (
                <div key={k}>
                  <div className="text-[11px] font-semibold text-ink-muted">{k}</div>
                  <div className="font-figure text-[18px] font-black text-ink">{v}</div>
                </div>
              ))}
            </div>
          </div>

          {(angle.best || angle.worst) && (
            <div className="rounded-2xl border border-line bg-surface p-5">
              <div className="text-sm font-black tracking-tight text-ink">{isAr ? "إيه اللي شغال معاك" : "What works for you"}</div>
              <div className="mt-2 space-y-1 text-[13px] font-bold text-ink-body">
                {angle.best && (
                  <div>
                    {isAr ? "أحسن فكرة: " : "Best idea: "}
                    <span className="rounded-md bg-emerald-600 px-2 py-0.5 text-white">{labelText("angle", angle.best.value, isAr)}</span>{" "}
                    {isAr ? `— الحجز بـ ${moneyEGP(angle.best.costPerBooking, true)}` : `— ${moneyEGP(angle.best.costPerBooking, false)} per booking`}
                  </div>
                )}
                {angle.worst && (
                  <div>
                    {isAr ? "أضعف فكرة: " : "Weakest idea: "}
                    <span className="rounded-md bg-rose-600 px-2 py-0.5 text-white">{labelText("angle", angle.worst.value, isAr)}</span>{" "}
                    {angle.worst.booked === 0
                      ? isAr ? `— صرفت ${moneyEGP(angle.worst.spend, true)} ومفيش حجز` : `— ${moneyEGP(angle.worst.spend, false)} spent, no booking`
                      : isAr ? `— الحجز بـ ${moneyEGP(angle.worst.costPerBooking, true)}` : `— ${moneyEGP(angle.worst.costPerBooking, false)} per booking`}
                  </div>
                )}
              </div>
            </div>
          )}

          {GROUPS.map(([j, ar, en]) => {
            const list = ads.filter((a) => a.judgement === j);
            if (list.length === 0) return null;
            return (
              <div key={j} className="rounded-2xl border border-line bg-surface p-5">
                <div className="text-sm font-black tracking-tight text-ink">{isAr ? ar : en} <span className="text-ink-faint">({list.length})</span></div>
                <div className="mt-1">{list.map((a) => <AdRow key={a.adId} clinicId={clinicId} ad={a} isAr={isAr} onLabels={setLabels} />)}</div>
              </div>
            );
          })}
          {ads.length === 0 && (
            <div className="rounded-2xl border border-line bg-surface p-5 text-[13px] font-bold text-ink-muted">
              {isAr ? "مفيش إعلانات صرفت في الفترة دي." : "No ad spent in this period."}
            </div>
          )}
        </>
      )}
    </div>
  );
}
