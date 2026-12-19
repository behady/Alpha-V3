/** One patient word and what it means, as the prompt shows it: "س٦ = الساعة ٦ مساءً". */
export type SlangEntry = {
  phrase: string;
  meaning: string;
  /** Shared entries: how many clinics' patients used it. */
  clinics?: number;
  firstSeenMs?: number;
};

const AR_DIGITS = /[٠-٩]/g;

/** The spelling two phrases are compared in: Latin digits, folded alef/ya/ta marbuta, no spaces. */
export function slangKey(phrase: string): string {
  return String(phrase || "")
    .replace(AR_DIGITS, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, "");
}
