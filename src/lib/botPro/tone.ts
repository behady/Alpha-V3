/**
 * Pet names a clinic's WhatsApp does not use with a patient, whoever wrote the clinic's style notes.
 *
 * "من غير رسميات" in an owner's notes means short and warm; Gemini Flash-Lite read it as "يا قمر"
 * and "عيوني" (28/11/2026). The model is asked once to say it again without them; whatever is
 * still there is taken out here, because a pet name must not cost the patient their answer.
 * "يا فندم", "حضرتك", "يا أستاذة" and the like are ordinary politeness and are left alone.
 *
 * Pure functions of text.
 *
 * Run: npm run test:pro-answer
 */

/** Written on the raw text: ي/ى and ة/ه either way, any spacing. */
const PET_NAMES = [
  "يا\\s+قمر[يى]?",
  "(?:يا\\s+)?حبيب(?:ت)?[يى]",
  "يا\\s+عسل",
  "يا\\s+روح[يى]",
  "يا\\s+قلب[يى]",
  "يا\\s+ست\\s+الكل",
  "يا\\s+ست[يى]",
  "يا\\s+جميل[ةه]?",
  "من\\s+عي(?:و)?ن[يى]",
  "يا\\s+عي(?:و)?ن[يى]",
  "عيون[يى]",
  // "عيني" alone only as an aside ("عيني، أحجزلك"), never inside a sentence about an eye.
  "عين[يى](?=\\s*[،,.!])",
  "sweetie",
  "sweetheart",
  "honey",
  "darling",
  "habibt?i",
  "ya\\s+amar",
];

const pattern = () => new RegExp(`(?<![\\p{L}])(?:${PET_NAMES.join("|")})(?![\\p{L}])`, "giu");

/** The pet names in a reply, as written. */
export function petNames(reply: string): string[] {
  return [...new Set((String(reply || "").match(pattern()) || []).map((m) => m.replace(/\s+/g, " ").trim()))];
}

/** The reply with them taken out and the punctuation around them put right. */
export function withoutPetNames(reply: string): string {
  return String(reply || "")
    .replace(pattern(), "")
    .split("\n")
    .map((line) =>
      line
        .replace(/[ \t]{2,}/g, " ")
        // "معلش ، مفيش" and "سلامتك ،، الوجع": one mark, no space before it.
        .replace(/\s+([،,.!؟?])/g, "$1")
        .replace(/([،,])(?:\s*[،,])+/g, "$1")
        .replace(/([،,])\s*([.!؟?])/g, "$2")
        // A line that now opens with the comma the name left behind.
        .replace(/^\s*[،,.]\s*/, "")
        .trim()
    )
    .join("\n")
    .trim();
}
