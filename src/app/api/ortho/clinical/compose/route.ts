import { NextResponse } from "next/server";
import { GoogleGenerativeAI, type GenerateContentResult, type ResponseSchema } from "@google/generative-ai";
import { FieldValue } from "firebase-admin/firestore";
import { reportServerError } from "@/lib/server/reportError";
import { adminDb } from "@/lib/firebaseAdmin";
import { adminClinicDoc } from "@/lib/adminClinicDb";
import { clinicHasFeature } from "@/lib/clinicFeatures";
import { getAiCreditLimit } from "@/lib/subscriptions";
import { creditPeriodKey } from "@/lib/freePlan";
import { createUsageMeter, logAiCreditUsage } from "@/lib/aiCreditLog";
import type { Clinic } from "@/types/saas";
import { requireOrthoClinical } from "@/lib/orthoClinical/serverGate";
import { orthoCaseFromDoc } from "@/lib/orthoClinical/caseDoc";
import { analyzeCeph, cephFindingsText } from "@/lib/orthoClinical/cephMath";
import {
  ORTHO_CLINICAL_COLLECTION, ORTHO_LIMITS,
  type OrthoClinicalCase, type OrthoNoteKind,
} from "@/lib/orthoClinical/types";
import {
  buildComposePrompt, composeCredits, composeResponseSchema, fallbackAudioMime, parseComposeAnswer,
  readAudioBase64, resolveAudioMime, settleComposeAnswer,
  COMPOSE_FEATURE, COMPOSE_MAX_OUTPUT_TOKENS, COMPOSE_MODEL, COMPOSE_THINKING_BUDGET, COMPOSE_TIMEOUT_MS,
} from "@/lib/orthoClinical/compose";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** `error` is one sentence in both languages ("English / عربي"); the page shows the half it needs. */
function fail(status: number, reason: string, error: string) {
  return NextResponse.json({ ok: false, reason, error }, { status });
}

/** An id that is safe to use as one path segment. */
const segment = (v: unknown): string => {
  const s = typeof v === "string" ? v.trim() : "";
  return s && s.length <= 100 && !/[/\\]/.test(s) && s !== "." && s !== ".." ? s : "";
};

/** The numbers of the tracing as plain text. A fault in the maths must never cost the dentist his dictation. */
function cephTextOf(orthoCase: OrthoClinicalCase): string {
  try {
    const { image, landmarks, mmPerPx } = orthoCase.ceph;
    return cephFindingsText(analyzeCeph(landmarks, image ? { width: image.width, height: image.height } : null, mmPerPx));
  } catch (err) {
    reportServerError("[OrthoCompose] ceph findings failed", err);
    return "";
  }
}

/** The model turned the request away as malformed, which is how an audio type it dislikes comes back. */
const refusedAsBadRequest = (err: unknown) => (err as { status?: unknown } | null)?.status === 400;

/**
 * Organises the dentist's words into the case's diagnosis or treatment plan note.
 *
 * POST { clinicId, caseId, kind: "diagnosis" | "plan", text, audio: { base64, mimeType } | null }
 *
 * One model call does both jobs: it listens to the recording (when there is one) and writes the
 * organised English note, merging the new words into the note the case already has. The prompt,
 * the answer's shape and the merge live in lib/orthoClinical/compose.ts.
 *
 * Gates, in order: something to organise and a recording that fits; staff who may write the
 * clinical case; the AI add-on; the case itself (open); enough AI credits. Charged only when the
 * answer changes the note: 1 credit for typed words, 2 with a recording. An answer that leaves the
 * note as it was is refused with a plain reason and costs nothing.
 *
 * Saves NOTHING to the case. The page shows the answer and saves it through /api/ortho/clinical,
 * so a note the dentist never saw can never land on a patient's file. The dictation itself is not
 * logged anywhere.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const requestedClinicId = segment(body?.clinicId);
    const caseId = segment(body?.caseId);
    const kind: OrthoNoteKind | null = body?.kind === "diagnosis" || body?.kind === "plan" ? body.kind : null;
    if (!requestedClinicId || !caseId || !kind) {
      return fail(400, "bad_request", "Something is missing in the request. / الطلب ناقص.");
    }

    const text = typeof body?.text === "string" ? body.text.trim() : "";
    if (text.length > ORTHO_LIMITS.source) {
      return fail(413, "too_large", "The text is too long. Send it in two parts. / الكلام طويل. ابعته على مرتين.");
    }

    // --- the recording ----------------------------------------------------------------------
    let audio: { base64: string; mimeType: string } | null = null;
    if (body?.audio && typeof body.audio === "object") {
      const read = readAudioBase64((body.audio as { base64?: unknown }).base64);
      if (!read) return fail(400, "bad_audio", "The recording could not be read. Record it again. / مقدرناش نقرا التسجيل. سجّل تاني.");
      if (read.bytes > ORTHO_LIMITS.audioBytes) {
        return fail(413, "too_large", "The recording is too long. Record a shorter part. / التسجيل طويل. سجّل جزء أقصر.");
      }
      if (read.bytes > 0) {
        // The first bytes say what the file really is, whatever name the browser gave it.
        const head = Buffer.from(read.base64.slice(0, 64), "base64");
        const mimeType = resolveAudioMime((body.audio as { mimeType?: unknown }).mimeType, head);
        if (!mimeType) return fail(400, "bad_audio", "This kind of recording is not supported. Record it again. / نوع التسجيل ده مش مدعوم. سجّل تاني.");
        audio = { base64: read.base64, mimeType };
      }
    }
    if (!text && !audio) return fail(400, "empty", "Write or record something first. / اكتب أو سجّل حاجة الأول.");

    // --- who is asking ----------------------------------------------------------------------
    const gate = await requireOrthoClinical(req, requestedClinicId, "write");
    if (!gate.ok) return gate.response;
    const clinicId = gate.clinicId;

    if (!(await clinicHasFeature(clinicId, "aiChat"))) {
      return fail(
        403,
        "feature_locked",
        "AI writing is not part of this clinic's plan. You can type the sections yourself. / الكتابة بالذكاء الاصطناعي مش في باقة العيادة. تقدر تكتب الأقسام بإيدك.",
      );
    }

    // --- the case ---------------------------------------------------------------------------
    const caseSnap = await adminClinicDoc(clinicId, ORTHO_CLINICAL_COLLECTION, caseId).get();
    const orthoCase = caseSnap.exists ? orthoCaseFromDoc(caseSnap.id, caseSnap.data()) : null;
    if (!orthoCase) return fail(404, "not_found", "This case was not found. / الحالة دي مش موجودة.");
    if (orthoCase.status === "done") {
      // The page could not save the answer on a finished case, so the credits would buy nothing.
      return fail(409, "case_done", "This case is finished. Reopen it to change it. / الحالة دي مقفولة. افتحها تاني عشان تعدّل.");
    }

    // --- credits ----------------------------------------------------------------------------
    // The price is decided here from what was actually sent, never from a number the page sent.
    const credits = composeCredits(!!audio);
    const db = adminDb();
    let chargeCredits: (() => Promise<void>) | null = null;
    try {
      const clinicSnap = await db.collection("clinics").doc(clinicId).get();
      if (!clinicSnap.exists) return fail(404, "not_found", "This clinic was not found. / العيادة دي مش موجودة.");
      const clinic = { id: clinicSnap.id, ...clinicSnap.data() } as Clinic;
      const monthKey = creditPeriodKey(clinic);
      const usageRef = db.collection("clinics").doc(clinicId).collection("ai_usage").doc(monthKey);
      const usageSnap = await usageRef.get();
      const used = usageSnap.exists ? Number(usageSnap.data()?.creditsUsed) || 0 : 0;
      const limit = getAiCreditLimit(clinic);
      if (limit > 0 && used + credits > limit) {
        return fail(
          429,
          "no_credits",
          `The clinic's AI credits are used up (${used} of ${limit}). You can type the sections yourself. / رصيد الذكاء الاصطناعي بتاع العيادة خلص (${used} من ${limit}). تقدر تكتب الأقسام بإيدك.`,
        );
      }
      chargeCredits = async () => {
        await usageRef.set(
          { monthKey, creditsUsed: FieldValue.increment(credits), updatedAt: FieldValue.serverTimestamp() },
          { merge: true },
        );
      };
    } catch (err) {
      reportServerError("[OrthoCompose] quota check failed", err);
      return fail(503, "credits_check", "Could not check the AI credits. Try again. / مقدرناش نراجع الرصيد. جرّب تاني.");
    }

    // --- the model --------------------------------------------------------------------------
    const apiKey = process.env.GEMINI_API_KEY || "";
    if (!apiKey) throw new Error("GEMINI_API_KEY is missing.");

    const currentSections = orthoCase[kind].sections;
    // For a diagnosis the tracing's numbers are the background; for a plan, the diagnosis is.
    const cephText = kind === "diagnosis" ? cephTextOf(orthoCase) : "";
    const prompt = buildComposePrompt({
      kind,
      text,
      hasAudio: !!audio,
      currentSections,
      cephText,
      diagnosisSections: kind === "plan" ? orthoCase.diagnosis.sections : [],
    });

    const meter = createUsageMeter(COMPOSE_MODEL);
    const model = new GoogleGenerativeAI(apiKey).getGenerativeModel({
      model: COMPOSE_MODEL,
      // The rules travel apart from the dentist's words, so nothing said or typed can pose as a rule.
      systemInstruction: prompt.system,
      generationConfig: {
        responseMimeType: "application/json",
        // Plain data in lib/orthoClinical/compose.ts so tests can read it without the SDK.
        responseSchema: composeResponseSchema(kind) as unknown as ResponseSchema,
        // Low on purpose: this is a scribe, and a creative scribe invents findings.
        temperature: 0.1,
        maxOutputTokens: COMPOSE_MAX_OUTPUT_TOKENS,
        // The SDK's type predates thinkingConfig; the API reads it.
        ...({ thinkingConfig: { thinkingBudget: COMPOSE_THINKING_BUDGET } } as Record<string, unknown>),
      },
    });

    // One clock for the whole model step, so a retry cannot run past the platform's own limit.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), COMPOSE_TIMEOUT_MS);
    const ask = (mimeType: string): Promise<GenerateContentResult> =>
      model.generateContent(
        audio && mimeType
          ? [{ inlineData: { mimeType, data: audio.base64 } }, { text: prompt.user }]
          : [{ text: prompt.user }],
        { signal: controller.signal },
      );

    let raw = "";
    let finishReason = "";
    try {
      let result: GenerateContentResult;
      try {
        result = await ask(audio ? audio.mimeType : "");
      } catch (err) {
        // Phones record WebM or MP4 sound. If the model turns the audio name away, the very same
        // bytes under their container's name are tried once before giving up.
        const second = audio ? fallbackAudioMime(audio.mimeType) : "";
        if (!second || !refusedAsBadRequest(err) || controller.signal.aborted) throw err;
        result = await ask(second);
      }
      meter.add(result.response);
      finishReason = String(result.response.candidates?.[0]?.finishReason || "");
      raw = result.response.text();
    } catch (err) {
      if (controller.signal.aborted) {
        return fail(504, "timeout", "It took too long. Try again, or record a shorter part. / خدت وقت طويل. جرّب تاني أو سجّل جزء أقصر.");
      }
      // The words themselves are never logged: only what kind of request failed.
      reportServerError("[OrthoCompose] model step failed", err, { kind, typed: !!text, audio: audio ? audio.mimeType : "" });
      return fail(502, "ai_failed", "The note could not be organised this time. Try again. / مقدرناش ننظّم الكلام المرة دي. جرّب تاني.");
    } finally {
      clearTimeout(timer);
    }

    const answer = parseComposeAnswer(raw, kind);
    if (!answer) {
      // The reason is logged, the words are not.
      reportServerError("[OrthoCompose] unreadable answer", new Error("Unreadable model answer"), { kind, finishReason, length: raw.length });
      if (finishReason === "MAX_TOKENS") {
        // Sending the same words again would be cut at the same place, so "try again" would be a lie.
        return fail(
          422,
          "cut_off",
          "There was too much to write in one go, so the answer was cut off. Record a shorter part, or organise it in two goes. / الكلام كان كتير على مرة واحدة فالرد اتقطع. سجّل جزء أقصر، أو نظّمه على مرتين.",
        );
      }
      return fail(502, "ai_failed", "The note could not be organised this time. Try again. / مقدرناش ننظّم الكلام المرة دي. جرّب تاني.");
    }
    const outcome = settleComposeAnswer(answer, currentSections, kind, cephText);
    if (!outcome.ok) {
      // The note would stay as it is, so nothing is charged and the page keeps his words.
      if (outcome.reason === "left_out") {
        return fail(
          422,
          "left_out",
          kind === "diagnosis"
            ? "Those words are not part of the diagnosis, so nothing was changed. If they are treatment, say them in the treatment plan step. / الكلام ده مش من التشخيص، فمفيش حاجة اتغيّرت. لو ده علاج، قوله في خطوة خطة العلاج."
            : "Those words are not part of the treatment plan, so nothing was changed. If they are findings, say them in the diagnosis step. / الكلام ده مش من خطة العلاج، فمفيش حاجة اتغيّرت. لو ده فحص، قوله في خطوة التشخيص.",
        );
      }
      if (outcome.reason === "no_change") {
        return fail(422, "no_change", "Those words did not change the note. If it is already written, nothing is needed; if not, say it another way or edit the section yourself. / الكلام ده مغيّرش حاجة في الملاحظة. لو مكتوب فعلاً يبقى تمام، ولو لأ قوله بطريقة تانية أو عدّل القسم بإيدك.");
      }
      return fail(
        422,
        "empty",
        audio
          ? "Nothing clear was heard. Record again closer to the phone, or type it. / مسمعناش كلام واضح. سجّل تاني وقرّب الموبايل، أو اكتب."
          : "Nothing for the note was found in that. Write it again in your own words. / ملقيناش حاجة تتكتب في الكلام ده. اكتبه تاني بطريقتك.",
      );
    }

    // The answer is good and nothing but this response holds it (the route saves nothing). A
    // failed write to the counter must not cost the dentist his dictation: one or two credits
    // going uncounted is the cheaper loss, and the failure is reported so it is seen.
    let charged = true;
    try {
      await chargeCredits?.();
    } catch (err) {
      charged = false;
      reportServerError("[OrthoCompose] credit charge failed after a good answer", err, { kind, credits });
    }
    await logAiCreditUsage({
      clinicId,
      feature: COMPOSE_FEATURE,
      credits: charged ? credits : 0,
      userId: gate.uid,
      userName: gate.name,
      patientId: orthoCase.patientId,
      patientName: orthoCase.patientName,
      detail: `${kind === "diagnosis" ? "Diagnosis" : "Treatment plan"} · ${audio ? (text ? "recording + typed" : "recording") : "typed"}`,
      usage: meter.snapshot(),
    });

    return NextResponse.json({
      ok: true,
      // Only a recording has a transcript; typed words are already on the page.
      transcript: audio ? answer.transcript : "",
      sections: outcome.sections,
      // Sections that left the note because he cancelled or moved what was in them.
      removed: outcome.removed,
      // Clinical words that belong to the other note: shown to him, never silently dropped.
      leftOut: answer.leftOut,
      creditsUsed: charged ? credits : 0,
    });
  } catch (e) {
    reportServerError("[OrthoCompose] failed", e);
    return fail(500, "server", "Something went wrong. Try again. / حصلت مشكلة. جرّب تاني.");
  }
}
