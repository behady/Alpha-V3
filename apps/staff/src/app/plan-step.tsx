/** One treatment added to a plan option (a new option, or a step of one). */
import { useLocalSearchParams } from "expo-router";

import { PlanStep } from "~/screens/PlanStep";

export default function PlanStepRoute() {
  const p = useLocalSearchParams<{ patientId: string; name?: string; planId?: string; optionId?: string }>();
  const one = (v: unknown) => (typeof v === "string" ? v : "");
  // Another option is another form: nothing picked for one may show on the next.
  const key = [p.patientId, p.planId, p.optionId].map(one).join("|");
  return <PlanStep key={key} patientId={one(p.patientId)} name={one(p.name)} planId={one(p.planId)} optionId={one(p.optionId)} />;
}
