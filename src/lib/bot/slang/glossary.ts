import { slangKey, type SlangEntry } from "./types";

/**
 * The glossary as prompt lines, "phrase = meaning": this clinic's own words first, then the shared
 * ones; a phrase the owner removed never shows; the same phrase in two spellings ("س٦" / "س 6")
 * shows once; at most `cap` lines.
 */
export function glossaryLines(shared: SlangEntry[], local: SlangEntry[], removed: string[], cap = 120): string {
  const gone = new Set(removed.map(slangKey));
  const seen = new Set<string>();
  const out: string[] = [];
  for (const e of [...local, ...shared]) {
    const key = slangKey(e.phrase);
    if (!key || gone.has(key) || seen.has(key)) continue;
    seen.add(key);
    out.push(`${e.phrase} = ${e.meaning}`);
    if (out.length >= cap) break;
  }
  return out.join("\n");
}
