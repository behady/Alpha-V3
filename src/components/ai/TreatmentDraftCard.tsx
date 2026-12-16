"use client";

/**
 * "Log my work" — the editable card behind the summary's تعديل button.
 *
 * Every box is editable and nothing is written until Save. Save goes through saveDraftLines (the
 * same path as the summary's سجّل): a new treatment exactly as the procedure editor sends one, a
 * treatment already In progress or Planned only has its state moved (never a second charge). The
 * server prices it, bills it and pays the commission from the clinic's own records. A dentist
 * (chair mode) has no dentist picker: the work is theirs, as in their own editor.
 */

import { useEffect, useMemo, useState } from "react";
import { Plus, Stethoscope, Trash2 } from "lucide-react";
import { getDocs } from "firebase/firestore";
import { getClinicCollection } from "@/lib/db-utils";
import { useBranchForMoney } from "@/lib/useBranchForMoney";
import { useChairMode } from "@/lib/useChairMode";
import { usePricingPolicy } from "@/lib/usePricingPolicy";
import { serviceMenuById } from "@/lib/serviceMenu";
import { serviceDisplayName, serviceMatchesName } from "@/lib/serviceName";
import { resolveListPrice } from "@/lib/discountMath";
import { isDentistStaff } from "@/lib/staffRoles";
import { GENERAL_DOCTOR_VALUE, generalDoctorLabel, isGeneralDoctorValue } from "@/lib/generalDentist";
import ServiceCombobox from "@/components/shared/ServiceCombobox";
import { draftRequestKey, teethForSave, type DraftAction, type TreatmentDraft } from "@/lib/sara/treatmentDraft";
import { saveDraftLines, type SaveLine } from "@/lib/sara/saveTreatmentDraft";
import type { PlanMatch } from "@/lib/planProgress";

type ServiceRow = { id: string; name: string; nameAr?: string | null; price?: number; prices?: Record<string, number>; listId?: string | null };
type StaffRow = { id: string; name: string; role?: string; isDentist?: boolean };

type Row = {
  key: string;
  /** The treatment's name: a price-list name, or free text when it is not on the list. */
  name: string;
  tooth: string;
  note: string;
  ongoing: boolean;
  /** This visit's price for one unit: "" = the list's. Prefilled when Sara was told a price. */
  price: string;
  /** Equally likely price-list names, offered as taps until one is chosen. */
  options: { name: string; label: string }[];
  /** From Sara's draft: a percentage off, with the clinic's reason for it. */
  discountPercent: number;
  discountReason: string;
  /** new, or the patient's open treatment this line finishes (then only its state changes). */
  action: DraftAction;
  noteId: string;
  nextStatus: "Completed" | "Ongoing" | "";
  /** The open note was never put on the account: finishing it adds its charge. */
  chargeNow: boolean;
  /** The draft line this row came from ("" for a row added here). */
  lineId: string;
  /** The plan job a new line stands in for, while its name and tooth are still as Sara read them. */
  planMatch: PlanMatch | null;
  planFor: string;
};

let rowSeq = 0;
const newKey = () => `r${Date.now()}-${rowSeq++}`;

export default function TreatmentDraftCard({
  draft,
  isAr,
  onDone,
  onLineSaved,
  onCancel,
}: {
  draft: TreatmentDraft;
  isAr: boolean;
  /** A line from Sara's draft saved: the widget drops it from its draft, as the summary does. */
  onLineSaved?: (lineId: string) => void;
  /** Everything saved: the line for the chat. The card closes. (A failure stays on the card.) */
  onDone: (message: string) => void;
  onCancel: () => void;
}) {
  const { chair, staffId } = useChairMode();
  const { priceLists, payers } = usePricingPolicy();
  const { requireBranchForMoney, picker: branchPicker } = useBranchForMoney();

  const [services, setServices] = useState<ServiceRow[]>([]);
  const [dentists, setDentists] = useState<StaffRow[]>([]);
  const [date, setDate] = useState(draft.date);
  const [doctor, setDoctor] = useState(draft.doctorId);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const [rows, setRows] = useState<Row[]>(() =>
    // A line that is already in progress needs nothing saved, so it is not a box to fill.
    draft.items.filter((i) => i.action !== "already").map((i) => {
      // A tie between list names starts empty, with the names offered: never a guessed treatment.
      const name = i.serviceName || (i.options.length > 0 ? "" : i.said);
      return {
        key: newKey(),
        name,
        tooth: i.tooth,
        note: i.note,
        ongoing: i.ongoing,
        price: i.free ? "0" : i.priceSaid ? String(i.price) : "",
        options: i.options.map((o) => ({ name: o.name, label: o.label })),
        discountPercent: i.discountPercent,
        discountReason: i.discountReason,
        action: i.action,
        noteId: i.existing?.noteId ?? "",
        nextStatus: i.existing?.nextStatus ?? "",
        chargeNow: i.existing?.needsCharge === true,
        lineId: i.lineId,
        planMatch: i.planMatch,
        planFor: `${name}|${i.tooth}`,
      };
    }),
  );

  useEffect(() => {
    let live = true;
    getDocs(getClinicCollection("services"))
      .then((snap) => {
        if (!live) return;
        setServices(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ServiceRow, "id">) })).sort((a, b) => String(a.name).localeCompare(String(b.name))));
      })
      .catch(() => { /* the box still takes typed names */ });
    getDocs(getClinicCollection("staff"))
      .then((snap) => {
        if (!live) return;
        setDentists(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StaffRow, "id">) })).filter((s) => isDentistStaff(s)));
      })
      .catch(() => { /* General stays available */ });
    return () => { live = false; };
  }, []);

  /** Treatment prices show to everyone who may log work, a dentist too (owner 2026-12-15). */
  const showMoney = draft.showPrices;

  // Only what the patient's list offers, the procedure editor's own menu rule. Without money the
  // rows carry no price, so the list shows none.
  const menu = useMemo(() => {
    const offered = serviceMenuById(priceLists, payers, draft.priceListId || null, services);
    return services
      .filter((s) => offered(String(s.id)))
      .map((s) => (showMoney ? s : { id: s.id, name: s.name, nameAr: s.nameAr ?? null }));
  }, [services, priceLists, payers, draft.priceListId, showMoney]);

  const onList = (name: string) => services.find((s) => serviceMatchesName(s, name));
  const patch = (key: string, p: Partial<Row>) => setRows((all) => all.map((r) => (r.key === key ? { ...r, ...p } : r)));

  const t = (ar: string, en: string) => (isAr ? ar : en);
  const inputClass = "w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[13px] text-ink-body focus:outline-none focus:ring-2 focus:ring-teal-500/30";
  const labelClass = "block text-[11px] font-bold text-ink-muted mb-0.5";

  const save = async () => {
    if (saving) return;
    setProblem("");
    if (rows.length === 0) return setProblem(t("مفيش علاج. زوّد سطر أو اضغط إلغاء.", "No treatment. Add a line or press Cancel."));
    const fresh = rows.filter((r) => r.action === "new");
    if (fresh.some((r) => !r.name.trim())) return setProblem(t("اكتب أو اختار اسم العلاج في كل سطر.", "Write or pick the treatment on every line."));
    if (!chair && !doctor && fresh.length > 0) return setProblem(t("اختار الدكتور.", "Choose the dentist."));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setProblem(t("اختار التاريخ.", "Choose the date."));
    // The editor's own rule: a name that is not on the price list has no price to fall back on.
    const unpriced = fresh.find((r) => !chair && !onList(r.name) && r.price.trim() === "");
    if (unpriced) return setProblem(t(`«${unpriced.name}» مش في قائمة الأسعار: اكتب سعره، أو اختاره من القائمة.`, `"${unpriced.name}" is not on the price list: type its price, or pick it from the list.`));
    if (fresh.some((r) => r.price.trim() !== "" && !(Number(r.price) >= 0))) return setProblem(t("السعر لازم يكون رقم.", "The price must be a number."));

    // A new charge under "All branches" is told where it belongs first, as in the editor.
    let branchId = "";
    if (fresh.length > 0) {
      const picked = await requireBranchForMoney();
      if (picked === null) return;
      branchId = picked;
    }

    setSaving(true);
    // The same key rule as Sara's draft (which time this treatment-and-tooth appears), so a line
    // saved from the summary and again from here is a repeat, never a second charge.
    const seen = new Map<string, number>();
    const lines: SaveLine[] = rows.map((r) => {
      const svc = onList(r.name);
      const { selectedTeeth, tooth } = teethForSave(r.tooth);
      const keyName = svc ? svc.name : r.name.trim();
      const tag = `${keyName}|${r.tooth}`;
      const nth = r.action === "new" ? (seen.get(tag) || 0) + 1 : 0;
      if (r.action === "new") seen.set(tag, nth);
      return {
        key: r.key,
        action: r.action,
        // The list's own key name, so the server finds the row whichever name was shown.
        name: svc ? svc.name : r.name.trim(),
        shown: [svc ? serviceDisplayName(svc, isAr) : r.name.trim(), selectedTeeth.length > 0 ? `(${selectedTeeth.join(",")})` : tooth ? `(${tooth})` : ""].filter(Boolean).join(" "),
        tooth: r.tooth,
        note: r.note,
        ongoing: r.ongoing,
        unitCost: r.price.trim() !== "" ? Number(r.price) : null,
        discountPercent: r.discountPercent,
        discountReason: r.discountReason,
        noteId: r.noteId,
        nextStatus: r.action === "planned" ? (r.ongoing ? "Ongoing" : "Completed") : r.nextStatus,
        chargeNow: r.chargeNow,
        requestKey: r.action === "new" ? draftRequestKey(draft.draftId, keyName, r.tooth, nth) : "",
        // Changed since Sara matched it to the plan: the usual question instead of a straight link.
        planMatch: `${r.name}|${r.tooth}` === r.planFor ? r.planMatch : null,
      };
    });
    const doctorId = chair ? staffId || null : isGeneralDoctorValue(doctor) ? null : doctor || null;
    // Saved lines leave the card, so pressing Save again never adds them twice.
    const result = await saveDraftLines({
      patientId: draft.patientId,
      date,
      doctorId,
      priceListId: draft.priceListId,
      patientListId: draft.patientListId,
      branchId,
      isAr,
      lines,
      onLineSaved: (key) => {
        const lineId = rows.find((x) => x.key === key)?.lineId;
        setRows((all) => all.filter((x) => x.key !== key));
        if (lineId) onLineSaved?.(lineId);
      },
    });
    setSaving(false);
    if (result.error) {
      // The card stays with what was not saved yet; the lines already saved have left it.
      const done = result.saved.length > 0 ? t(` اللي اتحفظ: ${result.saved.join("، ")}.`, ` Saved already: ${result.saved.join(", ")}.`) : "";
      return setProblem(`${result.error}${done}`);
    }
    onDone(t(`✅ اتحفظ لـ ${draft.patientName}: ${result.saved.join("، ")}.`, `✅ Saved for ${draft.patientName}: ${result.saved.join(", ")}.`));
  };

  return (
    <div className="w-full max-w-[96%] bg-surface border border-teal-200 rounded-2xl rounded-tl-sm shadow-sm">
      <div className="px-4 py-2.5 border-b bg-teal-50 border-teal-100 flex items-center gap-2 rounded-t-2xl">
        <Stethoscope size={13} className="text-teal-700 shrink-0" />
        <p className="text-[12px] font-black text-teal-800">{t("تسجيل الشغل — راجعه ودوس حفظ", "Log the work — check it, then Save")}</p>
      </div>
      <div className="px-4 py-3 space-y-3">
        <div>
          <span className={labelClass}>{t("المريض", "Patient")}</span>
          <p className="text-[14px] font-black text-ink-body">{draft.patientName}</p>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <label>
            <span className={labelClass}>{t("التاريخ", "Date")}</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
          </label>
          {!chair && (
            <label>
              <span className={labelClass}>{t("الدكتور", "Dentist")}</span>
              <select value={doctor} onChange={(e) => setDoctor(e.target.value)} className={inputClass}>
                <option value="" disabled>{t("اختار…", "Choose…")}</option>
                {dentists.map((d) => (
                  <option key={d.id} value={d.id}>{d.name}</option>
                ))}
                {/* A draft can name a dentist before the staff list arrives. */}
                {draft.doctorId && !dentists.some((d) => d.id === draft.doctorId) && <option value={draft.doctorId}>{draft.doctorName || draft.doctorId}</option>}
                <option value={GENERAL_DOCTOR_VALUE}>{generalDoctorLabel(isAr ? "ar" : "en")}</option>
              </select>
            </label>
          )}
        </div>

        {rows.map((r, n) => {
          const svc = onList(r.name);
          const listPrice = svc ? resolveListPrice(svc, draft.priceListId || null) : null;
          if (r.action !== "new") {
            // Work already on the file: only its state moves, so there is nothing to type here.
            const state = r.action === "planned" && r.ongoing ? t("«شغال»", "In progress") : t("«اتعمل»", "Done");
            return (
              <div key={r.key} className="rounded-xl border border-line bg-surface-subtle p-2.5 flex items-start justify-between gap-2">
                <div>
                  <p className="text-[13px] font-black text-ink-body">{[svc ? serviceDisplayName(svc, isAr) : r.name, r.tooth].filter(Boolean).join(" ")}</p>
                  <p className="text-[11px] text-ink-muted">
                    {r.action === "planned"
                      ? t(`في خطة العلاج: هيتعلّم ${state} مش هيتضاف جديد`, `In the treatment plan: marked ${state}, not added again`)
                      : r.chargeNow
                        ? t("كان شغال: هيتعلّم «اتعمل» ويتضاف على الحساب", "In progress: marked Done, and its charge goes on the account")
                        : t("كان شغال: هيتعلّم «اتعمل»، من غير حساب تاني", "In progress: marked Done, no second charge")}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}
                  disabled={saving}
                  title={t("شيل السطر ده", "Remove this line")}
                  className="p-1 text-slate-400 hover:text-rose-600 disabled:opacity-40"
                >
                  <Trash2 size={13} />
                </button>
              </div>
            );
          }
          return (
            <div key={r.key} className="rounded-xl border border-line bg-surface-subtle p-2.5 space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-black text-ink-muted">{t(`علاج ${n + 1}`, `Treatment ${n + 1}`)}</p>
                <button
                  type="button"
                  onClick={() => setRows((all) => all.filter((x) => x.key !== r.key))}
                  disabled={saving}
                  title={t("شيل السطر ده", "Remove this line")}
                  className="p-1 text-slate-400 hover:text-rose-600 disabled:opacity-40"
                >
                  <Trash2 size={13} />
                </button>
              </div>
              <div>
                <span className={labelClass}>{t("العلاج", "Treatment")}</span>
                <ServiceCombobox
                  services={menu}
                  value={r.name}
                  onChange={(val, picked) => patch(r.key, { name: picked ? String(picked.name) : val, options: [] })}
                  valueKey="name"
                  allowFreeText
                  priceListId={showMoney ? draft.priceListId || null : null}
                  placeholder={t("اكتب اسم العلاج…", "Type the treatment…")}
                  language={isAr ? "ar" : "en"}
                />
                {r.options.length > 0 && !r.name && (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <span className="text-[11px] text-amber-700 font-bold">{t("تقصد أنهي؟", "Which one?")}</span>
                    {r.options.map((o) => (
                      <button
                        key={o.name}
                        type="button"
                        onClick={() => patch(r.key, { name: o.name, options: [] })}
                        className="rounded-lg border border-line bg-surface px-2 py-0.5 text-[12px] font-bold text-ink-body hover:bg-teal-50"
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                )}
                {r.name && !svc && (
                  <p className="mt-1 text-[11px] text-amber-700">{t("مش في قائمة الأسعار — هيتسجل زي ما هو مكتوب.", "Not on the price list — saved as written.")}</p>
                )}
                {showMoney && listPrice !== null && (
                  <p className="mt-1 text-[11px] text-ink-muted">{t(`سعر القائمة: ${listPrice}`, `List price: ${listPrice}`)}</p>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label>
                  <span className={labelClass}>{t("رقم السنة", "Tooth")}</span>
                  <input value={r.tooth} onChange={(e) => patch(r.key, { tooth: e.target.value })} placeholder={t("مثلاً 16", "e.g. 16")} className={inputClass} />
                </label>
                <label>
                  <span className={labelClass}>{t("الحالة", "State")}</span>
                  <select value={r.ongoing ? "ongoing" : "done"} onChange={(e) => patch(r.key, { ongoing: e.target.value === "ongoing" })} className={inputClass}>
                    <option value="done">{t("خلص", "Done")}</option>
                    <option value="ongoing">{t("لسه شغال", "In progress")}</option>
                  </select>
                </label>
              </div>
              {/* Without money on their screens: only a name off the list needs a price, as before. */}
              {r.name && (showMoney ? !chair || !svc || r.price !== "" : !chair && !svc) && (
                <label className="block">
                  <span className={labelClass}>{t("سعر الزيارة دي", "Price this visit")}</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={r.price}
                    onChange={(e) => patch(r.key, { price: e.target.value })}
                    placeholder={listPrice !== null ? String(listPrice) : "0"}
                    className={inputClass}
                  />
                </label>
              )}
              {r.discountPercent > 0 && (
                <div className="flex items-center gap-2 text-[12px] text-ink-body">
                  <span className="font-bold">{t(`خصم ${r.discountPercent}%`, `${r.discountPercent}% off`)}</span>
                  <button
                    type="button"
                    onClick={() => patch(r.key, { discountPercent: 0, discountReason: "" })}
                    disabled={saving}
                    className="text-[11px] font-bold text-rose-600 hover:text-rose-700 disabled:opacity-40"
                  >
                    {t("شيل الخصم", "Remove discount")}
                  </button>
                </div>
              )}
              <label className="block">
                <span className={labelClass}>{t("ملاحظة", "Note")}</span>
                <textarea value={r.note} onChange={(e) => patch(r.key, { note: e.target.value })} rows={2} className={`${inputClass} resize-none`} />
              </label>
            </div>
          );
        })}

        <button
          type="button"
          onClick={() =>
            setRows((all) => [
              ...all,
              { key: newKey(), name: "", tooth: "", note: "", ongoing: false, price: "", options: [], discountPercent: 0, discountReason: "", action: "new", noteId: "", nextStatus: "", chargeNow: false, lineId: "", planMatch: null, planFor: "" },
            ])
          }
          disabled={saving}
          className="flex items-center gap-1 text-[12px] font-bold text-teal-700 hover:text-teal-800 disabled:opacity-40"
        >
          <Plus size={13} /> {t("زوّد علاج", "Add a treatment")}
        </button>

        {problem && <p className="text-[12px] font-bold text-rose-600">{problem}</p>}

        <div className="flex gap-2 pt-1">
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="flex-1 bg-ink-slab disabled:opacity-50 text-white px-3 py-2 rounded-xl font-black text-[13px] transition-all active:scale-[0.98]"
          >
            {saving ? t("بيتحفظ…", "Saving…") : t("حفظ", "Save")}
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={saving}
            className="flex-1 bg-surface hover:bg-surface-subtle disabled:opacity-50 text-slate-700 border border-line px-3 py-2 rounded-xl font-black text-[13px] transition-all active:scale-[0.98]"
          >
            {t("إلغاء", "Cancel")}
          </button>
        </div>
      </div>
      {branchPicker}
    </div>
  );
}
