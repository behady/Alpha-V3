import type { FeatureKey } from "@/lib/featureCatalog";

/**
 * The questions offered as buttons when the chat opens.
 *
 * Each is one of the questions the assistant has a ready answer for, worded as the owner reviewed
 * them, and each is shown only to a person whose own screens hold the answer. An Owner or Admin
 * is offered the money first; everyone else, the day at the desk first.
 */

export type QuickQuestion = {
  id: string;
  label: string;
  /** Sent as typed. One that ends in a space waits in the box for a name to be added. */
  prompt: string;
};

type Words = { en: string; ar: string };
type Row = {
  id: string;
  label: Words;
  prompt: Words;
  adminOnly?: boolean;
  requires?: string;
  feature?: FeatureKey;
};

const ROWS: Record<string, Row> = {
  incomeToday: { id: "incomeToday", label: { en: "Today's income", ar: "دخل النهارده" }, prompt: { en: "How much did we collect today?", ar: "دخلنا كام النهارده؟" }, requires: "access.finance" },
  profitMonth: { id: "profitMonth", label: { en: "This month's profit", ar: "ربح الشهر" }, prompt: { en: "What is our net profit this month?", ar: "صافي الربح الشهر ده كام؟" }, adminOnly: true },
  whoOwes: { id: "whoOwes", label: { en: "Who owes us", ar: "مين عليه فلوس" }, prompt: { en: "Who owes us money?", ar: "مين عليه فلوس لينا؟" }, requires: "access.finance" },
  today: { id: "today", label: { en: "Today's appointments", ar: "مواعيد النهارده" }, prompt: { en: "What are today's appointments?", ar: "ايه مواعيد النهارده؟" }, requires: "access.appointments" },
  tomorrow: { id: "tomorrow", label: { en: "Tomorrow's schedule", ar: "جدول بكرة" }, prompt: { en: "What is tomorrow's schedule?", ar: "جدول بكرة إيه؟" }, requires: "access.appointments" },
  unconfirmed: { id: "unconfirmed", label: { en: "Not confirmed for tomorrow", ar: "ماأكدوش بكرة" }, prompt: { en: "Who has not confirmed tomorrow's appointment?", ar: "مين لسه ماأكدش ميعاد بكرة؟" }, requires: "access.appointments" },
  patient: { id: "patient", label: { en: "Open a patient's file", ar: "افتح ملف مريض" }, prompt: { en: "Open the file of patient ", ar: "افتح ملف المريض " }, requires: "access.patients" },
  lab: { id: "lab", label: { en: "Lab work due back", ar: "شغل المعمل الراجع" }, prompt: { en: "What lab work is due back?", ar: "إيه اللي راجع من المعمل؟" }, requires: "access.lab", feature: "lab" },
  stock: { id: "stock", label: { en: "Running low in stock", ar: "قرب يخلص في المخزن" }, prompt: { en: "What is running low?", ar: "إيه اللي قرب يخلص في المخزن؟" }, requires: "access.inventory", feature: "inventory" },
};

const ADMIN_ORDER = ["incomeToday", "profitMonth", "whoOwes", "tomorrow", "lab", "stock", "today", "patient"];
const STAFF_ORDER = ["today", "unconfirmed", "patient", "tomorrow", "whoOwes", "lab", "stock", "incomeToday"];

export function quickQuestions(viewer: {
  isAdmin: boolean;
  permissions: readonly string[] | undefined;
  hasFeature: (key: FeatureKey) => boolean;
  lang: "ar" | "en";
  max?: number;
}): QuickQuestion[] {
  const allowed = (r: Row) =>
    (!r.feature || viewer.hasFeature(r.feature)) &&
    (viewer.isAdmin || (!r.adminOnly && (!r.requires || !!viewer.permissions?.includes(r.requires))));
  return (viewer.isAdmin ? ADMIN_ORDER : STAFF_ORDER)
    .map((id) => ROWS[id])
    .filter(allowed)
    .slice(0, viewer.max ?? 6)
    .map((r) => ({ id: r.id, label: r.label[viewer.lang], prompt: r.prompt[viewer.lang] }));
}
