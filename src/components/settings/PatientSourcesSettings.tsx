"use client";

import { useEffect, useState } from "react";
import { getDoc, setDoc } from "firebase/firestore";
import { Network } from "lucide-react";
import NamedList from "@/components/settings/NamedList";
import { useSettingsText } from "@/lib/useSettingsText";
import { useLanguage } from "@/context/LanguageContext";
import { patientSourceLabel } from "@/lib/patientSourceLabel";
import { useUI } from "@/context/UIContext";
import { getClinicDoc } from "@/lib/db-utils";

/** The document and field the patient form reads its source list from. */
export const PATIENT_SOURCES_DOC = "patient_sources";

/**
 * The channels a clinic here actually gets patients through. Seeded rather than left empty because
 * "how did you hear about us" is asked from the first day, and an empty dropdown gets skipped —
 * after which no marketing report can ever say where anyone came from.
 */
const DEFAULT_SOURCES = [
  "Walk-in",
  "Social Media",
  "Friend / Family",
  "Other Doctor",
  "Google",
  "Instagram",
  "Online Booking",
];

/** Same switch as Online booking: positioned on the inline-start edge so it flips in Arabic. */
function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative h-8 w-14 shrink-0 rounded-full transition-colors disabled:opacity-50 ${
        checked ? "bg-accent" : "bg-surface-muted"
      }`}
    >
      <span
        className={`absolute top-1 h-6 w-6 rounded-full bg-surface shadow-md transition-all ${
          checked ? "start-7" : "start-1"
        }`}
      />
    </button>
  );
}

export default function PatientSourcesSettings({ canEdit }: { canEdit: boolean }) {
  const txt = useSettingsText("patientSources");
  const { isRTL } = useLanguage();
  const { showToast } = useUI();
  const [requireOnNew, setRequireOnNew] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    getDoc(getClinicDoc("settings", PATIENT_SOURCES_DOC))
      .then((snap) => {
        if (alive && snap.exists()) setRequireOnNew(snap.data().requireOnNew === true);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const toggle = async (next: boolean) => {
    setSaving(true);
    try {
      await setDoc(getClinicDoc("settings", PATIENT_SOURCES_DOC), { requireOnNew: next }, { merge: true });
      setRequireOnNew(next);
    } catch {
      showToast(txt.failed, "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="mb-4 flex items-center justify-between gap-4 rounded-2xl border border-line bg-surface p-4">
        <span className="text-sm font-semibold text-ink">{txt.requireOnNew}</span>
        <Switch checked={requireOnNew} onChange={toggle} label={txt.requireOnNew} disabled={!canEdit || saving} />
      </div>
      <NamedList
        sectionId="sources"
        docId={PATIENT_SOURCES_DOC}
        field="sources"
        defaults={DEFAULT_SOURCES}
        icon={Network}
        canEdit={canEdit}
        displayLabel={(s) => patientSourceLabel(s, isRTL)}
        text={{
          ...txt,
          countLabel: (n) => `${n} ${n === 1 ? txt.countOne : txt.countMany}`,
        }}
      />
    </>
  );
}
