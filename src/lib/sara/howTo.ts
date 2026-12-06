import type { FeatureKey } from "@/lib/featureCatalog";
import { tutorialsFor } from "@/lib/tutorials";
import { HOWTO_ARTICLES } from "./howToArticles";

/**
 * "How do I…" answers: a short card with the steps, the lesson film, the website article and,
 * where one exists, the guided lesson that rings the real buttons.
 *
 * Nothing here is written by the model. The films, pages and step names come from the website's
 * own article list (howToArticles.ts, generated), the guided lessons from lib/tutorials, and the
 * two topics with neither are written out below from the screens themselves. The model only
 * picks which topic was asked about.
 *
 * A person is offered only what they can do: each topic carries the same kind of gate the screen
 * it teaches carries, and a topic with no gate written for it is shown to Owners and Admins only.
 */

export const HOWTO_SITE = "https://home.alphadental.app";

type Words = { en: string; ar: string };
type Gate = {
  adminOnly?: boolean;
  /** A permission the person must hold (Owners and Admins always pass). */
  requires?: string;
  /** A module the clinic must have switched on. */
  feature?: FeatureKey;
  /** The guided lesson that teaches the same thing, when there is one. */
  tutorialId?: string;
  /** Other ways people ask for it, added to what the model picks by. */
  also?: Words;
};

/** Who each website lesson is for. Keys are the website's article keys. */
export const ARTICLE_GATES: Record<string, Gate> = {
  metlife: { requires: "patients.edit", feature: "insurance", also: { en: "add an insurance approval (MetLife)", ar: "أضيف موافقة تأمين متلايف" } },
  nextcare: { requires: "patients.edit", feature: "insurance", also: { en: "add an insurance approval (NextCare)", ar: "أضيف موافقة تأمين نكست كير" } },
  axa: { requires: "patients.edit", feature: "insurance", also: { en: "add an insurance approval (AXA)", ar: "أضيف موافقة تأمين أكسا" } },
  gasco: { requires: "access.finance", feature: "insurance" },
  "treatment-tracking": { requires: "access.reports", feature: "reports" },
  "staff-attendance-alerts": { adminOnly: true, feature: "attendance" },
  "owner-dashboard": { adminOnly: true, tutorialId: "explore-reports", also: { en: "where do I find the reports", ar: "ألاقي التقارير فين" } },
  "staff-pay": { adminOnly: true },
  "booking-popup": { requires: "appointments.add", tutorialId: "book-appointment" },
  "quick-setup": { adminOnly: true },
  "user-permissions": { adminOnly: true },
  receipts: { requires: "access.finance" },
  // The template is chosen in Settings → Receipt, which only an admin opens.
  "cash-voucher": { adminOnly: true },
  "daily-sheet": { requires: "access.finance", also: { en: "close the day, end-of-day money count", ar: "أقفل اليوم، تقفيل اليوم" } },
  branches: { adminOnly: true, feature: "multiBranch" },
  notes: { requires: "access.patients" },
  "lab-orders": { requires: "access.lab", feature: "lab", tutorialId: "lab-order" },
  stock: { requires: "access.inventory", feature: "inventory" },
  "price-import": { adminOnly: true },
  "teeth-chart": { requires: "access.clinical" },
  "note-photos": { requires: "access.clinical" },
  "dentist-screen": { requires: "access.clinical" },
  "auto-reply": { adminOnly: true, feature: "whatsappBot" },
  broadcast: { adminOnly: true, feature: "whatsappIntegration" },
  leads: { requires: "access.patients", feature: "leads", tutorialId: "handle-lead" },
  "add-patient": { requires: "patients.add", tutorialId: "add-patient" },
  "record-payment": { requires: "access.finance", tutorialId: "record-payment" },
  "give-discount": { requires: "access.finance" },
  "fix-payment": { requires: "access.finance" },
  // Settings → Treatments & prices is Admin-only (the services and price-list docs are Admin-only in
  // the rules). The film covers the guided "update the price list" lesson, so it rides on this card.
  "price-lists": { adminOnly: true, tutorialId: "update-prices", also: { en: "change a price, add a treatment, a company price list", ar: "أغيّر سعر، أضيف علاج، قائمة أسعار شركة" } },
  // The Clinical tab's "Add New Procedure" button, which needs clinical.edit (the welcome journey's "Record a
  // treatment" uses the same gate). The guided lesson of the same name rides on the card, so it is listed once.
  "record-treatment": { requires: "clinical.edit", tutorialId: "record-treatment", also: { en: "log a procedure, add a treatment to a patient", ar: "أسجّل إجراء، أضيف علاج لمريض" } },
  // Finance → Manual entry, which needs finance.add; the welcome journey's "Record what you spend" and the guided
  // lesson use the same gate. The lesson rides on the card, so it is listed once.
  "add-expense": { requires: "finance.add", tutorialId: "add-expense", also: { en: "record rent, supplies, a bill, money the clinic spent", ar: "أسجّل إيجار، خامات، فاتورة، فلوس العيادة صرفتها" } },
  // The Patients page is guarded by access.patients; the guided lesson and the welcome journey's "Find anyone in two
  // seconds" use the same gate. The lesson rides on the card, so it is listed once.
  "find-patient": { requires: "access.patients", tutorialId: "find-patient", also: { en: "search for a patient, open a patient's file, find by phone number", ar: "أدوّر على مريض، أفتح ملف مريض، ألاقي مريض برقم التليفون" } },
  // The prescription studio is guarded by clinical.edit (as are saving a prescription in the rules and the PDF
  // routes); the guided lesson and the welcome journey's "Write a prescription" use the same gate. The lesson rides
  // on the card, so it is listed once.
  "write-prescription": { requires: "clinical.edit", tutorialId: "write-prescription", also: { en: "print a prescription, add a medicine, send a prescription on WhatsApp", ar: "أطبع روشتة، أضيف دوا، أبعت روشتة واتساب" } },
  // Settings → Staff & logins is Admin-only, and /api/staff/create refuses anyone who is not an admin of the clinic; the
  // guided lesson and the welcome journey's "Bring your team in" are adminOnly too. The lesson rides on the card, so it
  // is listed once.
  "invite-team": { adminOnly: true, tutorialId: "invite-team", also: { en: "add a staff member, create a login for a colleague, send an invite link", ar: "أضيف موظف، أعمل حساب لزميل، أبعت رابط دعوة" } },
  // A drawer's «ضيف صنف هنا» shows only to an admin or someone with inventory.add (StockPage canStructure), and the
  // stock route's add-item needs inventory.add; the page itself is the Stock add-on. The welcome journey's "Put your
  // stock in" uses the same gate, and so does the guided lesson now. The lesson rides on the card, so it is listed once.
  "add-inventory-item": { requires: "inventory.add", feature: "inventory", tutorialId: "add-inventory-item", also: { en: "add a new stock item, put an item in a drawer, add a material to the cupboard", ar: "أضيف صنف للمخزون، أحط صنف في درج، أضيف خامة للدولاب" } },
  // Settings → Working hours is ADMIN to view and edit in the settings registry (it writes settings/clinic_info); the
  // guided lesson and the welcome journey's "Set your working hours" are adminOnly too. The lesson rides on the card,
  // so it is listed once.
  "set-working-hours": { adminOnly: true, tutorialId: "set-working-hours", also: { en: "change the clinic's hours, set the closing time, set the day off, appointment slot length", ar: "أغيّر مواعيد العيادة، أظبط معاد القفل، أحدد يوم الأجازة، مدة الموعد" } },
  // Settings → Clinic details is ADMIN to view and edit in the settings registry (it writes settings/clinic_info); the
  // guided lesson and the welcome journey's "Put your clinic's name on it" are adminOnly too. The lesson rides on the
  // card, so it is listed once.
  "clinic-profile": { adminOnly: true, tutorialId: "clinic-profile", also: { en: "change the clinic's name, upload the logo, clinic phone and address on prescriptions, Google review link, prescription header", ar: "أغيّر اسم العيادة، أرفع الشعار، تليفون وعنوان العيادة على الروشتة، لينك تقييم جوجل، ترويسة الروشتة" } },
};

export type HowToTopic = {
  id: string;
  title: Words;
  /** How a person asks for it. The model picks the topic by this line. */
  ask: Words;
  /** One line said in place of steps, for a topic that only has a guided lesson. */
  summary?: Words;
  steps: { en: string[]; ar: string[] };
  /** A caution shown under the steps. */
  note?: Words;
  article?: { key: string; slug: string; phoneTake: boolean };
  tutorialId?: string;
  adminOnly?: boolean;
  requires?: string;
  feature?: FeatureKey;
};

/**
 * Topics asked often that have no film or guided lesson yet, answered with written steps. Empty since
 * the discount and wrong-payment films were made (2026-11-29); a new one goes here until its film exists.
 */
const WRITTEN_TOPICS: HowToTopic[] = [];

const ARTICLE_TOPICS: HowToTopic[] = HOWTO_ARTICLES.map((a) => {
  const gate: Gate = ARTICLE_GATES[a.key] ?? { adminOnly: true };
  return {
    id: a.key,
    title: a.title,
    ask: gate.also ? { en: `${a.ask.en} (also: ${gate.also.en})`, ar: `${a.ask.ar} (كمان: ${gate.also.ar})` } : a.ask,
    steps: a.steps,
    article: { key: a.key, slug: a.slug, phoneTake: a.phoneTake },
    tutorialId: gate.tutorialId,
    adminOnly: gate.adminOnly,
    requires: gate.requires,
    feature: gate.feature,
  };
});

export type HowToViewer = {
  isAdmin: boolean;
  permissions: readonly string[] | undefined;
  /** Is this module switched on for the clinic? */
  hasFeature: (key: FeatureKey) => boolean;
};

/**
 * The topics this person can be shown, films first, then the two written ones, then every guided
 * lesson that no topic above already carries.
 */
export function howToTopicsFor(viewer: HowToViewer): HowToTopic[] {
  const lessons = tutorialsFor(viewer.isAdmin, viewer.permissions, viewer.hasFeature);
  const lessonIds = new Set(lessons.map((t) => t.id));
  const allowed = (t: HowToTopic) =>
    (!t.feature || viewer.hasFeature(t.feature)) &&
    (viewer.isAdmin || (!t.adminOnly && (!t.requires || !!viewer.permissions?.includes(t.requires))));

  const topics = [...ARTICLE_TOPICS, ...WRITTEN_TOPICS]
    .filter(allowed)
    .map((t) => ({ ...t, tutorialId: t.tutorialId && lessonIds.has(t.tutorialId) ? t.tutorialId : undefined }));
  const carried = new Set(topics.map((t) => t.tutorialId).filter(Boolean));
  const lessonOnly: HowToTopic[] = lessons
    .filter((t) => !carried.has(t.id))
    .map((t) => ({ id: t.id, title: t.title, ask: t.description, summary: t.description, steps: { en: [], ar: [] }, tutorialId: t.id }));
  return [...topics, ...lessonOnly];
}

/**
 * What this person is NOT shown, by name, so the assistant can say "that is not on your screens"
 * in place of describing a page they cannot open. `role`: their access does not reach it.
 * `off`: the clinic has not switched that module on.
 */
export function howToWithheldFor(viewer: HowToViewer): { role: string[]; off: string[] } {
  const role: string[] = [];
  const off: string[] = [];
  for (const t of [...ARTICLE_TOPICS, ...WRITTEN_TOPICS]) {
    if (t.feature && !viewer.hasFeature(t.feature)) off.push(t.title.en);
    else if (!viewer.isAdmin && (t.adminOnly || (t.requires && !viewer.permissions?.includes(t.requires)))) role.push(t.title.en);
  }
  return { role, off };
}

/** What people ask about most, in the order the chat's own list offers it. */
const COMMON_FIRST = ["add-patient", "booking-popup", "record-payment", "give-discount", "fix-payment", "daily-sheet"];

/** The same topics, the everyday ones first. */
export function howToMenu(topics: readonly HowToTopic[]): HowToTopic[] {
  const rank = (t: HowToTopic) => {
    const i = COMMON_FIRST.indexOf(t.id);
    return i === -1 ? COMMON_FIRST.length : i;
  };
  return topics
    .map((t, i) => ({ t, i }))
    .sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i)
    .map((x) => x.t);
}

/** What the chat draws. Every link is built here, from the website's own paths. */
export type HowToCard = {
  id: string;
  title: string;
  summary?: string;
  steps: string[];
  note?: string;
  video?: { pc: string; phone: string; posterPc: string; posterPhone: string; subtitlesPc?: string; subtitlesPhone?: string };
  articleUrl?: string;
  tutorialId?: string;
};

export function howToCard(topic: HowToTopic, lang: "ar" | "en"): HowToCard {
  const a = topic.article;
  const media = (name: string) => `${HOWTO_SITE}/media/lessons/${a?.key}${name}`;
  return {
    id: topic.id,
    title: topic.title[lang],
    ...(topic.summary ? { summary: topic.summary[lang] } : {}),
    steps: topic.steps[lang],
    ...(topic.note ? { note: topic.note[lang] } : {}),
    ...(a
      ? {
          video: {
            pc: media("-pc.mp4"),
            phone: media("-phone.mp4"),
            posterPc: media(`-pc-${lang}.jpg`),
            posterPhone: media(`-phone-${lang}.jpg`),
            // The films are narrated in Arabic; the English subtitles are for English readers.
            ...(lang === "en" ? { subtitlesPc: media(".en.vtt"), subtitlesPhone: media(a.phoneTake ? "-phone.en.vtt" : ".en.vtt") } : {}),
          },
          articleUrl: `${HOWTO_SITE}${lang === "en" ? "/en" : ""}/articles/${a.slug}`,
        }
      : {}),
    ...(topic.tutorialId ? { tutorialId: topic.tutorialId } : {}),
  };
}

/** The line said above the card. */
export function howToIntro(card: HowToCard, lang: "ar" | "en"): string {
  if (lang === "ar") return card.video ? `ده شرح **${card.title}**: فيديو قصير والخطوات.` : `ده شرح **${card.title}**.`;
  return card.video ? `Here is **${card.title}**: a short video and the steps.` : `Here is **${card.title}**.`;
}

/** The same answer as plain text, for a chat that cannot draw the card (the WhatsApp staff line). */
export function howToText(card: HowToCard, lang: "ar" | "en"): string {
  const lines = [`*${card.title}*`];
  if (card.summary) lines.push(card.summary);
  card.steps.forEach((s, i) => lines.push(`${i + 1}. ${s}`));
  if (card.note) lines.push(card.note);
  if (card.articleUrl) lines.push(`${lang === "ar" ? "الشرح بالفيديو والصور" : "Video and pictures"}: ${card.articleUrl}`);
  return lines.join("\n");
}
