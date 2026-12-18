/**
 * The clinic's patient book, for the search. Read WHOLE, once: a capped list hides real patients
 * (the website's 2,500 cap hid 215 of them), so there is no cap here either. It is fetched when the
 * Patients tab first opens and again when it is opened after half an hour.
 */
import { collection, getDocs } from "firebase/firestore";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";

import type { Row } from "~/logic/access";
import { patientFromDoc, type PatientLite } from "~/logic/patients";

import { db } from "./firebase";
import { useSession } from "./SessionProvider";

type Slim = { id: string; data: Row };
type State = { clinicId: string; phase: "loading" | "ready" | "failed"; rows: Slim[]; at: number };
/** What the desk's Patients list shows besides the name and phone: the file number, when the file was made, insured or not. */
export type BookExtra = { fileId: string; createdMs: number; insurers: string[] };
export type Book = { phase: "idle" | "loading" | "ready" | "failed"; patients: PatientLite[]; byId: Map<string, PatientLite>; extras: Map<string, BookExtra>; open: () => void; retry: () => void };

const STALE_MS = 30 * 60 * 1000;
const Ctx = createContext<Book | null>(null);

/** Only what a list needs is kept: thousands of whole files would sit in the phone's memory for nothing. */
const KEEP = ["name", "allergies", "medicalHistory", "phone", "phoneNumber", "phoneE164", "patientPhone", "mobile", "whatsapp", "whatsApp", "contactNumber", "telephone", "primaryPhone"];
const slim = (data: Row): Row => {
  const out: Row = Object.fromEntries(KEEP.filter((k) => typeof data[k] === "string" && data[k]).map((k) => [k, data[k]]));
  if (typeof data.fileId === "string" && data.fileId) out.fileId = data.fileId;
  const made = data.createdAt as { toMillis?: () => number } | null | undefined;
  if (made && typeof made.toMillis === "function") out.createdMs = made.toMillis();
  // The insurers the patient is a member of (payer ids), and the one the file names as its usual payer.
  const insurers = data.insurance && typeof data.insurance === "object" ? Object.keys(data.insurance as object) : [];
  if (typeof data.defaultPayerId === "string" && data.defaultPayerId && data.defaultPayerId !== "private" && !insurers.includes(data.defaultPayerId)) insurers.push(data.defaultPayerId);
  if (insurers.length) out.insurers = insurers;
  return out;
};
const nameKey = (r: Slim) => String(r.data.name || "").trim().toLowerCase();

export function PatientBookProvider({ children }: { children: ReactNode }) {
  const { session, lang } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const [state, setState] = useState<State | null>(null);
  const latest = useRef<State | null>(null);
  const running = useRef("");

  const load = useCallback(
    (force: boolean) => {
      if (!clinicId || running.current === clinicId) return;
      const put = (next: State) => {
        latest.current = next;
        setState(next);
      };
      const held = () => (latest.current && latest.current.clinicId === clinicId ? latest.current : null);
      const mine = held();
      if (!force && mine && mine.phase !== "failed" && Date.now() - mine.at < STALE_MS) return;
      running.current = clinicId;
      // The list already on screen stays while the fresh one is on its way.
      if (!mine || !mine.rows.length) put({ clinicId, phase: "loading", rows: [], at: 0 });
      getDocs(collection(db, "clinics", clinicId, "patients"))
        .then((snap) => {
          const rows = snap.docs.map((d) => ({ id: d.id, data: slim(d.data() as Row) })).sort((x, y) => (nameKey(x) < nameKey(y) ? -1 : nameKey(x) > nameKey(y) ? 1 : 0));
          put({ clinicId, phase: "ready", rows, at: Date.now() });
        })
        .catch(() => {
          const now = held();
          put(now && now.rows.length ? { ...now, at: 0 } : { clinicId, phase: "failed", rows: [], at: 0 });
        })
        .finally(() => {
          running.current = "";
        });
    },
    [clinicId],
  );

  const mine = state && state.clinicId === clinicId ? state : null;
  const value = useMemo<Book>(() => {
    const patients = (mine?.rows ?? []).map((r) => patientFromDoc(r.id, r.data, lang));
    const extras = new Map<string, BookExtra>(
      (mine?.rows ?? []).map((r) => [r.id, { fileId: typeof r.data.fileId === "string" ? r.data.fileId : "", createdMs: typeof r.data.createdMs === "number" ? r.data.createdMs : 0, insurers: Array.isArray(r.data.insurers) ? (r.data.insurers as string[]) : [] }]),
    );
    return { phase: mine ? mine.phase : "idle", patients, byId: new Map(patients.map((p) => [p.id, p])), extras, open: () => load(false), retry: () => load(true) };
  }, [mine, lang, load]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePatientBook(): Book {
  const book = useContext(Ctx);
  if (!book) throw new Error("usePatientBook outside PatientBookProvider");
  return book;
}
