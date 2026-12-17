import { NextResponse } from "next/server";
import { requireStaffPermission } from "@/lib/apiStaffAuth";
import { assertBranchAllowed, automaticBranch } from "@/lib/server/branchAccess";
import { logActivityServer } from "@/lib/server/systemLog";
import { reportServerError } from "@/lib/server/reportError";
import { BRIDGE_KINDS, branchCodeFor, statusFor, type LabCase, type LabCaseStatus } from "@/lib/labCases";
import {
  LAB_CLEARABLE_FIELDS,
  isLabDocId,
  labPriceOrNull,
  pickLabClearable,
  pickLabEditableFields,
  stripDeskOnlyCleared,
  stripDeskOnlyFields,
  type LabPhotoKind,
  type NewLabCaseInput,
} from "@/lib/labCaseRules";
import {
  serverAdvanceLabCase,
  serverAskLabChange,
  serverCreateLabCase,
  serverCreateRemake,
  serverDecideLabChange,
  serverSetLabPhoto,
  serverUpdateLabCase,
} from "@/lib/server/labCaseServer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Every lab-case write the desk app (and later the dentist app) makes: POST
 * `{ clinicId, action, … }` (desk-website Part 4). The website keeps its own browser writes for
 * now; both build the same documents through `labCaseRules.ts`.
 *
 *   create          { branchId?, case: { status, workType, labName?, … }, date? }  → { id, code, codeNumber }
 *   advance         { caseId, next, note?, date? }                                → { id, code }
 *   update          { caseId, patch, cleared? }                                   → { id }
 *   ask_change      { caseId, text }                                              → { id, request }
 *   decide_change   { caseId, requestId, decision: "done" | "declined" }          → { id, request }
 *   photo           { caseId, kind: "shade" | "slip", path, url }                 → { id }
 *   remake          { caseId, reason?, fault, dueDate?, agreedPrice?, date? }     → { id, code, codeNumber }
 *
 * Who: `access.lab` in the clinic named (the same door as `lab_cases` in the rules; Owner / Admin
 * always). A write, so a lapsed clinic is refused like every other write route.
 *
 * Dentists (role Dentist), the W9 split enforced here: a new case is only ever a `requested`
 * order with the clinical fields (no lab, price, due date, sending); an edit never touches the
 * lab, the price, the due date or how it is sent, and a case at the lab is refused
 * (`AT_LAB_ASK_CHANGE`: they ask for a change instead); the only move they make is Back at clinic →
 * Fitted (ruling I2); answering a change request, the lab's slip photo and raising a remake (which
 * sends straight to the lab at a price) are the desk's (`DESK_ONLY`).
 *
 * A case at a lab stage needs the lab's directory id as well as its name (`labId` + `labName`,
 * ruling I1): the lab balance keys on the id, so a send without one is `NO_LAB`. The shade photo is
 * taken only before the order leaves (`PHOTO_LOCKED` after, as the case window).
 *
 * Answers carry ids and codes only, never the lab fee. A refusal is `{ ok: false, code, error }`:
 * `error` is a short English line for logs, and the apps show their own bilingual text keyed by
 * `code`. The route raises no alerts; the apps call /api/notifications/raise after a write, as the
 * website does.
 */

const STATUS_FOR_CODE: Record<string, number> = {
  NOT_FOUND: 404,
  BAD_MOVE: 409,
  NO_LAB: 409,
  NOT_AT_LAB: 409,
  AT_LAB_ASK_CHANGE: 409,
  NOT_PENDING: 409,
  PHOTO_LOCKED: 409,
  BAD_PATH: 400,
  EMPTY: 400,
  BAD_BODY: 400,
  DESK_ONLY: 403,
};

const ERROR_FOR_CODE: Record<string, string> = {
  NOT_FOUND: "Lab case not found",
  BAD_MOVE: "The case cannot make that move",
  NO_LAB: "Choose a lab first",
  NOT_AT_LAB: "The case is not at the lab",
  AT_LAB_ASK_CHANGE: "The case is at the lab: ask for a change instead",
  NOT_PENDING: "That change request was already answered",
  PHOTO_LOCKED: "The shade photo is taken before the order leaves",
  BAD_PATH: "That photo is not this case's",
  EMPTY: "Nothing to save",
  DESK_ONLY: "Only the desk can do this",
};

const ACTIONS = ["create", "advance", "update", "ask_change", "decide_change", "photo", "remake"] as const;
type Action = (typeof ACTIONS)[number];

const REMAKE_FAULTS = ["lab", "clinic", "patient", "unknown"] as const;

function refused(code: string, error?: string) {
  return NextResponse.json(
    { ok: false, code, error: error || ERROR_FOR_CODE[code] || "Refused" },
    { status: STATUS_FOR_CODE[code] ?? 400 },
  );
}

const badBody = (error: string) => refused("BAD_BODY", error);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === "object" && !Array.isArray(v);
}

const has = (o: Record<string, unknown>, k: string) => o[k] !== undefined && o[k] !== null;
const isYmd = (v: unknown) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isToothList = (v: unknown) => Array.isArray(v) && v.every((t) => typeof t === "number" && Number.isInteger(t) && t > 0 && t < 100);

/** The case window's text fields: a value sent for one of them must be text. */
const TEXT_FIELDS = ["labId", "labName", "workType", ...LAB_CLEARABLE_FIELDS.filter((k) => k !== "bridgeKind")];

/**
 * The type checks a create or an edit must pass before anything is written: a wrong type is a 400,
 * never quietly turned into something else. Returns the error line, or "" when the fields are fine.
 * Unknown keys are not an error: the writer keeps only the fields the case window edits.
 *
 * Units: a whole number of 1 or more; on an edit 0 too, which is how the case window clears it.
 */
function fieldTypeError(f: Record<string, unknown>, mode: "create" | "update"): string {
  for (const k of TEXT_FIELDS) {
    if (has(f, k) && typeof f[k] !== "string") return `${k} must be text`;
  }
  if (has(f, "sentVia") && f.sentVia !== "driver" && f.sentVia !== "digital") return "sentVia must be driver or digital";
  if (has(f, "bridgeKind") && f.bridgeKind !== "" && !BRIDGE_KINDS.some((b) => b.id === f.bridgeKind)) return "bridgeKind is not a bridge kind";
  for (const k of ["patientId", "doctorId", "clinicalNoteId", "ledgerId"]) {
    if (!has(f, k)) continue;
    const v = f[k];
    if (typeof v !== "string") return `${k} must be text`;
    if (v !== "" && !isLabDocId(v)) return `${k} is not an id`;
  }
  for (const k of ["teeth", "pontics"]) {
    if (has(f, k) && !isToothList(f[k])) return `${k} must be a list of tooth numbers`;
  }
  if (has(f, "units")) {
    const u = f.units;
    const whole = typeof u === "number" && Number.isInteger(u);
    if (!whole || u < (mode === "update" ? 0 : 1)) return mode === "update" ? "units must be a whole number (0 clears it)" : "units must be a whole number of 1 or more";
  }
  if (has(f, "dueDate") && f.dueDate !== "" && !isYmd(f.dueDate)) return "dueDate must be yyyy-mm-dd";
  if (has(f, "agreedPrice") && labPriceOrNull(f.agreedPrice) === null) return "agreedPrice must be a number of 0 or more";
  if (has(f, "bridge") && typeof f.bridge !== "boolean") return "bridge must be true or false";
  if (has(f, "needsTryIn") && typeof f.needsTryIn !== "boolean") return "needsTryIn must be true or false";
  return "";
}

const CREATE_WORDS: Partial<Record<LabCaseStatus, string>> = {
  requested: "Lab order sent to the desk",
  draft: "Lab case saved as draft",
  at_lab: "Lab case sent",
};

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const clinicId = isPlainObject(body) && typeof body.clinicId === "string" ? body.clinicId.trim() : "";

  // Who first: nothing is read for a caller who may not be here.
  const authz = await requireStaffPermission(request, clinicId || undefined, "access.lab");
  if (!authz.ok) return authz.response;

  if (!isPlainObject(body)) return badBody("Bad request");
  if (!clinicId || clinicId.includes("/")) return badBody("clinicId is required");
  const action = body.action as Action;
  if (typeof action !== "string" || !ACTIONS.includes(action)) return badBody("Unknown action");

  const isDentist = authz.role === "Dentist";
  const caseId = typeof body.caseId === "string" ? body.caseId : "";
  // Every action but create names a case; a missing one is a bad request, not an unknown case.
  if (action !== "create" && !caseId) return badBody("caseId is required");
  const who = { uid: authz.uid, name: authz.name, role: authz.role };
  const log = (what: string, details: string) =>
    logActivityServer({ clinicId, user: who, action: what, details, severity: "LOW", module: "clinical" });

  try {
    switch (action) {
      case "create": {
        if (!isPlainObject(body.case)) return badBody("case is required");
        // A Dentist's order: clinical fields only, always to the desk as `requested`.
        const raw = isDentist ? stripDeskOnlyFields(body.case, "create") : body.case;
        const typeError = fieldTypeError(raw, "create");
        if (typeError) return badBody(typeError);
        if (typeof raw.workType !== "string" || !raw.workType.trim()) return badBody("workType is required");
        if (typeof raw.status !== "string") return badBody("status is required");
        if (body.date !== undefined && !isYmd(body.date)) return badBody("date must be yyyy-mm-dd");

        // An order to the desk from the chair (the phone) names no branch: it takes the patient's
        // own, else the clinic's first. What the desk itself sends or drafts must still name one.
        const toDesk = raw.status === "requested";
        const branch = await assertBranchAllowed({
          clinicId,
          uid: authz.uid,
          role: authz.role,
          branchId: body.branchId,
          ...(toDesk ? { fallback: (branches) => automaticBranch(clinicId, branches, { patientId: typeof raw.patientId === "string" ? raw.patientId : null }) } : {}),
        });
        if (!branch.ok) return branch.response;
        const index = branch.branch ? branch.branches.indexOf(branch.branch) : 0;

        const picked = pickLabEditableFields(raw) as Record<string, unknown>;
        const input = {
          ...picked,
          ...(typeof raw.clinicalNoteId === "string" ? { clinicalNoteId: raw.clinicalNoteId } : {}),
          ...(typeof raw.ledgerId === "string" ? { ledgerId: raw.ledgerId } : {}),
          status: raw.status as LabCaseStatus,
          branchId: branch.branch?.id || "",
          branchName: branch.branch?.name || "",
          // The same code the case window stamps: the branch's own, else one made from its name.
          branchCode: branchCodeFor(branch.branch, index),
          ...(!isDentist && typeof body.date === "string" ? { sentAt: body.date } : {}),
          createdBy: authz.name,
        } as unknown as NewLabCaseInput;
        // As the case window: only a desk order may be saved without a lab (its id and its name).
        if (input.status === "draft" && (!String(input.labId || "").trim() || !String(input.labName || "").trim())) return refused("NO_LAB");

        const made = await serverCreateLabCase(clinicId, input);
        await log(CREATE_WORDS[input.status] || "Lab case created", made.code);
        return NextResponse.json({ ok: true, id: made.id, code: made.code, codeNumber: made.codeNumber });
      }

      case "advance": {
        if (typeof body.next !== "string") return badBody("next is required");
        if (body.note !== undefined && body.note !== null && typeof body.note !== "string") return badBody("note must be text");
        if (body.date !== undefined && !isYmd(body.date)) return badBody("date must be yyyy-mm-dd");
        // A Dentist only marks Fitted; the writer checks it against the stored stage (DESK_ONLY).
        const moved = await serverAdvanceLabCase(clinicId, caseId, body.next as LabCaseStatus, {
          by: authz.name,
          dentist: isDentist,
          ...(typeof body.note === "string" ? { note: body.note } : {}),
          ...(typeof body.date === "string" ? { date: body.date } : {}),
        });
        await log("Lab case moved", `${moved.code} · ${statusFor(moved.from).en} → ${statusFor(moved.to).en}`);
        return NextResponse.json({ ok: true, id: caseId, code: moved.code });
      }

      case "update": {
        if (!isPlainObject(body.patch)) return badBody("patch is required");
        if (body.cleared !== undefined && !(Array.isArray(body.cleared) && body.cleared.every((k) => typeof k === "string"))) {
          return badBody("cleared must be a list of field names");
        }
        // A Dentist edits the clinical fields only; the lab, the price, the due date and how the
        // work travels are the desk's.
        let patch = body.patch;
        if (isDentist) {
          patch = stripDeskOnlyFields(body.patch, "update");
          delete patch.sentVia;
        }
        const typeError = fieldTypeError(patch, "update");
        if (typeError) return badBody(typeError);
        const cleared = pickLabClearable(body.cleared);
        await serverUpdateLabCase(clinicId, caseId, patch, isDentist ? stripDeskOnlyCleared(cleared) : cleared, {
          refuseWhileAtLab: isDentist,
        });
        await log("Lab case edited", caseId);
        return NextResponse.json({ ok: true, id: caseId });
      }

      case "ask_change": {
        if (typeof body.text !== "string") return badBody("text is required");
        const asked = await serverAskLabChange(clinicId, caseId, body.text, { uid: authz.uid, name: authz.name });
        await log("Lab change asked", caseId);
        return NextResponse.json({ ok: true, id: caseId, request: asked });
      }

      case "decide_change": {
        if (isDentist) return refused("DESK_ONLY");
        if (typeof body.requestId !== "string" || !body.requestId) return badBody("requestId is required");
        if (body.decision !== "done" && body.decision !== "declined") return badBody("decision must be done or declined");
        const answered = await serverDecideLabChange(clinicId, caseId, body.requestId, body.decision, authz.name);
        await log(body.decision === "done" ? "Lab change done" : "Lab change declined", caseId);
        return NextResponse.json({ ok: true, id: caseId, request: answered });
      }

      case "photo": {
        const kind = body.kind as LabPhotoKind;
        if (kind !== "shade" && kind !== "slip") return badBody("kind must be shade or slip");
        // The lab's slip comes back with the work, to the desk.
        if (kind === "slip" && isDentist) return refused("DESK_ONLY");
        if (typeof body.path !== "string" || !body.path) return refused("BAD_PATH");
        // Only a real download link is kept on the case.
        if (typeof body.url !== "string" || !/^https:\/\/\S+$/i.test(body.url.trim())) return refused("BAD_PATH", "url must be https");
        await serverSetLabPhoto(clinicId, caseId, kind, { path: body.path, url: body.url.trim(), byName: authz.name });
        await log(kind === "slip" ? "Lab slip photo added" : "Lab shade photo added", caseId);
        return NextResponse.json({ ok: true, id: caseId });
      }

      case "remake": {
        // Sent straight to the lab at a price: the desk's decision (W9).
        if (isDentist) return refused("DESK_ONLY");
        const fault = body.fault as LabCase["remakeFault"];
        if (typeof fault !== "string" || !REMAKE_FAULTS.includes(fault as (typeof REMAKE_FAULTS)[number])) {
          return badBody("fault must be lab, clinic, patient or unknown");
        }
        if (body.reason !== undefined && body.reason !== null && typeof body.reason !== "string") return badBody("reason must be text");
        if (body.dueDate !== undefined && body.dueDate !== "" && !isYmd(body.dueDate)) return badBody("dueDate must be yyyy-mm-dd");
        if (body.date !== undefined && !isYmd(body.date)) return badBody("date must be yyyy-mm-dd");
        let agreedPrice: number | undefined;
        if (body.agreedPrice !== undefined && body.agreedPrice !== null) {
          const price = labPriceOrNull(body.agreedPrice);
          if (price === null) return badBody("agreedPrice must be a number of 0 or more");
          agreedPrice = price;
        }
        const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
        const made = await serverCreateRemake(clinicId, caseId, {
          reason,
          fault,
          by: authz.name,
          ...(typeof body.dueDate === "string" && body.dueDate ? { dueDate: body.dueDate } : {}),
          ...(agreedPrice !== undefined ? { agreedPrice } : {}),
          ...(typeof body.date === "string" ? { date: body.date } : {}),
        });
        await log("Lab remake raised", made.code);
        return NextResponse.json({ ok: true, id: made.id, code: made.code, codeNumber: made.codeNumber });
      }
    }
  } catch (e) {
    const code = e instanceof Error ? e.message : "";
    if (Object.prototype.hasOwnProperty.call(STATUS_FOR_CODE, code)) return refused(code);
    reportServerError(`[Lab] ${action} failed`, e);
    return NextResponse.json({ ok: false, code: "FAILED", error: "Could not save the lab case" }, { status: 500 });
  }
  return badBody("Unknown action");
}
