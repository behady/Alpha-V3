"use client";

import { ChevronDown } from "lucide-react";
import { patientSourceLabel } from "@/lib/patientSourceLabel";
import {
  AD_OPTION_PREFIX,
  adDisplayName,
  adOptionValue,
  adSourceLabel,
  type AdSource,
  type ReferralAd,
} from "@/lib/marketing/patientSource";

/**
 * The one "how did the patient hear about us" picker: the clinic's sources first, then recent Meta
 * ads. The current value is always an option, even when the lists no longer hold it (an ad older
 * than 60 days, a retired source): a controlled select with no matching option silently shows its
 * first one, and the next save would overwrite what is stored.
 */
export default function PatientSourceSelect({
  value: rawValue,
  onChange,
  sources,
  ads,
  isAr,
  required,
  hint,
  currentAd,
  placeholder,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  sources: string[];
  ads: AdSource[];
  isAr: boolean;
  required?: boolean;
  /** A small line under the select (e.g. "Chosen from the patient's chat"). */
  hint?: string;
  /** The ad stored on the patient, so a stored ad that left the list keeps its name. */
  currentAd?: ReferralAd;
  placeholder?: string;
  className?: string;
}) {
  // Text always: an old import may have stored a number as the referral, and `.startsWith` would throw.
  const value = String(rawValue ?? "");
  const adValues = new Set(ads.map((a) => adOptionValue(a)));
  const known = value === "" || sources.includes(value) || adValues.has(value);

  let extra: { value: string; label: string } | null = null;
  if (!known) {
    if (value.startsWith(AD_OPTION_PREFIX)) {
      const key = value.slice(AD_OPTION_PREFIX.length);
      const name = currentAd?.name?.trim() || adDisplayName(key.startsWith("name:") ? key.slice(5) : "", key.startsWith("name:") ? "" : key);
      extra = { value, label: adSourceLabel(name, isAr) };
    } else {
      extra = { value, label: patientSourceLabel(value, isAr) };
    }
  }

  const empty = placeholder ?? (isAr ? "اختر المصدر" : "Select a source");

  return (
    <div>
      <div className="relative">
        <select
          value={value}
          required={required}
          onChange={(e) => onChange(e.target.value)}
          className={
            className ??
            "w-full cursor-pointer appearance-none rounded-xl border border-line bg-surface px-4 py-3 pe-10 text-[16px] font-semibold text-ink outline-none transition-colors focus:border-accent"
          }
        >
          <option value="">{empty}</option>
          {sources.map((s) => (
            <option key={s} value={s}>
              {patientSourceLabel(s, isAr)}
            </option>
          ))}
          {ads.length > 0 && (
            <optgroup label={isAr ? "إعلانات" : "Ads"}>
              {ads.map((a) => (
                <option key={a.id} value={adOptionValue(a)}>
                  {adSourceLabel(a.name, isAr)}
                </option>
              ))}
            </optgroup>
          )}
          {extra && <option value={extra.value}>{extra.label}</option>}
        </select>
        <ChevronDown size={16} className="pointer-events-none absolute end-4 top-1/2 -translate-y-1/2 text-ink-muted" />
      </div>
      {hint && <p className="mt-1 text-[12px] text-ink-muted">{hint}</p>}
    </div>
  );
}
