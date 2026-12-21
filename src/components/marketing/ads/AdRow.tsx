"use client";

import { useState } from "react";
import { Tag } from "lucide-react";
import type { AdScore } from "@/lib/ads/scoring";
import { LABEL_FIELDS, labelText, type AdLabels } from "@/lib/ads/labels";
import LabelEditor from "./LabelEditor";
import { JUDGEMENT_CHIP, judgementText, moneyEGP } from "./adsText";

/** One ad: its verdict, its numbers, why, and its labels (tap to edit). */
export default function AdRow({ clinicId, ad, isAr, onLabels }: { clinicId: string; ad: AdScore; isAr: boolean; onLabels: (adId: string, labels: AdLabels) => void }) {
  const [editing, setEditing] = useState(false);
  const chips = [...LABEL_FIELDS.filter((f) => ad.labels[f]).map((f) => labelText(f, ad.labels[f] as string, isAr)), ...(ad.labels.service ? [ad.labels.service] : [])];
  const cells: Array<[string, string]> = [
    [isAr ? "صرف" : "Spent", moneyEGP(ad.spend, isAr)],
    [isAr ? "حجز" : "Booked", String(ad.booked)],
    [isAr ? "جه" : "Came", String(ad.came)],
    [isAr ? "دفع" : "Money in", moneyEGP(ad.money, isAr)],
    [isAr ? "تكلفة الحجز" : "Per booking", moneyEGP(ad.costPerBooking, isAr)],
  ];
  return (
    <div className="border-b border-line py-3.5 last:border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-md px-2 py-0.5 text-[11px] font-black ${JUDGEMENT_CHIP[ad.judgement]}`}>{judgementText(ad.judgement, isAr)}</span>
        {ad.fatigue && <span className="rounded-md bg-warn px-2 py-0.5 text-[11px] font-black text-white">{isAr ? "الناس زهقت" : "Tired"}</span>}
        <span className="min-w-0 truncate text-[13.5px] font-black text-ink">{ad.adName || ad.adId}</span>
        {ad.campaignName && <span className="truncate text-[11px] font-semibold text-ink-faint">{ad.campaignName}</span>}
      </div>
      <div className="mt-2 grid grid-cols-3 gap-x-4 gap-y-1 sm:grid-cols-5">
        {cells.map(([k, v]) => (
          <div key={k}>
            <div className="text-[10.5px] font-semibold text-ink-muted">{k}</div>
            <div className="font-figure text-[13px] font-bold text-ink-body">{v}</div>
          </div>
        ))}
      </div>
      {ad.why.length > 0 && <ul className="mt-2 space-y-0.5 text-[12px] font-semibold text-ink-muted">{ad.why.map((w) => <li key={w}>• {w}</li>)}</ul>}
      <button type="button" onClick={() => setEditing((v) => !v)} className="mt-2 flex flex-wrap items-center gap-1.5 text-start max-lg:min-h-10">
        <Tag size={13} className="text-ink-faint" />
        {chips.length ? chips.map((c) => <span key={c} className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-700">{c}</span>) : (
          <span className="text-[11.5px] font-bold text-ink-faint">{isAr ? "صنّف الإعلان ده" : "Label this ad"}</span>
        )}
      </button>
      {editing && (
        <LabelEditor
          clinicId={clinicId}
          adId={ad.adId}
          value={ad.labels}
          isAr={isAr}
          onClose={() => setEditing(false)}
          onSaved={(labels) => { onLabels(ad.adId, labels); setEditing(false); }}
        />
      )}
    </div>
  );
}
