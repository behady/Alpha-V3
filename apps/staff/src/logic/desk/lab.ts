/**
 * The desk's Lab page (desk part 9), pure: the desk's half of the lab cases — what waits to be
 * sent, what is at the lab (late first), what is back — and the requests that move a case, all to
 * `/api/lab/cases`, as the website's lab board and case window send them.
 *
 * Sending a dentist's order needs a lab from the clinic's list (`settings/labs`): the case takes the
 * lab's id and name, a due date (the lab's usual turnaround, else a week) and, when the clinic has
 * agreed a price with that lab for this work, that price — the website's case window fills the same.
 */
import { addDays, dueStateFor, type LabCase } from "@/lib/labCases";
import { labMessagingNumber, labPriceFor, type DentalLab } from "@/lib/dentalLabs";

import { dayShort, type Lang } from "../format";
import { stageOf, teethOf, workOf, type LabCtx } from "../lab";

export type LabTab = "send" | "at" | "back";

export const LAB_TABS: Array<{ id: LabTab; en: string; ar: string; emptyEn: string; emptyAr: string }> = [
  { id: "send", en: "To send", ar: "تتبعت", emptyEn: "Nothing waiting to be sent.", emptyAr: "مفيش حاجة مستنية تتبعت." },
  { id: "at", en: "At the lab", ar: "في المعمل", emptyEn: "Nothing at the lab.", emptyAr: "مفيش حاجة في المعمل." },
  { id: "back", en: "Back", ar: "رجعت", emptyEn: "Nothing back yet.", emptyAr: "لسه مفيش حاجة رجعت." },
];

const tabOf = (c: LabCase): LabTab | null => {
  const s = stageOf(c);
  return s === "requested" ? "send" : s === "at" ? "at" : s === "back" ? "back" : null;
};

export type DeskCase = {
  id: string;
  patientId: string;
  name: string;
  code: string;
  title: string;
  sub: string;
  when: string;
  whenInk: string;
  late: boolean;
  status: string;
  tryIn: boolean;
};

/** The cases on a tab: late first at the lab, else by due date; the oldest order first elsewhere. */
export function deskCases(cases: readonly LabCase[], tab: LabTab, ctx: LabCtx): DeskCase[] {
  const a = ctx.lang === "ar";
  const rank = (c: LabCase) => (dueStateFor(c, ctx.today) === "overdue" ? 0 : 1);
  return cases
    .filter((c) => tabOf(c) === tab)
    .sort((x, y) => (tab === "at" ? rank(x) - rank(y) || (x.dueDate || "9").localeCompare(y.dueDate || "9") : 0) || (x.codeNumber || 0) - (y.codeNumber || 0))
    .map((c) => {
      const due = dueStateFor(c, ctx.today);
      const late = due === "overdue";
      const day = c.dueDate ? dayShort(c.dueDate, ctx.lang) : "";
      let when = "";
      let whenInk = "#64748B";
      if (tab === "at") {
        if (late) [when, whenInk] = [a ? `متأخرة · كان ${day}` : `Late · was due ${day}`, "#B91C1C"];
        else if (due === "due_today") [when, whenInk] = [a ? "راجعة النهارده" : "Due back today", "#B45309"];
        else if (day) when = a ? `راجعة ${day}` : `Due back ${day}`;
      } else if (tab === "send") {
        when = c.status === "draft" ? (a ? "مسودة" : "Draft") : a ? "طلب من الدكتور" : "Dentist's order";
      } else {
        when = c.status === "tryin_back" ? (a ? "رجعت للتجربة" : "Back for try-in") : a ? "جاهزة للتركيب" : "Ready to fit";
        whenInk = "#166534";
      }
      const lab = c.labName ? ` · ${c.labName}` : "";
      return {
        id: c.id,
        patientId: c.patientId || "",
        name: c.patientName || c.code,
        code: c.code,
        title: [c.patientName || c.code, teethOf(c, ctx)].filter(Boolean).join(" · "),
        sub: `${workOf(c, ctx.lang)}${lab}${c.doctorName ? ` · ${c.doctorName}` : ""} · ${c.code}`,
        when,
        whenInk,
        late,
        status: c.status,
        tryIn: c.needsTryIn === true,
      };
    });
}

export function labCounts(cases: readonly LabCase[], today: string): Record<LabTab, number> & { late: number } {
  const out = { send: 0, at: 0, back: 0, late: 0 };
  for (const c of cases) {
    const t = tabOf(c);
    if (t) out[t] += 1;
    if (t === "at" && dueStateFor(c, today) === "overdue") out.late += 1;
  }
  return out;
}

export function headLine(n: ReturnType<typeof labCounts>, lang: Lang): string {
  const a = lang === "ar";
  if (n.late) return a ? `${n.late} متأخرة في المعمل` : `${n.late} late at the lab`;
  if (n.back) return a ? `${n.back} رجعت · كلّم المريض` : `${n.back} back · call the patient`;
  if (n.at) return a ? "مفيش حاجة متأخرة" : "Nothing is late";
  return a ? "مفيش شغل معمل مفتوح" : "No open lab work";
}

/** The lab's usual turnaround from today, else a week. */
export function defaultDue(lab: DentalLab | null, today: string): string {
  const days = lab?.turnaroundDays && lab.turnaroundDays > 0 ? Math.round(lab.turnaroundDays) : 7;
  return addDays(today, days);
}

/** Sending a dentist's order: first the desk's fields, then the move to the lab. */
export function sendBodies(clinicId: string, c: LabCase, lab: DentalLab, dueDate: string, today: string): [Record<string, unknown>, Record<string, unknown>] {
  const price = labPriceFor(lab, c.workType);
  const patch: Record<string, unknown> = { labId: lab.id, labName: lab.name, dueDate, ...(price !== null && !(c.agreedPrice > 0) ? { agreedPrice: price } : {}) };
  return [
    { clinicId, action: "update", caseId: c.id, patch },
    { clinicId, action: "advance", caseId: c.id, next: "at_lab", date: today },
  ];
}

export function advanceBody(clinicId: string, caseId: string, next: "back" | "tryin_back" | "fitted" | "returned_to_lab", today: string): Record<string, unknown> {
  return { clinicId, action: "advance", caseId, next, date: today };
}

export function advanceToast(next: string, name: string, lang: Lang): string {
  const a = lang === "ar";
  switch (next) {
    case "at_lab":
      return a ? `اتبعتت للمعمل · ${name}` : `Sent to the lab · ${name}`;
    case "back":
      return a ? `رجعت العيادة · كلّم ${name}` : `Back at the clinic · call ${name}`;
    case "tryin_back":
      return a ? "رجعت للتجربة" : "Back for try-in";
    case "returned_to_lab":
      return a ? "رجعت للمعمل" : "Back to the lab";
    default:
      return a ? "اتركّبت ✓" : "Fitted ✓";
  }
}

/** The lab's number for a call or WhatsApp, if the clinic saved one. */
export function labNumber(labs: readonly DentalLab[], c: Pick<LabCase, "labId" | "labName">): string {
  const lab = labs.find((l) => l.id === c.labId) ?? labs.find((l) => l.name && l.name === c.labName);
  return labMessagingNumber(lab);
}
