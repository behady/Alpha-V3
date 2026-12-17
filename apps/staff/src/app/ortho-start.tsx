/** Start a braces case for one patient. */
import { useLocalSearchParams } from "expo-router";

import { OrthoStart } from "~/screens/OrthoStart";

export default function OrthoStartRoute() {
  const p = useLocalSearchParams<{ patientId: string; name?: string }>();
  const one = (v: unknown) => (typeof v === "string" ? v : "");
  return <OrthoStart key={one(p.patientId)} patientId={one(p.patientId)} name={one(p.name)} />;
}
