import { adminAccessToken } from "@/lib/firebaseAdmin";
import { reportServerError } from "@/lib/server/reportError";
import type { PaperWord } from "@/lib/insurance/paperText";

/** Picture types Cloud Vision reads; HEIC is not one of them, and a PDF goes another way. */
const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

/** Vision refuses a request body over 10 MB; the photo travels as base64 (a third larger). */
const MAX_PHOTO_BYTES = 7 * 1024 * 1024;

const TIMEOUT_MS = 20_000;

/**
 * Every word Google's text scanner (Cloud Vision, DOCUMENT_TEXT_DETECTION) reads on a photo, with
 * how sure it is of each. Not AI that guesses: it copies the characters it sees.
 *
 * Null when the file is not a photo Vision reads, is too large to send, or the call fails. Callers
 * then go on without the check: a scanner outage must never stop the desk from reading approvals.
 * Never throws.
 *
 * Billing: Vision is enabled on the app's Google project (Dec 2026); 1,000 pages a month are free,
 * then about $1.50 per 1,000.
 */
export async function readPhotoWords(data: Buffer, contentType: string): Promise<PaperWord[] | null> {
  if (!PHOTO_TYPES.has(contentType) || data.length > MAX_PHOTO_BYTES) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch("https://vision.googleapis.com/v1/images:annotate", {
      method: "POST",
      headers: { Authorization: `Bearer ${await adminAccessToken()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ requests: [{ image: { content: data.toString("base64") }, features: [{ type: "DOCUMENT_TEXT_DETECTION" }] }] }),
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => null)) as VisionResponse | null;
    const answer = json?.responses?.[0];
    if (!res.ok || !answer || answer.error) {
      reportServerError("Insurance photo check: Vision failed.", new Error(`Vision ${res.status}: ${JSON.stringify(answer?.error ?? json).slice(0, 300)}`));
      return null;
    }
    const words: PaperWord[] = [];
    for (const page of answer.fullTextAnnotation?.pages ?? []) {
      for (const block of page.blocks ?? []) {
        for (const paragraph of block.paragraphs ?? []) {
          for (const word of paragraph.words ?? []) {
            const text = (word.symbols ?? []).map((s) => s.text ?? "").join("");
            if (text) words.push({ text, confidence: typeof word.confidence === "number" ? word.confidence : 0 });
          }
        }
      }
    }
    return words;
  } catch (err) {
    reportServerError("Insurance photo check: Vision call failed.", err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

type VisionResponse = {
  responses?: Array<{
    error?: unknown;
    fullTextAnnotation?: {
      pages?: Array<{ blocks?: Array<{ paragraphs?: Array<{ words?: Array<{ confidence?: number; symbols?: Array<{ text?: string }> }> }> }> }>;
    };
  }>;
};
