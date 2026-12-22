/** The procedure note — design/prototype/Procedure.dc.html. */
import { useLocalSearchParams } from "expo-router";

import { Procedure } from "~/screens/Procedure";

export default function ProcedureRoute() {
  const p = useLocalSearchParams<{ patientId: string; name?: string; apptId?: string; time?: string; noteId?: string; jobId?: string; status?: string }>();
  const one = (v: unknown) => (typeof v === "string" ? v : "");
  const status = p.status === "planned" ? "planned" : null;
  // A different note is a different form: nothing typed for one may show on another.
  const key = [p.patientId, p.apptId, p.noteId, p.jobId, status].map(one).join("|");
  return <Procedure key={key} patientId={one(p.patientId)} name={one(p.name)} apptId={one(p.apptId)} time={one(p.time)} noteId={one(p.noteId)} jobId={one(p.jobId)} startStatus={status} />;
}
