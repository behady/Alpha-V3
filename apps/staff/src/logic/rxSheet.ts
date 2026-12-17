/**
 * The prescription as a sheet of paper (A5), drawn by the phone: for the PDF it saves or prints and
 * for the one it sends on WhatsApp through the website's own route
 * (`/api/whatsapp/send-prescription-pdf`). The website draws its sheet in the browser, which the
 * phone has no page for, so this is the same sheet in the same order and words — clinic heading,
 * date, patient, diagnosis, Rx, each medicine with its lines, address, signature.
 *
 * Pure: a string in, a string out. Nothing runs inside the sheet.
 */
import { doctorWithTitle, htmlWithNumberRuns } from "@/lib/rxText";

import type { Row } from "./access";
import type { RxSheetDoc } from "./rx";

export type RxSheetPage = {
  clinic: { name: string; address: string; phone: string; rxHeader: string; logoUrl: string };
  patientName: string;
  ageSex: string;
  rx: RxSheetDoc;
};

const esc = (s: string) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** "2026-12-17" → "17/12/2026", the way the website dates the sheet. */
export function rxDateLabel(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : ymd;
}

/**
 * "34 Y / F". A patient is stored with a birth date or with an age typed as a number; a bare
 * number read as a date answers 1970, so it is taken as the age it is.
 */
export function ageSexLabel(patient: Row | null | undefined, todayYmd: string): string {
  const raw = String(patient?.dateOfBirth ?? patient?.age ?? "").trim();
  let years = "";
  if (/^\d{1,3}$/.test(raw)) years = raw;
  else {
    const born = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
    const now = /^(\d{4})-(\d{2})-(\d{2})/.exec(todayYmd);
    if (born && now) {
      const had = `${now[2]}${now[3]}` >= `${born[2]}${born[3]}`;
      const n = Number(now[1]) - Number(born[1]) - (had ? 0 : 1);
      if (n >= 0 && n < 130) years = String(n);
    }
  }
  const sex = typeof patient?.gender === "string" && patient.gender.trim() ? patient.gender.trim().charAt(0).toUpperCase() : "";
  if (years && sex) return `${years} Y / ${sex}`;
  return years ? `${years} Y` : sex || "—";
}

export function rxSheetHtml(p: RxSheetPage): string {
  const line = (text: string, rtl: boolean, size: number, color: string, weight: number) =>
    text
      ? `<p dir="${rtl ? "rtl" : "ltr"}" style="margin:1px 0 0 0;padding-left:24px;${rtl ? "padding-right:24px;" : ""}font-size:${size}px;line-height:1.35;font-weight:${weight};color:${color};">${esc(text)}</p>`
      : "";
  const drugs = p.rx.items
    .map(
      (item, i) =>
        `<div style="margin-bottom:8px;break-inside:avoid;page-break-inside:avoid;"><div style="padding-left:8px;border-left:2px solid #e2e8f0;">` +
        `<p dir="auto" style="margin:0 0 2px 0;font-size:14px;line-height:1.3;font-weight:900;color:#0f172a;"><span style="color:#94a3b8;margin-right:8px;">${i + 1}.</span>${esc(item.name)}</p>` +
        line(item.dose ? `• ${item.dose}` : "", false, 12, "#334155", 700) +
        line(item.doseAr ? `• ${item.doseAr}` : "", true, 12, "#334155", 700) +
        line(item.note, false, 11, "#64748b", 600) +
        line(item.noteAr, true, 11, "#64748b", 600) +
        `</div></div>`,
    )
    .join("");
  const diagnosis = p.rx.diagnosis.trim()
    ? `<div style="width:100%;padding-top:8px;margin-top:8px;border-top:1px solid #e2e8f0;"><p style="margin:0;font-size:8px;font-weight:900;color:#94a3b8;text-transform:uppercase;letter-spacing:0.05em;">Diagnosis</p><p dir="auto" style="margin:0;font-size:12px;font-weight:700;color:#334155;">${esc(p.rx.diagnosis.trim())}</p></div>`
    : "";
  const doctor = doctorWithTitle(p.rx.doctor);
  const heading = p.clinic.rxHeader.trim() || doctor;
  const logo = /^https:\/\//.test(p.clinic.logoUrl) ? `<img src="${esc(p.clinic.logoUrl)}" alt="" style="max-height:34px;max-width:90px;margin-right:10px;" />` : "";
  const contact = (text: string, gap: string) => (text.trim() ? `<p dir="auto" style="margin:0 0 ${gap} 0;font-size:10px;font-weight:600;color:#64748b;line-height:15px;">${htmlWithNumberRuns(text.trim(), esc)}</p>` : "");
  return (
    `<!DOCTYPE html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/><title>Prescription</title>` +
    `<style>@page{size:A5;margin:0}html,body{margin:0;padding:0;background:#ffffff}</style></head>` +
    `<body><div style="box-sizing:border-box;width:148mm;min-height:209mm;margin:0 auto;padding:20px 26px;background:#ffffff;font-family:Cairo,'Noto Sans Arabic','Noto Sans',Roboto,sans-serif;color:#0f172a;display:flex;flex-direction:column;">` +
    `<div style="border-bottom:1px solid #0f172a;padding-bottom:12px;margin-bottom:16px;display:flex;justify-content:space-between;align-items:flex-start;">` +
    `<div style="width:66%;display:flex;align-items:flex-start;">${logo}<div style="min-width:0;"><h2 dir="auto" style="margin:0 0 4px 0;font-size:18px;font-weight:900;letter-spacing:-0.02em;line-height:1.2;">${esc(p.clinic.name)}</h2>` +
    (heading ? `<p dir="auto" style="margin:0;font-size:10px;font-weight:700;color:#475569;white-space:pre-wrap;line-height:1.4;">${htmlWithNumberRuns(heading, esc)}</p>` : "") +
    `</div></div>` +
    `<div style="width:33%;text-align:right;"><p style="margin:0;font-size:8px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.05em;">Date</p><p style="margin:0;font-size:12px;font-weight:900;">${esc(rxDateLabel(p.rx.date))}</p></div>` +
    `</div>` +
    `<div style="background:#f8fafc;padding:10px 12px;border-radius:8px;margin-bottom:16px;border:1px solid #f1f5f9;">` +
    `<div style="display:flex;justify-content:space-between;">` +
    `<div><p style="margin:0;font-size:8px;font-weight:900;color:#94a3b8;text-transform:uppercase;letter-spacing:0.05em;">Patient Name</p><p dir="auto" style="margin:0;font-size:12px;font-weight:900;">${esc(p.patientName)}</p></div>` +
    `<div style="text-align:right;"><p style="margin:0;font-size:8px;font-weight:900;color:#94a3b8;text-transform:uppercase;letter-spacing:0.05em;">Age / Sex</p><p dir="ltr" style="margin:0;font-size:12px;font-weight:700;color:#334155;">${esc(p.ageSex)}</p></div>` +
    `</div>${diagnosis}</div>` +
    `<div style="margin-bottom:8px;"><span style="font-size:24px;line-height:1.1;font-family:Georgia,'Times New Roman',serif;font-weight:900;font-style:italic;">Rx</span></div>` +
    `<div style="flex:1;">${drugs}</div>` +
    `<div style="margin-top:auto;padding-top:12px;border-top:1px solid #e2e8f0;display:flex;justify-content:space-between;align-items:flex-end;">` +
    `<div style="width:56%;">${contact(p.clinic.address, "6px")}${contact(p.clinic.phone, "0")}</div>` +
    `<div style="text-align:center;width:38%;"><div style="border-bottom:1px dashed #cbd5e1;height:20px;margin-bottom:6px;"></div><p dir="auto" style="margin:0;font-size:12px;font-weight:900;">${esc(doctor)}</p></div>` +
    `</div></div></body></html>`
  );
}

/** What the WhatsApp route answered, in the prescription's words. */
export function rxSendText(kind: "sent" | "open" | "failed", text: string, lang: "en" | "ar"): string {
  if (kind === "sent") return lang === "ar" ? "الروشتة اتبعتت للمريض على واتساب PDF" : "Prescription sent to the patient on WhatsApp as a PDF";
  if (kind === "failed" && /subscription|اشتراك/i.test(text)) return lang === "ar" ? "إرسال الروشتة على واتساب مش ضمن اشتراك العيادة." : "Sending prescriptions on WhatsApp is not part of this clinic's subscription.";
  return text;
}
