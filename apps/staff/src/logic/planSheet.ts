/**
 * The plan sheet the phone sends to the patient: one option, by visit, with the total. The website
 * draws its own sheet in the browser (it needs a page to draw on); the phone has none, so it draws
 * this plainer one with the same words, and sends it through the SAME route
 * (`/api/whatsapp/send-treatment-plan-pdf`), which keeps the file and sends it or hands back a
 * ready WhatsApp message when the clinic has no connected number.
 *
 * Pure: a string in, a string out. Nothing runs inside the sheet and nothing is fetched to draw it.
 */
import type { Lang } from "./format";
import type { SheetData } from "./plan";

export type SheetPage = {
  lang: Lang;
  clinic: { name: string; address: string; phone: string };
  dateLabel: string;
  patientName: string;
  doctor: string;
  currency: string;
  sheet: SheetData;
};

const esc = (s: string) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
/** 4500 → "4,500" (no `Intl`: the phone's engine may not carry it). */
function money(n: number): string {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  const [whole, cents] = String(v).split(".");
  return whole.replace(/\B(?=(\d{3})+$)/g, ",") + (cents ? `.${cents}` : "");
}

export function planSheetHtml(p: SheetPage): string {
  const ar = p.lang === "ar";
  const L = ar
    ? { title: "خطة العلاج", option: "اختيار", date: "التاريخ", patient: "اسم المريض", doctor: "الطبيب", visit: "الزيارة", proc: "الإجراء", teeth: "الأسنان", qty: "العدد", unit: "سعر الوحدة", line: "الإجمالي", grand: "الإجمالي الكلي", end: "هذه خطة علاج مقترحة. الأسعار تقديرية وقد تتغير حسب الفحص السريري، ومواعيد الزيارات مقترحة وتتأكد مع العيادة." }
    : { title: "Treatment Plan", option: "Option", date: "Date", patient: "Patient Name", doctor: "Doctor", visit: "Visit", proc: "Procedure", teeth: "Tooth / Teeth", qty: "Qty", unit: "Unit Price", line: "Total", grand: "Grand Total", end: "This is a proposed treatment plan. Prices are estimates and may change according to clinical findings; visit dates are suggestions to be confirmed with the clinic." };
  const priced = p.sheet.total > 0;
  const side = ar ? "right" : "left";
  const th = `padding:8px 10px;text-align:${side};font-size:11px;color:#64748B;font-weight:700;border-bottom:1px solid #E2E8F0;`;
  const td = `padding:10px;text-align:${side};font-size:13px;color:#0F172A;border-bottom:1px solid #F1F5F9;vertical-align:top;`;
  const many = p.sheet.visits.length > 1;
  const visits = p.sheet.visits
    .map((v, i) => {
      const rows = v.rows
        .map(
          (r) =>
            `<tr><td style="${td}font-weight:600">${esc(r.name)}${r.note ? `<div style="font-weight:400;color:#64748B;font-size:12px">${esc(r.note)}</div>` : ""}</td><td style="${td}">${esc(r.teeth) || "—"}</td>` +
            (priced ? `<td style="${td}">${r.qty}</td><td style="${td}">${r.unit ? money(r.unit) : "—"}</td><td style="${td}font-weight:600">${r.unit ? money(r.unit * r.qty) : "—"}</td>` : "") +
            `</tr>`,
        )
        .join("");
      const head = many ? `<div style="margin:18px 0 6px;font-size:14px;font-weight:700;color:#0F172A">${L.visit} ${i + 1}</div>` : `<div style="height:12px"></div>`;
      return `${head}<table style="width:100%;border-collapse:collapse"><thead><tr><th style="${th}">${L.proc}</th><th style="${th}">${L.teeth}</th>${priced ? `<th style="${th}">${L.qty}</th><th style="${th}">${L.unit}</th><th style="${th}">${L.line}</th>` : ""}</tr></thead><tbody>${rows}</tbody></table>`;
    })
    .join("");
  const fact = (k: string, v: string) => (v ? `<td style="padding:0 0 4px;font-size:12px;color:#64748B">${k}<div style="font-size:14px;color:#0F172A;font-weight:600">${esc(v)}</div></td>` : "");
  const contact = [p.clinic.address, p.clinic.phone].filter((x) => x && x.trim()).map(esc).join(" · ");
  return (
    `<!DOCTYPE html><html lang="${ar ? "ar" : "en"}" dir="${ar ? "rtl" : "ltr"}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${L.title}</title></head>` +
    `<body style="margin:0;padding:28px;font-family:Cairo,'Noto Sans Arabic','Noto Sans',Roboto,sans-serif;color:#0F172A;background:#FFFFFF">` +
    `<div style="border-bottom:3px solid #FACC15;padding-bottom:12px"><div style="font-size:20px;font-weight:700">${esc(p.clinic.name)}</div>${contact ? `<div style="font-size:12px;color:#64748B;margin-top:4px">${contact}</div>` : ""}</div>` +
    `<div style="margin:18px 0 4px;font-size:22px;font-weight:700">${L.title}</div>` +
    `<div style="font-size:14px;color:#475569;font-weight:600">${L.option} ${esc(p.sheet.letter)} · ${esc(p.sheet.title)}</div>` +
    `<table style="width:100%;margin-top:14px;border-collapse:collapse"><tr>${fact(L.patient, p.patientName)}${fact(L.doctor, p.doctor)}${fact(L.date, p.dateLabel)}</tr></table>` +
    visits +
    (priced ? `<div style="margin-top:16px;padding:12px 14px;border-radius:10px;background:#F8FAFC;display:flex;justify-content:space-between;font-size:16px;font-weight:700"><span>${L.grand}</span><span>${money(p.sheet.total)} ${esc(p.currency)}</span></div>` : "") +
    `<p style="margin-top:20px;font-size:11px;line-height:1.6;color:#64748B">${L.end}</p>` +
    `</body></html>`
  );
}

export type SendOutcome = { kind: "sent" | "failed"; text: string } | { kind: "open"; url: string; text: string };

/** The route's answer as what the phone does: say it went, open WhatsApp with the ready message, or say why not. */
export function sendResult(data: unknown, lang: Lang): SendOutcome {
  const ar = lang === "ar";
  const d = (data && typeof data === "object" ? data : {}) as { ok?: unknown; manual?: unknown; phone?: unknown; text?: unknown; error?: unknown };
  const failed = (text: string): SendOutcome => ({ kind: "failed", text });
  const error = typeof d.error === "string" ? d.error.trim() : "";
  if (d.ok !== true) {
    if (/no phone/i.test(error)) return failed(ar ? "المريض ده مالوش رقم موبايل." : "This patient has no phone number.");
    if (/opted out/i.test(error)) return failed(ar ? "المريض طلب ما يستقبلش رسائل واتساب." : "The patient asked not to get WhatsApp messages.");
    if (/subscription/i.test(error)) return failed(ar ? "إرسال الخطط على واتساب مش ضمن اشتراك العيادة." : "Sending plans on WhatsApp is not part of this clinic's subscription.");
    return failed(error || (ar ? "ما اتبعتش. جرّب تاني." : "Not sent. Try again."));
  }
  if (d.manual === true) {
    const phone = typeof d.phone === "string" ? d.phone.replace(/\D/g, "") : "";
    const text = typeof d.text === "string" ? d.text : "";
    if (!phone || !text) return failed(ar ? "ما اتبعتش. جرّب تاني." : "Not sent. Try again.");
    return { kind: "open", url: `https://wa.me/${phone}?text=${encodeURIComponent(text)}`, text: ar ? "بنفتح واتساب — اضغط إرسال هناك" : "Opening WhatsApp — press send there" };
  }
  return { kind: "sent", text: ar ? "اتبعت للمريض على واتساب PDF" : "Sent to the patient on WhatsApp as a PDF" };
}
