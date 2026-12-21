import { amountInArabicWords, amountInEnglishWords } from "@/lib/amountWords";
import { paymentMethodLabel } from "@/lib/dailySheet";
import type { ReceiptSettings } from "@/lib/receiptSettings";
import type { DentalReceiptPdfPayload } from "@/lib/receiptRender";

/**
 * The cash voucher — "إيصال استلام نقدية".
 *
 * The slip Egyptian clinics tear out of a numbered booklet: received from, the amount in words,
 * what it is for, the date and the file number, two signatures and a stamp. A clinic that keeps
 * such a booklet picks this template so the printed receipt is the paper its patients and its
 * accountant already know, with every line filled in from the payment instead of by hand.
 *
 * It shapes a PAYMENT receipt only. A statement is a table of the whole account and keeps the
 * classic layout — receiptRender.ts never calls this for one.
 *
 * Paper: A5 lying down (the booklet's own shape), or the top of an upright A4 sheet for a clinic
 * with nothing but A4 in the tray. A till roll cannot hold it and is treated as A5.
 *
 * The pieces it shares with the other templates (escaping, money, the logo, the font) are handed
 * in by receiptRender.ts rather than imported, so the two files do not import each other.
 */

export type VoucherKit = {
  esc: (s: string) => string;
  money: (n: number) => string;
  /** The logo as an <img>, or "" when the clinic has none or switched it off. */
  logoImg: string;
  fontCss: string;
  fontLink: string;
  /** The tax block is on and a registration number exists: print the number at the foot. */
  taxReady: boolean;
};

const V = {
  title: { ar: "إيصال استلام نقدية", en: "Cash receipt" },
  receivedFrom: { ar: "استلمت من السيد/السادة", en: "Received from" },
  amountOf: { ar: "مبلغ وقدره", en: "Amount of" },
  amountFor: { ar: "وذلك عن", en: "Amount for" },
  date: { ar: "التاريخ", en: "Date" },
  file: { ar: "ملف رقم", en: "File No" },
  method: { ar: "طريقة الدفع", en: "Method" },
  cash: { ar: "كاش", en: "Cash" },
  onAccount: { ar: "دفعة تحت الحساب", en: "Payment on account" },
  teeth: { ar: "الأسنان", en: "Teeth" },
  cost: { ar: "قيمة العلاج", en: "Treatment cost" },
  paidBefore: { ar: "مدفوع سابقاً", en: "Paid before" },
  remaining: { ar: "المتبقي", en: "Remaining" },
  balance: { ar: "رصيد الحساب بعد الدفعة", en: "Account balance after this payment" },
  credit: { ar: "رصيد للمريض", en: "Patient credit" },
  settled: { ar: "مسدد بالكامل", en: "Paid in full" },
  collector: { ar: "مسؤول التحصيل / المفوض", en: "Collected by" },
  finance: { ar: "المدير المالي", en: "Finance manager" },
  stamp: { ar: "ختم العيادة", en: "Clinic stamp" },
  tel: { ar: "ت", en: "Tel" },
  rin: { ar: "رقم التسجيل الضريبي", en: "Tax registration no." },
  orthoFor: { ar: "علاج تقويم الأسنان", en: "Orthodontic treatment" },
  orthoTotalPaid: { ar: "إجمالي المدفوع حتى الآن", en: "Total paid so far" },
  orthoRemaining: { ar: "المتبقي على التقويم", en: "Remaining on the ortho case" },
  orthoNextDue: { ar: "القسط القادم", en: "Next instalment" },
  orthoLate: { ar: "أقساط متأخرة", en: "Late instalments" },
  partsCount: { ar: "عدد", en: "" },
  payments: { ar: "دفعات", en: "payments" },
  from: { ar: "من", en: "from" },
  to: { ar: "إلى", en: "to" },
  balanceLast: { ar: "رصيد الحساب بعد آخر دفعة", en: "Account balance after the last payment" },
} as const;

type VKey = keyof typeof V;

/** YYYY-MM-DD (or an ISO timestamp) as DD/MM/YYYY — the way the date is written on the slip. */
function slipDate(value: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value || "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : value || "";
}

function voucherCss(s: ReceiptSettings, fontCss: string): string {
  const a4 = s.paper === "a4";
  const pageSize = a4 ? "A4 portrait" : "A5 landscape";
  const margin = a4 ? "10mm" : "8mm";
  const printable = a4 ? "190mm" : "194mm";
  const boxHeight = a4 ? "120mm" : "128mm";
  const accent = s.accent;
  return `
    @page { size: ${pageSize}; margin: ${margin}; }
    html, body { margin: 0; padding: 0; background: #fff; -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    * { font-family: ${fontCss} !important; box-sizing: border-box; }
    /* On screen the padding stands in for the page margin; on paper the page carries it. */
    .r.voucher { width: 210mm; padding: ${margin}; margin: 0 auto; color: #111827; }
    @media print {
      html, body { width: ${printable}; }
      .r.voucher { width: ${printable}; padding: 0; margin: 0; }
    }
    .v { min-height: ${boxHeight}; border: 1.5px solid ${accent}; border-radius: 14px; padding: 5mm 8mm 4mm; display: flex; flex-direction: column; break-inside: avoid; page-break-inside: avoid; }
    .ltr { direction: ltr; unicode-bidi: isolate; display: inline-block; }

    .vh { display: flex; align-items: flex-start; justify-content: space-between; gap: 6mm; padding-bottom: 3mm; border-bottom: 1px solid ${accent}; }
    .vside { flex: 1 1 0; min-width: 0; }
    .vside.end { display: flex; justify-content: flex-end; }
    .vname { font-size: 17px; font-weight: 800; line-height: 1.25; overflow-wrap: anywhere; }
    .vcred { font-size: 11px; color: #4b5563; margin-top: 2px; line-height: 1.5; }
    .vmid { flex: 0 0 auto; text-align: center; }
    .vtitle { font-size: 19px; font-weight: 900; color: ${accent}; white-space: nowrap; }
    .vtitle2 { font-size: 10px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; color: #6b7280; margin-top: 1px; }
    .vno { margin-top: 5px; font-family: ui-monospace, 'Courier New', monospace !important; font-size: 17px; font-weight: 700; letter-spacing: .08em; color: #b91c1c; direction: ltr; unicode-bidi: isolate; }

    .vbody { flex: 1 1 auto; padding-top: 4mm; display: flex; flex-direction: column; gap: 3mm; }
    .vl { display: flex; align-items: flex-end; gap: 3mm; }
    .vk { flex: 0 0 auto; font-size: 12px; font-weight: 700; color: #374151; line-height: 1.3; white-space: nowrap; padding-bottom: 2px; }
    .vk i { display: block; font-style: normal; font-size: 9.5px; font-weight: 600; color: #6b7280; }
    .vk::after { content: " :"; }
    .vv { flex: 1 1 0; min-width: 0; min-height: 22px; border-bottom: 1px dotted #6b7280; padding: 0 2mm 2px; font-size: 14.5px; font-weight: 700; line-height: 1.45; overflow-wrap: anywhere; }
    .vv small { font-size: 11px; font-weight: 600; color: #4b5563; }
    .vfig { flex: 0 0 auto; border: 1.5px solid ${accent}; border-radius: 8px; padding: 3px 12px; font-size: 16px; font-weight: 900; white-space: nowrap; }
    .vrow { gap: 8mm; }
    .vrow > div { flex: 1 1 0; min-width: 0; display: flex; align-items: flex-end; gap: 3mm; }
    .vnote { font-size: 10.5px; color: #4b5563; line-height: 1.6; }
    .vnote b { color: #111827; }

    .vsig { display: flex; align-items: flex-end; justify-content: space-between; gap: 8mm; margin-top: 3mm; }
    .vsig .who { flex: 1 1 0; min-width: 0; text-align: center; font-size: 11.5px; font-weight: 700; color: #374151; }
    .vsig .who .vsn { font-size: 11px; font-weight: 600; color: #111827; margin-top: 2px; min-height: 16px; }
    .vsig .who .line { margin-top: 6mm; border-bottom: 1px dotted #6b7280; }
    .vsig .stamp { flex: 0 0 auto; width: 21mm; height: 21mm; border: 1px dashed #c4c9d1; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 9px; color: #b6bcc6; text-align: center; }

    .vft { margin-top: 3mm; padding-top: 2.5mm; border-top: 1px solid ${accent}; text-align: center; font-size: 11px; font-weight: 600; color: #374151; line-height: 1.6; }
    .vft span { display: inline-block; }
    .vft .sep { color: #9ca3af; margin: 0 5px; }
    .vft .extra { display: block; font-size: 9.5px; font-weight: 500; color: #6b7280; }
  `;
}

/**
 * A combined slip's «وذلك عن» line: what the money was for.
 *
 * One item per distinct treatment, in the payments' order, named and toothed exactly like the
 * single slip (service, then "(الأسنان: 26)" when teeth print). A payment that settles no treatment
 * gives its own words instead. No per-payment amounts: the slip's figure box carries the total.
 *
 * The line may wrap to three lines (a little smaller from the second line on). Measured in
 * characters, checked on A5 landscape and A4: one line holds about 70 at 14.5px, a line at 13px
 * about 95 (270 characters is kept as the three-line budget). Past three lines it names what fits and ends with «وأخرى». Only when nothing at all
 * can be named does it say "N payments" with their dates.
 */
const FOR_ONE_LINE = 70;
const FOR_THREE_LINES = 270;
function partsForLine(
  parts: NonNullable<NonNullable<DentalReceiptPdfPayload["payment"]>["parts"]>,
  en: boolean,
  showTeeth: boolean,
  kit: VoucherKit,
  /** One payment split over services: every service named with its share of the money. */
  withShares = false,
): { html: string; fontPx: number | null } {
  const { esc } = kit;
  const one = (key: VKey) => (en ? V[key].en : V[key].ar);
  const sep = en ? ", " : " ، ";

  const items: { key: string; html: string; chars: number }[] = [];
  for (const x of parts) {
    let key = "";
    let html = "";
    let chars = 0;
    if (x.service?.trim()) {
      const service = x.service.trim();
      const t = showTeeth && x.teeth?.trim() && !/^gen$/i.test(x.teeth.trim()) ? x.teeth.trim() : "";
      key = withShares ? `p|${x.ledgerId}` : `s|${service}|${t}`;
      html = `${esc(service)}${t ? ` <small>(${one("teeth")}: <span class="ltr">${esc(t)}</span>)</small>` : ""}`;
      chars = service.length + (t ? one("teeth").length + t.length + 5 : 0);
    } else if (withShares) {
      // The part of a split payment that settles no treatment.
      key = `p|${x.ledgerId}`;
      html = one("onAccount");
      chars = html.length;
    } else if ((x.description || "").trim()) {
      const own = (x.description || "").trim();
      key = `d|${own}`;
      html = esc(own);
      chars = own.length;
    }
    if (key && withShares) {
      const share = kit.money(x.amount);
      html += ` <b style="white-space:nowrap;">${share}</b>`;
      chars += share.replace(/<[^>]+>/g, "").length + 1;
    }
    if (key && !items.some((it) => it.key === key)) items.push({ key, html, chars });
  }

  if (items.length) {
    const total = items.reduce((n, it) => n + it.chars, 0) + sep.length * (items.length - 1);
    if (total <= FOR_ONE_LINE) return { html: items.map((it) => it.html).join(sep), fontPx: null };
    const others = en ? "and others" : "وأخرى";
    if (total <= FOR_THREE_LINES) return { html: items.map((it) => it.html).join(sep), fontPx: 13 };
    // Name what fits in three lines, then «وأخرى». The first item always prints, whatever its length.
    const kept: string[] = [];
    let used = others.length + sep.length;
    for (const it of items) {
      if (kept.length && used + it.chars + sep.length > FOR_THREE_LINES) break;
      kept.push(it.html);
      used += it.chars + sep.length;
    }
    return { html: `${kept.join(sep)}${sep}${others}`, fontPx: 13 };
  }

  // Nothing to name: say how many payments, and when.
  // Arabic counts 3-10 take the plural; 11 and up the singular (عدد ١٢ دفعة).
  const count = en
    ? `${parts.length} ${one("payments")}`
    : `${one("partsCount")} ${parts.length} ${parts.length > 10 ? "دفعة" : one("payments")}`;
  const day = (v: string) => `<span class="ltr">${esc(slipDate(v))}</span>`;
  const dates =
    parts.length <= 4
      ? parts.map((x) => day(x.date)).join(sep)
      : `${one("from")} ${day(parts[0].date)} ${one("to")} ${day(parts[parts.length - 1].date)}`;
  return { html: `${count} <small>(${dates})</small>`, fontPx: null };
}

export function buildVoucherSrcDoc(p: DentalReceiptPdfPayload, s: ReceiptSettings, kit: VoucherKit): string {
  const { esc, money } = kit;
  const pay = p.payment!;
  // Several payments on one slip (ticked together on the Finance tab). Absent: the single slip, unchanged.
  const parts = pay.parts && pay.parts.length > 1 ? pay.parts : null;
  // ONE payment split over services: one number in the box, each service with its share.
  const grouped = !!parts && pay.grouped === true;
  // A combined slip's number box: smaller and wider as the list of numbers grows, so a dozen
  // numbers take four short lines instead of pushing the slip onto a second page.
  const serialLen = p.receiptSerial.length;
  const serialWide = serialLen > 80;
  const serialPx = serialWide ? 9 : serialLen > 40 ? 10 : 12;
  // A combined slip's list (numbers, methods) wraps only between items, never inside "R-2026-0101".
  const unbroken = (text: string) =>
    text
      .split(" ")
      .reduce<string[]>((acc, w) => (w === "،" && acc.length ? [...acc.slice(0, -1), `${acc[acc.length - 1]} ${w}`] : [...acc, w]), [])
      .map((w) => `<span style="white-space:nowrap;font-family:inherit !important;">${esc(w)}</span>`)
      .join(" ");
  const charge = pay.charge;
  const show = s.show;
  const en = s.language === "en";
  const both = s.language === "both";
  const currency = p.currency || "EGP";

  const one = (key: VKey) => (en ? V[key].en : V[key].ar);
  // Both languages: the English sits small above the Arabic, the way the paper booklet prints it.
  const label = (key: VKey) => `<span class="vk">${both ? `<i>${V[key].en}</i>` : ""}${one(key)}</span>`;

  // --- header -------------------------------------------------------------------------------
  const doctor = show.leadDoctor ? (p.leadDoctorName || "").trim() : "";
  const clinicName = (p.clinicName || "").trim();
  const nameInHeader = !doctor || !kit.logoImg;
  const startSide = `<div class="vside">
      <div class="vname">${esc(doctor || clinicName)}</div>
      ${s.headerNote.trim() ? `<div class="vcred">${esc(s.headerNote.trim())}</div>` : ""}
    </div>`;
  const endSide = `<div class="vside end">${kit.logoImg || (doctor ? `<div class="vname">${esc(clinicName)}</div>` : "")}</div>`;
  const headerHtml = `<div class="vh">
      ${startSide}
      <div class="vmid">
        <div class="vtitle">${one("title")}</div>
        ${both ? `<div class="vtitle2">${V.title.en}</div>` : ""}
        ${parts && !grouped
          ? `<div class="vno" style="font-size:${serialPx}px;letter-spacing:0;white-space:normal;max-width:${serialWide ? 92 : 62}mm;margin-inline:auto;line-height:${serialWide ? 1.25 : 1.4};">${unbroken(p.receiptSerial)}</div>`
          : `<div class="vno">${esc(p.receiptSerial)}</div>`}
      </div>
      ${endSide}
    </div>`;

  // --- the lines ----------------------------------------------------------------------------
  const words = en ? amountInEnglishWords(pay.amount, currency) : amountInArabicWords(pay.amount, currency);
  const teeth = charge && show.teeth && charge.teeth?.trim() ? charge.teeth.trim() : "";
  const teethText = /^gen$/i.test(teeth) ? "" : teeth;
  const partsLine = parts ? partsForLine(parts, en, show.teeth, kit, grouped) : null;
  const forHtml = partsLine
    ? partsLine.html
    : charge
    ? `${esc(charge.description)}${teethText ? ` <small>(${one("teeth")}: <span class="ltr">${esc(teethText)}</span>)</small>` : ""}`
    : pay.ortho
      ? one("orthoFor")
      : one("onAccount");

  const rowCells: string[] = [
    `<div>${label("date")}<span class="vv"><span class="ltr">${esc(slipDate(pay.date || p.printedAtIso))}</span></span></div>`,
  ];
  if (show.patientFileNumber && p.patientFileNumber?.trim())
    rowCells.push(`<div>${label("file")}<span class="vv"><span class="ltr">${esc(p.patientFileNumber.trim())}</span></span></div>`);
  // The method in the slip's own language: a payment stored as "Cash" prints كاش on an Arabic slip.
  if (show.paymentMethod) {
    // A combined slip: each part's method in the slip's language, distinct ones joined with « + ».
    const methodHtml = parts
      ? parts
          .map((x) => paymentMethodLabel(x.method, !en) || one("cash"))
          .filter((m, i, all) => all.indexOf(m) === i)
          .map((m, i) => `<span style="white-space:nowrap;">${i ? "+ " : ""}${esc(m)}</span>`)
          .join(" ")
      : esc(paymentMethodLabel(pay.method, !en) || one("cash"));
    rowCells.push(`<div>${label("method")}<span class="vv">${methodHtml}</span></div>`);
  }

  const notes: string[] = [];
  if (charge && show.chargeProgress) {
    notes.push(`${one("cost")}: <b>${money(charge.cost)}</b>`);
    if (charge.paidBefore > 0.005) notes.push(`${one("paidBefore")}: <b>${money(charge.paidBefore)}</b>`);
    notes.push(`${one("remaining")}: <b>${charge.remainingAfter > 0.005 ? money(charge.remainingAfter) : one("settled")}</b>`);
  }
  if (pay.ortho) {
    // An ortho payment: where its case stands, in place of the account balance (which leaves ortho out).
    const o = pay.ortho;
    notes.push(`${one("orthoTotalPaid")}: <b>${money(o.totalPaid)}</b>`);
    notes.push(`${one("orthoRemaining")}: <b>${o.remaining > 0.005 ? money(o.remaining) : one("settled")}</b>`);
    if (o.nextDue) notes.push(`${one("orthoNextDue")}: <b><span class="ltr">${esc(slipDate(o.nextDue.date))}</span> · ${money(o.nextDue.amount)}</b>`);
    if (Number(o.lateAmount) > 0.005) notes.push(`${one("orthoLate")} (${Number(o.lateCount) || 0}): <b>${money(Number(o.lateAmount))}</b>`);
  } else if (show.accountBalance) {
    const due = p.balance > 0.005;
    const credit = p.balance < -0.005;
    notes.push(`${one(credit ? "credit" : parts && !grouped ? "balanceLast" : "balance")}: <b>${due ? money(p.balance) : credit ? money(-p.balance) : one("settled")}</b>`);
  }
  // A normal payment for a patient whose ortho case still has money to pay: one note for the case.
  const aside = !pay.ortho && show.orthoReminder ? pay.orthoAside : undefined;
  if (aside && aside.remaining > 0.005) {
    notes.push(`${one("orthoRemaining")}: <b>${money(aside.remaining)}</b>`);
    if (aside.nextDue) notes.push(`${one("orthoNextDue")}: <b><span class="ltr">${esc(slipDate(aside.nextDue.date))}</span> · ${money(aside.nextDue.amount)}</b>`);
    if (Number(aside.lateAmount) > 0.005) notes.push(`${one("orthoLate")} (${Number(aside.lateCount) || 0}): <b>${money(Number(aside.lateAmount))}</b>`);
  }

  const bodyHtml = `<div class="vbody">
      <div class="vl">${label("receivedFrom")}<span class="vv">${esc(p.patientName)}</span></div>
      <div class="vl">${label("amountOf")}<span class="vv">${esc(words)}</span><span class="vfig">${money(pay.amount)}</span></div>
      <div class="vl">${label("amountFor")}<span class="vv"${partsLine?.fontPx ? ` style="font-size:${partsLine.fontPx}px;line-height:1.5;"` : ""}>${forHtml}</span></div>
      <div class="vl vrow">${rowCells.join("")}</div>
      ${notes.length ? `<div class="vnote">${notes.join(" &nbsp;·&nbsp; ")}</div>` : ""}
    </div>`;

  // --- signatures ---------------------------------------------------------------------------
  const collectorName = show.collectedBy ? (pay.collectedBy || "").trim() : "";
  const sigHtml = `<div class="vsig">
      <div class="who">${one("collector")}<div class="vsn">${esc(collectorName)}</div><div class="line"></div></div>
      <div class="stamp">${one("stamp")}</div>
      <div class="who">${one("finance")}<div class="vsn"></div><div class="line"></div></div>
    </div>`;

  // --- foot ---------------------------------------------------------------------------------
  const foot: string[] = [];
  if (!nameInHeader && clinicName) foot.push(`<span><b>${esc(clinicName)}</b></span>`);
  if (p.branch?.name?.trim()) foot.push(`<span>${esc(p.branch.name.trim())}</span>`);
  const address = (p.branch?.address?.trim() || p.clinicAddress || "").trim();
  if (show.clinicAddress && address) foot.push(`<span>${esc(address)}</span>`);
  if (show.clinicPhone && p.clinicPhone?.trim()) foot.push(`<span>${one("tel")}: <span class="ltr">${esc(p.clinicPhone.trim())}</span></span>`);
  const extra: string[] = [];
  if (kit.taxReady) extra.push(`${one("rin")}: <span class="ltr">${esc(p.branch?.taxRegistration?.trim() || s.eta.rin)}</span>`);
  // Only the clinic's own words: the default footer says no signature is needed, and this slip has two.
  if (show.footer && s.footerText.trim()) extra.push(esc(s.footerText.trim()));
  const footHtml =
    foot.length || extra.length
      ? `<div class="vft">${foot.join(`<span class="sep">—</span>`)}${extra.length ? `<span class="extra">${extra.join(" · ")}</span>` : ""}</div>`
      : "";

  return `<!DOCTYPE html>
<html dir="${en ? "ltr" : "rtl"}" lang="${en ? "en" : "ar"}">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1"/>
  <title>${esc(one("title"))} - ${esc(p.patientName)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com"/>
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous"/>
  <link href="${kit.fontLink}" rel="stylesheet"/>
  <style>${voucherCss(s, kit.fontCss)}</style>
</head>
<body><div id="dental-receipt-container" class="r voucher">
  <div class="v">
    ${headerHtml}
    ${bodyHtml}
    ${sigHtml}
    ${footHtml}
  </div>
</div></body>
</html>`;
}
