/**
 * Who is signed in, which clinic they are in, and which language the app speaks.
 *
 * Everything is a live listener, so a role taken away while the app is open moves the dentist out on
 * the next snapshot. The decision itself is `sessionFor` (src/logic/session.ts), which is tested.
 */
import { permissionsInClinic } from "@/lib/permissions";
import { useNetInfo } from "@react-native-community/netinfo";
import { getLocales } from "expo-localization";
import { onAuthStateChanged, signOut as firebaseSignOut } from "firebase/auth";
import { arrayRemove, arrayUnion, collection, doc, limit, onSnapshot, query, setDoc, where } from "firebase/firestore";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { clinicRolesOf, type ClinicAccess, type Row, type StaffMe } from "~/logic/access";
import { langFor, type Lang } from "~/logic/format";
import { readMotion, writeMotion, type MotionPrefs } from "~/logic/motion";
import { readSwitches, type Switches } from "~/logic/switches";
import { sessionFor, type SavedSession, type Session } from "~/logic/session";
import { APP } from "~/variant";

import { auth, db } from "./firebase";
import { signOutGoogle } from "./googleSignIn";
import { clearSavedData, getLastClinic, getSavedSession, setLastClinic, setSavedSession } from "./lastClinic";
import { dropDeviceToken } from "./push";
import { forgetToken } from "./pushMark";

/** How long live data may stay silent before the last saved session stands in (a cold start on bad signal). */
const SAVED_AFTER_MS = 6000;

type Value = {
  session: Session;
  lang: Lang;
  /** Signed in, whatever the session says — the sign-in screen shows "Checking your account…" on it. */
  uid: string | null;
  /** The signed-in person's name, for the "You signed in as …" sentence. */
  personName: string;
  access: ClinicAccess[] | null;
  /** In the clinic on screen: the role, and the permission list as the server reads it (undefined = none stored). */
  role: string;
  permissions: string[] | undefined;
  /** The alerts this person switched off for themselves in the clinic on screen (the website's own list). */
  mutes: string[];
  /** Both save on the person's own profile, as the website's settings do; false when it did not go through. */
  setLanguage: (lang: Lang) => Promise<boolean>;
  setMutes: (next: string[]) => Promise<boolean>;
  /** "Every new WhatsApp message" on this person's phones, in the clinic on screen (desk app; `newMessageAlertClinics`). */
  newMessageAlert: boolean;
  setNewMessageAlert: (on: boolean) => Promise<boolean>;
  /** Moving drawings: what this person switched off, on every phone they sign in to (`animationsOff`). */
  motion: MotionPrefs;
  setMotion: (next: MotionPrefs) => Promise<boolean>;
  /** This person's own switches (`appSwitches`): the medical-alert card, every dentist's bookings. */
  switches: Switches;
  /** The clinic has the ortho-plans add-on (the website's own switch on the clinic record). */
  orthoOn: boolean;
  setSwitch: (name: keyof Switches, on: boolean) => Promise<boolean>;
  chooseClinic: (clinicId: string) => void;
  leaveClinic: () => void;
  signOut: () => Promise<void>;
};

const Ctx = createContext<Value | null>(null);

export function useSession(): Value {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
}

const deviceLocale = (): string => {
  try {
    return getLocales()[0]?.languageTag ?? "";
  } catch {
    return "";
  }
};

export function SessionProvider({ children }: { children: ReactNode }) {
  const [authReady, setAuthReady] = useState(false);
  const [uid, setUid] = useState<string | null>(null);
  const [authName, setAuthName] = useState("");
  const [userDoc, setUserDoc] = useState<Row | null | undefined>(undefined);
  const [names, setNames] = useState<Record<string, string>>({});
  const [orthoBy, setOrthoBy] = useState<Record<string, boolean>>({});
  const [staff, setStaff] = useState<Record<string, StaffMe | null>>({});
  const [chosenClinicId, setChosen] = useState<string | null>(null);
  const [lastClinicId, setLast] = useState<string | null>(null);
  const [saved, setSaved] = useState<SavedSession | null>(null);
  const [waited, setWaited] = useState(false);
  const net = useNetInfo();

  useEffect(
    () =>
      onAuthStateChanged(auth, (user) => {
        setUserDoc(undefined);
        setNames({});
        setStaff({});
        setChosen(null);
        setLast(null);
        setSaved(null);
        setWaited(false);
        setUid(user?.uid ?? null);
        setAuthName(user?.displayName || user?.email || "");
        setAuthReady(true);
      }),
    []
  );

  // The user document, and the two small things kept on the phone for this login.
  useEffect(() => {
    if (!uid) return;
    let alive = true;
    getLastClinic(uid).then((id) => alive && setLast(id));
    getSavedSession(uid).then((s) => alive && setSaved(s));
    const timer = setTimeout(() => alive && setWaited(true), SAVED_AFTER_MS);
    const stop = onSnapshot(
      doc(db, "users", uid),
      { includeMetadataChanges: true },
      (snap) => {
        // With no signal Firestore answers "no such document" from its empty cache. That is not an
        // answer about this account: wait for the server.
        if (!snap.exists() && snap.metadata.fromCache) return;
        setUserDoc(snap.exists() ? (snap.data() as Row) : null);
      },
      (err) => {
        if (err.code === "permission-denied") setUserDoc(null);
      }
    );
    return () => {
      alive = false;
      clearTimeout(timer);
      stop();
    };
  }, [uid]);

  const roles = useMemo(() => clinicRolesOf(userDoc), [userDoc]);
  const clinicKey = roles.map((r) => r.clinicId).sort().join("|");
  const fallbackName = typeof userDoc?.name === "string" ? userDoc.name : "";

  // Per clinic: its name, and this login's row on its Team list — both live.
  useEffect(() => {
    if (!uid || !clinicKey) return;
    const ids = clinicKey.split("|");
    setNames((old) => Object.fromEntries(Object.entries(old).filter(([id]) => ids.includes(id))));
    setStaff((old) => Object.fromEntries(Object.entries(old).filter(([id]) => ids.includes(id))));
    const stops = ids.flatMap((clinicId) => [
      onSnapshot(
        doc(db, "clinics", clinicId),
        { includeMetadataChanges: true },
        (snap) => {
          if (!snap.exists() && snap.metadata.fromCache) return;
          const name = snap.exists() ? snap.data().name : "";
          setNames((old) => ({ ...old, [clinicId]: typeof name === "string" && name.trim() ? name.trim() : "Clinic" }));
          const on = snap.exists() && snap.data().features?.orthoPlans === true;
          setOrthoBy((old) => (old[clinicId] === on ? old : { ...old, [clinicId]: on }));
        },
        () => setNames((old) => ({ ...old, [clinicId]: old[clinicId] ?? "Clinic" }))
      ),
      onSnapshot(
        query(collection(db, "clinics", clinicId, "staff"), where("uid", "==", uid), limit(1)),
        { includeMetadataChanges: true },
        (snap) => {
          if (snap.empty && snap.metadata.fromCache) return;
          const row = snap.docs[0];
          const data = row?.data();
          const me: StaffMe | null = row
            ? {
                staffId: row.id,
                name: typeof data?.name === "string" && data.name.trim() ? data.name.trim() : "",
                isDentist: data?.isDentist === true,
                commissionPct: Number(data?.commissionPercentage) || 0,
              }
            : null;
          setStaff((old) => ({ ...old, [clinicId]: me }));
        },
        // A Team list this login may not read is a clinic it is not a dentist in — never a crash.
        (err) => {
          if (err.code === "permission-denied") setStaff((old) => ({ ...old, [clinicId]: null }));
        }
      ),
    ]);
    return () => stops.forEach((stop) => stop());
  }, [uid, clinicKey]);

  const access = useMemo<ClinicAccess[] | null>(() => {
    if (userDoc === undefined) return null;
    if (!roles.every((r) => r.clinicId in names && r.clinicId in staff)) return null;
    return roles.map((r) => {
      const me = staff[r.clinicId];
      return { clinicId: r.clinicId, clinicName: names[r.clinicId], role: r.role, staff: me ? { ...me, name: me.name || fallbackName } : null };
    });
  }, [userDoc, roles, names, staff, fallbackName]);

  const offline = net.isConnected === false;
  const session = useMemo(
    () => sessionFor({ authReady, uid, userDoc, access, lastClinicId, chosenClinicId, saved: offline || waited ? saved : null, app: APP, personName: fallbackName || authName }),
    [authReady, uid, userDoc, access, lastClinicId, chosenClinicId, saved, offline, waited, fallbackName, authName]
  );

  // Remember where this login got in — or forget it, the moment live data says it may not.
  const live = userDoc !== undefined && access !== null;
  const inClinic = session.phase === "in" ? session.clinicId : null;
  const inName = session.phase === "in" ? session.clinicName : "";
  const inMe = session.phase === "in" ? JSON.stringify(session.me) : "";
  const inSwitch = session.phase === "in" && session.canSwitch;
  useEffect(() => {
    if (!uid || !live) return;
    if (inClinic) {
      setLastClinic(uid, inClinic);
      setSavedSession(uid, { clinicId: inClinic, clinicName: inName, me: JSON.parse(inMe) as StaffMe, canSwitch: inSwitch });
    } else if (session.phase === "gate" && session.gate.kind !== "pick") {
      // No longer a dentist here: the saved way in AND the saved patient lists leave the phone.
      clearSavedData();
    }
    // `session` is read only for the gate kind, which changes with the values listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uid, live, inClinic, inName, inMe, inSwitch, session.phase]);

  const chooseClinic = useCallback((clinicId: string) => setChosen(clinicId), []);
  const leaveClinic = useCallback(() => {
    setLast(inClinic);
    setChosen(null);
  }, [inClinic]);
  const signOut = useCallback(async () => {
    setChosen(null);
    // While still signed in: this phone stops receiving this person's alerts.
    if (auth.currentUser) await forgetToken(auth.currentUser.uid);
    await dropDeviceToken();
    await clearSavedData();
    await signOutGoogle();
    await firebaseSignOut(auth);
  }, []);

  const lang = langFor(userDoc?.language, deviceLocale());
  const personName = fallbackName || authName;
  const clinicNow = session.phase === "in" ? session.clinicId : "";
  const role = (access ?? []).find((a) => a.clinicId === clinicNow)?.role ?? "";
  const permissions = useMemo(() => permissionsInClinic(userDoc, clinicNow), [userDoc, clinicNow]);
  const muteList = (userDoc?.notificationMutes as Record<string, unknown> | undefined)?.[clinicNow];
  const mutesKey = Array.isArray(muteList) ? muteList.filter((x) => typeof x === "string").join("|") : "";
  const mutes = useMemo(() => (mutesKey ? mutesKey.split("|") : []), [mutesKey]);
  const saveMine = useCallback(
    async (patch: Record<string, unknown>) => {
      if (!uid) return false;
      try {
        await setDoc(doc(db, "users", uid), patch, { merge: true });
        return true;
      } catch {
        return false;
      }
    },
    [uid]
  );
  const setLanguage = useCallback((next: Lang) => saveMine({ language: next }), [saveMine]);
  // Per clinic, merged: muting at one clinic leaves the other clinic's list alone.
  const setMutes = useCallback((next: string[]) => (clinicNow ? saveMine({ notificationMutes: { [clinicNow]: next } }) : Promise.resolve(false)), [saveMine, clinicNow]);
  const newMsgList = userDoc?.newMessageAlertClinics;
  const newMessageAlert = !!clinicNow && Array.isArray(newMsgList) && newMsgList.includes(clinicNow);
  // One list of clinics: switching it on here leaves the person's other clinics as they were.
  const setNewMessageAlert = useCallback(
    (on: boolean) => (clinicNow ? saveMine({ newMessageAlertClinics: on ? arrayUnion(clinicNow) : arrayRemove(clinicNow) }) : Promise.resolve(false)),
    [saveMine, clinicNow]
  );
  const offList = userDoc?.animationsOff;
  const offKey = Array.isArray(offList) ? offList.filter((x) => typeof x === "string").join("|") : "";
  const motion = useMemo(() => readMotion(offKey ? offKey.split("|") : []), [offKey]);
  const setMotion = useCallback((next: MotionPrefs) => saveMine({ animationsOff: writeMotion(next) }), [saveMine]);
  const rawSwitches = userDoc?.appSwitches as Record<string, unknown> | undefined;
  const hideRaw = rawSwitches?.hideAlert;
  const allRaw = rawSwitches?.allBookings;
  const switches = useMemo(() => readSwitches({ hideAlert: hideRaw, allBookings: allRaw }, role), [hideRaw, allRaw, role]);
  const orthoOn = session.phase === "in" && orthoBy[session.clinicId] === true;
  // Merged: flipping one switch leaves the other as it was.
  const setSwitch = useCallback((name: keyof Switches, on: boolean) => saveMine({ appSwitches: { [name]: on } }), [saveMine]);
  const value = useMemo<Value>(
    () => ({ session, lang, uid, personName, access, role, permissions, mutes, setLanguage, setMutes, newMessageAlert, setNewMessageAlert, motion, setMotion, switches, orthoOn, setSwitch, chooseClinic, leaveClinic, signOut }),
    [session, lang, uid, personName, access, role, permissions, mutes, setLanguage, setMutes, newMessageAlert, setNewMessageAlert, motion, setMotion, switches, orthoOn, setSwitch, chooseClinic, leaveClinic, signOut]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
