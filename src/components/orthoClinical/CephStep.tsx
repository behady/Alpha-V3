"use client";

/**
 * Step 1 of the ortho case: the lateral ceph.
 *
 * The dentist adds the film, lets our own model place the 29 points (or places them by hand), checks
 * and corrects them on the film, and reads the measurements beside it. Nothing here is required:
 * the step can be skipped and come back to at any time.
 *
 * The points on screen are this step's own working copy, so a drag answers the finger at once; they
 * are sent to the page's `save` a moment after the last change, never on every pointer move.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, ArrowLeft, ArrowRight, Check, Hand, ImagePlus, Loader2, RefreshCw, Ruler, ScanLine, Sparkles,
  Spline, Tag, Trash2, Undo2,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useUI } from "@/context/UIContext";
import PhoneSheet from "@/components/shared/PhoneSheet";
import { OrthoClinicalError, getOrthoCase, orthoErrorText, setOrthoCephImage, traceOrthoCeph } from "@/lib/orthoClinical/client";
import { CEPH_LANDMARKS, landmarkInfo } from "@/lib/orthoClinical/cephLandmarks";
import { CEPH_UNSURE_BELOW } from "@/lib/orthoClinical/cephCheck";
import { analyzeCeph } from "@/lib/orthoClinical/cephMath";
import {
  CEPH_LANDMARK_IDS, type CephImage, type CephLandmarkId, type CephLandmarks, type CephPoint, type OrthoCasePatch,
  type OrthoClinicalCase, type OrthoImageRef, type OrthoStep,
} from "@/lib/orthoClinical/types";
import CephCanvas, { type CephCanvasHandle } from "./CephCanvas";
import CephNumbers from "./CephNumbers";
import ImageSourceSheet from "./ImageSourceSheet";
import { cephNoticeAccepted, rememberCephNotice } from "./cephNotice";
import type { OrthoStepProps } from "./stepProps";

/** How long after the last change the points are sent. Long enough to cover a run of small nudges. */
const SAVE_AFTER_MS = 700;
/** The server refuses a scale outside this range; checking here gives the dentist a plain reason. */
const MM_PER_PX_MIN = 0.01;
const MM_PER_PX_MAX = 2;

const PRIMARY =
  "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-ink-slab px-6 text-[15px] font-black text-white hover:bg-ink disabled:opacity-50";
const SECONDARY =
  "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-line bg-surface px-4 text-[15px] font-bold text-ink-strong hover:bg-surface-muted disabled:opacity-50";
const QUIET =
  "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl px-4 text-[15px] font-bold text-ink-muted hover:bg-surface-muted disabled:opacity-50";
const TOOL =
  "inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-line bg-surface px-4 text-[14px] font-bold text-ink-strong hover:bg-surface-muted disabled:opacity-40";
const TOOL_ON =
  "inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-ink-slab bg-ink-slab px-4 text-[14px] font-bold text-white disabled:opacity-40";
const CARD = "rounded-2xl border border-line bg-surface p-4";
/** Three of these share one row on a 360px phone, so they carry less side padding than a normal button. */
const GUIDE_BUTTON =
  "inline-flex min-h-12 items-center justify-center rounded-xl border border-line bg-surface px-2 text-[15px] font-bold text-ink-strong hover:bg-surface-muted disabled:opacity-40";
const GUIDE_DONE =
  "inline-flex min-h-12 items-center justify-center rounded-xl bg-ink-slab px-2 text-[15px] font-black text-white hover:bg-ink";
const LINK_BUTTON =
  "inline-flex min-h-11 items-center gap-2 rounded-xl px-2 text-[14px] font-bold text-ink-muted hover:bg-surface-muted disabled:opacity-40";

type Picked = { mediaId: string | null; url: string; path: string; width: number; height: number };
type Draft = { landmarks: CephLandmarks; moved: CephLandmarkId[] };
/** Placing by hand, one landmark at a time. `redoAll`: every point was already there, so walk them all in order. */
type Guide = { id: CephLandmarkId; redoAll: boolean };
type ScaleTool = { pts: CephPoint[]; mm: string; error: string };
type PointState = "missing" | "ai" | "moved" | "unsure";
/** The last point moved on the film and how it stood before, so one tap puts it back. */
type Undo = { id: CephLandmarkId; at: CephPoint; wasMoved: boolean };
type FilmBusy = "film" | "remove" | null;

/**
 * Why a tracing did not happen, as the dentist is told it. `wrongFilm`: the AI answered, and the
 * picture is not a lateral ceph, so trying the same film again is pointless and the way forward is
 * another film (or the points by hand).
 */
type TraceFail = { text: string; wrongFilm: boolean };

/**
 * Tracings still running, by case, each resolving to why it did not happen (a TraceFail) when that
 * is how it ended (else null).
 *
 * Kept outside the component on purpose: the page unmounts this step when the dentist opens another
 * one, and a tracing takes up to most of a minute. When he comes back, the step has to know one is
 * still on its way, or it would offer "Trace with AI" again over a film that is about to get points.
 */
const tracesInFlight = new Map<string, Promise<TraceFail | null>>();

/**
 * How the last tracing of a film failed, by case and film. Outside the component for the same
 * reason: a refusal that lands while the dentist is on another step has no screen to appear on, and
 * he must still find it when he comes back, not a fresh "Trace with AI" and a second wait for the
 * same answer. Another film is another key, so it never inherits the notice.
 */
const traceFails = new Map<string, TraceFail>();

/** Five decimals is a fortieth of a pixel on the largest film we store: nothing is lost, the save stays small. */
const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

/** A length typed on any keyboard: Arabic digits and either decimal mark are read as a plain number. */
function readLength(raw: string): number {
  const western = raw.trim().replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[٫,]/g, ".");
  return western === "" ? NaN : Number(western);
}

function StateDot({ state }: { state: PointState }) {
  if (state === "moved") return <span aria-hidden="true" className="h-2 w-2 shrink-0 rotate-45 bg-surface ring-1 ring-ink-slab" />;
  if (state === "unsure") return <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full bg-warn" />;
  if (state === "ai") return <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full bg-accent ring-1 ring-ink-slab/50" />;
  return <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full border border-dashed border-ink-faint" />;
}

function stateWord(state: PointState, ar: boolean): string {
  // "By hand", not "by you": the person looking may not be the dentist who placed it.
  if (state === "moved") return ar ? "محطوطة بالإيد" : "Placed by hand";
  if (state === "unsure") return ar ? "الذكاء الاصطناعي مش متأكد" : "AI was unsure";
  if (state === "ai") return ar ? "من الذكاء الاصطناعي" : "Placed by AI";
  return ar ? "لسه متحطتش" : "Not placed yet";
}

/** Arabic counts its nouns four ways; one and two have their own words and carry no digit. */
function ArPoints({ n }: { n: number }) {
  if (n === 1) return <>نقطة واحدة</>;
  if (n === 2) return <>نقطتين</>;
  return (
    <>
      <bdi dir="ltr" className="font-figure">{n}</bdi> {n <= 10 ? "نقط" : "نقطة"}
    </>
  );
}

function NextButton({ ar, primary, onClick }: { ar: boolean; primary: boolean; onClick: () => void }) {
  const Arrow = ar ? ArrowLeft : ArrowRight;
  return (
    <button type="button" onClick={onClick} className={`${primary ? PRIMARY : SECONDARY} w-full sm:w-auto`}>
      {ar ? "التالي: الصور" : "Next: photos"}
      <Arrow size={18} />
    </button>
  );
}

export default function CephStep({ ar, clinicId, orthoCase, canEdit, onCase, save, goTo }: OrthoStepProps) {
  const { user } = useAuth();
  const { showToast } = useUI();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [busy, setBusy] = useState<"film" | "remove" | "skip" | null>(null);
  // Counts the cases this step itself brought back from the server. The review below is rebuilt on
  // each one, and on every film or tracing the case shows (its key), so its working copy of the
  // points can never outlive the film or tracing it belonged to.
  const [epoch, setEpoch] = useState(0);

  const ceph = orthoCase.ceph;
  const image = ceph.image;

  const attachFilm = async (picked: Picked[]) => {
    const film = picked[0];
    if (!film || busy) return;
    setBusy("film");
    try {
      const wanted: OrthoImageRef = film.mediaId ? { mediaId: film.mediaId } : { url: film.url, path: film.path };
      // Only a size the picker really measured is passed on; otherwise the server reads it from the file.
      if (Number.isInteger(film.width) && film.width > 0 && Number.isInteger(film.height) && film.height > 0) {
        wanted.width = film.width;
        wanted.height = film.height;
      }
      const next = await setOrthoCephImage(clinicId, orthoCase.id, wanted);
      onCase(next);
      setEpoch((n) => n + 1);
    } catch (error) {
      showToast(orthoErrorText(error, ar), "error");
    } finally {
      setBusy(null);
    }
  };

  /** Takes the film off the case. The server clears its points and its scale with it. */
  const removeFilm = async () => {
    if (busy) return;
    setBusy("remove");
    try {
      const next = await setOrthoCephImage(clinicId, orthoCase.id, null);
      onCase(next);
      setEpoch((n) => n + 1);
    } catch (error) {
      showToast(orthoErrorText(error, ar), "error");
    } finally {
      setBusy(null);
    }
  };

  const skip = async () => {
    if (busy) return;
    setBusy("skip");
    const saved = await save({ ceph: { skipped: true } });
    setBusy(null);
    if (saved) goTo(2);
  };

  const sheet = sheetOpen && canEdit ? (
    <ImageSourceSheet
      ar={ar}
      clinicId={clinicId}
      patientId={orthoCase.patientId}
      patientName={orthoCase.patientName}
      title={ar ? "أشعة Lateral Ceph" : "Lateral ceph film"}
      kind="xray"
      maxSide={2400}
      onPicked={(images) => void attachFilm(images)}
      onClose={() => setSheetOpen(false)}
    />
  ) : null;

  if (!image) {
    const skipped = ceph.skipped;
    return (
      <div className="mx-auto max-w-xl">
        <section className="rounded-[1.5rem] border border-line bg-surface px-5 py-8 text-center md:px-8 md:py-10">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-ortho-tint text-ortho">
            <ScanLine size={26} />
          </span>
          {!canEdit ? (
            <>
              <h2 className="mt-5 text-xl font-black text-ink">{ar ? "مفيش أشعة Ceph على الحالة دي" : "No ceph film on this case"}</h2>
              <div className="mt-7 flex justify-center">
                <NextButton ar={ar} primary onClick={() => goTo(2)} />
              </div>
            </>
          ) : (
            <>
              <h2 className="mt-5 text-xl font-black text-ink">
                {skipped ? (ar ? "سيبت الأشعة لبعدين" : "You left the ceph for later") : (ar ? "ضيف أشعة Lateral Ceph" : "Add the lateral ceph")}
              </h2>
              <p className="mx-auto mt-3 max-w-sm text-[15px] leading-relaxed text-ink-body">
                {skipped
                  ? (ar ? "ضيفها في أي وقت. باقي الحالة مش مستنياها." : "Add it any time. The rest of the case does not wait for it.")
                  : (ar
                    ? "الذكاء الاصطناعي بيحط النقط، إنت تراجعها، والأرقام تطلع لوحدها."
                    : "AI places the points, you check them, and the numbers work themselves out.")}
              </p>
              <div className="mt-7 grid gap-2 sm:mx-auto sm:max-w-xs">
                <button type="button" onClick={() => setSheetOpen(true)} disabled={busy !== null} className={PRIMARY}>
                  {busy === "film" ? <Loader2 size={18} className="animate-spin" /> : <ImagePlus size={18} />}
                  {busy === "film" ? (ar ? "بنضيف الأشعة…" : "Adding the film…") : (ar ? "ضيف الأشعة" : "Add the film")}
                </button>
                {skipped ? (
                  <NextButton ar={ar} primary={false} onClick={() => goTo(2)} />
                ) : (
                  <button type="button" onClick={() => void skip()} disabled={busy !== null} className={QUIET}>
                    {busy === "skip" && <Loader2 size={18} className="animate-spin" />}
                    {ar ? "سيبها لبعدين" : "Skip for now"}
                  </button>
                )}
              </div>
            </>
          )}
        </section>
        {sheet}
      </div>
    );
  }

  return (
    <>
      <CephReview
        // The tracing's own time is part of the key: a tracing that lands while this step is closed
        // (the dentist went to Photos to use the wait) still rebuilds the review when he is back,
        // instead of leaving an empty film whose next tap would overwrite the new points.
        key={`${image.path || image.url}|${ceph.tracedAtMs ?? 0}|${epoch}`}
        ar={ar}
        clinicId={clinicId}
        orthoCase={orthoCase}
        image={image}
        canEdit={canEdit}
        uid={user?.uid || ""}
        filmBusy={busy === "film" || busy === "remove" ? busy : null}
        save={save}
        goTo={goTo}
        onServerCase={(next) => {
          onCase(next);
          setEpoch((n) => n + 1);
        }}
        onChangeFilm={() => setSheetOpen(true)}
        onRemoveFilm={() => void removeFilm()}
      />
      {sheet}
    </>
  );
}

function CephReview({
  ar, clinicId, orthoCase, image, canEdit, uid, filmBusy, save, goTo, onServerCase, onChangeFilm, onRemoveFilm,
}: {
  ar: boolean;
  clinicId: string;
  orthoCase: OrthoClinicalCase;
  image: CephImage;
  canEdit: boolean;
  uid: string;
  filmBusy: FilmBusy;
  save: (patch: OrthoCasePatch) => Promise<OrthoClinicalCase | null>;
  goTo: (step: OrthoStep) => void;
  /** A case the server just answered (a tracing, or a fresh read after a refused one). Still works after this step is closed. */
  onServerCase: (next: OrthoClinicalCase) => void;
  onChangeFilm: () => void;
  onRemoveFilm: () => void;
}) {
  const { showToast, confirm } = useUI();
  const ceph = orthoCase.ceph;
  const caseId = orthoCase.id;

  const [draft, setDraft] = useState<Draft>(() => ({ landmarks: ceph.landmarks || {}, moved: ceph.moved || [] }));
  const [selected, setSelected] = useState<CephLandmarkId | null>(null);
  const [guide, setGuide] = useState<Guide | null>(null);
  const [scale, setScale] = useState<ScaleTool | null>(null);
  const [scaleBusy, setScaleBusy] = useState(false);
  const [showLines, setShowLines] = useState(true);
  const [showLabels, setShowLabels] = useState(false);
  // True from the start when a tracing begun before the dentist left this step is still running:
  // the film stays locked under the same "placing the points" cover until it answers.
  const [tracing, setTracing] = useState(() => tracesInFlight.has(caseId));
  const filmKey = `${caseId}|${image.path || image.url}`;
  const [traceDown, setTraceDown] = useState<TraceFail | null>(() => traceFails.get(filmKey) ?? null);
  const [notice, setNotice] = useState(false);
  // Unsure points the dentist looked at and found right. Kept for this visit only: the case stores
  // corrections, not glances.
  const [checked, setChecked] = useState<CephLandmarkId[]>([]);
  const [undo, setUndo] = useState<Undo | null>(null);

  const canvasRef = useRef<CephCanvasHandle>(null);
  const filmRef = useRef<HTMLDivElement>(null);
  const chipsRef = useRef<HTMLDivElement>(null);
  const draftRef = useRef<Draft>(draft);
  const dirtyRef = useRef(false);
  const timerRef = useRef<number | null>(null);
  const lastSaveRef = useRef<Promise<boolean>>(Promise.resolve(true));
  const saveRef = useRef(save);

  useEffect(() => {
    saveRef.current = save;
  }, [save]);

  // A tracing that was already running when this review opened ends here too. When it succeeds the
  // case gets new points and the whole review is rebuilt; this only has to lift the cover (and say
  // why) when it did not.
  useEffect(() => {
    const running = tracesInFlight.get(caseId);
    if (!running) return;
    let on = true;
    void running.then((down) => {
      if (!on) return;
      setTraceDown(down);
      setTracing(false);
    });
    return () => {
      on = false;
    };
  }, [caseId]);

  /** Sends the points now if they changed. Resolves false when they could not be saved. */
  const flush = (): Promise<boolean> => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (!dirtyRef.current) return lastSaveRef.current;
    dirtyRef.current = false;
    const sent = draftRef.current;
    const run = saveRef.current({ ceph: { landmarks: sent.landmarks, moved: sent.moved } }).then((saved) => {
      // The page has already told the dentist. Marking the points unsaved again means the next
      // change, or leaving the step, sends them once more.
      if (!saved) dirtyRef.current = true;
      return !!saved;
    });
    lastSaveRef.current = run;
    return run;
  };

  const commitDraft = (next: Draft) => {
    draftRef.current = next;
    setDraft(next);
    dirtyRef.current = true;
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      void flush();
    }, SAVE_AFTER_MS);
  };

  // Leaving the step inside the short wait must not lose the last correction.
  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      if (dirtyRef.current) {
        dirtyRef.current = false;
        const sent = draftRef.current;
        void saveRef.current({ ceph: { landmarks: sent.landmarks, moved: sent.moved } });
      }
    };
  }, []);

  const filmSize = image.width > 0 && image.height > 0 ? { width: image.width, height: image.height } : null;
  const analysis = useMemo(
    () => analyzeCeph(draft.landmarks, image.width > 0 && image.height > 0 ? { width: image.width, height: image.height } : null, ceph.mmPerPx),
    [draft.landmarks, image.width, image.height, ceph.mmPerPx],
  );

  const placed = CEPH_LANDMARK_IDS.filter((id) => !!draft.landmarks[id]).length;
  const total = CEPH_LANDMARK_IDS.length;
  const locked = tracing || filmBusy !== null;
  const editable = canEdit && !locked;
  const hasScale = typeof ceph.mmPerPx === "number" && ceph.mmPerPx > 0;

  const unsure = CEPH_LANDMARK_IDS.filter((id) => {
    const confidence = ceph.aiConfidence?.[id];
    return !!draft.landmarks[id] && !draft.moved.includes(id) && !checked.includes(id)
      && typeof confidence === "number" && confidence < CEPH_UNSURE_BELOW;
  });

  const stateOf = (id: CephLandmarkId): PointState =>
    !draft.landmarks[id] ? "missing" : draft.moved.includes(id) ? "moved" : unsure.includes(id) ? "unsure" : "ai";

  /** Brings a landmark's chip to the middle of its row without ever scrolling the page itself. */
  const showChip = (id: CephLandmarkId) => {
    const row = chipsRef.current;
    const chip = row?.querySelector<HTMLElement>(`[data-lm="${id}"]`);
    if (!row || !chip) return;
    row.scrollTo({ left: chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2, behavior: "smooth" });
  };

  /**
   * On a phone, brings the film right under the step bar. A tool's card (the landmark to place, the
   * millimetre box) sits under the film, and from any other scroll position it lands behind the
   * bottom bar. Left alone from `lg` up, where the film and its cards fit side by side.
   */
  const filmToTop = () => {
    if (window.matchMedia("(min-width: 1024px)").matches) return;
    // After the next paint, so the cards that the tool swaps in are already where they will stay.
    window.requestAnimationFrame(() => filmRef.current?.scrollIntoView({ block: "start", behavior: "smooth" }));
  };

  const putPoint = (id: CephLandmarkId, point: CephPoint): Draft => {
    const now = draftRef.current;
    const before = now.landmarks[id];
    // Several moves of one point in a row (a drag, then arrow-key nudges) undo as one: back to
    // where it stood before the first of them.
    if (before) setUndo((kept) => (kept && kept.id === id ? kept : { id, at: before, wasMoved: now.moved.includes(id) }));
    const next: Draft = {
      landmarks: { ...now.landmarks, [id]: { x: round5(point.x), y: round5(point.y) } },
      moved: now.moved.includes(id) ? now.moved : [...now.moved, id],
    };
    commitDraft(next);
    return next;
  };

  const pick = (id: CephLandmarkId) => {
    if (scale) return;
    if (guide) setGuide({ ...guide, id });
    else setSelected(id);
    const at = draftRef.current.landmarks[id];
    if (at) canvasRef.current?.centerOn(at);
    showChip(id);
  };

  const onCanvasSelect = (id: CephLandmarkId | null) => {
    // While placing by hand a drag only adjusts a point: the landmark being asked for stays the same.
    if (guide) return;
    setSelected(id);
    if (id) showChip(id);
  };

  const finishGuide = () => {
    setGuide(null);
    setSelected(null);
  };

  const onPlace = (id: CephLandmarkId, point: CephPoint) => {
    const next = putPoint(id, point);
    if (!guide) {
      setSelected(id);
      return;
    }
    const index = CEPH_LANDMARK_IDS.indexOf(id);
    const upcoming = guide.redoAll
      ? CEPH_LANDMARK_IDS[index + 1] ?? null
      : [...CEPH_LANDMARK_IDS.slice(index + 1), ...CEPH_LANDMARK_IDS.slice(0, index)].find((other) => !next.landmarks[other]) ?? null;
    if (upcoming) {
      setGuide({ ...guide, id: upcoming });
      showChip(upcoming);
      return;
    }
    finishGuide();
    showToast(ar ? "كل النقط اتحطت. راجعها على الأشعة." : "All points are placed. Check them on the film.", "success");
  };

  const onMovePoint = (id: CephLandmarkId, point: CephPoint) => {
    putPoint(id, point);
    if (!guide) setSelected(id);
  };

  /** Puts the last moved point back where it stood, with the "by hand" mark it had then. */
  const undoMove = () => {
    if (!undo) return;
    const now = draftRef.current;
    const others = now.moved.filter((other) => other !== undo.id);
    commitDraft({ landmarks: { ...now.landmarks, [undo.id]: undo.at }, moved: undo.wasMoved ? [...others, undo.id] : others });
    setUndo(null);
  };

  const removePoint = (id: CephLandmarkId) => {
    const now = draftRef.current;
    const landmarks = { ...now.landmarks };
    delete landmarks[id];
    commitDraft({ landmarks, moved: now.moved.filter((other) => other !== id) });
    setUndo((kept) => (kept && kept.id === id ? null : kept));
  };

  const backToAi = (id: CephLandmarkId) => {
    const ai = ceph.aiLandmarks?.[id];
    if (!ai) return;
    const now = draftRef.current;
    commitDraft({ landmarks: { ...now.landmarks, [id]: ai }, moved: now.moved.filter((other) => other !== id) });
    setUndo((kept) => (kept && kept.id === id ? null : kept));
    canvasRef.current?.centerOn(ai);
  };

  const startGuide = () => {
    const now = draftRef.current.landmarks;
    const firstMissing = CEPH_LANDMARK_IDS.find((id) => !now[id]);
    const start = firstMissing ?? selected ?? CEPH_LANDMARK_IDS[0];
    setScale(null);
    traceFails.delete(filmKey);
    setTraceDown(null);
    setSelected(null);
    setGuide({ id: start, redoAll: !firstMissing });
    window.requestAnimationFrame(() => showChip(start));
    filmToTop();
  };

  const guideMove = (delta: -1 | 1) => {
    if (!guide) return;
    const index = CEPH_LANDMARK_IDS.indexOf(guide.id) + delta;
    if (index < 0) return;
    if (index >= total) {
      finishGuide();
      return;
    }
    const id = CEPH_LANDMARK_IDS[index];
    setGuide({ ...guide, id });
    const at = draftRef.current.landmarks[id];
    if (at) canvasRef.current?.centerOn(at);
    showChip(id);
  };

  const nextUnsure = () => {
    if (unsure.length === 0) return;
    const after = selected ? unsure.find((id) => CEPH_LANDMARK_IDS.indexOf(id) > CEPH_LANDMARK_IDS.indexOf(selected)) : undefined;
    pick(after ?? unsure[0]);
  };

  const runTrace = () => {
    setNotice(false);
    if (tracesInFlight.has(caseId)) return;
    traceFails.delete(filmKey);
    setTraceDown(null);
    setGuide(null);
    setScale(null);
    setUndo(null);
    setTracing(true);
    // Everything the tracing needs is done here, away from this component's own state: the dentist
    // may open another step while it runs, and its answer must reach the page all the same.
    const job = (async (): Promise<TraceFail | null> => {
      let traced: OrthoClinicalCase | null = null;
      let fresh: OrthoClinicalCase | null = null;
      let down: TraceFail | null = null;
      try {
        // Corrections still on their way must land first, or they would arrive after the new
        // tracing and overwrite it with the old points.
        if (await flush()) traced = await traceOrthoCeph(clinicId, caseId, true);
      } catch (error) {
        const reason = error instanceof OrthoClinicalError ? error.reason : "";
        const status = error instanceof OrthoClinicalError ? error.status : 0;
        if (reason === "tracer_off" || reason === "tracer_down") {
          down = {
            text: error instanceof Error && error.message
              ? orthoErrorText(error, ar)
              : (ar ? "الـ Tracing بالذكاء الاصطناعي مش متاح دلوقتي." : "AI tracing is not available right now."),
            wrongFilm: false,
          };
        } else if (reason === "not_ceph") {
          // Said in the notice that stays on screen, not in a toast that is gone in seconds: the
          // dentist has to act on it (another film, or the points by hand).
          down = { text: orthoErrorText(error, ar), wrongFilm: true };
        } else {
          showToast(orthoErrorText(error, ar), "error");
          // Refused because the case moved on somewhere else (finished, or given another film, on
          // a second device). The sentence says why; the screen must stop showing the old case too.
          if (reason === "case_done" || reason === "film_changed" || reason === "not_found" || status === 404) {
            try {
              fresh = await getOrthoCase(clinicId, caseId);
            } catch {
              // The toast above has already said what is wrong; a failed re-read adds nothing.
            }
          }
        }
      }
      // Forgotten before the page is told: the review that is rebuilt for the new points must not
      // open believing a tracing is still running.
      tracesInFlight.delete(caseId);
      if (down) traceFails.set(filmKey, down);
      if (traced) {
        showToast(ar ? "النقط اتحطت. راجع كل نقطة." : "The points are placed. Check every one.", "success");
        onServerCase(traced);
      } else if (fresh) {
        onServerCase(fresh);
      }
      return down;
    })();
    tracesInFlight.set(caseId, job);
    void job.then((down) => {
      setTraceDown(down);
      setTracing(false);
    });
  };

  const askTrace = async () => {
    if (locked) return;
    if (placed > 0) {
      const ok = await confirm(
        ar ? "ده هيمسح كل النقط اللي على الأشعة، ومعاها تصليحاتك." : "This replaces every point on the film, including the ones you corrected.",
        {
          title: ar ? "تعمل Tracing من الأول؟" : "Trace again?",
          confirmLabel: ar ? "اعمل من الأول" : "Trace again",
          cancelLabel: ar ? "إلغاء" : "Cancel",
          tone: "danger",
        },
      );
      if (!ok) return;
    }
    if (!cephNoticeAccepted(uid)) {
      setNotice(true);
      return;
    }
    runTrace();
  };

  const askChangeFilm = async () => {
    if (locked) return;
    if (placed > 0) {
      const ok = await confirm(
        ar ? "تغيير الأشعة هيمسح كل النقط اللي عليها." : "Changing the film removes every point placed on this one.",
        {
          title: ar ? "تغيّر الأشعة؟" : "Change the film?",
          confirmLabel: ar ? "غيّر الأشعة" : "Change film",
          cancelLabel: ar ? "إلغاء" : "Cancel",
          tone: "danger",
        },
      );
      if (!ok) return;
    }
    if (!(await flush())) return;
    onChangeFilm();
  };

  const askRemoveFilm = async () => {
    if (locked) return;
    const ok = await confirm(
      placed > 0
        ? (ar ? "ده هيشيل الأشعة من الحالة، ومعاها كل النقط اللي عليها." : "This takes the film off the case, with every point placed on it.")
        : (ar ? "ده هيشيل الأشعة من الحالة." : "This takes the film off the case."),
      {
        title: ar ? "تشيل الأشعة؟" : "Remove the film?",
        confirmLabel: ar ? "شيل الأشعة" : "Remove film",
        cancelLabel: ar ? "إلغاء" : "Cancel",
        tone: "danger",
      },
    );
    if (!ok) return;
    // Points still waiting to be sent go first (and a failed send stops here): leaving them
    // waiting would send them when this review closes, onto a case that no longer has a film.
    if (!(await flush())) return;
    onRemoveFilm();
  };

  const next = async () => {
    await flush();
    goTo(2);
  };

  const startScale = () => {
    setGuide(null);
    setSelected(null);
    setScale({ pts: [], mm: "10", error: "" });
    filmToTop();
  };

  const onScaleTap = (point: CephPoint) => {
    setScale((now) => (now ? { ...now, error: "", pts: now.pts.length >= 2 ? [point] : [...now.pts, point] } : now));
  };

  const onScaleMove = (index: number, point: CephPoint) => {
    setScale((now) => (now ? { ...now, error: "", pts: now.pts.map((p, i) => (i === index ? point : p)) } : now));
  };

  const saveScale = async () => {
    if (!scale || scale.pts.length !== 2 || scaleBusy) return;
    const fail = (error: string) => setScale({ ...scale, error });
    const mm = readLength(scale.mm);
    if (!(mm > 0)) return fail(ar ? "اكتب المسافة بالـ mm." : "Type the length in mm.");
    if (!filmSize) return fail(ar ? "مقاس الأشعة مش معروف. غيّر الأشعة وجرّب تاني." : "The film's size is not known. Change the film and try again.");
    // The stored film's own pixels, not what is on screen: the scale has to mean the same at any zoom.
    const px = Math.hypot((scale.pts[1].x - scale.pts[0].x) * filmSize.width, (scale.pts[1].y - scale.pts[0].y) * filmSize.height);
    if (!(px >= 5)) return fail(ar ? "العلامتين قريبين أوي من بعض." : "The two marks are too close together.");
    const mmPerPx = mm / px;
    if (mmPerPx < MM_PER_PX_MIN || mmPerPx > MM_PER_PX_MAX) {
      return fail(ar ? "المقياس ده مش منطقي. راجع العلامتين والمسافة." : "That scale does not look right. Check the two marks and the length.");
    }
    setScaleBusy(true);
    const saved = await save({ ceph: { mmPerPx: Number(mmPerPx.toFixed(6)) } });
    setScaleBusy(false);
    if (!saved) return;
    setScale(null);
    showToast(ar ? "المقياس اتحفظ." : "Scale saved.", "success");
  };

  const removeScale = async () => {
    if (scaleBusy) return;
    setScaleBusy(true);
    const saved = await save({ ceph: { mmPerPx: null } });
    setScaleBusy(false);
    if (saved) setScale(null);
  };

  const guideInfo = guide ? landmarkInfo(guide.id) : null;
  const selectedInfo = !guide && !scale && selected ? landmarkInfo(selected) : null;
  const selectedState = selected ? stateOf(selected) : "missing";
  const canvasSelected = scale ? null : guide ? guide.id : selected;
  const placing = !editable || scale ? null : guide ? guide.id : selected && !draft.landmarks[selected] ? selected : null;

  let hint: string | undefined;
  if (scale) {
    hint = scale.pts.length === 0
      ? (ar ? "دوس على أول طرف للمسافة" : "Tap one end of the length")
      : scale.pts.length === 1
        ? (ar ? "دوس على الطرف التاني" : "Now tap the other end")
        : (ar ? "اسحب العلامتين لو محتاج تظبطهم" : "Drag the marks to fine-tune");
  } else if (placing) {
    hint = ar ? `دوس على مكان ${placing}` : `Tap where ${placing} is`;
  }

  const showChips = placed > 0 || !!guide;

  return (
    // Every grid here names its column as minmax(0, 1fr): a bare grid column grows to its widest
    // child, and the row of 29 chips would stretch the film (and the page) far past the screen.
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_400px] lg:items-start xl:grid-cols-[minmax(0,1fr)_440px]">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
          {traceDown && (
            <div role="status" className="flex flex-col gap-3 rounded-2xl border border-line bg-surface-subtle p-4 max-lg:order-first sm:flex-row sm:items-center">
              <div className="flex min-w-0 flex-1 items-start gap-3">
                <AlertTriangle size={20} className="mt-0.5 shrink-0 text-warn" />
                <p className="min-w-0 flex-1 text-[15px] font-bold leading-snug text-ink-strong">{traceDown.text}</p>
              </div>
              {/* A picture that is not a ceph: the one thing to do is choose the right film. */}
              {traceDown.wrongFilm && canEdit && !guide && !scale && (
                // With points on the film the main action is still "Next"; this one would remove them.
                <button type="button" onClick={() => void askChangeFilm()} disabled={locked} className={`${placed > 0 ? SECONDARY : PRIMARY} shrink-0`}>
                  <ImagePlus size={18} />
                  {ar ? "غيّر الأشعة" : "Change the film"}
                </button>
              )}
              {!traceDown.wrongFilm && editable && !guide && (
                <button type="button" onClick={startGuide} className={`${PRIMARY} shrink-0`}>
                  <Hand size={18} />
                  {ar ? "حط النقط بإيدك" : "Place the points by hand"}
                </button>
              )}
            </div>
          )}

          {/* The scroll margin is the phone's sticky step bar: "bring the film to the top" means under it. */}
          <div ref={filmRef} className="relative max-lg:scroll-mt-16">
            <CephCanvas
              ref={canvasRef}
              ar={ar}
              image={image}
              landmarks={draft.landmarks}
              moved={draft.moved}
              unsure={unsure}
              selected={canvasSelected}
              canEdit={editable}
              showLines={showLines}
              showLabels={showLabels}
              mode={scale ? "scale" : "points"}
              placing={placing}
              scalePoints={scale ? scale.pts : []}
              hint={hint}
              // On a phone the film leaves room for one card between the sticky step bar above it and
              // the bottom bar: 26rem is those two bars plus the tallest tool card. Taller, and the
              // buttons that go with the film sit behind the bottom bar.
              className="max-lg:h-[calc(100dvh-26rem)] max-lg:min-h-[280px] lg:h-[64dvh] lg:min-h-[440px]"
              onSelect={onCanvasSelect}
              onPlace={onPlace}
              onMovePoint={onMovePoint}
              onScaleTap={onScaleTap}
              onScaleMove={onScaleMove}
            />
            {undo && editable && !scale && (
              // On the film itself, where the slip happened: a point carried off by a stray finger
              // must be one tap from where it was. Left side, clear of the zoom buttons.
              <button
                type="button"
                onClick={undoMove}
                className="absolute bottom-2 left-2 inline-flex min-h-11 items-center gap-2 rounded-xl bg-surface/95 px-3.5 text-[14px] font-bold text-ink shadow-sm hover:bg-surface"
              >
                <Undo2 size={16} />
                {ar ? "رجّع " : "Undo "}
                <bdi dir="ltr" className="font-figure">{undo.id}</bdi>
              </button>
            )}
            {locked && (
              <div role="status" aria-live="polite" className="absolute inset-0 z-10 grid place-items-center rounded-2xl bg-ink-slab/85 px-6 text-center text-white">
                <div>
                  <Loader2 size={30} className="mx-auto animate-spin" />
                  <p className="mt-4 text-[17px] font-black">
                    {tracing
                      ? (ar ? "الذكاء الاصطناعي بيحط النقط…" : "AI is placing the points…")
                      : filmBusy === "remove"
                        ? (ar ? "بنشيل الأشعة…" : "Removing the film…")
                        : (ar ? "بنضيف الأشعة…" : "Adding the film…")}
                  </p>
                  {tracing && (
                    <p className="mt-1.5 text-[14px] text-white/80">
                      {ar ? "أول مرة ممكن تاخد لحد نص دقيقة." : "The first tracing can take up to half a minute."}
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>

          {scale ? (
            <section className={CARD}>
              <div className="flex items-center gap-2.5">
                <Ruler size={18} className="shrink-0 text-ink-muted" />
                <h3 className="text-[16px] font-black text-ink">{ar ? "اضبط المقياس" : "Set the scale"}</h3>
              </div>
              {scale.pts.length < 2 ? (
                <p className="mt-2 text-[15px] leading-snug text-ink-body">
                  {scale.pts.length === 0
                    ? (ar ? "دوس على أول طرف لمسافة معروفة على مسطرة الأشعة." : "Tap one end of a known length on the film's ruler.")
                    : (ar ? "تمام. دوس على الطرف التاني." : "Good. Now tap the other end.")}
                </p>
              ) : (
                <label className="mt-3 block">
                  <span className="mb-1.5 block text-sm font-bold text-ink-strong">
                    {ar ? "المسافة بين العلامتين (mm)" : "Length between the two marks (mm)"}
                  </span>
                  <input
                    dir="ltr"
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    value={scale.mm}
                    onChange={(e) => setScale({ ...scale, mm: e.target.value, error: "" })}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void saveScale();
                    }}
                    className="w-full min-h-12 rounded-xl border border-line-strong bg-surface px-4 text-[16px] font-bold text-ink outline-none focus:border-ink focus:ring-2 focus:ring-accent/40"
                  />
                </label>
              )}
              {scale.error && <p role="alert" className="mt-2 text-[14px] font-bold text-danger">{scale.error}</p>}
              {hasScale && ceph.mmPerPx !== null && (
                <p className="mt-2 text-[13px] text-ink-muted">
                  {ar ? "المقياس الحالي: " : "Scale now: "}
                  <bdi dir="ltr" className="font-figure">1 px = {ceph.mmPerPx.toFixed(3)} mm</bdi>
                </p>
              )}
              <div className="mt-4 flex flex-wrap gap-2">
                {scale.pts.length === 2 && (
                  <button type="button" onClick={() => void saveScale()} disabled={scaleBusy} className={PRIMARY}>
                    {scaleBusy ? <Loader2 size={18} className="animate-spin" /> : <Check size={18} />}
                    {ar ? "احفظ المقياس" : "Save scale"}
                  </button>
                )}
                <button type="button" onClick={() => setScale(null)} disabled={scaleBusy} className={SECONDARY}>
                  {ar ? "إلغاء" : "Cancel"}
                </button>
                {hasScale && (
                  <button type="button" onClick={() => void removeScale()} disabled={scaleBusy} className={QUIET}>
                    <Trash2 size={17} />
                    {ar ? "امسح المقياس" : "Remove scale"}
                  </button>
                )}
              </div>
            </section>
          ) : guide && guideInfo ? (
            <section className={CARD}>
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[13px] font-bold text-ink-muted">
                  {ar ? "نقطة " : "Point "}
                  <bdi dir="ltr" className="font-figure">{CEPH_LANDMARK_IDS.indexOf(guide.id) + 1}</bdi>
                  {ar ? " من " : " of "}
                  <bdi dir="ltr" className="font-figure">{total}</bdi>
                </span>
                <span className="text-[13px] font-bold text-ink-muted">{draft.landmarks[guide.id] ? (ar ? "اتحطت" : "Placed") : (ar ? "لسه" : "Not yet")}</span>
              </div>
              <h3 className="mt-1.5 flex flex-wrap items-center gap-2 text-[18px] font-black text-ink">
                <bdi dir="ltr" className="rounded-lg bg-accent px-2 py-0.5 font-figure text-[15px] text-ink-on-accent">{guide.id}</bdi>
                <bdi dir="ltr">{guideInfo.en}</bdi>
              </h3>
              <p className="mt-1.5 text-[15px] leading-snug text-ink-body">{ar ? guideInfo.hintAr : guideInfo.hintEn}</p>
              <p className="mt-1.5 text-[14px] text-ink-muted">
                {draft.landmarks[guide.id]
                  ? (ar ? "دوس على الأشعة تاني لو عايز تغيّر مكانها." : "Tap the film again to put it somewhere else.")
                  : (ar ? "دوس على مكانها في الأشعة. كبّر بصباعين عشان تبقى أدق." : "Tap its place on the film. Pinch to zoom for a finer touch.")}
              </p>
              <div className="mt-4 grid grid-cols-3 gap-2">
                <button type="button" onClick={() => guideMove(-1)} disabled={CEPH_LANDMARK_IDS.indexOf(guide.id) === 0} className={GUIDE_BUTTON}>
                  {ar ? "السابق" : "Previous"}
                </button>
                <button type="button" onClick={() => guideMove(1)} className={GUIDE_BUTTON}>
                  {draft.landmarks[guide.id] ? (ar ? "التالي" : "Next") : (ar ? "تخطّي" : "Skip")}
                </button>
                <button type="button" onClick={finishGuide} className={GUIDE_DONE}>
                  {ar ? "خلصت" : "Done"}
                </button>
              </div>
            </section>
          ) : placed === 0 ? (
            // On a phone this card goes ABOVE the film: it holds the one thing to do next, and under
            // the film it sat behind the bottom bar with nothing on screen to say it was there.
            <section className={`${CARD} text-center max-lg:order-first sm:text-start`}>
              {canEdit ? (
                <>
                  {traceDown?.wrongFilm ? (
                    // "The film is ready, let AI place the points" would contradict the notice above.
                    <p className="text-[15px] leading-snug text-ink-body">
                      {ar ? "لو دي فعلاً أشعة الـ ceph، حط النقط بإيدك." : "If this really is the ceph film, place the points by hand."}
                    </p>
                  ) : (
                    <>
                      <h3 className="text-[17px] font-black text-ink">{ar ? "الأشعة جاهزة" : "The film is ready"}</h3>
                      <p className="mt-1.5 text-[15px] leading-snug text-ink-body">
                        {ar ? "خلّي الذكاء الاصطناعي يحط النقط، وبعدها راجعها." : "Let AI place the points, then check them."}
                      </p>
                    </>
                  )}
                  {/* After a failed tracing the notice above carries "by hand" as the way forward, so
                      here the AI steps back to a second try: one main action on screen, never two. */}
                  <div className="mt-4 grid gap-2 sm:flex sm:flex-wrap">
                    {/* The same film would get the same refusal, so after "not a ceph" there is no
                        second try: the notice offers another film, and by hand stays here. */}
                    {!traceDown?.wrongFilm && (
                      <button type="button" onClick={() => void askTrace()} disabled={locked} className={traceDown ? SECONDARY : PRIMARY}>
                        <Sparkles size={18} />
                        {traceDown ? (ar ? "جرّب الذكاء الاصطناعي تاني" : "Try the AI again") : (ar ? "Tracing بالذكاء الاصطناعي" : "Trace with AI")}
                      </button>
                    )}
                    {(!traceDown || traceDown.wrongFilm) && (
                      <button type="button" onClick={startGuide} disabled={locked} className={SECONDARY}>
                        <Hand size={18} />
                        {ar ? "حط النقط بإيدك" : "Place the points by hand"}
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <p className="text-[15px] font-bold text-ink-body">{ar ? "لسه مفيش نقط على الأشعة دي." : "No points on this film yet."}</p>
              )}
            </section>
          ) : selected && selectedInfo ? (
            <section className={CARD}>
              <div className="flex flex-wrap items-center gap-2">
                <bdi dir="ltr" className="rounded-lg bg-ink-slab px-2 py-0.5 font-figure text-[15px] font-black text-white">{selected}</bdi>
                <h3 className="min-w-0 text-[17px] font-black text-ink"><bdi dir="ltr">{selectedInfo.en}</bdi></h3>
                <span className={`ms-auto inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[13px] font-bold whitespace-nowrap ${selectedState === "unsure" ? "bg-warn-tint text-warn" : "bg-surface-muted text-ink-body"}`}>
                  <StateDot state={selectedState} />
                  {stateWord(selectedState, ar)}
                </span>
              </div>
              <p className="mt-2 text-[15px] leading-snug text-ink-body">{ar ? selectedInfo.hintAr : selectedInfo.hintEn}</p>
              {editable && selectedState === "missing" && (
                <p className="mt-1.5 text-[14px] font-bold text-ink-strong">{ar ? "دوس على مكانها في الأشعة." : "Tap its place on the film."}</p>
              )}
              {editable && selectedState !== "missing" && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {selectedState === "unsure" && (
                    <button type="button" onClick={() => setChecked((now) => (now.includes(selected) ? now : [...now, selected]))} className={TOOL}>
                      <Check size={16} />
                      {ar ? "مكانها صح" : "Looks right"}
                    </button>
                  )}
                  {selectedState === "moved" && ceph.aiLandmarks?.[selected] && (
                    <button type="button" onClick={() => backToAi(selected)} className={TOOL}>
                      <Undo2 size={16} />
                      {ar ? "رجّعها لمكان الذكاء الاصطناعي" : "Back to the AI spot"}
                    </button>
                  )}
                  <button type="button" onClick={() => removePoint(selected)} className={TOOL}>
                    <Trash2 size={16} />
                    {ar ? "امسح النقطة" : "Remove point"}
                  </button>
                </div>
              )}
            </section>
          ) : unsure.length > 0 ? (
            <section className="flex items-center gap-3 rounded-2xl border border-line bg-warn-tint p-4">
              <p className="min-w-0 flex-1 text-[15px] font-bold leading-snug text-ink-strong">
                {ar ? (
                  <>الذكاء الاصطناعي مش متأكد من <ArPoints n={unsure.length} />. راجعها الأول.</>
                ) : (
                  <>AI was unsure about {unsure.length} {unsure.length === 1 ? "point" : "points"}. Check {unsure.length === 1 ? "it" : "them"} first.</>
                )}
              </p>
              <button type="button" onClick={nextUnsure} className={TOOL}>
                {ar ? "وريني" : "Show me"}
              </button>
            </section>
          ) : editable ? (
            <p className="px-1 text-[14px] text-ink-muted">
              {ar ? "دوس على نقطة عشان تختارها، واسحبها عشان تحركها." : "Tap a point to select it. Drag it to move it."}
            </p>
          ) : null}

          {showChips && !scale && (
            <div>
              <div ref={chipsRef} className="no-scrollbar relative -mx-4 flex gap-2 overflow-x-auto px-4 py-1 lg:mx-0 lg:px-0">
                {CEPH_LANDMARKS.map((info) => {
                  const state = stateOf(info.id);
                  const on = canvasSelected === info.id;
                  return (
                    <button
                      key={info.id}
                      type="button"
                      data-lm={info.id}
                      aria-pressed={on}
                      title={info.en}
                      aria-label={`${info.id}: ${info.en}. ${stateWord(state, ar)}`}
                      onClick={() => pick(info.id)}
                      className={`inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-3.5 text-[14px] font-bold ${
                        on
                          ? "border-ink-slab bg-ink-slab text-white"
                          : state === "missing"
                            ? "border-dashed border-line-strong bg-surface text-ink-muted"
                            : "border-line bg-surface text-ink-strong"
                      }`}
                    >
                      <StateDot state={state} />
                      <bdi dir="ltr" className="font-figure">{info.id}</bdi>
                    </button>
                  );
                })}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[12.5px] font-bold text-ink-muted">
                <span>
                  <bdi dir="ltr" className="font-figure">{placed}</bdi>
                  {ar ? " من " : " of "}
                  <bdi dir="ltr" className="font-figure">{total}</bdi>
                </span>
                {ceph.model ? <span className="inline-flex items-center gap-1.5"><StateDot state="ai" />{ar ? "الذكاء الاصطناعي" : "AI"}</span> : null}
                <span className="inline-flex items-center gap-1.5"><StateDot state="moved" />{ar ? "بالإيد" : "By hand"}</span>
                {unsure.length > 0 && <span className="inline-flex items-center gap-1.5"><StateDot state="unsure" />{ar ? "راجعها" : "Check"}</span>}
                {placed < total && <span className="inline-flex items-center gap-1.5"><StateDot state="missing" />{ar ? "ناقصة" : "Missing"}</span>}
              </div>
            </div>
          )}

          {placed > 0 && !scale && !guide && (
            <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 py-1 lg:mx-0 lg:flex-wrap lg:px-0">
              <button type="button" aria-pressed={showLines} onClick={() => setShowLines((on) => !on)} className={showLines ? TOOL_ON : TOOL}>
                <Spline size={16} />
                {ar ? "الخطوط" : "Lines"}
              </button>
              <button type="button" aria-pressed={showLabels} onClick={() => setShowLabels((on) => !on)} className={showLabels ? TOOL_ON : TOOL}>
                <Tag size={16} />
                {ar ? "الأسماء" : "Names"}
              </button>
              {canEdit && (
                <>
                  <button type="button" onClick={startScale} disabled={locked} className={TOOL}>
                    <Ruler size={16} />
                    {ar ? "المقياس" : "Scale"}
                    {hasScale && <Check size={15} className="text-ok" />}
                  </button>
                  <button type="button" onClick={startGuide} disabled={locked} className={TOOL}>
                    <Hand size={16} />
                    {ar ? "بالإيد" : "By hand"}
                  </button>
                  <button type="button" onClick={() => void askTrace()} disabled={locked} className={TOOL}>
                    <RefreshCw size={16} />
                    {ar ? "Tracing من الأول" : "Trace again"}
                  </button>
                </>
              )}
            </div>
          )}

          {canEdit && !scale && !guide && (
            <div className="flex flex-wrap gap-x-2">
              <button type="button" onClick={() => void askChangeFilm()} disabled={locked} className={LINK_BUTTON}>
                <ImagePlus size={16} />
                {ar ? "غيّر الأشعة" : "Change the film"}
              </button>
              {/* For a film picked by mistake when there is no ceph to put in its place. */}
              <button type="button" onClick={() => void askRemoveFilm()} disabled={locked} className={LINK_BUTTON}>
                <Trash2 size={16} />
                {ar ? "شيل الأشعة" : "Remove the film"}
              </button>
            </div>
          )}
        </div>

        {placed > 0 && (
          <aside className="min-w-0 lg:sticky lg:top-4 lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto lg:pe-1">
            <CephNumbers ar={ar} analysis={analysis} hasScale={hasScale} onSetScale={editable && !scale ? startScale : undefined} />
          </aside>
        )}
      </div>

      <div className="flex justify-end border-t border-line pt-4">
        <NextButton ar={ar} primary={placed > 0 || !canEdit} onClick={() => void next()} />
      </div>

      {notice && (
        <PhoneSheet title={ar ? "النقط محتاجة مراجعتك" : "AI tracing needs your review"} onClose={() => setNotice(false)}>
          <p className="text-[15px] leading-relaxed text-ink-body">
            {ar
              ? "النقط بيحطها الذكاء الاصطناعي، وممكن يغلط. راجع كل نقطة وصلّحها قبل ما تعتمد على الأرقام. التشخيص قرارك إنت."
              : "The points are placed by AI, and AI can be wrong. Check every point and correct it before you rely on the numbers. The diagnosis stays your decision."}
          </p>
          <button
            type="button"
            onClick={() => {
              rememberCephNotice(uid);
              runTrace();
            }}
            className={`${PRIMARY} w-full`}
          >
            <Sparkles size={18} />
            {ar ? "فاهم، ابدأ الـ Tracing" : "I understand, trace"}
          </button>
          <button type="button" onClick={() => setNotice(false)} className={`${SECONDARY} w-full`}>
            {ar ? "إلغاء" : "Cancel"}
          </button>
        </PhoneSheet>
      )}
    </div>
  );
}
