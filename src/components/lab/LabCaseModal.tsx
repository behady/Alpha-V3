"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { getDoc, getDocs, limit, orderBy, query } from "firebase/firestore";
import { Loader2, Search, X, FlaskConical, Info, Trash2, ChevronDown, Camera, Send, Check } from "lucide-react";
import SuggestInput from "@/components/shared/SuggestInput";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import { useAuth } from "@/context/AuthContext";
import Protect from "@/components/Protect";
import { compressImage } from "@/components/clinical-notes/utils";
import { notifyLabCaseRequested, notifyLabChangeAnswered, notifyLabChangeRequested } from "@/lib/labNotify";
import LabTeethPicker from "@/components/lab/LabTeethPicker";
import LabBridgeField from "@/components/lab/LabBridgeField";
import LabOrderCreated from "@/components/lab/LabOrderCreated";
import ShadeButtons from "@/components/lab/ShadeButtons";
import { bridgeGaps, bridgeRuns, bridgeWorkApplies, cleanPontics, suggestBridge } from "@/lib/labBridge";
import { prefillFromPast } from "@/lib/labPrefill";
import type { LabCarry } from "@/lib/labBag";
import { MoneyApiError, setProcedureLabFee } from "@/lib/moneyApi";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { localYmd } from "@/lib/clinicDate";
import { matchesTokenizedSubstring, patientMatchesSearch } from "@/lib/flexibleSearch";
import { useClinic } from "@/context/ClinicContext";
import { findLabByName, labPriceFor, labsWithCaseLabs, makeLabId, type DentalLab } from "@/lib/dentalLabs";
import {
  LAB_CASES_COLLECTION,
  ABUTMENT_OPTIONS,
  GUIDE_TYPE_OPTIONS,
  GUM_SHADE_SUGGESTIONS,
  LAB_WORK_TYPES,
  RETENTION_OPTIONS,
  CERVICAL_SHADES,
  formatPalmerShorthand,
  hasPrimaryTeeth,
  parseToothInput,
  addDays,
  resolveWorkType,
  toLabCase,
  treatmentLinkFromSeed,
  workTypeFor,
  workTypeLabel,
  BRIDGE_KINDS,
  canAskLabChange,
  shadePhotoAllowed,
  shadePhotoUploadType,
  type LabCase,
  type LabBridgeKind,
  type LabCaseSeed,
  type LabChangeRequest,
  type LabShadePhoto,
} from "@/lib/labCases";
import {
  addLabToDirectory,
  advanceLabCase,
  askLabChange,
  createLabCase,
  decideLabChange,
  deleteLabCase,
  updateLabCase,
  uploadLabShadePhoto,
} from "@/lib/labCaseWrite";
import type { ClinicBranch } from "@/lib/clinicLocations";
import { branchCodeFor } from "@/lib/labCases";

type PatientLite = { id: string; name: string; phone?: string; fileId?: string };
type StaffLite = { id: string; name: string };

type Props = {
  open: boolean;
  onClose: () => void;
  /** Present when editing; absent when raising a new case. */
  existing?: LabCase | null;
  /** Prefill for a case raised straight off a saved treatment. */
  seed?: LabCaseSeed | null;
  labs: DentalLab[];
  branches: ClinicBranch[];
  defaultBranchId: string;
  currentUserName?: string;
  onSaved: (result: { id: string; code: string; isNew: boolean }) => void;
  /**
   * One visit, one bag (see labBag.ts). All optional: only the patient file, where one sitting can
   * leave several treatments waiting for an order, passes them.
   */
  /** Answers carried from the order raised just before this one, for a new order only. */
  carry?: LabCarry | null;
  /** Orders already raised in this sitting, shown with the new one's code. */
  earlier?: LabCase[];
  /** The next treatment still waiting for its order, offered from the code screen. */
  next?: LabCaseSeed | null;
  /** Move on to `next`. The caller swaps `seed`; this form stays open and starts again. */
  onNext?: (made: LabCase) => void;
};

const INPUT =
  "w-full px-3 py-2.5 bg-surface border border-line rounded-xl text-sm font-bold text-slate-700 placeholder:text-slate-400 focus:outline-none focus:border-sky-500 focus:ring-4 focus:ring-sky-500/10 transition-all";
const LABEL = "block text-[11px] font-black uppercase tracking-wider text-ink-muted mb-1.5";



/** The part of a name that goes on paper. Handles "Dr. " prefixes and extra whitespace. */
/** A shade photo ready to upload: shrunk to JPEG, or the original under its real image type. */
type PreparedPhoto = { name: string; blob: Blob; contentType: string; ext: string };

function firstNameOf(full: string): string {
  const cleaned = String(full || "").replace(/^(dr\.?|د\.?|الدكتور)\s+/i, "").trim();
  return cleaned.split(/\s+/)[0] || cleaned;
}

export default function LabCaseModal({
  open,
  onClose,
  existing,
  seed,
  labs,
  branches,
  defaultBranchId,
  currentUserName,
  onSaved,
  carry,
  earlier,
  next,
  onNext,
}: Props) {
  const { language } = useLanguage();
  const { showToast, confirm } = useUI();
  const { isAdmin, clinicId } = useClinic();
  const { user } = useAuth();
  const isAr = language === "ar";
  const isEdit = Boolean(existing);
  /** A dentist's clinical-only order (W9): the desk adds the lab, price and due date, then sends it. */
  const isRequested = existing?.status === "requested";

  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // --- form state ---------------------------------------------------------
  /**
   * The lab and the work are both TYPED, with suggestions, rather than picked from a list.
   *
   * A pick-list made the form a dead end for a clinic that had not filled Settings in first, and
   * for every piece of work the catalogue did not happen to name. A typed lab that is new is added
   * to the lab list on save; typed work that is not in the catalogue is stored as its own name.
   */
  const [labText, setLabText] = useState("");
  const [branchId, setBranchId] = useState("");
  const [workText, setWorkText] = useState("");
  const workType = resolveWorkType(workText);
  const [workDescription, setWorkDescription] = useState("");
  const [units, setUnits] = useState("");
  const [teethText, setTeethText] = useState("");
  /** FDI numbers. The picker and the text box are both views onto this. */
  const [teeth, setTeeth] = useState<number[]>([]);
  /** Whether the child's grid is showing. Opens itself when a case already has primary teeth. */
  const [showPrimaryTeeth, setShowPrimaryTeeth] = useState(false);
  const [bodyShade, setBodyShade] = useState("");
  const [cervicalShade, setCervicalShade] = useState("");
  const [gumShade, setGumShade] = useState("");
  const [material, setMaterial] = useState("");
  const [implantSystem, setImplantSystem] = useState("");
  const [implantPlatform, setImplantPlatform] = useState("");
  const [abutmentType, setAbutmentType] = useState("");
  const [retention, setRetention] = useState("");
  const [guideType, setGuideType] = useState("");
  const [sleeveSystem, setSleeveSystem] = useState("");
  const [notes, setNotes] = useState("");
  // --- W9: bridge kind, shade photo, change requests ------------------------
  const [bridgeKind, setBridgeKind] = useState<LabBridgeKind | "">("");
  const [shadePhoto, setShadePhoto] = useState<LabShadePhoto | null>(null);
  /** A photo picked for an order not saved yet: it goes up once the case has an id. */
  const [pendingPhoto, setPendingPhoto] = useState<PreparedPhoto | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [changeList, setChangeList] = useState<LabChangeRequest[]>([]);
  const [changeText, setChangeText] = useState("");
  const [changeBusy, setChangeBusy] = useState("");
  const [agreedPrice, setAgreedPrice] = useState("");
  const [sentVia, setSentVia] = useState<"driver" | "digital">("driver");
  const [needsTryIn, setNeedsTryIn] = useState(false);
  const [dueDate, setDueDate] = useState("");
  const [sendNow, setSendNow] = useState(true);
  /** "More details" — closed every time the form opens. */
  const [moreOpen, setMoreOpen] = useState(false);
  /**
   * Bridge or separate crowns. `null` means nobody has chosen yet, so the form follows what the
   * patient's chart says; a tap on the switch or on a tooth makes it the person's own answer.
   */
  const [bridgeChoice, setBridgeChoice] = useState<boolean | null>(null);
  const [ponticChoice, setPonticChoice] = useState<number[] | null>(null);
  /** The order just created, shown with its code until the person says they are done. */
  const [created, setCreated] = useState<LabCase | null>(null);

  // --- patient + doctor pickers -------------------------------------------
  const [patientId, setPatientId] = useState("");
  const [patientName, setPatientName] = useState("");
  const [patientPhone, setPatientPhone] = useState("");
  const [patientQuery, setPatientQuery] = useState("");
  const [patients, setPatients] = useState<PatientLite[]>([]);
  const [patientsLoaded, setPatientsLoaded] = useState(false);
  const [doctorId, setDoctorId] = useState("");
  const [doctorName, setDoctorName] = useState("");
  const [staff, setStaff] = useState<StaffLite[]>([]);

  const wt = workTypeFor(workType);

  /**
   * What this clinic has actually typed before, read back from its recent cases: the labs it sends
   * to, the work it names that the catalogue does not, and its implant systems.
   *
   * The user pushed back on configuring lists up front, and they were right to: each of these is a
   * fact the clinic already demonstrates every time it raises an order. So the fields learn.
   *
   * Loaded here rather than passed in, because this modal opens from two places — the lab board
   * and the prompt after a treatment is saved — and suggestions owned by one of them silently do
   * nothing in the other. A lab only an assistant has typed is on its cases and nowhere else (the
   * lab list is Admin-only to write), so this is also how the next order finds that lab again.
   */
  const [pastCases, setPastCases] = useState<
    { labId: string; labName: string; workType: string; workDescription: string; implantSystem: string }[]
  >([]);
  /** True once that read has answered, with cases or without: only then can the form offer a lab. */
  const [pastReady, setPastReady] = useState(false);
  /**
   * A ref, not state.
   *
   * As state it was in this effect's own dependency array, so setting it re-ran the effect — which
   * fired the previous cleanup, flipped `cancelled` to true, and threw away the reply to the fetch
   * that was still in flight. The suggestions could never arrive.
   */
  const pastLoaded = useRef(false);

  useEffect(() => {
    if (!open || pastLoaded.current) return;
    let cancelled = false;
    let answered = false;
    pastLoaded.current = true;
    getDocs(query(getClinicCollection(LAB_CASES_COLLECTION), orderBy("codeNumber", "desc"), limit(300)))
      .then((snap) => {
        answered = true;
        if (cancelled) return;
        setPastCases(
          snap.docs.map((d) => {
            const data = d.data() as Record<string, unknown>;
            return {
              labId: String(data.labId || "").trim(),
              labName: String(data.labName || "").trim(),
              workType: String(data.workType || "").trim(),
              workDescription: String(data.workDescription || "").trim(),
              implantSystem: String(data.implantSystem || "").trim(),
            };
          })
        );
        setPastReady(true);
      })
      .catch(() => {
        answered = true;
        if (!cancelled) setPastReady(true);
        // Suggestions are a convenience. Every field is free text either way, so a failed read
        // costs nothing a person cannot type.
      });
    return () => {
      cancelled = true;
      // Closed before the reply landed: let the next opening ask again, or the form would never
      // learn this clinic's labs for as long as the page stays open.
      if (!answered) pastLoaded.current = false;
    };
  }, [open]);

  const implantSuggestions = useMemo(
    () => [...new Set(pastCases.map((c) => c.implantSystem).filter(Boolean))].sort(),
    [pastCases]
  );

  /** Every lab this form can match a typed name against: the lab list, then the labs on past cases. */
  const knownLabs = useMemo(() => {
    const fromCases = existing ? [...pastCases, { labId: existing.labId, labName: existing.labName }] : pastCases;
    return labsWithCaseLabs(labs, fromCases);
  }, [labs, pastCases, existing]);

  /** The catalogue in the reader's language, then the clinic's own names for work. */
  const workSuggestions = useMemo(() => {
    const catalogue = LAB_WORK_TYPES.map((w) => (isAr ? w.ar : w.en));
    const own = pastCases.map((c) => c.workType).filter((t) => t && !LAB_WORK_TYPES.some((w) => w.id === t));
    return [...new Set([...catalogue, ...own])];
  }, [pastCases, isAr]);

  /**
   * Load patients and staff once the modal is first opened, not on mount.
   *
   * The board renders this component alongside the list, and a clinic with four thousand patients
   * should not pay for that read every time somebody opens the lab page to look at a case.
   */
  useEffect(() => {
    if (!open || patientsLoaded) return;
    let cancelled = false;
    (async () => {
      try {
        const [pSnap, sSnap] = await Promise.all([
          getDocs(query(getClinicCollection("patients"), limit(3000))),
          getDocs(query(getClinicCollection("staff"), limit(200))),
        ]);
        if (cancelled) return;
        setPatients(
          pSnap.docs.map((d) => {
            const data = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              name: String(data.name || ""),
              phone: String(data.phone || ""),
              fileId: String(data.fileId || ""),
            };
          })
        );
        setStaff(
          sSnap.docs
            .map((d) => ({ id: d.id, name: String((d.data() as Record<string, unknown>).name || "") }))
            .filter((s) => s.name)
        );
      } catch {
        // A failed patient list is not a reason to block a standalone case: the name can be
        // typed. Silently degrading beats a modal that refuses to open.
      } finally {
        if (!cancelled) setPatientsLoaded(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, patientsLoaded]);

  /**
   * Seed the form once per opening, from either the record or the treatment that raised it.
   *
   * Guarded by a ref rather than left to the dependency array. The array has to name `labs` and
   * `seed`, and in the clinical-notes path the lab directory is fetched lazily WHEN the prompt
   * appears — so it can easily arrive a second after the form is already open, change identity,
   * re-run this effect and wipe everything the assistant has typed. Keying on "which record is
   * this" makes a late-arriving prop a no-op instead.
   */
  const seededFor = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      seededFor.current = null;
      setCreated(null);
      return;
    }
    // A new order is told apart by the treatment it is for, so moving on to the next treatment
    // in the same sitting starts the form again instead of keeping the last one's answers.
    const key = existing?.id || `new:${seed?.clinicalNoteId || ""}`;
    if (seededFor.current === key) return;
    seededFor.current = key;
    setMoreOpen(false);

    const src = existing;
    setLabText(src?.labName || carry?.labName || (labs.length === 1 ? labs[0].name : ""));
    setBranchId(src?.branchId || seed?.branchId || defaultBranchId || "");
    setWorkText(src?.workType ? workTypeLabel(src.workType, language) : "");
    setWorkDescription(src?.workDescription || seed?.workDescription || "");
    setUnits(src?.units != null ? String(src.units) : seed?.units != null ? String(seed.units) : "");
    const seededTeeth = src?.teeth?.length ? src.teeth : seed?.teeth || [];
    setTeeth(seededTeeth);
    setTeethText(formatPalmerShorthand(seededTeeth));
    // A paediatric case opens on the grid that can actually show it.
    setShowPrimaryTeeth(hasPrimaryTeeth(seededTeeth));
    // An order being edited keeps what it says. A new one follows the patient's chart.
    setBridgeChoice(src ? src.bridge === true : null);
    setPonticChoice(src ? src.pontics || [] : null);
    // The same patient, the same sitting, the same bag: the shade and the day it comes back are
    // offered from the order before. A work type with no shade drops it again on save.
    setBodyShade((src ? src.bodyShade : carry?.bodyShade) || "");
    setCervicalShade((src ? src.cervicalShade : carry?.cervicalShade) || "");
    setGumShade(src?.gumShade || "");
    setMaterial(src?.material || "");
    setImplantSystem(src?.implantSystem || "");
    setImplantPlatform(src?.implantPlatform || "");
    setAbutmentType(src?.abutmentType || "");
    setRetention(src?.retention || "");
    setGuideType(src?.guideType || "");
    setSleeveSystem(src?.sleeveSystem || "");
    setBridgeKind(src?.bridgeKind || "");
    setShadePhoto(src?.shadePhoto || null);
    setPendingPhoto(null);
    setChangeList(src?.changeRequests || []);
    setChangeText("");
    setNotes(src?.notes || "");
    const seededAgreed = src
      ? src.agreedPrice
        ? String(src.agreedPrice)
        : ""
      : seed?.agreedPrice
        ? String(Math.round(seed.agreedPrice))
        : "";
    // Kept so the lab-price effect can fall back to it when the chosen lab has no agreed rate for
    // this work, instead of leaving a figure that belonged to a different lab.
    seededPrice.current = seededAgreed;
    setAgreedPrice(seededAgreed);
    setSentVia(src?.sentVia || (workTypeFor(src?.workType || "zirconia").digitalByDefault ? "digital" : "driver"));
    setNeedsTryIn(src ? src.needsTryIn : false);
    setDueDate((src ? src.dueDate : carry?.dueDate) || "");
    setSendNow(src ? src.status !== "draft" : carry ? carry.sendNow : true);
    setPatientId(src?.patientId || seed?.patientId || "");
    setPatientName(src?.patientName || seed?.patientName || "");
    setPatientPhone(src?.patientPhone || seed?.patientPhone || "");
    setPatientQuery("");
    setDoctorId(src?.doctorId || seed?.doctorId || "");
    setDoctorName(src?.doctorName || seed?.doctorName || "");
  }, [open, existing, seed, carry, defaultBranchId, labs, language]);

  /**
   * The work type and the lab, offered for an order raised from a treatment.
   *
   * The treatment's name says what the work is, and the clinic's last order for it says where it
   * goes (see labPrefill.ts). Once per opening, after the past orders have answered, and only into
   * a box that is still empty: something a person typed is never replaced.
   */
  const prefilledFor = useRef<string | null>(null);

  useEffect(() => {
    if (!open) {
      prefilledFor.current = null;
      return;
    }
    const key = `new:${seed?.clinicalNoteId || ""}`;
    if (isEdit || !pastReady || prefilledFor.current === key) return;
    prefilledFor.current = key;
    const offer = prefillFromPast(pastCases, seed?.workDescription);
    if (offer.workType) setWorkText((typed) => (typed.trim() ? typed : workTypeLabel(offer.workType, language)));
    if (offer.labName) setLabText((typed) => (typed.trim() ? typed : offer.labName));
  }, [open, isEdit, pastReady, pastCases, seed, language]);

  /**
   * Picking a work type re-applies that type's defaults — but only when raising a new case.
   *
   * On an edit these would overwrite the answers already recorded on a real case that is out at a
   * lab, which is worse than an unhelpful default.
   */
  useEffect(() => {
    if (!open || isEdit) return;
    const t = workTypeFor(workType);
    setNeedsTryIn(t.tryInByDefault);
    setSentVia(t.digitalByDefault ? "digital" : "driver");
  }, [workType, open, isEdit]);

  /**
   * A clinic with exactly one lab should never have to pick it.
   *
   * Separate from the seeding effect above, which now runs once per opening and so would miss a
   * directory that finished loading after the form appeared — the very case this covers.
   */
  useEffect(() => {
    if (!open || isEdit || labText || labs.length !== 1) return;
    setLabText(labs[0].name);
    // labText is left out on purpose: with it, clearing the box to type another lab refilled it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isEdit, labs]);

  /**
   * What this treatment was actually charged for its lab work.
   *
   * Read on demand for the one case being looked at, rather than swept across the whole board:
   * the person who can judge whether a correction is right is the person with the case open in
   * front of them, and a batch screen of "17 treatments disagree" invites clicking Apply on all of
   * them without reading any.
   */
  const [bookedLabFee, setBookedLabFee] = useState<number | null>(null);
  const [correcting, setCorrecting] = useState(false);

  useEffect(() => {
    if (!open || !existing?.ledgerId) {
      setBookedLabFee(null);
      return;
    }
    let cancelled = false;
    getDoc(getClinicDoc("ledger", existing.ledgerId))
      .then((snap) => {
        if (cancelled) return;
        setBookedLabFee(snap.exists() ? Number(snap.data()?.labFee) || 0 : null);
      })
      .catch(() => {
        // A charge that cannot be read is one this screen simply will not offer to correct.
      });
    return () => {
      cancelled = true;
    };
  }, [open, existing?.ledgerId]);

  const agreedNumber = Number(agreedPrice) || 0;
  // A piastre of rounding is not a correction worth offering anybody.
  const feeDrift =
    bookedLabFee !== null && agreedNumber > 0 && Math.abs(agreedNumber - bookedLabFee) >= 1
      ? Number((agreedNumber - bookedLabFee).toFixed(2))
      : 0;

  const applyFeeCorrection = async () => {
    if (!existing?.ledgerId || !feeDrift) return;
    setCorrecting(true);
    try {
      await setProcedureLabFee(
        existing.ledgerId,
        agreedNumber,
        `Agreed with ${existing.labName || "the lab"} on case ${existing.code}`
      );
      setBookedLabFee(agreedNumber);
      showToast(
        isAr
          ? "اتعدلت تكلفة المعمل، والعمولة اتحسبت من جديد"
          : "Lab cost corrected, and the commission recalculated",
        "success"
      );
    } catch (err) {
      console.error("Lab fee correction failed", err);
      showToast(
        err instanceof MoneyApiError
          ? err.message
          : isAr ? "فشل التعديل" : "Could not correct it",
        "error"
      );
    } finally {
      setCorrecting(false);
    }
  };

  /** The known lab the typed name matches, or null while it names a new one. */
  const selectedLab = useMemo(() => findLabByName(knownLabs, labText), [knownLabs, labText]);
  const labNames = useMemo(() => knownLabs.map((l) => l.name), [knownLabs]);

  /** The lab's usual turnaround fills the due date in — the reason it is worth recording. */
  /**
   * The price this lab charges for this kind of work.
   *
   * Keyed on the lab AND the work type, so it re-runs exactly when one of the two things that
   * determine a price changes — and never while somebody is typing in the box.
   *
   * The seeded estimate is remembered rather than discarded: when the chosen lab has no agreed
   * price for this work, the field falls back to the clinic's own `estimatedLabFee` from the
   * treatment that raised the order. Leaving another lab's figure sitting under a new lab's name
   * is the failure to avoid — it looks agreed when nobody agreed it.
   */
  const seededPrice = useRef<string>("");

  useEffect(() => {
    if (!open || isEdit) return;
    const agreed = labPriceFor(selectedLab, workType);
    if (agreed !== null) {
      setAgreedPrice(String(agreed));
    } else if (selectedLab) {
      setAgreedPrice(seededPrice.current);
    }
  }, [selectedLab, workType, open, isEdit]);

  useEffect(() => {
    if (!open || isEdit) return;
    // Switching to a lab that has no recorded turnaround CLEARS the date rather than leaving it.
    // A date derived from a different lab's schedule, still sitting in the box under a new lab's
    // name, is worse than an empty field: it looks agreed when nobody agreed it.
    if (!selectedLab?.turnaroundDays) {
      if (selectedLab) setDueDate("");
      return;
    }
    setDueDate(addDays(localYmd(), selectedLab.turnaroundDays));
  }, [selectedLab, open, isEdit]);

  const patientMatches = useMemo(() => {
    const q = patientQuery.trim();
    if (q.length < 2) return [];
    return patients
      .filter((p) => patientMatchesSearch(q, p.name, p.phone) || matchesTokenizedSubstring(p.fileId || "", q))
      .slice(0, 8);
  }, [patientQuery, patients]);

  /**
   * The chart and the text box are two views of one selection, kept in step in both directions.
   *
   * `teeth` is the truth. Clicking the chart rewrites the box in Palmer; typing in the box
   * re-reads the selection, in whichever notation was typed. Deriving one from the other with a
   * memo would have made the chart read-only, and storing them independently would have let them
   * disagree — which on a lab order means the diagram and the written line name different teeth.
   */
  const setTeethBoth = (next: number[]) => {
    setTeeth(next);
    // Shorthand, not the bracket glyphs: this is a box somebody edits, and `UR3` can be
    // typed on any keyboard while `3┘` cannot. The drawn brackets live in the picker.
    setTeethText(formatPalmerShorthand(next));
  };

  const setTeethFromText = (value: string) => {
    setTeethText(value);
    setTeeth(parseToothInput(value));
  };

  /**
   * Separate crowns or a bridge, and which teeth the bridge replaces.
   *
   * An implant crown is left out of the guessing: there the missing tooth is where the implant
   * stands, not a gap being bridged, so only a person can say those crowns are joined.
   */
  const chartMissing = useMemo(
    () => (isEdit || wt.implant ? [] : seed?.missingTeeth || []),
    [isEdit, wt.implant, seed]
  );
  const bridgeApplies = bridgeWorkApplies(workType);
  const chartBridge = useMemo(() => suggestBridge(teeth, chartMissing), [teeth, chartMissing]);
  const bridgeOn = bridgeApplies && bridgeRuns(teeth).length > 0 && (bridgeChoice ?? chartBridge.bridge);
  const pontics = bridgeOn ? cleanPontics(teeth, ponticChoice ?? chartBridge.pontics) : [];
  const bridgeGapTeeth = bridgeApplies ? bridgeGaps(teeth, chartMissing) : [];

  const togglePontic = (tooth: number) => {
    setPonticChoice(pontics.includes(tooth) ? pontics.filter((t) => t !== tooth) : [...pontics, tooth]);
  };

  /** Take the chart's missing teeth into the order, as the bridge's pontics. */
  const addBridgeGaps = () => {
    const next = [...teeth, ...bridgeGapTeeth];
    // The unit count follows only while it was simply the number of teeth.
    if (units.trim() === String(teeth.length)) setUnits(String(next.length));
    setBridgeChoice(true);
    setPonticChoice([...pontics, ...bridgeGapTeeth]);
    setTeethBoth(next);
  };

  const branch = branches.find((b) => b.id === branchId) || null;
  const branchIndex = branch ? branches.indexOf(branch) : 0;
  const previewCode = `${branchCodeFor(branch, branchIndex)}-####`;

  // A desk order may be saved without a lab; sending it needs one, as every order always has.
  const canSave = (isRequested || Boolean(labText.trim())) && Boolean(workType) && !saving;
  /** "Send to the desk": the dentist's part only. The desk adds the lab, price and due date. */
  const canSendToDesk = Boolean(workType) && !saving;

  /** Shrunk in the browser first (a phone photo is 4-8 MB), then uploaded under the clinic's lab folder. */
  /**
   * Shrunk in the browser (a phone photo is 4-8 MB). One the browser cannot read goes up as it is
   * under its real type, if that is a JPEG/PNG/WebP; anything else is refused (null).
   */
  const preparePhoto = async (file: File): Promise<PreparedPhoto | null> => {
    try {
      const blob = await compressImage(file, 1600, 0.85);
      return { name: file.name, blob, ...(shadePhotoUploadType(true, file.type) as { contentType: string; ext: string }) };
    } catch {
      const kind = shadePhotoUploadType(false, file.type);
      return kind ? { name: file.name, blob: file, ...kind } : null;
    }
  };

  const putShadePhoto = (caseId: string, photo: PreparedPhoto): Promise<LabShadePhoto> =>
    uploadLabShadePhoto(clinicId, caseId, photo.blob, { contentType: photo.contentType, ext: photo.ext }, currentUserName || user?.name || "");

  const pickShadePhoto = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      showToast(isAr ? "اختار صورة" : "Pick a photo", "error");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      showToast(isAr ? "الصورة أكبر من 20 ميجا" : "The photo is larger than 20 MB", "error");
      return;
    }
    setPhotoBusy(true);
    const prepared = await preparePhoto(file);
    if (!prepared) {
      setPhotoBusy(false);
      showToast(isAr ? "نوع الصورة ده مينفعش — صوّرها JPG أو PNG." : "This photo type can't be used — take a JPG/PNG.", "error");
      return;
    }
    if (!existing) {
      setPendingPhoto(prepared);
      setPhotoBusy(false);
      return;
    }
    try {
      setShadePhoto(await putShadePhoto(existing.id, prepared));
      showToast(isAr ? "اتحفظت صورة اللون" : "Shade photo saved", "success");
    } catch (err) {
      console.error("Shade photo upload failed", err);
      showToast(isAr ? "فشل رفع الصورة" : "Photo upload failed", "error");
    } finally {
      setPhotoBusy(false);
    }
  };

  const askChange = async () => {
    if (!existing || !changeText.trim()) return;
    setChangeBusy("ask");
    try {
      const made = await askLabChange(existing.id, changeText, { uid: user?.uid || "", name: currentUserName || user?.name || "" });
      setChangeList((list) => [...list, made]);
      setChangeText("");
      void notifyLabChangeRequested(clinicId, existing.id, made.id);
      showToast(isAr ? "اتبعت طلب التعديل للاستقبال" : "Change request sent to the desk", "success");
    } catch (err) {
      console.error("Change request failed", err);
      showToast(
        err instanceof Error && err.message === "NOT_AT_LAB"
          ? isAr ? "الحالة مش في المعمل دلوقتي" : "The case is not at the lab any more"
          : isAr ? "فشل الطلب — راجع صلاحياتك" : "Could not send it — check your permissions",
        "error"
      );
    } finally {
      setChangeBusy("");
    }
  };

  const answerChange = async (request: LabChangeRequest, decision: "done" | "declined") => {
    if (!existing) return;
    setChangeBusy(request.id);
    try {
      const answered = await decideLabChange(existing.id, request.id, decision, currentUserName || user?.name || "");
      setChangeList((list) => list.map((r) => (r.id === answered.id ? answered : r)));
      void notifyLabChangeAnswered(clinicId, existing.id, answered.id);
    } catch (err) {
      console.error("Change answer failed", err);
      showToast(
        err instanceof Error && err.message === "NOT_PENDING"
          ? isAr ? "الطلب ده اتردّ عليه خلاص" : "This request was already answered"
          : isAr ? "فشل الحفظ — راجع صلاحياتك" : "Save failed — check your permissions",
        "error"
      );
    } finally {
      setChangeBusy("");
    }
  };

  /**
   * How many folded fields somebody actually typed into, so an edited order never hides detail
   * behind a closed section without saying so. Fields that fill themselves in (branch, dentist,
   * units, how it leaves, try-in) are not counted — they are always "filled".
   */
  const foldedFilled = [
    workDescription,
    wt.cervicalShade ? cervicalShade : "",
    wt.gumShade ? gumShade : "",
    material,
    wt.implant ? implantSystem : "",
    wt.implant ? implantPlatform : "",
    wt.implant && !wt.guide ? abutmentType : "",
    wt.implant && !wt.guide ? retention : "",
    wt.guide ? guideType : "",
    wt.guide ? sleeveSystem : "",
  ].filter((v) => String(v || "").trim()).length;

  /**
   * The lab this order goes to, adding it to the lab list when the name is new.
   *
   * Only an Admin can write the lab list. For anyone else — or if that write fails — the new lab
   * still gets an id and lives on the case, and `labsWithCaseLabs` finds it from there.
   */
  const resolveLab = async (): Promise<{ id: string; name: string }> => {
    const name = labText.trim().replace(/\s+/g, " ");
    if (selectedLab) return selectedLab;
    // An edit that kept the case's own lab, renamed in the lab list since, is still that lab.
    if (existing?.labId && name.toLowerCase() === existing.labName.trim().toLowerCase()) {
      return { id: existing.labId, name: existing.labName };
    }
    if (isAdmin) {
      try {
        return await addLabToDirectory(name);
      } catch (err) {
        console.error("Adding the lab to the lab list failed", err);
      }
    }
    return { id: makeLabId(), name };
  };

  /**
   * `requested`: a new order sent to the desk without a lab (W9). `send`: a desk order completed
   * and sent to the lab. Plain: as always (an existing desk order may be saved without a lab).
   */
  const handleSave = async (mode?: "requested" | "send") => {
    const labOptional = mode === "requested" || (isRequested && mode !== "send");
    if (!labText.trim() && !labOptional) {
      showToast(isAr ? "اكتب اسم المعمل" : "Type the lab's name", "error");
      return;
    }
    if (!workType) {
      showToast(isAr ? "اكتب نوع الشغل" : "Type the kind of work", "error");
      return;
    }
    setSaving(true);
    try {
      const lab = labText.trim() ? await resolveLab() : { id: "", name: "" };
      const common = {
        labId: lab.id,
        labName: lab.name,
        workType,
        workDescription: workDescription.trim(),
        // Zero rather than undefined when the box is empty or the work type has no unit count.
        // `compact()` in updateLabCase drops undefined, so an emptied field would otherwise leave
        // the old number in place — a crown edited down from three units to none still billing as
        // three. Zero is written, read back as "no count", and printed as nothing.
        units: wt.units && units.trim() ? Number(units) : 0,
        teeth,
        // Only when it is, or was, a bridge: an old order of separate crowns is saved as it was.
        ...(bridgeOn || existing?.bridge ? { bridge: bridgeOn, pontics } : {}),
        // W9: only when somebody picked a kind on a bridge; an order without one stays without.
        ...(bridgeOn && bridgeKind ? { bridgeKind } : {}),
        // Cleared per work type rather than kept: a case switched from a crown to a surgical guide
        // must not carry a shade the printed order would then hide but the record still claims.
        bodyShade: wt.bodyShade ? bodyShade : "",
        cervicalShade: wt.cervicalShade ? cervicalShade : "",
        gumShade: wt.gumShade ? gumShade : "",
        material: material.trim(),
        implantSystem: wt.implant ? implantSystem.trim() : "",
        implantPlatform: wt.implant ? implantPlatform.trim() : "",
        abutmentType: wt.implant ? abutmentType : "",
        retention: wt.implant ? retention : "",
        guideType: wt.guide ? guideType : "",
        sleeveSystem: wt.guide ? sleeveSystem.trim() : "",
        notes: notes.trim(),
        agreedPrice: Number(agreedPrice) || 0,
        sentVia,
        needsTryIn,
        dueDate: dueDate || "",
        patientId: patientId || "",
        patientName: patientName.trim(),
        patientFirstName: firstNameOf(patientName),
        patientPhone: patientPhone.trim(),
        doctorId: doctorId || "",
        doctorName: doctorName.trim(),
      };

      if (existing) {
        // Fields the user may legitimately have emptied have to reach Firestore as "" rather than
        // being dropped, or the previous value survives the save and the screen quietly disagrees
        // with the record. Every optional string on the form is listed — including the two ids,
        // because detaching a patient or a dentist from a case is a real edit and "" is how it is
        // expressed. `units` is not here: it is written as a number (0 when cleared) above.
        const clearable = [
          "bodyShade", "cervicalShade", "gumShade", "material", "implantSystem", "implantPlatform",
          "abutmentType", "retention", "guideType", "sleeveSystem", "notes", "workDescription",
          "dueDate", "patientPhone", "doctorName", "patientName", "patientFirstName",
          "patientId", "doctorId",
        ].filter((k) => !String((common as Record<string, unknown>)[k] ?? "").trim());
        // A kind that was there and is no longer picked is cleared, never left behind.
        if (existing.bridgeKind && !(bridgeOn && bridgeKind)) clearable.push("bridgeKind");

        await updateLabCase(existing.id, common as Partial<LabCase>, clearable);
        if (mode === "send" && isRequested) {
          // The desk completed the dentist's order: the same send every draft takes.
          const sending: LabCase = { ...existing, ...common };
          await advanceLabCase(sending, "at_lab", { by: currentUserName });
          showToast(isAr ? `${existing.code} اتبعتت للمعمل` : `${existing.code} sent to the lab`, "success");
        } else {
          showToast(isAr ? "تم حفظ الحالة" : "Case saved", "success");
        }
        onSaved({ id: existing.id, code: existing.code, isNew: false });
      } else {
        const made = await createLabCase({
          ...common,
          // The treatment this order was raised from. Without it the lab payment counts the fee twice.
          ...treatmentLinkFromSeed(seed),
          branchId: branch?.id || "",
          branchName: branch?.name || "",
          branchCode: branchCodeFor(branch, branchIndex),
          status: mode === "requested" ? "requested" : sendNow ? "at_lab" : "draft",
          sentAt: mode !== "requested" && sendNow ? localYmd() : undefined,
          createdBy: currentUserName,
        });
        if (pendingPhoto) {
          // The order is saved either way; a photo that did not go up can be added again.
          try {
            await putShadePhoto(made.id, pendingPhoto);
          } catch (err) {
            console.error("Shade photo upload failed", err);
            showToast(isAr ? "الأمر اتحفظ، بس صورة اللون مارفعتش" : "Order saved, but the shade photo did not upload", "error");
          }
        }
        if (mode === "requested") {
          void notifyLabCaseRequested(clinicId, made.id);
          showToast(isAr ? `${made.code} اتبعتت للاستقبال` : `${made.code} sent to the desk`, "success");
          onSaved({ id: made.id, code: made.code, isNew: true });
          onClose();
          return;
        }
        // Stay open on the code: it is about to be written on a bag. `onSaved` waits for "Done",
        // because every screen that opens this form closes it the moment it hears of a save.
        setCreated(
          toLabCase(made.id, {
            ...common,
            code: made.code,
            codeNumber: made.codeNumber,
            branchId: branch?.id || "",
            branchName: branch?.name || "",
            branchCode: branchCodeFor(branch, branchIndex),
            status: sendNow ? "at_lab" : "draft",
          })
        );
        return;
      }
      onClose();
    } catch (err) {
      console.error("Lab case save failed", err);
      showToast(
        isAr ? "فشل الحفظ — راجع صلاحياتك" : "Save failed — check your permissions",
        "error"
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!existing || saving || deleting) return;
    const ok = await confirm(
      isAr
        ? `مسح الأمر ${existing.code} نهائيًا؟ استخدمه للأوامر الغلط بس — لو الشغل راح المعمل فعلًا واتلغى، غيّر الحالة لـ "ملغاة" بدل المسح.`
        : `Delete order ${existing.code} for good? Use this for orders entered by mistake — if the work really went to the lab and was called off, set it to "Cancelled" instead.`,
      {
        title: isAr ? "مسح أمر المعمل" : "Delete lab order",
        confirmLabel: isAr ? "مسح" : "Delete",
        tone: "danger",
      }
    );
    if (!ok) return;
    setDeleting(true);
    try {
      await deleteLabCase(existing.id);
      showToast(isAr ? `اتمسح الأمر ${existing.code}` : `Order ${existing.code} deleted`, "success");
      onClose();
    } catch (err) {
      console.error("Lab case delete failed", err);
      showToast(
        isAr ? "فشل المسح — راجع صلاحياتك" : "Delete failed — check your permissions",
        "error"
      );
    } finally {
      setDeleting(false);
    }
  };

  /** Leaving the code screen, by "Done" or by the X: now the screen behind hears of the save. */
  const finishCreated = () => {
    if (created) onSaved({ id: created.id, code: created.code, isNew: true });
    onClose();
  };

  /** From the code screen to the next treatment's order: the bag is still being filled. */
  const goNext = () => {
    if (!created || !onNext) return;
    const made = created;
    setCreated(null);
    onNext(made);
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[110] flex items-end sm:items-center justify-center bg-slate-900/50 backdrop-blur-sm p-0 sm:p-4 animate-in fade-in">
      <div
        className="bg-white w-full sm:max-w-3xl max-h-[92dvh] rounded-t-[2rem] sm:rounded-[2rem] shadow-2xl overflow-hidden flex flex-col animate-in slide-in-from-bottom sm:zoom-in-95"
        dir={isAr ? "rtl" : "ltr"}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 sm:px-7 py-4 border-b border-slate-100 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-sky-50 flex items-center justify-center shrink-0">
              <FlaskConical size={20} className="text-sky-600" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-black text-ink tracking-tight truncate">
                {isEdit
                  ? isAr ? `تعديل ${existing?.code}` : `Edit ${existing?.code}`
                  : isAr ? "أمر معمل جديد" : "New lab order"}
              </h2>
              {(patientName || !isEdit) && (
                <p className="text-[11px] font-bold text-slate-400 mt-0.5 truncate">
                  {patientName && <bdi>{patientName}</bdi>}
                  {patientName && !isEdit && !created && " · "}
                  {!isEdit && !created && <span dir="ltr">{previewCode}</span>}
                </p>
              )}
            </div>
          </div>
          <button
            onClick={created ? finishCreated : onClose}
            className="p-2 text-slate-400 hover:text-slate-700 hover:bg-surface-muted rounded-xl transition-colors shrink-0"
            aria-label={isAr ? "إغلاق" : "Close"}
          >
            <X size={18} />
          </button>
        </div>

        {created ? (
          <LabOrderCreated
            labCase={created}
            earlier={earlier}
            labs={knownLabs}
            next={onNext ? next : null}
            onNext={goNext}
            onDone={finishCreated}
          />
        ) : (
        <>
        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-7 py-5 space-y-5 custom-scrollbar">
          {/* W9: changes asked for while the case is at the lab. The desk tells the lab, then answers. */}
          {changeList.length > 0 && (
            <div data-w9="change-requests" className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3 space-y-2">
              <p className={LABEL}>{isAr ? "طلبات التعديل" : "Change requests"}</p>
              {changeList.map((r) => (
                <div key={r.id} className="flex flex-wrap items-start justify-between gap-2 rounded-xl bg-surface border border-line p-2.5">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-ink-body whitespace-pre-wrap"><bdi>{r.text}</bdi></p>
                    <p className="text-[10px] font-semibold text-slate-400 mt-0.5">
                      <bdi>{r.byName}</bdi>
                      {r.decidedByName ? <> · <bdi>{r.decidedByName}</bdi></> : null}
                    </p>
                  </div>
                  {r.status === "pending" ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => void answerChange(r, "done")}
                        disabled={changeBusy !== ""}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-[11px] font-black disabled:opacity-40"
                      >
                        {changeBusy === r.id ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
                        {isAr ? "اتعمل" : "Done"}
                      </button>
                      <button
                        type="button"
                        onClick={() => void answerChange(r, "declined")}
                        disabled={changeBusy !== ""}
                        className="px-3 py-1.5 rounded-lg text-[11px] font-black text-rose-600 hover:bg-rose-50 disabled:opacity-40"
                      >
                        {isAr ? "ارفض" : "Decline"}
                      </button>
                    </div>
                  ) : (
                    <span className={`shrink-0 rounded-lg px-2 py-1 text-[10px] font-black ${r.status === "done" ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>
                      {r.status === "done" ? (isAr ? "اتعمل" : "Done") : isAr ? "مرفوض" : "Declined"}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          {existing && canAskLabChange(existing.status) && (
            <div data-w9="ask-change" className="space-y-2">
              <label className={LABEL}>{isAr ? "اطلب تعديل" : "Ask for a change"}</label>
              <textarea
                value={changeText}
                onChange={(e) => setChangeText(e.target.value)}
                rows={2}
                maxLength={1000}
                placeholder={isAr ? "مثال: اللون A3 بدل A2" : "e.g. Shade A3 instead of A2"}
                className={INPUT}
              />
              <button
                type="button"
                onClick={() => void askChange()}
                disabled={!changeText.trim() || changeBusy !== ""}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 text-white text-xs font-black disabled:opacity-40"
              >
                {changeBusy === "ask" ? <Loader2 size={14} className="animate-spin" /> : <Send size={14} />}
                {isAr ? "اطلب تعديل" : "Ask for a change"}
              </button>
            </div>
          )}

          {/* The order, as most people fill it in: who, which lab, what, which teeth, the shade,
              when it is due, what it costs, and a note. Everything else is folded under "More
              details" — it still prints when filled, and most of it fills itself in (branch,
              dentist, how it leaves, try-in by work type). */}
          {!patientName && (
          <div>
            <label className={LABEL}>{isAr ? "المريض" : "Patient"}</label>
            {patientName ? (
              <div className="flex items-center justify-between gap-3 px-4 py-3 bg-surface-subtle border border-line rounded-xl">
                <div className="min-w-0">
                  <p className="text-sm font-black text-slate-800 truncate">{patientName}</p>
                  <p className="text-[11px] font-bold text-slate-400 truncate" dir="ltr">
                    {patientPhone || (isAr ? "بدون تليفون" : "no phone")}
                  </p>
                </div>
                <button
                  onClick={() => {
                    setPatientId("");
                    setPatientName("");
                    setPatientPhone("");
                  }}
                  className="text-[11px] font-black uppercase tracking-wide text-slate-400 hover:text-rose-500 shrink-0"
                >
                  {isAr ? "تغيير" : "Change"}
                </button>
              </div>
            ) : (
              <div>
              {/* The hint sits outside the positioned box, or the icon centres on input + hint. */}
              <div className="relative">
                <Search size={16} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                <input
                  value={patientQuery}
                  onChange={(e) => setPatientQuery(e.target.value)}
                  placeholder={
                    isAr ? "دور بالاسم أو التليفون… (اختياري)" : "Search by name or phone… (optional)"
                  }
                  className={`${INPUT} ps-9`}
                />
                {patientMatches.length > 0 && (
                  <div className="absolute z-10 mt-1 w-full bg-surface border border-line rounded-xl shadow-xl overflow-hidden max-h-56 overflow-y-auto">
                    {patientMatches.map((p) => (
                      <button
                        key={p.id}
                        onClick={() => {
                          setPatientId(p.id);
                          setPatientName(p.name);
                          setPatientPhone(p.phone || "");
                          setPatientQuery("");
                        }}
                        className="w-full text-start px-4 py-2.5 hover:bg-surface-subtle transition-colors"
                      >
                        <span className="block text-sm font-bold text-slate-700">{p.name}</span>
                        <span className="block text-[11px] font-semibold text-slate-400" dir="ltr">
                          {[p.fileId, p.phone].filter(Boolean).join(" · ")}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
                <p className="text-[10px] font-semibold text-slate-400 mt-1.5 leading-relaxed">
                  {isAr
                    ? "الورقة اللي بتروح المعمل فيها الاسم الأول والكود بس — الاسم الكامل مش بيخرج من العيادة."
                    : "Only the first name and the code are printed. The full name never leaves the clinic."}
                </p>
              </div>
            )}
          </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* The tutorial's ring. Written out here, not passed down as a prop: the settings test reads
                the source for this exact string, and a ring it cannot find is a lesson step it cannot guard. */}
            <div data-tour="lab-case-lab">
              <label className={LABEL}>{isAr ? "المعمل" : "Lab"} *</label>
              <SuggestInput
                value={labText}
                onChange={setLabText}
                options={labNames}
                placeholder={isAr ? "اختار المعمل أو اكتب اسمه" : "Pick a lab or type its name"}
                className={INPUT}
              />
              {labText.trim() && !selectedLab && labText.trim().toLowerCase() !== (existing?.labName || "").trim().toLowerCase() && (
                <p className="flex items-center gap-1 text-[10px] font-semibold text-sky-600 mt-1 leading-relaxed">
                  <Info size={11} className="shrink-0" />
                  {isAr ? "معمل جديد — هيتحفظ للمرات الجاية" : "New lab — it will be saved for next time"}
                </p>
              )}
            </div>
            <div>
              <label className={LABEL}>{isAr ? "نوع الشغل" : "Work type"} *</label>
              <SuggestInput
                value={workText}
                onChange={setWorkText}
                options={workSuggestions}
                placeholder={isAr ? "مثال: زيركون، فينير، طقم" : "e.g. Zirconia, Veneer, Denture"}
                className={INPUT}
              />
            </div>
          </div>

          {/* The chart. Same grid the printed order draws, so what is clicked here is what the
              technician receives — no translation step in anybody's head. */}
          <LabTeethPicker
            teeth={teeth}
            onChange={setTeethBoth}
            showPrimary={showPrimaryTeeth}
            onShowPrimaryChange={setShowPrimaryTeeth}
          />

          {bridgeApplies && (
            <LabBridgeField
              teeth={teeth}
              bridge={bridgeOn}
              pontics={pontics}
              gaps={bridgeGapTeeth}
              onBridgeChange={setBridgeChoice}
              onTogglePontic={togglePontic}
              onAddGaps={addBridgeGaps}
            />
          )}

          {bridgeOn && (
            <div data-w9="bridge-kind">
              <label className={LABEL}>{isAr ? "نوع الكوبري" : "Bridge kind"}</label>
              <select value={bridgeKind} onChange={(e) => setBridgeKind(e.target.value as LabBridgeKind | "")} className={INPUT}>
                <option value="">{isAr ? "— مش محدد —" : "— Not set —"}</option>
                {BRIDGE_KINDS.map((k) => (
                  <option key={k.id} value={k.id}>
                    {isAr ? k.ar : k.en}
                  </option>
                ))}
              </select>
            </div>
          )}

          {wt.bodyShade && (
            <div>
              <label className={LABEL}>{isAr ? "لون الجسم" : "Body shade"}</label>
              <ShadeButtons value={bodyShade} onChange={setBodyShade} label={isAr ? "لون الجسم" : "Body shade"} />
            </div>
          )}

          {shadePhoto && (
            <div data-w9="shade-photo">
              <label className={LABEL}>{isAr ? "صورة اللون" : "Shade photo"}</label>
              <a href={shadePhoto.url} target="_blank" rel="noreferrer" className="inline-block">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={shadePhoto.url} alt={isAr ? "صورة اللون" : "Shade photo"} className="h-28 w-auto rounded-xl border border-line object-cover" />
              </a>
              {shadePhoto.byName && <p className="text-[10px] font-semibold text-slate-400 mt-1">{shadePhoto.byName}</p>}
            </div>
          )}

          {shadePhotoAllowed(existing ? existing.status : null) && (
            <div>
              <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-line bg-surface text-xs font-black text-ink-body cursor-pointer hover:bg-surface-subtle transition-colors">
                {photoBusy ? <Loader2 size={14} className="animate-spin" /> : <Camera size={14} />}
                {shadePhoto || pendingPhoto
                  ? isAr ? "غيّر صورة اللون" : "Replace the shade photo"
                  : isAr ? "ضيف صورة اللون" : "Add a shade photo"}
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  disabled={photoBusy}
                  onChange={(e) => {
                    void pickShadePhoto(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
              </label>
              {pendingPhoto && (
                <p className="text-[10px] font-semibold text-slate-400 mt-1">
                  <bdi>{pendingPhoto.name}</bdi> — {isAr ? "هترفع مع الأمر" : "uploads with the order"}
                </p>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={LABEL}>{isAr ? "ميعاد الرجوع" : "Due back"}</label>
              <input
                type="date"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className={INPUT}
              />
              {selectedLab?.turnaroundDays && !isEdit && (
                <p className="text-[10px] font-semibold text-slate-400 mt-1">
                  {isAr
                    ? `من مدة ${selectedLab.name}: ${selectedLab.turnaroundDays} يوم`
                    : `From ${selectedLab.name}'s usual ${selectedLab.turnaroundDays} days`}
                </p>
              )}
            </div>
            <div>
              <label className={LABEL}>{isAr ? "السعر المتفق عليه" : "Agreed price"}</label>
              <input
                type="number"
                min={0}
                dir="ltr"
                value={agreedPrice}
                onChange={(e) => setAgreedPrice(e.target.value)}
                placeholder={isAr ? "ج.م" : "EGP"}
                className={INPUT}
              />
              {/* The estimate the treatment was actually booked at, when it disagrees.
                  Offered here rather than applied automatically: it moves money between the
                  dentist and the clinic on every payment already taken, so it is a decision
                  somebody makes, with both numbers in front of them. */}
              {feeDrift !== 0 && (
                <div className="mt-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200">
                  <p className="text-[11px] font-bold text-amber-900 leading-relaxed">
                    {isAr
                      ? `العلاج اتحسب بـ ${Math.round(bookedLabFee || 0)} تكلفة معمل، وانت متفق على ${Math.round(agreedNumber)}.`
                      : `The treatment was booked at ${Math.round(bookedLabFee || 0)} for lab work; you agreed ${Math.round(agreedNumber)}.`}
                  </p>
                  <Protect permission="finance.edit">
                    <button
                      type="button"
                      onClick={() => void applyFeeCorrection()}
                      disabled={correcting}
                      className="mt-2 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-[10px] font-black uppercase tracking-wide hover:bg-amber-700 disabled:opacity-50 transition-colors"
                    >
                      {correcting && <Loader2 size={12} className="animate-spin" />}
                      {isAr ? "صحّح الحسابات" : "Correct the books"}
                    </button>
                  </Protect>
                  <p className="text-[10px] font-semibold text-amber-700 mt-1.5 leading-relaxed">
                    {isAr
                      ? "هيعيد حساب عمولة الطبيب وربح العيادة على التكلفة الحقيقية، وهيتسجل مين عمل كده."
                      : "Recalculates the dentist's commission and the clinic's profit on the true cost, and records who did it."}
                  </p>
                </div>
              )}

              {/* Where the number came from. A price that appears on its own is a price nobody
                  checks — saying which lab's rate it is makes it worth glancing at, and makes an
                  out-of-date rate visible instead of silently agreed. */}
              {!isEdit && selectedLab && (
                <p className="text-[10px] font-semibold text-slate-400 mt-1 leading-relaxed">
                  {labPriceFor(selectedLab, workType) !== null
                    ? isAr
                      ? `سعر ${selectedLab.name} للشغل ده`
                      : `${selectedLab.name}'s rate for this work`
                    : agreedPrice
                      ? isAr
                        ? "تقديري من قائمة أسعار العيادة — مش متفق عليه مع المعمل ده"
                        : "Your clinic's estimate — not a rate agreed with this lab"
                      : isAr
                        ? "مفيش سعر متفق عليه مع المعمل ده للشغل ده"
                        : "No agreed rate with this lab for this work"}
                </p>
              )}
            </div>
          </div>

          <div>
            <label className={LABEL}>{isAr ? "ملاحظات للفني" : "Notes to the technician"}</label>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              placeholder={isAr ? "أي حاجة الفني محتاج يعرفها" : "Anything the technician needs to know"}
              className={`${INPUT} resize-none`}
            />
          </div>

          {/* More details */}
          <div className="rounded-2xl border border-line bg-slate-50/60">
            <button
              type="button"
              onClick={() => setMoreOpen((v) => !v)}
              aria-expanded={moreOpen}
              className="w-full flex items-center justify-between gap-3 px-4 py-3 text-start"
            >
              <span className="text-[12px] font-black text-slate-600">
                {isAr ? "تفاصيل أكتر" : "More details"}
                {foldedFilled > 0 && (
                  <span className="ms-2 rounded-md bg-sky-50 px-1.5 py-0.5 text-[10px] font-black text-sky-700">
                    {isAr ? `${foldedFilled} متسجّل` : `${foldedFilled} filled`}
                  </span>
                )}
              </span>
              <ChevronDown size={16} className={`shrink-0 text-slate-400 transition-transform ${moreOpen ? "rotate-180" : ""}`} />
            </button>
            {moreOpen && (
              <div className="space-y-4 border-t border-line p-4">
                {patientName && (
          <div>
            <label className={LABEL}>{isAr ? "المريض" : "Patient"}</label>
            {patientName ? (
              <div className="flex items-center justify-between gap-3 px-4 py-3 bg-surface-subtle border border-line rounded-xl">
                <div className="min-w-0">
                  <p className="text-sm font-black text-slate-800 truncate">{patientName}</p>
                  <p className="text-[11px] font-bold text-slate-400 truncate" dir="ltr">
                    {patientPhone || (isAr ? "بدون تليفون" : "no phone")}
                  </p>
                </div>
                <button
                  onClick={() => {
                    setPatientId("");
                    setPatientName("");
                    setPatientPhone("");
                  }}
                  className="text-[11px] font-black uppercase tracking-wide text-slate-400 hover:text-rose-500 shrink-0"
                >
                  {isAr ? "تغيير" : "Change"}
                </button>
              </div>
            ) : (
              <div>
              {/* The hint sits outside the positioned box, or the icon centres on input + hint. */}
              <div className="relative">
                <Search size={16} className="absolute start-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                <input
                  value={patientQuery}
                  onChange={(e) => setPatientQuery(e.target.value)}
                  placeholder={
                    isAr ? "دور بالاسم أو التليفون… (اختياري)" : "Search by name or phone… (optional)"
                  }
                  className={`${INPUT} ps-9`}
                />
                {patientMatches.length > 0 && (
                  <div className="absolute z-10 mt-1 w-full bg-surface border border-line rounded-xl shadow-xl overflow-hidden max-h-56 overflow-y-auto">
                    {patientMatches.map((p) => (
                      <button
                        key={p.id}
                        onClick={() => {
                          setPatientId(p.id);
                          setPatientName(p.name);
                          setPatientPhone(p.phone || "");
                          setPatientQuery("");
                        }}
                        className="w-full text-start px-4 py-2.5 hover:bg-surface-subtle transition-colors"
                      >
                        <span className="block text-sm font-bold text-slate-700">{p.name}</span>
                        <span className="block text-[11px] font-semibold text-slate-400" dir="ltr">
                          {[p.fileId, p.phone].filter(Boolean).join(" · ")}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
                <p className="text-[10px] font-semibold text-slate-400 mt-1.5 leading-relaxed">
                  {isAr
                    ? "الورقة اللي بتروح المعمل فيها الاسم الأول والكود بس — الاسم الكامل مش بيخرج من العيادة."
                    : "Only the first name and the code are printed. The full name never leaves the clinic."}
                </p>
              </div>
            )}
          </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={LABEL}>{isAr ? "الفرع" : "Branch"}</label>
              <select
                value={branchId}
                onChange={(e) => setBranchId(e.target.value)}
                className={INPUT}
                disabled={isEdit}
              >
                <option value="">{isAr ? "بدون فرع" : "No branch"}</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              {isEdit && (
                <p className="text-[10px] font-semibold text-slate-400 mt-1 leading-relaxed">
                  {isAr
                    ? "الفرع مش بيتغير بعد ما الكود اتطبع."
                    : "The branch is fixed once the code has been printed."}
                </p>
              )}
            </div>
            <div>
              <label className={LABEL}>{isAr ? "الطبيب" : "Dentist"}</label>
              <select
                value={doctorId}
                onChange={(e) => {
                  setDoctorId(e.target.value);
                  setDoctorName(staff.find((s) => s.id === e.target.value)?.name || "");
                }}
                className={INPUT}
              >
                <option value="">{doctorName || (isAr ? "غير محدد" : "Not set")}</option>
                {staff.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={LABEL}>{isAr ? "وصف الشغل" : "What the lab is making"}</label>
              <input
                value={workDescription}
                onChange={(e) => setWorkDescription(e.target.value)}
                placeholder={isAr ? "مثال: تاجين كامل" : "e.g. 2 x full crown"}
                className={INPUT}
              />
            </div>
            <div>
              <label className={LABEL}>{isAr ? "الأسنان — اكتبها" : "Teeth — or type them"}</label>
              <input
                value={teethText}
                onChange={(e) => setTeethFromText(e.target.value)}
                placeholder="UR5, UR4"
                dir="ltr"
                className={INPUT}
              />
              {/* The box takes either notation: a case raised from a treatment arrives prefilled in
                  FDI from the odontogram, while one typed by hand comes in the Palmer shorthand
                  people actually write. Clicking the chart rewrites this in Palmer. */}
              <p className="text-[10px] font-semibold text-slate-400 mt-1 leading-relaxed">
                {isAr
                  ? "بالمر (UR5) أو FDI (15) — الاتنين شغالين، والرسم فوق بيتحدث معاهم."
                  : "Palmer (UR5) or FDI (15) — both work, and the chart stays in step."}
              </p>
            </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              {wt.units && (
                <div>
                  <label className={LABEL}>{isAr ? "العدد" : "Units"}</label>
                  <input
                    type="number"
                    min={1}
                    dir="ltr"
                    value={units}
                    onChange={(e) => setUnits(e.target.value)}
                    className={INPUT}
                  />
                </div>
              )}
              {wt.cervicalShade && (
                <div>
                  <label className={LABEL}>{isAr ? "لون العنق" : "Cervical shade"}</label>
                  <select value={cervicalShade} onChange={(e) => setCervicalShade(e.target.value)} className={INPUT}>
                    <option value="">—</option>
                    {CERVICAL_SHADES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                  {/* The whole point of a second shade: a crown built to one flat colour reads as
                      a crown. Natural teeth are darker at the gum. */}
                  <p className="text-[10px] font-semibold text-slate-400 mt-1 leading-relaxed">
                    {isAr
                      ? "أغمق من لون الجسم عادةً، عشان التاج يبان زي جيرانه."
                      : "Usually a step darker than the body, so the crown reads like its neighbours."}
                  </p>
                </div>
              )}
              {wt.gumShade && (
                <div>
                  <label className={LABEL}>{isAr ? "لون اللثة" : "Gum shade"}</label>
                  <SuggestInput value={gumShade} onChange={setGumShade} options={GUM_SHADE_SUGGESTIONS} className={INPUT} />
                </div>
              )}
              <div>
                <label className={LABEL}>{isAr ? "الخامة / تفاصيل" : "Material / detail"}</label>
                <input
                  value={material}
                  onChange={(e) => setMaterial(e.target.value)}
                  placeholder={isAr ? "مثال: مونوليثك" : "e.g. monolithic"}
                  className={INPUT}
                />
              </div>
                </div>

            {wt.implant && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-line">
                <div>
                  <label className={LABEL}>{isAr ? "نظام الزرعة" : "Implant system"}</label>
                  <SuggestInput
                    value={implantSystem}
                    onChange={setImplantSystem}
                    options={implantSuggestions}
                    placeholder={isAr ? "اختار الماركة أو اكتبها" : "Pick the brand or type it"}
                    className={INPUT}
                  />
                  <p className="text-[10px] font-semibold text-slate-400 mt-1 leading-relaxed">
                    {isAr
                      ? "من غير الماركة والمقاس، الفني مش هيعرف يجيب الدعامة الصح."
                      : "Without the brand and platform the technician cannot pick a matching abutment."}
                  </p>
                </div>
                <div>
                  <label className={LABEL}>{isAr ? "المقاس / المنصة" : "Platform"}</label>
                  <input
                    value={implantPlatform}
                    onChange={(e) => setImplantPlatform(e.target.value)}
                    placeholder="e.g. RC 4.1"
                    dir="ltr"
                    className={INPUT}
                  />
                </div>
                {!wt.guide && (
                  <>
                    <div>
                      <label className={LABEL}>{isAr ? "الدعامة" : "Abutment"}</label>
                      <select value={abutmentType} onChange={(e) => setAbutmentType(e.target.value)} className={INPUT}>
                        <option value="">—</option>
                        {ABUTMENT_OPTIONS.map((o) => (
                          <option key={o.id} value={o.id}>
                            {isAr ? o.ar : o.en}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className={LABEL}>{isAr ? "التثبيت" : "Retention"}</label>
                      <select value={retention} onChange={(e) => setRetention(e.target.value)} className={INPUT}>
                        <option value="">—</option>
                        {RETENTION_OPTIONS.map((o) => (
                          <option key={o.id} value={o.id}>
                            {isAr ? o.ar : o.en}
                          </option>
                        ))}
                      </select>
                    </div>
                  </>
                )}
              </div>
            )}

            {wt.guide && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-line">
                <div>
                  <label className={LABEL}>{isAr ? "نوع الدليل" : "Guide type"}</label>
                  <select value={guideType} onChange={(e) => setGuideType(e.target.value)} className={INPUT}>
                    <option value="">—</option>
                    {GUIDE_TYPE_OPTIONS.map((o) => (
                      <option key={o.id} value={o.id}>
                        {isAr ? o.ar : o.en}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={LABEL}>{isAr ? "نظام الكُم" : "Sleeve system"}</label>
                  <input value={sleeveSystem} onChange={(e) => setSleeveSystem(e.target.value)} className={INPUT} />
                </div>
              </div>
            )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className={LABEL}>{isAr ? "بتروح إزاي" : "How it leaves"}</label>
              <select
                value={sentVia}
                onChange={(e) => setSentVia(e.target.value as "driver" | "digital")}
                className={INPUT}
              >
                <option value="driver">{isAr ? "مع مندوب" : "Handed to a driver"}</option>
                <option value="digital">{isAr ? "ملفات رقمية" : "Sent as files"}</option>
              </select>
            </div>
                </div>

          <div className="space-y-2">
            <label className="flex items-start gap-3 p-3 bg-surface border border-line rounded-xl cursor-pointer hover:bg-surface-subtle transition-colors">
              <input
                type="checkbox"
                checked={needsTryIn}
                onChange={(e) => setNeedsTryIn(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded accent-sky-600"
              />
              <span className="min-w-0">
                <span className="block text-sm font-bold text-slate-700">
                  {isAr ? "الحالة دي محتاجة بروفة" : "This case needs a try-in"}
                </span>
                <span className="block text-[11px] font-semibold text-slate-400 mt-0.5 leading-relaxed">
                  {isAr
                    ? "بيفتح مرحلة البروفة، وممكن تلف أكتر من مرة. متظبطة لوحدها للأطقم."
                    : "Adds the try-in stage, which can loop as many times as it needs. On by default for dentures."}
                </span>
              </span>
            </label>

            {!isEdit && (
              <label className="flex items-start gap-3 p-3 bg-surface border border-line rounded-xl cursor-pointer hover:bg-surface-subtle transition-colors">
                <input
                  type="checkbox"
                  checked={sendNow}
                  onChange={(e) => setSendNow(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded accent-sky-600"
                />
                <span className="min-w-0">
                  <span className="block text-sm font-bold text-slate-700">
                    {isAr ? "بتتبعت للمعمل دلوقتي" : "Going to the lab now"}
                  </span>
                  <span className="block text-[11px] font-semibold text-slate-400 mt-0.5 leading-relaxed">
                    {isAr
                      ? "شيل العلامة دي لو لسه بتحضّرها — هتفضل مسودة لحد ما تبعتها."
                      : "Uncheck if you are still preparing it — the case stays a draft until you send it."}
                  </span>
                </span>
              </label>
            )}
          </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2 px-5 sm:px-7 py-4 border-t border-slate-100 bg-slate-50/60 shrink-0">
          {isEdit && (
            <button
              onClick={() => void handleDelete()}
              disabled={saving || deleting}
              className="me-auto inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wide text-rose-600 hover:bg-rose-50 disabled:opacity-40 transition-colors"
            >
              {deleting ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
              {isAr ? "مسح" : "Delete"}
            </button>
          )}
          <button
            onClick={created ? finishCreated : onClose}
            className="px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wide text-ink-muted hover:bg-slate-200/60 transition-colors"
          >
            {isAr ? "إلغاء" : "Cancel"}
          </button>
          {!isEdit && (
            <button
              type="button"
              onClick={() => void handleSave("requested")}
              disabled={!canSendToDesk}
              className="px-4 py-2.5 rounded-xl border border-line text-xs font-black uppercase tracking-wide text-ink-body hover:bg-surface-subtle disabled:opacity-40 transition-colors"
            >
              {isAr ? "ابعت للاستقبال" : "Send to the desk"}
            </button>
          )}
          {isRequested && (
            <button
              type="button"
              onClick={() => void handleSave("send")}
              disabled={!labText.trim() || !workType || saving}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-sky-600 text-white text-xs font-black uppercase tracking-wide hover:bg-sky-700 disabled:opacity-40 transition-colors"
            >
              <Send size={14} />
              {isAr ? "ابعت للمعمل" : "Send to lab"}
            </button>
          )}
          <button
            data-tour="lab-case-save"
            onClick={() => void handleSave()}
            disabled={!canSave}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-black uppercase tracking-wide shadow-md hover:bg-slate-700 disabled:opacity-40 transition-all"
          >
            {saving ? <Loader2 size={14} className="animate-spin" /> : <FlaskConical size={14} />}
            {isEdit ? (isAr ? "حفظ" : "Save") : isAr ? "إنشاء الأمر" : "Create order"}
          </button>
        </div>
        </>
        )}
      </div>
    </div>
  );
}
