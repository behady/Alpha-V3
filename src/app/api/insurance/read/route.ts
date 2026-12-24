import { reportServerError } from "@/lib/server/reportError";
import { NextResponse } from "next/server";
import { GoogleGenerativeAI, type ResponseSchema } from "@google/generative-ai";
import { FieldValue } from "firebase-admin/firestore";
import { adminBucket } from "@/lib/firebaseAdmin";
import { adminClinicCollection, adminClinicDoc } from "@/lib/adminClinicDb";
import { requireStaffPermission } from "@/lib/apiStaffAuth";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { FREE_REFUSALS } from "@/lib/freePlan";
import { sampleAvailable, takeSample } from "@/lib/server/freePlanUsage";
import { createUsageMeter, logAiCreditUsage } from "@/lib/aiCreditLog";
import { clinicTimeZone, ymdInTimeZone } from "@/lib/clinicDate";
import { findPayer, isInsurerFormat, parsePayers, PRIVATE_PAYER_ID } from "@/lib/payers";
import { matchPatient, nameSimilarity, type PatientLite } from "@/lib/insurance/matchPatient";
import type { MetlifeExtraction } from "@/lib/insurance/metlife";
import { cardIdentifiesPatient, checkApproval, readerFor } from "@/lib/insurance/formats";
import { claimDocId, CLAIMS_COLLECTION } from "@/lib/insurance/claims";
import { binNoticeOf, type BinNotice } from "@/lib/recycleBin";
import { binEntry, liveEntryId } from "@/lib/server/recycleBinStore";
import { unclearKeyNumbers } from "@/lib/insurance/paperText";
import { readPhotoWords } from "@/lib/server/visionText";
import {
  fixFlippedApprovalNumber,
  INSURANCE_BACKUP_MODEL,
  insuranceReadModel,
  NEXTCARE_TOOTH_NOTE,
  prepareForClaude,
  readApprovalWithClaude,
} from "@/lib/server/insuranceClaudeRead";
import { readRecordFor, shouldRereadForLines } from "@/lib/insurance/modelAnswer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 150;

const MODEL = "gemini-flash-latest";
const MAX_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 72_000;
/** The first Claude model's time limit; Haiku and then Google get what is left after it. */
const CLAUDE_TIMEOUT_MS = 50_000;
/** Haiku's time limit when it reads after the first model failed. */
const BACKUP_TIMEOUT_MS = 40_000;
/** Time a whole second reading needs: a paper read with no lines is read again only with this much left. */
const REREAD_MIN_MS = 35_000;
const ROUTE_BUDGET_MS = 140_000;
const MAX_PATIENTS = 5000;
const FEATURE = "insurance_read";
const ACCEPTED_TYPES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);

/** Thrown inside the model step so every way the model can fail ends in the same 502. */
class ModelFailure extends Error {}

function fail(status: number, error: string, extra?: Record<string, unknown>) {
  return NextResponse.json({ ok: false, error, ...extra }, { status });
}

/**
 * One path segment as it arrived in the body: present, short, and unable to step out of the
 * folder it is meant to name.
 */
function segment(v: unknown): string {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s || s.length > 200) return "";
  if (s === "." || s === ".." || /[/\\]/.test(s) || /[\u0000-\u001f]/.test(s)) return "";
  return s;
}

/**
 * Reads a scanned insurer approval with Gemini and says what it found. Nothing is saved as a claim:
 * the desk confirms the reading on a card and saves it through /api/insurance/claims.
 *
 * POST { clinicId, payerId, docId, docPath }
 *
 * The browser has already uploaded the file to Storage at `insuranceDocPath(clinicId, docId, name)`.
 * The server downloads it itself by that path — never by a URL the client supplies — after checking
 * the path sits in THIS clinic's `insurance_docs/{docId}/` folder, so a caller cannot have another
 * clinic's file read by naming it.
 *
 * Gates, in order: body → staff with `patients.edit` (full-access roles pass) → the `insurance`
 * add-on → the payer exists, is active and has a document format → the path → the file (≤ 8 MB, a
 * PDF or an image, by the type Storage recorded) → the model → for a photo, the text scanner's
 * certainty on the card and approval numbers (422 `reason: "unclear_photo"`, lib/insurance/paperText.ts).
 *
 * Writes only `insurance_docs/{docId}` (which file, which payer, who, and `read`: the model's own
 * answer, capped) and a usage-log row at 0 credits so the token cost is visible to us. A model
 * failure is a 502 with `retryable: true`; the file stays in Storage so the desk can try again or
 * type the approval in by hand.
 *
 * Not enforced: the design's 4-page cap. Counting PDF pages needs a parser this project does not
 * carry; the PDF is sent whole and the 8 MB cap bounds it.
 */
export async function POST(req: Request) {
  const startedAt = Date.now();
  // Swapped for Claude's when the backup reads the paper, so the usage log names the model that did.
  let meter = createUsageMeter(MODEL);
  let usageLogged = false;
  let usageContext: { clinicId: string; uid: string; name: string } | null = null;
  const logUsage = async (detail: string, patient?: { id: string; name: string }) => {
    if (usageLogged || !usageContext || meter.apiCalls === 0) return;
    usageLogged = true;
    await logAiCreditUsage({
      clinicId: usageContext.clinicId,
      feature: FEATURE,
      credits: 0,
      userId: usageContext.uid,
      userName: usageContext.name,
      patientId: patient?.id,
      patientName: patient?.name,
      detail,
      usage: meter.snapshot(),
    });
  };

  try {
    // --- body -------------------------------------------------------------------------------
    const body = await req.json().catch(() => ({}));
    const clinicId = segment(body?.clinicId);
    const payerId = segment(body?.payerId);
    const docId = segment(body?.docId);
    const docPath = typeof body?.docPath === "string" ? body.docPath.trim() : "";
    if (!clinicId || !payerId || !docId || !docPath) {
      return fail(400, "clinicId, payerId, docId and docPath are required.");
    }

    // --- who --------------------------------------------------------------------------------
    const authz = await requireStaffPermission(req, clinicId, "patients.edit");
    if (!authz.ok) return authz.response;
    usageContext = { clinicId, uid: authz.uid, name: authz.name };

    // --- add-on -----------------------------------------------------------------------------
    if (!(await clinicHasFeature(clinicId, "insurance"))) {
      return fail(403, "Insurance is not part of this clinic's subscription.", { reason: "feature_locked" });
    }
    if (!(await sampleAvailable(clinicId, "insuranceReads"))) {
      return fail(403, FREE_REFUSALS["plan-insurance-used"].en, { reason: "plan-insurance-used" });
    }

    // --- payer and its document format ------------------------------------------------------
    const payersSnap = await adminClinicDoc(clinicId, "settings", "payers").get();
    const payer = findPayer(parsePayers(payersSnap.data()), payerId);
    if (!payer) return fail(400, "That insurer is not set up in this clinic.");
    if (!payer.active) return fail(403, "That insurer is retired in this clinic's settings.");
    if (payer.id === PRIVATE_PAYER_ID || !isInsurerFormat(payer.format)) {
      return fail(403, "This insurer has no document format set.");
    }
    const format = payer.format;
    const reader = readerFor(format);

    // --- the path: this clinic's folder for this document, one file name below it ---------
    const prefix = `clinics/${clinicId}/insurance_docs/${docId}/`;
    const fileName = docPath.startsWith(prefix) ? docPath.slice(prefix.length) : "";
    if (!segment(fileName) || fileName !== fileName.trim()) {
      return fail(400, "That document is not in this clinic's insurance folder.");
    }

    // --- the file ---------------------------------------------------------------------------
    const file = adminBucket().file(docPath);
    let contentType = "";
    let declaredBytes = 0;
    try {
      const [meta] = await file.getMetadata();
      contentType = String(meta.contentType || "").split(";")[0].trim().toLowerCase();
      declaredBytes = Number(meta.size) || 0;
    } catch (err) {
      if ((err as { code?: unknown })?.code === 404) return fail(404, "The uploaded document was not found. Upload it again.");
      throw err;
    }
    if (!ACCEPTED_TYPES.has(contentType)) {
      return fail(400, "Only a PDF or a JPG, PNG, WebP or HEIC picture can be read.");
    }
    if (declaredBytes > MAX_BYTES) return fail(400, "The document is larger than 8 MB.");
    let data: Buffer;
    try {
      [data] = await file.download();
    } catch (err) {
      if ((err as { code?: unknown })?.code === 404) return fail(404, "The uploaded document was not found. Upload it again.");
      throw err;
    }
    if (!data.length) return fail(400, "The uploaded document is empty.");
    if (data.length > MAX_BYTES) return fail(400, "The document is larger than 8 MB.");

    // --- the text scanner, alongside the model ----------------------------------------------
    // A photo also goes to Cloud Vision, which copies its words and says how sure it is of each.
    // It runs while the model reads, so it adds no wait; null (PDF, HEIC, outage) skips the check.
    const photoWords = readPhotoWords(data, contentType);

    // --- the model --------------------------------------------------------------------------
    // Two readers with the same instructions and answer form, so the same checks run on either.
    const apiKey = process.env.GEMINI_API_KEY || "";
    const claudeKey = (process.env.ANTHROPIC_KEY_INSURANCE || "").trim();
    if (!apiKey && !claudeKey) {
      reportServerError("Insurance read: GEMINI_API_KEY is missing.", new Error("GEMINI_API_KEY is missing."));
      return fail(500, "Document reading is not configured on this server.");
    }
    const asObject = (parsed: unknown): Record<string, unknown> => {
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new ModelFailure("The model's answer was not readable.");
      }
      return parsed as Record<string, unknown>;
    };
    /** One model's reading: the tidy record, the model's own answer as it came, and who read it. */
    type Reading = { extraction: MetlifeExtraction; raw: unknown; engine: "claude" | "google"; model: string };
    let reading: Reading | null = null;
    let googleError: unknown = null;
    /** Every request sent to a model for this paper, failed ones and the re-read included. */
    let attempts = 0;
    const timeLeft = () => ROUTE_BUDGET_MS - (Date.now() - startedAt);
    /** The usage log names the model that spent the tokens: a new model logs the last one's first. */
    const switchMeter = async (model: string, why: string) => {
      if (meter.model === model) return;
      await logUsage(why);
      meter = createUsageMeter(model);
      usageLogged = false;
    };

    /** Google's reading. Its tokens go on the meter; any failure is kept in `googleError`. */
    const readWithGoogle = async (timeoutMs: number): Promise<Reading | null> => {
      attempts += 1;
      try {
        const model = new GoogleGenerativeAI(apiKey).getGenerativeModel({
          model: MODEL,
          generationConfig: {
            responseMimeType: "application/json",
            // Plain data in lib/insurance/metlife.ts / nextcare.ts (so tests can import it without the SDK);
            // the SDK's ResponseSchema type wants its own enum for `type`, but the wire format is identical.
            responseSchema: reader.schema as unknown as ResponseSchema,
            temperature: 0.2,
          },
        });
        let timer: ReturnType<typeof setTimeout> | undefined;
        const result = await Promise.race([
          model.generateContent([{ text: reader.prompt() }, { inlineData: { data: data.toString("base64"), mimeType: contentType } }]),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new ModelFailure("The reading took too long.")), timeoutMs);
          }),
        ]).finally(() => clearTimeout(timer));
        meter.add(result.response);
        let parsed: unknown;
        try {
          // text() throws when the answer was blocked or empty; both are model failures.
          parsed = JSON.parse(result.response.text().replace(/```json/g, "").replace(/```/g, "").trim());
        } catch {
          throw new ModelFailure("The model's answer was not readable.");
        }
        return { extraction: reader.normalize(asObject(parsed)), raw: parsed, engine: "google", model: MODEL };
      } catch (err) {
        googleError = err;
        reportServerError("Insurance read: model step failed:", err);
        return null;
      }
    };

    /** Claude's reading of the same paper on `model`; its tokens are logged under the model's name. */
    const sendable = claudeKey ? prepareForClaude(data, contentType) : Promise.resolve(null);
    const readWithClaude = async (model: string, maxMs: number): Promise<Reading | null> => {
      const file = await sendable;
      if (!file || timeLeft() < 20_000) return null;
      await switchMeter(model, `${meter.model} failed; ${model} tried next`);
      attempts += 1;
      let answered = false;
      try {
        const read = await readApprovalWithClaude({
          apiKey: claudeKey,
          model,
          schema: reader.schema,
          prompt: format === "nextcare" ? `${reader.prompt()}

${NEXTCARE_TOOTH_NOTE}` : reader.prompt(),
          data: file.data,
          contentType: file.contentType,
          timeoutMs: Math.min(maxMs, timeLeft() - 5_000),
        });
        meter.add({ usageMetadata: read.usageMetadata });
        answered = true;
        const out = reader.normalize(asObject(read.parsed));
        if (format === "nextcare") out.header.approvalNumber = fixFlippedApprovalNumber(out.header.approvalNumber);
        return { extraction: out, raw: read.parsed, engine: "claude", model };
      } catch (err) {
        // A call that never answered still counts as a call on the log (its tokens are unknown).
        if (!answered) meter.add({});
        reportServerError(`Insurance read: Claude (${model}) failed:`, err);
        return null;
      }
    };

    // Claude reads first (owner, 2026-12-03, after Google answered "high demand" for hours), on the
    // stronger Sonnet since 2026-12-09; Haiku reads when Sonnet fails or runs out of time. Google reads
    // when Claude fails or cannot take the file (HEIC), and gets a second try when there is still time.
    // Worst case inside the 140 s budget: Sonnet 50 s, Haiku 40 s, Google what is left.
    const firstModel = insuranceReadModel();
    if (claudeKey) {
      reading = await readWithClaude(firstModel, CLAUDE_TIMEOUT_MS);
      if (!reading && firstModel !== INSURANCE_BACKUP_MODEL) reading = await readWithClaude(INSURANCE_BACKUP_MODEL, BACKUP_TIMEOUT_MS);
    }
    if (!reading && apiKey) {
      await switchMeter(MODEL, "Claude failed; Google tried next");
      reading = await readWithGoogle(Math.min(TIMEOUT_MS, timeLeft() - 5_000));
      if (!reading && timeLeft() > 30_000) {
        await new Promise((r) => setTimeout(r, 2_000));
        reading = await readWithGoogle(Math.min(TIMEOUT_MS, timeLeft() - 5_000));
      }
    }
    // Every paper has at least one service line: a reading with none is read once more by the same
    // model while a whole reading still fits, and the second one is used if it found the lines.
    if (reading && shouldRereadForLines(reading.extraction.lines.length, timeLeft(), REREAD_MIN_MS)) {
      const again =
        reading.engine === "claude"
          ? await readWithClaude(reading.model, CLAUDE_TIMEOUT_MS)
          : await readWithGoogle(Math.min(TIMEOUT_MS, timeLeft() - 5_000));
      if (again && again.extraction.lines.length > 0) reading = again;
    }
    if (!reading) {
      if (!googleError) reportServerError("Insurance read: no reader could read the paper.", new Error("no reader"));
      await logUsage("read failed");
      return fail(502, "The document could not be read this time. Try again, or type the approval in by hand.", {
        retryable: true,
      });
    }
    const extraction = reading.extraction;
    const h = extraction.header;

    // --- is the photo clear enough? ---------------------------------------------------------
    // A misread card or approval number adds up to nothing, so the totals never catch it. When
    // the scanner could not read one of them for sure, the photo is refused: retake it, or upload
    // the portal's PDF (owner, 2026-12-01). Nothing is recorded for a refused photo.
    const words = await photoWords;
    if (words) {
      const unclear = unclearKeyNumbers(words, [
        { field: "approvalNumber", value: h.approvalNumber },
        { field: "certificateNumber", value: h.certificateNumber },
        { field: "claimNumber", value: h.claimNumber ?? "" },
      ]);
      if (unclear.length > 0) {
        await logUsage(`photo not clear (${unclear.map((u) => u.field).join(", ")})`);
        return fail(422, "The photo is not clear enough to read the card or approval number for sure. Retake it, or upload the PDF from the insurer's portal.", {
          reason: "unclear_photo",
          fields: unclear.map((u) => u.field),
        });
      }
    }

    // --- patient match ----------------------------------------------------------------------
    const patientsSnap = await adminClinicCollection(clinicId, "patients").select("name", "nameLatin", "insurance").limit(MAX_PATIENTS).get();
    const patients: PatientLite[] = patientsSnap.docs.map((d) => {
      const p = d.data() as { name?: unknown; nameLatin?: unknown; insurance?: unknown };
      return { id: d.id, name: typeof p.name === "string" ? p.name : "", nameLatin: p.nameLatin, insurance: p.insurance };
    });
    const match = matchPatient(
      // NextCare: the card alone finds the patient; its beneficiary code is not stored on the patient.
      { payerId, certificateNumber: h.certificateNumber, dependentCode: cardIdentifiesPatient(format) ? "" : h.dependentCode, paperPatientName: h.paperPatientName },
      patients,
      cardIdentifiesPatient(format),
    );
    const matched = match.kind === "exact" ? patients.find((p) => p.id === match.patientId) : undefined;

    // --- checks -----------------------------------------------------------------------------
    const checks = checkApproval(format, extraction, {
      today: ymdInTimeZone(clinicTimeZone()),
      providerCode: payer.providerCode,
      ...(matched ? { matchedPatientName: matched.name, nameScore: nameSimilarity(h.paperPatientName, matched.name) } : {}),
    });

    // --- already saved? ---------------------------------------------------------------------
    let duplicate: { claimId: string; savedAt: string | null } | null = null;
    if (h.approvalNumber.replace(/[^a-z0-9]/gi, "")) {
      const claimId = claimDocId(payer.format, h.approvalNumber);
      const claimSnap = await adminClinicDoc(clinicId, CLAIMS_COLLECTION, claimId).get();
      if (claimSnap.exists) {
        const createdAt = (claimSnap.get("createdAt") as { toDate?: () => Date } | undefined)?.toDate?.();
        duplicate = { claimId, savedAt: createdAt ? createdAt.toISOString() : null };
      }
    }

    // --- in Recently Deleted? ---------------------------------------------------------------
    // The approval's id comes from its number, and the bin keeps one copy per id: a paper saved
    // again after its approval was deleted could never be deleted a second time. Say so now, while
    // the desk can still restore the old one instead of typing the paper in again.
    let inBin: BinNotice | null = null;
    if (!duplicate && h.approvalNumber.replace(/[^a-z0-9]/gi, "")) {
      const entry = await binEntry(liveEntryId(clinicId, CLAIMS_COLLECTION, claimDocId(payer.format, h.approvalNumber))).get();
      inBin = binNoticeOf(entry.data());
    }

    // --- the clinic's own Arabic wording for each code --------------------------------------
    const wordingSnap = await adminClinicDoc(clinicId, "settings", "insurance_wording").get();
    const stored = wordingSnap.get(format) as Record<string, unknown> | undefined;
    const wording: Record<string, string | null> = Object.fromEntries(
      [...new Set(extraction.lines.map((l) => l.code).filter(Boolean))].map((code) => {
        const entry = stored && typeof stored === "object" && Object.hasOwn(stored, code) ? stored[code] : undefined;
        const ar = entry && typeof entry === "object" ? (entry as { ar?: unknown }).ar : undefined;
        return [code, typeof ar === "string" && ar.trim() ? ar.trim() : null];
      }),
    );

    // --- bookkeeping: which file, which payer, who -----------------------------------------
    // create() first so a re-read of the same document never clears the claim it was saved as.
    // A second copy of an approval that is already a claim is linked to that claim straight away,
    // or it would sit in "Uploaded, not saved" for ever: it can never be saved again.
    const docRef = adminClinicDoc(clinicId, "insurance_docs", docId);
    const fileFacts = { path: docPath, contentType, bytes: data.length, pages: null, payerId };
    const claimLink = duplicate ? { claimId: duplicate.claimId } : {};
    try {
      await docRef.create({ ...fileFacts, uploadedAt: FieldValue.serverTimestamp(), uploadedBy: authz.uid, claimId: duplicate?.claimId ?? null });
    } catch (err) {
      const code = (err as { code?: unknown })?.code;
      if (code !== 6 && code !== "already-exists" && code !== "ALREADY_EXISTS") throw err;
      // A row already linked to its claim keeps the facts it was saved with: the claim points at them.
      const existing = await docRef.get();
      if (existing.get("claimId") == null) await docRef.set({ ...fileFacts, ...claimLink }, { merge: true });
    }
    // The model's own answer, as it came, so the next odd reading can be looked at (the AXA papers
    // with no lines took a reproduction to explain). Replaced whole on every read; never fails the read.
    try {
      await docRef.update({ read: { ...readRecordFor(reading.model, attempts, reading.raw), at: FieldValue.serverTimestamp() } });
    } catch (err) {
      reportServerError("Insurance read: keeping the model's answer failed:", err);
    }

    await logUsage(
      [payer.name, h.approvalNumber || "no approval number", `${extraction.lines.length} line${extraction.lines.length === 1 ? "" : "s"}`].join(" · "),
      matched ? { id: matched.id, name: matched.name } : undefined,
    );

    // Counted only here, so an unclear photo or a failed read never costs one of the ten.
    await takeSample(clinicId, "insuranceReads").catch((err) => reportServerError("Insurance read: counting the free reading failed:", err));

    return NextResponse.json({ ok: true, docId, format, extraction, checks, match, duplicate, inBin, wording });
  } catch (error) {
    reportServerError("Insurance read failed:", error);
    // The tokens were spent even if a later step fell over.
    await logUsage("read failed after the model answered").catch(() => {});
    return fail(500, "Reading the approval failed. Please try again.");
  }
}
