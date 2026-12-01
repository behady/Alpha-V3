"use client";

import { useEffect, useState } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { Tag } from "lucide-react";
import { db } from "@/lib/firebase";
import Protect from "@/components/Protect";
import { CLAIMS_COLLECTION, parseClaim, shareDiscountOf, shareDiscountableLines, type InsuranceClaim } from "@/lib/insurance/claims";
import ShareDiscountPanel from "./ShareDiscountPanel";

/**
 * The Finance tab's edit box, on a treatment an insurance approval wrote.
 *
 * The approval prices such a row, so the box's list price, discount and cost fields could never
 * change it: the save sent only the date and the wording, then said "Transaction updated". A
 * clinic typed a 420 discount there that went nowhere (2026-12-01). In their place: the price as
 * the approval set it, and the one discount such a row does take, on the patient's share.
 */
export default function RowShareDiscount({
  clinicId,
  claimId,
  ledgerId,
  cost,
  unit,
  language,
  onApplied,
}: {
  clinicId: string | null | undefined;
  claimId: string;
  ledgerId: string;
  cost: number;
  /** The currency word the host screen prints. */
  unit: string;
  language: string;
  /** After the discount is saved: the host closes its edit box. */
  onApplied: () => void;
}) {
  const isAr = language === "ar";
  const [claim, setClaim] = useState<InsuranceClaim | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!clinicId || !claimId) return;
    return onSnapshot(
      doc(db, "clinics", clinicId, CLAIMS_COLLECTION, claimId),
      (snap) => setClaim(snap.exists() ? parseClaim(snap.id, snap.data()) : null),
      // No read access or no approval: the price note alone still says why nothing here edits it.
      (err) => console.error("Approval for the edit box failed", err),
    );
  }, [clinicId, claimId]);

  const line = claim ? shareDiscountableLines(claim).find((l) => l.ledgerId === ledgerId) : undefined;
  const given = claim && line ? shareDiscountOf(claim, line.index) : 0;

  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5">
        <p className="text-[10px] font-black text-gray-400 uppercase">{isAr ? "السعر" : "Price"}</p>
        <p className="font-black text-sm text-gray-900">
          <bdi dir="ltr">{cost.toLocaleString("en-US")}</bdi> {unit}
        </p>
        <p className="mt-0.5 text-[11px] font-bold text-gray-500">
          {isAr ? "السعر ده من موافقة التأمين، ومش بيتغير من هنا." : "Set by the insurance approval. It does not change here."}
        </p>
      </div>

      {claim && line && (
        <Protect permission="clinical.edit">
          {open ? (
            <ShareDiscountPanel claim={claim} ledgerId={ledgerId} language={language} onClose={() => setOpen(false)} onApplied={onApplied} />
          ) : (
            <button
              type="button"
              data-tour="row-share-discount-open"
              onClick={() => setOpen(true)}
              className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-gray-300 bg-white px-4 text-sm font-black text-gray-900 transition-colors hover:bg-gray-50"
            >
              <Tag size={16} aria-hidden="true" />
              {isAr ? "خصم على حصة المريض" : "Discount the patient's share"}
              {given > 0 && (
                <bdi dir="ltr" className="text-amber-700">
                  −{given.toLocaleString("en-US")}
                </bdi>
              )}
            </button>
          )}
        </Protect>
      )}
    </div>
  );
}
