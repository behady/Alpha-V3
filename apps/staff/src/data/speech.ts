/**
 * Speech to text in a browser (the local checks): there is none, so with the emulators the button
 * writes the prototype's own sentence, which lets the screens be laid beside their boards. The phone
 * build uses speech.native.ts, which has the same functions.
 */
const local = process.env.EXPO_PUBLIC_EMULATORS === "1";

export function canListen(): boolean {
  return local;
}

/** Starts listening; `said` gets each finished phrase, `end` the reason it stopped ("" = fine). Returns "stop". */
export async function listen(_locale: string, on: { said: (text: string) => void; end: (problem: string) => void }): Promise<() => void> {
  if (!local) {
    on.end("unavailable");
    return () => {};
  }
  let over = false;
  const timer = setTimeout(() => {
    over = true;
    on.said("Canals irrigated, obturation done, temporary filling placed.");
    on.end("");
  }, 700);
  return () => {
    if (over) return;
    over = true;
    clearTimeout(timer);
    on.end("");
  };
}
