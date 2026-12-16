/**
 * The speak button — design/prototype/Procedure.dc.html ("Speak the details"), Profile.dc.html and
 * Main.dc.html ("Speak the note"). The phone's own speech service does the listening; these are the
 * rules around it: which language it listens in, how what was said joins what is typed, and what
 * to say when it cannot listen.
 */
import type { Lang } from "./format";

export function speakLocale(lang: Lang): string {
  return lang === "ar" ? "ar-EG" : "en-US";
}

/** What was said goes after what is typed. Typed text is never cut; the box's limit cuts the spoken part. */
export function joinSpoken(typed: string, said: string, max: number): string {
  const add = said.trim();
  if (!add) return typed;
  const base = typed.replace(/[ \t]+$/, "");
  if (!base) return add.slice(0, max);
  const gap = base.endsWith("\n") ? "" : " ";
  const room = max - base.length - gap.length;
  if (room < 2) return base.length <= max ? base : typed;
  return `${base}${gap}${add.slice(0, room).trimEnd()}`;
}

export function speakLabel(listening: boolean, lang: Lang): string {
  if (lang === "ar") return listening ? "وقّف الاستماع" : "اتكلم";
  return listening ? "Stop listening" : "Speak";
}

/** The speech service's error code, as a line a dentist can act on. Empty: nothing went wrong. */
export function speakProblem(code: string, lang: Lang): string {
  const ar = lang === "ar";
  switch (code) {
    case "":
    case "aborted":
      return "";
    case "not-allowed":
      return ar ? "اسمح للتطبيق بالميكروفون من إعدادات الموبايل." : "Allow the microphone for this app in the phone's settings.";
    case "no-speech":
    case "speech-timeout":
    case "nomatch":
      return ar ? "ما سمعتش حاجة. جرّب تاني." : "I did not hear anything. Try again.";
    case "network":
      return ar ? "الكلام محتاج شبكة على الموبايل ده." : "Speaking needs a signal on this phone.";
    case "language-not-supported":
    case "service-not-allowed":
    case "unavailable":
      return ar ? "الموبايل ده ما بيحوّلش الكلام لكتابة. استخدم ميكروفون الكيبورد." : "This phone cannot turn speech into text. Use the keyboard's microphone.";
    default:
      return ar ? "ما قدرتش أسمع. جرّب تاني." : "Could not listen. Try again.";
  }
}
