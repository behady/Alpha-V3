/** A new prescription for one patient. */
import { useLocalSearchParams } from "expo-router";

import { Prescription } from "~/screens/Prescription";

export default function PrescriptionRoute() {
  const p = useLocalSearchParams<{ patientId: string; name?: string }>();
  const one = (v: unknown) => (typeof v === "string" ? v : "");
  return <Prescription key={one(p.patientId)} patientId={one(p.patientId)} name={one(p.name)} />;
}
