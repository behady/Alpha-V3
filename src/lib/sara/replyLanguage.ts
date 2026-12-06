/**
 * The language Sara answers this question in, said once at the very end of the system prompt.
 *
 * Claude Haiku drifted to English after English tool results even when the question was Arabic:
 * the only language rule sat deep inside a long prompt. This line is decided per question from
 * the question itself, so it changes between questions and goes in the uncached system block
 * (see VOLATILE_LINES in saraModel.ts). One line, so that split takes all of it.
 */
export function replyLanguageLine(lang: "ar" | "en"): string {
  return lang === "ar"
    ? "REPLY LANGUAGE: Arabic — Egyptian dialect, Arabic letters only, even when tool results are in English."
    : "REPLY LANGUAGE: English, even when tool results or records are in Arabic.";
}
