/**
 * The language Sara answers this question in, said once at the very end of the system prompt.
 *
 * Claude Haiku drifted to English after English tool results even when the question was Arabic:
 * the only language rule sat deep inside a long prompt. This line is decided per question, so it
 * changes between questions and goes in the uncached system block (see VOLATILE_LINES in
 * saraModel.ts). One line, so that split takes all of it.
 *
 * Names, numbers, times and codes stay as written: an English staff name is not to be spelled
 * out in Arabic letters, nor an Arabic patient name in Latin ones.
 */
export type ReplyLang = "ar" | "en";

/** The line for the prompt; "" when no language could be decided (the model then follows the chat). */
export function replyLanguageLine(lang: ReplyLang | null): string {
  if (lang === "ar") return "REPLY LANGUAGE: Arabic (Egyptian dialect), even when tool results are in English. Keep names, numbers, times and codes exactly as written.";
  if (lang === "en") return "REPLY LANGUAGE: English, even when tool results or records are in Arabic. Keep names, numbers, times and codes exactly as written.";
  return "";
}

const ARABIC_LETTER = /[ء-يٱ-ۓ]/g;
const LATIN_LETTER = /[A-Za-z]/g;
/** Fewer letters than this ("ok", "5 pm") is too little to switch language on. */
const DECISIVE_LETTERS = 3;

/** The majority script of a text, how many letters it had; lang null on a tie or no letters. */
function scriptOf(text: string): { lang: ReplyLang | null; letters: number } {
  const ar = (text.match(ARABIC_LETTER) || []).length;
  const en = (text.match(LATIN_LETTER) || []).length;
  return { lang: ar > en ? "ar" : en > ar ? "en" : null, letters: ar + en };
}

type Turn = { role?: unknown; content?: unknown; parts?: Array<{ text?: unknown }> };

/**
 * Which language to pin for this question. The letters decide, majority wins: "Book أحمد at 5 PM"
 * is English, «احجز Omar الساعة ٥» is Arabic. A question with too few letters to tell ("5",
 * "17:00", "ok") follows the person's last message that could tell; Sara's own replies do not
 * count. Nothing decisive anywhere → the short question's own letters, else null (no line).
 */
export function replyLangFor(question: unknown, history: unknown): ReplyLang | null {
  const own = scriptOf(String(question ?? ""));
  if (own.lang && own.letters >= DECISIVE_LETTERS) return own.lang;
  const turns = Array.isArray(history) ? (history as Turn[]) : [];
  for (let i = turns.length - 1; i >= 0; i--) {
    const t = turns[i];
    if (!t || t.role === "assistant" || t.role === "model") continue;
    const said = scriptOf(String(t.content ?? t.parts?.[0]?.text ?? ""));
    if (said.lang && said.letters >= DECISIVE_LETTERS) return said.lang;
  }
  return own.lang;
}
