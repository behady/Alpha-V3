"use client";

/**
 * The clinic's price lists, discount reasons and discount ceiling, for whichever screen needs them.
 *
 * Both settings documents are seeded on first read rather than at onboarding, so a clinic that has
 * never opened the pricing screen still gets one list at full price and the standard reasons —
 * the same lesson as `clinicSchedule`, where nothing seeds the hours and every caller had to cope.
 *
 * The ceiling returned here is for display: it lets the editor warn before someone types a
 * discount that will be refused. The refusal itself happens server-side, which is the only place
 * a limit means anything.
 */

import { useEffect, useMemo, useState } from "react";
import { limit, onSnapshot, query, where } from "firebase/firestore";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { useAuth } from "@/context/AuthContext";
import {
  DISCOUNTS_DOC,
  PRICE_LISTS_DOC,
  parseDiscountSettings,
  parsePriceLists,
  type DiscountSettings,
  type PriceList,
} from "@/lib/priceLists";
import { allowedDiscount } from "@/lib/discountMath";
import { parsePayers, type Payer } from "@/lib/payers";
import { holdsPermission } from "@/lib/permissions";

export type PricingPolicy = {
  priceLists: PriceList[];
  /**
   * Who can be billed. Always at least Private, so a screen can render the picker unconditionally
   * and a clinic that does no insurance work simply sees one option.
   */
  payers: Payer[];
  discountSettings: DiscountSettings;
  /** null = no ceiling (an Admin). */
  maxDiscountPercent: number | null;
  /**
   * May this person pick a price list other than the one the screen chose for them (the patient's
   * usual list, else the branch's own, else the clinic's)? On for everyone until an admin switches
   * `finance.pricelist` off for a person. It locks the picker; the typed price is still governed by
   * the discount ceiling, as before.
   */
  canChangeList: boolean;
  loading: boolean;
};

export function usePricingPolicy(): PricingPolicy {
  const { user } = useAuth();
  const [priceLists, setPriceLists] = useState<PriceList[]>(() => parsePriceLists(null));
  const [payers, setPayers] = useState<Payer[]>(() => parsePayers(null));
  const [discountSettings, setDiscountSettings] = useState<DiscountSettings>(() => parseDiscountSettings(null));
  const [loading, setLoading] = useState(true);
  // W7: the signed-in person's own limit (Team page), so the hint matches what the server does.
  const [ownLimit, setOwnLimit] = useState<number | null>(null);

  useEffect(() => {
    if (!user?.uid) return;
    return onSnapshot(
      query(getClinicCollection("staff"), where("uid", "==", user.uid), limit(1)),
      (snap) => {
        const v = snap.docs[0]?.data()?.discountLimitPercent;
        setOwnLimit(typeof v === "number" && Number.isFinite(v) ? v : null);
      },
      () => setOwnLimit(null)
    );
  }, [user?.uid]);

  useEffect(() => {
    if (!user) return;
    let settled = 0;
    const done = () => {
      settled += 1;
      if (settled >= 3) setLoading(false);
    };

    const unsubLists = onSnapshot(
      getClinicDoc("settings", PRICE_LISTS_DOC),
      (snap) => {
        setPriceLists(parsePriceLists(snap.exists() ? snap.data() : null));
        done();
      },
      () => done()
    );
    const unsubDiscounts = onSnapshot(
      getClinicDoc("settings", DISCOUNTS_DOC),
      (snap) => {
        setDiscountSettings(parseDiscountSettings(snap.exists() ? snap.data() : null));
        done();
      },
      () => done()
    );

    const unsubPayers = onSnapshot(
      getClinicDoc("settings", "payers"),
      (snap) => {
        setPayers(parsePayers(snap.exists() ? snap.data() : null));
        done();
      },
      () => done()
    );

    return () => {
      unsubLists();
      unsubDiscounts();
      unsubPayers();
    };
  }, [user]);

  const maxDiscountPercent = useMemo(
    () => allowedDiscount(user?.role, user?.permissions, discountSettings, ownLimit).maxPercent,
    [user?.role, user?.permissions, discountSettings, ownLimit]
  );

  const canChangeList = holdsPermission(user?.role, user?.permissions, "finance.pricelist");

  return { priceLists, payers, discountSettings, maxDiscountPercent, canChangeList, loading };
}
