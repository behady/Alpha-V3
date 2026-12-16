/**
 * Speech to text on the phone: Android's own speech service listens (the one behind the keyboard's
 * microphone), in the app's language. Nothing is recorded or kept, and no AI key is used.
 */
import { ExpoSpeechRecognitionModule as Speech } from "expo-speech-recognition";

export function canListen(): boolean {
  try {
    return Speech.isRecognitionAvailable();
  } catch {
    return false;
  }
}

/** Starts listening; `said` gets each finished phrase, `end` the reason it stopped ("" = fine). Returns "stop". */
export async function listen(locale: string, on: { said: (text: string) => void; end: (problem: string) => void }): Promise<() => void> {
  const subs: Array<{ remove: () => void }> = [];
  let over = false;
  const finish = (problem: string) => {
    if (over) return;
    over = true;
    subs.forEach((s) => s.remove());
    on.end(problem);
  };
  try {
    const allowed = await Speech.requestPermissionsAsync();
    if (!allowed.granted) {
      finish("not-allowed");
      return () => {};
    }
    if (!Speech.isRecognitionAvailable()) {
      finish("unavailable");
      return () => {};
    }
    subs.push(
      Speech.addListener("result", (e) => {
        const text = e.isFinal ? (e.results[0]?.transcript ?? "") : "";
        if (text) on.said(text);
      }),
      Speech.addListener("error", (e) => finish(String(e.error || "error"))),
      Speech.addListener("end", () => finish("")),
    );
    Speech.start({ lang: locale, interimResults: false, continuous: false, addsPunctuation: true });
    return () => {
      try {
        Speech.stop(); // what was heard so far still arrives, then "end"
      } catch {
        finish("");
      }
    };
  } catch {
    finish("unavailable");
    return () => {};
  }
}
