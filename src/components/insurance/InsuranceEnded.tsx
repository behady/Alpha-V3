"use client";

import { useEffect, useState } from "react";
import { getDoc } from "firebase/firestore";
import { LockedScreen } from "@/components/FeatureGate";
import { useClinic } from "@/context/ClinicContext";
import { getClinicDoc } from "@/lib/db-utils";
import { FREE_REFUSALS, FREE_USAGE_DOC, insuranceEnded, isFreePlan, type FreeUsage } from "@/lib/freePlan";
import { featureInfo } from "@/lib/featureCatalog";

/**
 * Whether a Free clinic's insurance has closed (lib/freePlan insuranceEnded); null while asking.
 *
 * Asked once, when the screen opens, and not watched: the tenth reading must not close the page
 * under the card that is waiting to be saved. Only Free pays the read. When the answer does not
 * arrive the screen opens, and the server still refuses.
 */
export function useInsuranceEnded(): boolean | null {
  const { clinic, clinicId } = useClinic();
  const free = isFreePlan(clinic);
  const [answer, setAnswer] = useState<{ clinicId: string; usage: FreeUsage } | null>(null);
  useEffect(() => {
    if (!free || !clinicId) return;
    let live = true;
    const keep = (usage: FreeUsage) => live && setAnswer({ clinicId, usage });
    getDoc(getClinicDoc("ai_usage", FREE_USAGE_DOC)).then((snap) => keep((snap.data() as FreeUsage) || {}), () => keep({}));
    return () => {
      live = false;
    };
  }, [free, clinicId]);
  if (!free) return false;
  return answer?.clinicId === clinicId ? insuranceEnded(clinic, answer.usage) : null;
}

/** What a Free clinic sees once its ten readings are used: nothing is lost, and how to go on. */
export function InsuranceEndedScreen() {
  const info = featureInfo("insurance");
  return (
    <LockedScreen
      name={{ en: info.labelEn, ar: info.labelAr }}
      desc={{ en: info.descEn, ar: info.descAr }}
      film="metlife"
      ended={FREE_REFUSALS["plan-insurance-used"]}
    />
  );
}
