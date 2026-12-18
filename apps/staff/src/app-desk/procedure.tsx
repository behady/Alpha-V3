/** The desk's "+ Add a treatment" (booking pop-up, Service tab): the Dentist app's procedure note, for the visit's dentist. */
import { useLocalSearchParams } from "expo-router";

import { Procedure } from "~/screens/Procedure";

export default function DeskProcedureRoute() {
  const p = useLocalSearchParams<{ patientId: string; name?: string; apptId?: string; time?: string; dentistId?: string }>();
  const one = (v: unknown) => (typeof v === "string" ? v : "");
  const key = [p.patientId, p.apptId, p.dentistId].map(one).join("|");
  return <Procedure key={key} patientId={one(p.patientId)} name={one(p.name)} apptId={one(p.apptId)} time={one(p.time)} noteId="" jobId="" startStatus={null} dentistId={one(p.dentistId)} />;
}
