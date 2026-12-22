/** A lab order of its own (from the patient file), or one lab case opened. */
import { useLocalSearchParams } from "expo-router";

import { LabOrder } from "~/screens/LabOrder";

export default function LabOrderRoute() {
  const p = useLocalSearchParams<{ patientId: string; name?: string; caseId?: string }>();
  const one = (v: unknown) => (typeof v === "string" ? v : "");
  // Another case is another form.
  return <LabOrder key={`${one(p.patientId)}|${one(p.caseId)}`} patientId={one(p.patientId)} name={one(p.name)} caseId={one(p.caseId)} />;
}
