/**
 * Lab cases and the team list, live. Reading a lab case asks for "Lab" (`access.lab`) in the
 * clinic's rules, as on the website; without it the lists stay empty and the lab pieces hide.
 * Every write goes through the website's `POST /api/lab/cases` (see the screens).
 */
import { LABS_SETTINGS_DOC, parseDentalLabs, type DentalLab } from "@/lib/dentalLabs";
import { toLabCase, type LabCase } from "@/lib/labCases";
import { collection, doc, getDoc, onSnapshot, query, where } from "firebase/firestore";
import { useEffect, useState } from "react";

import type { TeamRow } from "~/logic/notes";

import { db } from "./firebase";
import { useSession } from "./SessionProvider";

/** One patient's lab cases. `null` until the first answer. */
export function useLabCases(patientId: string, on = true): LabCase[] | null {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const key = on && clinicId && patientId ? `${clinicId}:${patientId}` : "";
  const [state, setState] = useState<{ key: string; cases: LabCase[] } | null>(null);
  useEffect(() => {
    if (!key) return;
    return onSnapshot(
      query(collection(db, "clinics", clinicId, "lab_cases"), where("patientId", "==", patientId)),
      (snap) => setState({ key, cases: snap.docs.map((d) => toLabCase(d.id, d.data())) }),
      () => setState({ key, cases: [] }),
    );
  }, [key, clinicId, patientId]);
  return state && state.key === key ? state.cases : null;
}

/** The stages a case is still open in: everything but Fitted and Cancelled. */
const OPEN = ["requested", "draft", "at_lab", "tryin_back", "returned_to_lab", "back"];
const NONE: LabCase[] = [];

/** The clinic's open lab cases (for Today's tags and "My lab cases"). Empty until they load. */
export function useOpenLabCases(on = true): LabCase[] {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const key = on ? clinicId : "";
  const [state, setState] = useState<{ key: string; cases: LabCase[] } | null>(null);
  useEffect(() => {
    if (!key) return;
    return onSnapshot(
      query(collection(db, "clinics", key, "lab_cases"), where("status", "in", OPEN)),
      (snap) => setState({ key, cases: snap.docs.map((d) => toLabCase(d.id, d.data())) }),
      () => setState({ key, cases: [] }),
    );
  }, [key]);
  return state && state.key === key ? state.cases : NONE;
}

const NO_TEAM: TeamRow[] = [];

/** The clinic's team, for "who is this note for". Loaded only while the sheet is open. */
export function useTeam(on: boolean): TeamRow[] {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const key = on ? clinicId : "";
  const [state, setState] = useState<{ key: string; team: TeamRow[] } | null>(null);
  useEffect(() => {
    if (!key) return;
    return onSnapshot(
      collection(db, "clinics", key, "staff"),
      (snap) =>
        setState({
          key,
          team: snap.docs
            .map((d) => d.data())
            .filter((d) => String(d.status || "Active") === "Active")
            .map((d) => ({ uid: typeof d.uid === "string" ? d.uid : "", name: typeof d.name === "string" ? d.name : "", role: typeof d.role === "string" ? d.role : "" }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        }),
      () => setState({ key, team: [] }),
    );
  }, [key]);
  return state && state.key === key ? state.team : NO_TEAM;
}

/** The clinic's labs (`settings/labs`), for the desk's "Send to the lab". Read once a clinic. */
export function useClinicLabs(): DentalLab[] {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const [state, setState] = useState<{ key: string; labs: DentalLab[] } | null>(null);
  useEffect(() => {
    if (!clinicId) return;
    let alive = true;
    getDoc(doc(db, "clinics", clinicId, "settings", LABS_SETTINGS_DOC))
      .then((snap) => alive && setState({ key: clinicId, labs: parseDentalLabs(snap.data()) }))
      .catch(() => alive && setState({ key: clinicId, labs: [] }));
    return () => {
      alive = false;
    };
  }, [clinicId]);
  return state && state.key === clinicId ? state.labs : NO_LABS;
}

const NO_LABS: DentalLab[] = [];
