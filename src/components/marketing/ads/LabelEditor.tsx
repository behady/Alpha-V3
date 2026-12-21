"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { LABEL_FIELDS, LABEL_OPTIONS, labelText, type AdLabels, type LabelField } from "@/lib/ads/labels";
import { adsApi } from "./api";

const FIELD_NAME: Record<LabelField | "service", [string, string]> = {
  angle: ["الفكرة", "Idea"],
  format: ["الشكل", "Format"],
  person: ["مين في الإعلان", "Who is in it"],
  opening: ["بيبدأ بـ", "Opens with"],
  destination: ["الرسالة بتروح فين", "Chat goes to"],
  service: ["الخدمة", "Service"],
};

/** Pick the labels of one ad; saved through the ads API. */
export default function LabelEditor({
  clinicId,
  adId,
  value,
  isAr,
  onSaved,
  onClose,
}: {
  clinicId: string;
  adId: string;
  value: AdLabels;
  isAr: boolean;
  onSaved: (labels: AdLabels) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<AdLabels>(value);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const save = async () => {
    setSaving(true);
    setFailed(false);
    const r = await adsApi("/api/marketing/ads/labels", { clinicId, adId, labels: draft });
    setSaving(false);
    if (r.status === 200 && r.json.ok) onSaved((r.json.labels as AdLabels) ?? draft);
    else setFailed(true);
  };

  return (
    <div className="mt-3 rounded-xl border border-line bg-surface-subtle p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {LABEL_FIELDS.map((field) => (
          <div key={field}>
            <div className="mb-1 text-[11px] font-black text-ink-muted">{FIELD_NAME[field][isAr ? 0 : 1]}</div>
            <div className="flex flex-wrap gap-1.5">
              {(LABEL_OPTIONS[field] as readonly string[]).map((opt) => {
                const on = draft[field] === opt;
                return (
                  <button
                    key={opt}
                    type="button"
                    onClick={() => setDraft({ ...draft, [field]: on ? undefined : opt })}
                    className={`rounded-lg px-2.5 py-1.5 text-[12px] font-bold max-lg:min-h-10 ${on ? "bg-slate-900 text-white" : "border border-line bg-surface text-ink-body"}`}
                  >
                    {labelText(field, opt, isAr)}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        <div>
          <div className="mb-1 text-[11px] font-black text-ink-muted">{FIELD_NAME.service[isAr ? 0 : 1]}</div>
          <input
            value={draft.service ?? ""}
            maxLength={60}
            onChange={(e) => setDraft({ ...draft, service: e.target.value })}
            placeholder={isAr ? "مثلاً: زراعة" : "e.g. Implants"}
            className="w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[13px] font-bold text-ink outline-none focus:border-line-strong max-lg:min-h-10"
          />
        </div>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <button type="button" onClick={save} disabled={saving} className="flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-black text-white disabled:opacity-60">
          {saving && <Loader2 size={13} className="animate-spin" />} {isAr ? "احفظ" : "Save"}
        </button>
        <button type="button" onClick={onClose} className="rounded-lg px-3 py-2 text-xs font-black text-ink-muted">
          {isAr ? "إلغاء" : "Cancel"}
        </button>
        {failed && <span className="text-[12px] font-bold text-rose-700">{isAr ? "محصلش حفظ، جرب تاني" : "Not saved, try again"}</span>}
      </div>
    </div>
  );
}
