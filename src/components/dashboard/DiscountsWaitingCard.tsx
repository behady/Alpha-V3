"use client";

import { useEffect, useState } from "react";
import { onSnapshot, query, where } from "firebase/firestore";
import { BadgePercent, Check, Loader2, X } from "lucide-react";
import { getClinicCollection } from "@/lib/db-utils";
import { useClinic } from "@/context/ClinicContext";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import { MoneyApiError, decideDiscount } from "@/lib/moneyApi";

type Pending = {
  id: string;
  patientName: string;
  description: string;
  percent: number;
  limit: number;
  reason: string;
  askedBy: string;
  at: number;
};

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

function toPending(id: string, d: Record<string, unknown>): Pending {
  const discount = (d.discount || {}) as { reason?: unknown };
  const at = d.requestedAt as { toMillis?: () => number } | undefined;
  return {
    id,
    patientName: str(d.patientName),
    description: str(d.description),
    percent: Number(d.percent) || 0,
    limit: Number(d.limit) || 0,
    reason: str(discount.reason),
    askedBy: str(d.requestedByName),
    at: typeof at?.toMillis === "function" ? at.toMillis() : 0,
  };
}

/**
 * "Discounts waiting" (W7): discounts someone saved above their limit, for the Owner or an Admin to
 * approve or decline. The treatment was saved without the extra discount; Approve applies it on the
 * server (/api/discounts/decide), Decline leaves the charge as saved. The person who asked is told
 * either way. Nothing waiting: the card is not drawn at all.
 *
 * Mounted only for the Owner and Admins (the server refuses anyone else regardless).
 */
export default function DiscountsWaitingCard() {
  const { clinicId } = useClinic();
  const { language } = useLanguage();
  const { showToast } = useUI();
  const isAr = language === "ar";
  const [rows, setRows] = useState<Pending[]>([]);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!clinicId) return;
    return onSnapshot(
      query(getClinicCollection("discount_requests"), where("status", "==", "pending")),
      (snap) => setRows(snap.docs.map((d) => toPending(d.id, d.data())).sort((a, b) => b.at - a.at)),
      () => setRows([]),
    );
  }, [clinicId]);

  if (rows.length === 0) return null;

  const answer = async (row: Pending, decision: "approve" | "decline") => {
    setBusy(row.id);
    try {
      await decideDiscount(clinicId, row.id, decision);
      showToast(
        decision === "approve" ? (isAr ? "الخصم اتطبّق" : "Discount approved") : isAr ? "الخصم اترفض" : "Discount declined",
        "success",
      );
    } catch (err) {
      // The charge moved after the request (a direct edit, another service): the server closed it.
      const message =
        err instanceof MoneyApiError && err.reason === "rowChanged"
          ? isAr ? "الحساب اتغير بعد الطلب — اطلب تاني." : "This charge changed after the request — ask again."
          : err instanceof Error ? err.message : "";
      showToast(message || (isAr ? "مقدرناش نحفظ الرد" : "Could not save the answer"), "error");
    } finally {
      setBusy(null);
    }
  };

  const time = (ms: number) =>
    ms ? new Date(ms).toLocaleString(isAr ? "ar-EG-u-nu-latn" : "en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "";

  return (
    <section className="rounded-2xl border border-line bg-surface p-4 text-ink shadow-sm" dir={isAr ? "rtl" : "ltr"}>
      <header className="mb-2 flex items-center gap-2">
        <BadgePercent size={16} className="shrink-0 text-ink-muted" />
        <h2 className="text-[15px] font-extrabold">{isAr ? "خصومات مستنية موافقتك" : "Discounts waiting"}</h2>
        <span className="font-figure rounded-full bg-accent px-2 py-0.5 text-[12px] font-black text-ink">{rows.length}</span>
      </header>
      <ul className="flex flex-col divide-y divide-line">
        {rows.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-[14px] font-bold">
                {r.patientName || (isAr ? "مريض" : "A patient")} · {r.description}
              </p>
              <p className="text-[13px] font-semibold text-ink-muted">
                <span className="font-figure text-ink">{r.percent}%</span>{" "}
                {isAr ? `(الحد ${r.limit}%)` : `(limit ${r.limit}%)`}
                {r.reason ? ` · ${r.reason}` : ""}
                {r.askedBy ? ` · ${isAr ? "طلب" : "asked by"} ${r.askedBy}` : ""}
                {r.at ? ` · ${time(r.at)}` : ""}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void answer(r, "approve")}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-ink-slab px-3.5 text-[13px] font-bold text-white disabled:opacity-50"
              >
                {busy === r.id ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                {isAr ? "موافق" : "Approve"}
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void answer(r, "decline")}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-line px-3.5 text-[13px] font-bold text-ink disabled:opacity-50"
              >
                <X size={14} />
                {isAr ? "رفض" : "Decline"}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
