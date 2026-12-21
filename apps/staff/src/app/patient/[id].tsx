/** The patient file — design/prototype/Profile.dc.html. */
import { useLocalSearchParams } from "expo-router";

import { PatientFile } from "~/screens/PatientFile";

export default function PatientRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <PatientFile patientId={String(id || "")} />;
}
