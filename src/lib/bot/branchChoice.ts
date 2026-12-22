/**
 * Which branch does the patient want? Asked before any time is offered, at a clinic with two or
 * more branches (owner, 22/12/2026). Each branch may keep hours of its own, and an appointment
 * must say which door to come to.
 *
 * The answer is read here, in code, and not by the model: both brains then search the calendar of
 * the branch the patient named, and neither can offer a time before one is named. A clinic with no
 * branches or one never reaches any of this.
 *
 * Pure functions of text: no model, no Firestore. Run: npm run test:bot-branch
 */

export type BranchName = { id: string; name: string; address?: string };

/** What a turn's prompt is told: the names to ask about, or the branch already chosen. */
export type BranchPrompt = { ask: string[] } | { chosen: string };

/** Words that say "a branch of the clinic" and not which one. In the folded form. */
const NOT_A_NAME = new Set([
  "فرع", "فروع", "عياده", "عيادات", "مركز", "دكتور", "اسنان", "branch", "clinic", "dental", "center", "centre", "the", "dr", "and", "of", "city",
]);
/** ...and the words every address has. */
const NOT_A_PLACE = new Set(["شارع", "ش", "عماره", "برج", "دور", "شقه", "امام", "جنب", "بجوار", "ميدان", "مدينه", "خلف", "فوق", "street", "st", "floor", "building", "tower", "next", "to", "in", "front"]);
/** Booking words whose consonants look like a district's: "ميعاد" would read as "Maadi". */
const NOT_A_SOUND = new Set(["ميعاد", "معاد", "موعد", "مواعيد", "معايا"]);

/** Letters folded, "ال" and the prepositions glued to it dropped, split into words. */
function words(text: string): string[] {
  return String(text || "")
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, "")
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((w) => w.replace(/^(?:وال|بال|فال|كال|لل|ال)(?=\p{L}{3,})/u, ""));
}

const isArabic = (w: string) => /[؀-ۿ]/.test(w);

const SOUNDS: Record<string, string> = {
  ب: "b", ت: "t", ث: "s", ج: "g", ح: "h", خ: "k", د: "d", ذ: "z", ر: "r", ز: "z", س: "s", ش: "sh", ص: "s", ض: "d", ط: "t", ظ: "z", غ: "g", ف: "f", ق: "k", ك: "k", ل: "l", م: "m", ن: "n", ه: "h",
};

/** The consonants of a word, so "المعادي" and a branch typed as "Maadi" can meet. */
function sound(word: string): string {
  const latin = isArabic(word)
    ? [...word].map((c) => SOUNDS[c] ?? "").join("")
    : word.replace(/kh/g, "k").replace(/gh/g, "g").replace(/ph/g, "f").replace(/[qc]/g, "k").replace(/j/g, "g").replace(/p/g, "b").replace(/v/g, "f").replace(/[aeiouwy']/g, "");
  return latin.replace(/h$/, "").replace(/(.)\1+/g, "$1");
}

/** The words that tell each branch from the others. */
function ownWords(branches: BranchName[], of: (b: BranchName) => string, skip: (w: string) => boolean): Map<string, string[]> {
  const all = branches.map((b) => ({ id: b.id, words: [...new Set(words(of(b)))].filter((w) => !skip(w)) }));
  return new Map(all.map((b) => [b.id, b.words.filter((w) => !all.some((o) => o.id !== b.id && o.words.includes(w)))]));
}

const only = (ids: string[]): string | null => (ids.length === 1 ? ids[0] : null);

const ORDINALS: string[][] = [
  ["اول", "اولاني", "اولانيه", "first"],
  ["تاني", "ثاني", "تانيه", "second"],
  ["تالت", "ثالث", "third"],
  ["رابع", "fourth"],
];

/**
 * The one branch this message names, or null.
 *
 * `asked` is the list the patient was just asked about, in the order they read it. An answer to
 * that question may be loose: one word of the name, the area in the address, "التاني", or an
 * Arabic name for a branch typed in English. Out of the blue, only the branch's full name counts.
 * Two branches in one message ("من المعادي لمدينة نصر") or a refused one ("مش المعادي") is no answer.
 */
export function branchFromText(text: string, branches: BranchName[], asked?: string[]): string | null {
  if (branches.length < 2) return null;
  const said = words(text);
  if (!said.length) return null;
  const refused = (w: string) => {
    const at = said.indexOf(w);
    return said.slice(Math.max(0, at - 2), at).some((x) => x === "مش" || x === "غير" || x === "بلاش" || x === "not");
  };
  const has = (w: string) => said.includes(w) && !refused(w);

  const names = ownWords(branches, (b) => b.name, (w) => NOT_A_NAME.has(w));
  const full = branches.filter((b) => {
    const own = names.get(b.id) ?? [];
    // A name that is a lone number ("فرع 2") counts only beside the word "branch".
    if (own.length === 1 && /^\d+$/.test(own[0])) return has(own[0]) && (said.includes("فرع") || said.includes("branch"));
    return own.length > 0 && own.every(has);
  });
  if (full.length) return only(full.map((b) => b.id));
  if (!asked?.length || said.length > 8) return null;

  const part = branches.filter((b) => (names.get(b.id) ?? []).some((w) => w.length >= 3 && has(w)));
  if (part.length) return only(part.map((b) => b.id));

  const places = ownWords(branches, (b) => b.address || "", (w) => w.length < 3 || NOT_A_PLACE.has(w) || NOT_A_NAME.has(w) || /^\d+$/.test(w));
  const near = branches.filter((b) => (places.get(b.id) ?? []).some(has));
  if (near.length) return only(near.map((b) => b.id));

  const heard = branches.filter((b) =>
    (names.get(b.id) ?? []).some((w) => {
      const s = sound(w);
      if (s.length < 2) return false;
      return said.some((x) => isArabic(x) !== isArabic(w) && !NOT_A_SOUND.has(x) && !refused(x) && sound(x) === s && (s.length >= 3 || said.length <= 3));
    })
  );
  if (heard.length) return only(heard.map((b) => b.id));

  if (said.length <= 3) {
    const nth = ORDINALS.findIndex((o) => o.some((w) => has(w)));
    const id = nth >= 0 ? asked[nth] : undefined;
    if (id && branches.some((b) => b.id === id)) return id;
  }
  return null;
}

/** The branches a reply names, in the order it names them: what "2" or "التاني" is counted against. */
export function branchesSaid(reply: string, branches: BranchName[]): string[] {
  const text = words(reply);
  const names = ownWords(branches, (b) => b.name, (w) => NOT_A_NAME.has(w));
  return branches
    .map((b) => {
      const own = names.get(b.id) ?? [];
      return { id: b.id, at: own.length && own.every((w) => text.includes(w)) ? text.indexOf(own[0]) : -1 };
    })
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((x) => x.id);
}

/** The turn's prompt line, read by both brains. "" when the clinic has nothing to choose between. */
export function branchPromptLine(b: BranchPrompt | undefined): string {
  if (!b) return "";
  if ("chosen" in b) {
    return `- المريض اختار فرع «${b.chosen}»: المواعيد المتاحة كلها في الفرع ده، ومتسألوش عن الفرع تاني. لو طلب فرع غيره اسأله أنهي فرع بالاسم.`;
  }
  return `- الحجز بيبدأ باختيار الفرع (${b.ask.join("، ")})، والمريض لسه مختارش: لو عايز يحجز أو سأل على ميعاد، اسأله يحب أنهي فرع واذكر الأسماء دي زي ما هي، ومتذكرش أي يوم أو ساعة فاضية في الرد ده. لو جاوب ورده مش واضح اختار open_booking والنظام هيبعتله قايمة الفروع. أي سؤال تاني جاوبه عادي.`;
}

/** What find_slots answers while no branch is chosen: not "nothing free", which the patient would be told. */
export const BRANCH_FIRST_NOTE = "المريض لسه مختارش الفرع، فمفيش بحث عن مواعيد دلوقتي. متقولش إن مفيش مواعيد — اسأله بـ reply يحب أنهي فرع.";
