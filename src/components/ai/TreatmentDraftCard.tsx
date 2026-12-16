"use client";

/**
 * "Log my work" — the card Sara fills from what a dentist said.
 *
 * Every box is editable and nothing is written until Save. Save sends each treatment to
 * /api/clinical/procedures exactly as the procedure editor sends a NEW treatment (createProcedure),
 * one request per treatment; the server prices it, bills it and pays the commission from the
 * clinic's own records. A dentist (chair mode) sees no prices and no dentist picker: the work is
 * theirs, as in their own editor.
 */

import { useEffect, useMemo, useState } from "react";
import { Plus, Stethoscope, Trash2 } from "lucide-react";
import { getDocs } from "firebase/firestore";
import { getClinicCollection } from "@/lib/db-utils";
import { MoneyApiError, createProcedure } from "@/lib/moneyApi";
import { askLinkToPlan } from "@/lib/planLinkAsk";
import { useBranchForMoney } from "@/lib/useBranchForMoney";
import { useChairMode } from "@/lib/useChairMode";
import { usePricingPolicy } from "@/lib/usePricingPolicy";
import { serviceMenuById } from "@/lib/serviceMenu";
import { serviceDisplayName, serviceMatchesName } from "@/lib/serviceName";
import { resolveListPrice } from "@/lib/discountMath";
import { isDentistStaff } from "@/lib/staffRoles";
import { GENERAL_DOCTOR_VALUE, generalDoctorLabel, isGeneralDoctorValue } from "@/lib/generalDentist";
import { EMPTY_DISCOUNT, discountPayload } from "@/components/shared/DiscountEditor";
import ServiceCombobox from "@/components/shared/ServiceCombobox";
import { teethForSave, type TreatmentDraft } from "@/lib/sara/treatmentDraft";

type ServiceRow = { id: string; name: string; nameAr?: string | null; price?: number; prices?: Record<string, number>; listId?: string | null };
type StaffRow = { id: string; name: string; role?: string; isDentist?: boolean };

type Row = {
  key: string;
  /** The treatment's name: a price-list name, or free text when it is not on the list. */
  name: string;
  tooth: string;
  note: string;
  ongoing: boolean;
  /** Only for a name that is not on the price list, outside chair mode: the price to charge. */
  price: string;
  /** Equally likely price-list names, offered as taps until one is chosen. */
  options: { name: string; label: string }[];
};

let rowSeq = 0;
const newKey = () => `r${Date.now()}-${rowSeq++}`;

export default function TreatmentDraftCard({
  draft,
  isAr,
  onDone,
  onCancel,
}: {
  draft: TreatmentDraft;
  isAr: boolean;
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
    draft.items.map((i) => ({
      key: newKey(),
      // A tie between list names starts empty, with the names offered: never a guessed treatment.
      name: i.serviceName || (i.options.length > 0 ? "" : i.said),
      tooth: i.tooth,
      note: i.note,
      ongoing: i.ongoing,
      price: "",
      options: i.options.map((o) => ({ name: o.name, label: o.label })),
    })),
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
    if (rows.some((r) => !r.name.trim())) return setProblem(t("اكتب أو اختار اسم العلاج في كل سطر.", "Write or pick the treatment on every line."));
    if (!chair && !doctor) return setProblem(t("اختار الدكتور.", "Choose the dentist."));
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setProblem(t("اختار التاريخ.", "Choose the date."));
    // The editor's own rule: a name that is not on the price list has no price to fall back on.
    const unpriced = rows.find((r) => !chair && !onList(r.name) && r.price.trim() === "");
    if (unpriced) return setProblem(t(`«${unpriced.name}» مش في قائمة الأسعار: اكتب سعره، أو اختاره من القائمة.`, `"${unpriced.name}" is not on the price list: type its price, or pick it from the list.`));
    if (rows.some((r) => r.price.trim() !== "" && !(Number(r.price) >= 0))) return setProblem(t("السعر لازم يكون رقم.", "The price must be a number."));

    // A new charge under "All branches" is told where it belongs first, as in the editor.
    const branchId = await requireBranchForMoney();
    if (branchId === null) return;

    setSaving(true);
    const savedIds: string[] = [];
    const savedNames: string[] = [];
    let left = [...rows];
    try {
      for (const r of rows) {
        const svc = onList(r.name);
        const { selectedTeeth, tooth } = teethForSave(r.tooth);
        const payload = {
          patientId: draft.patientId,
          appointmentId: null,
          // The list's own key name, so the server finds the row whichever name was shown.
          procedures: [svc ? svc.name : r.name.trim()],
          selectedTeeth,
          tooth,
          unitCost: !chair && !svc && r.price.trim() !== "" ? Number(r.price) : null,
          pricingMode: null,
          doctorId: chair ? staffId || null : isGeneralDoctorValue(doctor) ? null : doctor,
          status: r.ongoing ? ("Ongoing" as const) : ("Completed" as const),
          note: r.note.trim(),
          date,
          addToLedger: true,
          // No discount from here: the list only, as a dentist's own new treatment.
          ...discountPayload({ ...EMPTY_DISCOUNT, priceListId: draft.priceListId }),
          patientDefaultPriceListId: draft.patientListId || null,
          ...(branchId ? { branchId } : {}),
        };
        const result = await createProcedure(payload);
        savedIds.push(result.noteId);
        savedNames.push([svc ? serviceDisplayName(svc, isAr) : r.name.trim(), selectedTeeth.length > 0 ? `(${selectedTeeth.join(",")})` : tooth ? `(${tooth})` : ""].filter(Boolean).join(" "));
        // Saved lines leave the card, so pressing Save again never adds them twice.
        left = left.filter((x) => x.key !== r.key);
        setRows(left);
      }
      onDone(t(`✅ اتحفظ لـ ${draft.patientName}: ${savedNames.join("، ")}.`, `✅ Saved for ${draft.patientName}: ${savedNames.join(", ")}.`));
    } catch (err) {
      // The card stays with what was not saved yet; the lines already saved have left it.
      const why = err instanceof MoneyApiError ? err.message : t("ماتحفظش — جرّب تاني.", "Not saved — try again.");
      const done = savedNames.length > 0 ? t(` اللي اتحفظ: ${savedNames.join("، ")}.`, ` Saved already: ${savedNames.join(", ")}.`) : "";
      setProblem(`${why}${done}`);
    } finally {
      setSaving(false);
      // Waiting in the patient's plan? Ask once each, after the card is done, as the editor does.
      if (savedIds.length > 0) {
        void (async () => {
          for (const id of savedIds) await askLinkToPlan(draft.patientId, id);
        })();
      }
    }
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
              {!chair && r.name && !svc && (
                <label className="block">
                  <span className={labelClass}>{t("السعر", "Price")}</span>
                  <input type="number" min="0" step="0.01" value={r.price} onChange={(e) => patch(r.key, { price: e.target.value })} placeholder="0" className={inputClass} />
                </label>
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
          onClick={() => setRows((all) => [...all, { key: newKey(), name: "", tooth: "", note: "", ongoing: false, price: "", options: [] }])}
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
