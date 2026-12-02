"use client";

/**
 * The spend the clinic types in by hand, per source, for the month on screen — the one number no
 * system can know for them until Meta is connected. Moved here from the old Results tab, and stored
 * exactly as it was: `marketing_settings/spend-YYYY-MM` `{ byChannel: { [source]: EGP } }`, which
 * the nightly job reads (analysisServer `manualSpendFrom`).
 *
 * The Owner and Admins type; everyone else reads. A saved figure reaches the analysis on the next
 * rebuild — tonight, or "Refresh now".
 */
import { useEffect, useState } from "react";
import { onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { useAuth } from "@/context/AuthContext";
import { useUI } from "@/context/UIContext";
import { getClinicDoc } from "@/lib/db-utils";
import { DEFAULT_LEAD_SOURCES } from "@/lib/leads";
import { UNKNOWN_SOURCE } from "@/lib/marketing/people";
import { analysisText, moneyText, sourceName } from "./text";

export default function ManualSpendCard({
  month,
  isAr,
  canEdit,
  sources,
  metaConnected,
}: {
  /** YYYY-MM */
  month: string;
  isAr: boolean;
  canEdit: boolean;
  /** The sources the month's people came from, offered beside the usual ones. */
  sources: readonly string[];
  metaConnected: boolean;
}) {
  const t = analysisText(isAr);
  const { user } = useAuth();
  const { showToast } = useUI();
  const spendDocId = `spend-${month}`;
  // Kept with the doc it was read from: right after a month switch the old month's figures must not
  // sit in the new month's boxes, where a blur would save them into the wrong month.
  const [read, setRead] = useState<{ docId: string; byChannel: Record<string, number> } | null>(null);

  useEffect(() => {
    if (!user) return;
    const unsub = onSnapshot(
      getClinicDoc("marketing_settings", spendDocId),
      (snap) => {
        const by = snap.exists() ? (snap.data()?.byChannel as Record<string, number>) : null;
        setRead({ docId: spendDocId, byChannel: by && typeof by === "object" ? by : {} });
      },
      () => setRead({ docId: spendDocId, byChannel: {} }),
    );
    return () => unsub();
  }, [user, spendDocId]);

  const spendMap = read?.docId === spendDocId ? read.byChannel : null;

  const saveSpend = async (channel: string, value: number) => {
    if (!spendMap) return;
    try {
      await setDoc(
        getClinicDoc("marketing_settings", spendDocId),
        { byChannel: { ...spendMap, [channel]: value }, updatedAt: serverTimestamp(), updatedBy: user?.uid || "" },
        { merge: true },
      );
      showToast(t.spendSaved, "success");
    } catch {
      showToast(t.spendFailed, "error");
    }
  };

  const channels = Array.from(new Set([...DEFAULT_LEAD_SOURCES, ...Object.keys(spendMap ?? {}), ...sources])).filter(
    (s) => s.trim() !== "" && s !== UNKNOWN_SOURCE,
  );

  return (
    <section className="rounded-2xl border border-line bg-surface p-5">
      <h3 className="text-sm font-black tracking-tight text-ink">{t.spendTitle}</h3>
      <p className="mt-0.5 text-[11px] font-semibold text-ink-muted">
        {t.spendNote}
        {metaConnected ? ` ${t.spendMetaNote}` : ""}
      </p>

      {spendMap === null ? (
        <p className="mt-4 text-[12.5px] font-semibold text-ink-muted">{t.loading}</p>
      ) : (
        <div className="mt-3 grid gap-x-10 sm:grid-cols-2">
          {channels.map((channel) => {
            const value = Number(spendMap[channel]) || 0;
            return (
              <label key={channel} className="flex items-center justify-between gap-3 border-b border-line py-2.5">
                <span dir="auto" className="min-w-0 truncate text-[13px] font-bold text-ink">
                  {sourceName(channel, isAr)}
                </span>
                {canEdit ? (
                  <span className="flex shrink-0 items-center gap-1.5">
                    <input
                      type="number"
                      min={0}
                      inputMode="decimal"
                      defaultValue={value || ""}
                      key={`${spendDocId}-${channel}-${value}`}
                      onBlur={(e) => {
                        const v = Math.max(0, Number(e.target.value) || 0);
                        if (v !== value) void saveSpend(channel, v);
                      }}
                      placeholder="0"
                      className="w-28 rounded-lg border border-line bg-surface-subtle px-2.5 py-1.5 text-end font-figure text-[13px] font-bold text-ink outline-none focus:border-line-strong max-lg:min-h-10"
                    />
                    <span className="text-[11px] font-semibold text-ink-muted">{t.egp}</span>
                  </span>
                ) : (
                  <span className="shrink-0 font-figure text-[13px] font-bold text-ink-body">{value ? moneyText(value, t.egp) : "—"}</span>
                )}
              </label>
            );
          })}
        </div>
      )}

      {!canEdit && <p className="mt-3 text-[11px] font-semibold text-ink-faint">{t.spendReadOnly}</p>}
    </section>
  );
}
