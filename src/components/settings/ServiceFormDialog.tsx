"use client";

/**
 * Add or edit one of the clinic's treatments: its name, clinic price, category, icon, duration,
 * billing rule and lab fee.
 *
 * Opened from the price sheet ("Add treatment" and the pencil on a row). Every picker in the system
 * — clinical notes, booking, the phone — groups and illustrates services by the category and icon
 * saved here. Both are suggested from the name as it is typed ("Zircon Crown" finds the zircon icon
 * by itself) and stay overridable.
 */

import { useState } from "react";
import { addDoc, updateDoc } from "firebase/firestore";
import { Clock, Save, X } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import { useSettingsText } from "@/lib/useSettingsText";
import { DEFAULT_PRICING_MODE, isPricingMode, type PricingMode } from "@/components/clinical-notes/utils";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { STANDARD_LIST_ID, type PriceList } from "@/lib/priceLists";
import { DENTAL_CATEGORIES, DENTAL_ICONS, DentalIcon, categoryOf, iconForService, suggestCategory, suggestIcon } from "@/lib/dentalIcons";
import { parseVisits, parseWaitDays, visitFieldsForSave } from "@/lib/serviceVisits";

export interface ServiceRow {
  id: string;
  name: string;
  nameAr?: string;
  price: number;
  category?: string;
  icon?: string;
  requiresLab?: boolean;
  /** W9: saving this treatment Completed marks the patient's lab case on that tooth Fitted. */
  fitsLab?: boolean;
  estimatedLabFee?: number;
  durationMinutes?: number | null;
  /**
   * Plan builder defaults (part 7). Absent = never filled in = 1 visit, no wait. Written only
   * when somebody fills the box, so an old treatment saves without them (lib/serviceVisits.ts).
   */
  visits?: number | null;
  waitDays?: number | null;
  /** Whether the price multiplies by the teeth treated. Absent = never set, treated as per tooth. */
  pricingMode?: PricingMode;
  /** Per-list overrides, keyed by list id. Absent entry = charge `price`. */
  prices?: Record<string, number>;
  /**
   * The one list this treatment is offered on. Absent = shared, on every list. Set only by that
   * list's own tab ("Add treatment" there); this form never changes it, so editing a treatment
   * cannot silently move it between lists.
   */
  listId?: string;
}

type FormState = {
  name: string;
  nameAr: string;
  price: string;
  category: string;
  icon: string;
  requiresLab: boolean;
  fitsLab: boolean;
  estimatedLabFee: string;
  durationMinutes: string;
  visits: string;
  waitDays: string;
  pricingMode: PricingMode;
};

function formFor(s: ServiceRow | null): FormState {
  if (!s) {
    return { name: "", nameAr: "", price: "", category: "other", icon: "tooth", requiresLab: false, fitsLab: false, estimatedLabFee: "", durationMinutes: "", visits: "", waitDays: "", pricingMode: DEFAULT_PRICING_MODE };
  }
  return {
    name: s.name,
    nameAr: String(s.nameAr || ""),
    price: String(s.price ?? ""),
    category: s.category || suggestCategory(s.name),
    icon: iconForService(s),
    requiresLab: s.requiresLab || false,
    fitsLab: s.fitsLab === true,
    estimatedLabFee: s.estimatedLabFee ? s.estimatedLabFee.toString() : "",
    durationMinutes: s.durationMinutes ? s.durationMinutes.toString() : "",
    visits: String(parseVisits(s.visits) ?? ""),
    waitDays: String(parseWaitDays(s.waitDays) ?? ""),
    pricingMode: isPricingMode(s.pricingMode) ? s.pricingMode : DEFAULT_PRICING_MODE,
  };
}

export default function ServiceFormDialog({
  service,
  priceLists,
  currency,
  onClose,
}: {
  /** null = a new treatment. */
  service: ServiceRow | null;
  priceLists: PriceList[];
  currency: string;
  onClose: () => void;
}) {
  const { language, isRTL } = useLanguage();
  const { showToast } = useUI();
  const ar = language === "ar";

  const [form, setForm] = useState<FormState>(() => formFor(service));
  /**
   * Per-list prices, keyed by list id. Blank means "charge the standard price" rather than zero —
   * a clinic only fills these in for the treatments it actually charges differently, so an empty
   * field has to mean "same as standard" or every new list would price everything at nothing.
   */
  const [listPrices, setListPrices] = useState<Record<string, string>>(() => {
    const stored = service?.prices || {};
    return Object.fromEntries(
      priceLists
        .filter((l) => l.id !== STANDARD_LIST_ID)
        .map((l) => [l.id, typeof stored[l.id] === "number" ? String(stored[l.id]) : ""])
    );
  });
  // Once someone picks a category or icon by hand, typing in the name stops overriding it.
  const [categoryTouched, setCategoryTouched] = useState(!!service);
  const [iconTouched, setIconTouched] = useState(!!service);
  const [saving, setSaving] = useState(false);

  const txt = {
    ...useSettingsText("pricing"),
    billingModes: {
      per_tooth: ar ? "لكل سن" : "Per tooth",
      flat: ar ? "سعر ثابت" : "Flat fee",
      per_arch: ar ? "لكل فك" : "Per arch",
    } as Record<PricingMode, string>,
    billingHint: {
      per_tooth: ar
        ? "السعر يتضرب في عدد الأسنان المختارة. مناسب للحشو والتيجان والخلع."
        : "The price is multiplied by the number of teeth selected. Right for fillings, crowns, extractions.",
      flat: ar
        ? "سعر واحد مهما كان عدد الأسنان. مناسب للكشف والتنظيف والتبييض والفلورايد."
        : "One price no matter how many teeth. Right for consultation, cleaning, bleaching, fluoride.",
      per_arch: ar
        ? "السعر يتضرب في عدد الفكوك المختارة (واحد أو اتنين)."
        : "The price is multiplied by how many arches are selected (one or two).",
    } as Record<PricingMode, string>,
  };

  const handleNameChange = (name: string) => {
    setForm((f) => ({
      ...f,
      name,
      category: categoryTouched ? f.category : suggestCategory(name),
      icon: iconTouched ? f.icon : suggestIcon(name) || categoryOf(categoryTouched ? f.category : suggestCategory(name)).icon,
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name || !form.price || saving) return;

    const payload = {
      name: form.name,
      price: Number(form.price),
      category: form.category,
      icon: form.icon,
      requiresLab: form.requiresLab,
      // Only once somebody ticks it: an old treatment saves without the field, as before.
      ...(form.fitsLab || service?.fitsLab !== undefined ? { fitsLab: form.fitsLab } : {}),
      estimatedLabFee: Number(form.estimatedLabFee) || 0,
      // The Arabic name beside the English one; blank means "show the English".
      nameAr: form.nameAr.trim(),
      // Optional. Left null rather than defaulted, so slot suggestions can tell "this takes 60
      // minutes" from "nobody said how long this takes" instead of assuming one standard slot.
      durationMinutes: Number(form.durationMinutes) > 0 ? Number(form.durationMinutes) : null,
      // Visits and wait for the plan builder: only a filled box is written (or a cleared one that
      // was set before), so saving an old treatment adds no keys to it.
      ...visitFieldsForSave({ visits: form.visits, waitDays: form.waitDays }, service),
      // Written explicitly on every save, so "never set" and "deliberately per tooth" stay
      // distinguishable — that difference is what the sheet's billing column warns about.
      pricingMode: form.pricingMode,
      // Only lists with a number typed against them are stored. An absent entry falls back to
      // `price`, which is what makes the standard list the one that needs no configuration.
      prices: Object.fromEntries(
        Object.entries(listPrices)
          .filter(([, v]) => v !== "" && Number.isFinite(Number(v)))
          .map(([listId, v]) => [listId, Number(v)])
      ),
    };

    setSaving(true);
    try {
      if (service) {
        await updateDoc(getClinicDoc("services", service.id), payload);
        showToast(ar ? "تم تحديث العلاج" : "Treatment updated", "success");
      } else {
        await addDoc(getClinicCollection("services"), { ...payload, createdAt: new Date().toISOString() });
        showToast(ar ? "تمت إضافة العلاج" : "Treatment added", "success");
      }
      onClose();
    } catch {
      showToast(ar ? "فشل حفظ العلاج" : "Failed to save treatment", "error");
      setSaving(false);
    }
  };

  const otherLists = priceLists.filter((l) => l.active && l.id !== STANDARD_LIST_ID);

  return (
    <div className="fixed inset-0 bg-ink/40 backdrop-blur-sm z-[110] flex items-center justify-center p-4" dir={isRTL ? "rtl" : "ltr"}>
      <div className="bg-surface rounded-[2rem] w-full max-w-lg shadow-2xl animate-in zoom-in-95 border border-line flex flex-col max-h-[92vh] max-lg:max-h-[92dvh] overflow-hidden">
        <div className="flex justify-between items-center px-7 pt-6 pb-4 border-b border-line">
          <h2 className="text-lg font-black text-ink tracking-tight">{service ? txt.editTreatment : txt.newTreatment}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={ar ? "إغلاق" : "Close"}
            className="text-ink-muted bg-surface-subtle hover:bg-danger-tint hover:text-danger p-2 rounded-full transition-colors"
          >
            <X size={18} />
          </button>
        </div>

        <form onSubmit={handleSave} className="px-7 py-5 space-y-5 overflow-y-auto custom-scrollbar">
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-3 sm:col-span-2 space-y-1.5">
              <label className="text-[11px] font-bold text-ink-muted uppercase tracking-wider">{txt.name}</label>
              <input
                autoFocus
                required
                value={form.name}
                onChange={(e) => handleNameChange(e.target.value)}
                placeholder={ar ? "مثال: تاج زيركون" : "e.g. Zircon Crown"}
                data-tour="price-service-name"
                className="w-full py-3 px-4 bg-surface-subtle rounded-xl border border-line font-semibold text-ink text-sm outline-none focus:bg-surface focus:border-accent transition-all"
              />
            </div>
            <div className="col-span-3 space-y-1.5">
              <label className="text-[11px] font-bold text-ink-muted uppercase tracking-wider">{ar ? "الاسم بالعربي" : "Arabic name"}</label>
              <input
                value={form.nameAr}
                onChange={(e) => setForm({ ...form, nameAr: e.target.value })}
                // Always an Arabic example: the box is right-to-left Arabic text, and an English
                // sentence in it read backwards. The label says what it is for.
                placeholder="مثال: تاج زيركون"
                dir="rtl"
                className="w-full py-3 px-4 bg-surface-subtle rounded-xl border border-line font-semibold text-ink text-sm outline-none focus:bg-surface focus:border-accent transition-all"
              />
            </div>
            <div className="col-span-3 sm:col-span-1 space-y-1.5">
              <label className="text-[11px] font-bold text-ink-muted uppercase tracking-wider">
                {txt.price} ({currency})
              </label>
              <input
                required
                data-tour="price-service-price"
                type="number"
                value={form.price}
                onChange={(e) => setForm({ ...form, price: e.target.value })}
                placeholder="0"
                className="w-full py-3 px-4 bg-surface-subtle rounded-xl border border-line font-semibold text-ink text-sm outline-none focus:bg-surface focus:border-accent transition-all"
              />
            </div>
          </div>

          {/* Per-list prices. Blank means "charge the standard price", not zero — a clinic only
              fills these in for the treatments it genuinely charges differently. */}
          {otherLists.length > 0 && (
            <div className="space-y-2 rounded-xl border border-line bg-surface-subtle p-3">
              <p className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">{ar ? "أسعار القوائم الأخرى" : "Other price lists"}</p>
              <p className="text-[11px] font-medium text-ink-muted">{ar ? "سيبها فاضية لو نفس السعر الأساسي." : "Leave blank to charge the standard price."}</p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {otherLists.map((list) => (
                  <label key={list.id} className="space-y-1">
                    <span className="text-[11px] font-bold text-ink-muted">{ar && list.nameAr ? list.nameAr : list.name}</span>
                    <input
                      type="number"
                      min={0}
                      value={listPrices[list.id] ?? ""}
                      onChange={(e) => setListPrices({ ...listPrices, [list.id]: e.target.value })}
                      placeholder={form.price || "0"}
                      className="w-full rounded-xl border border-line bg-surface px-3 py-2.5 text-sm font-semibold tabular-nums text-ink outline-none transition-all focus:border-accent"
                    />
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* Category */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-ink-muted uppercase tracking-wider">{txt.category}</label>
            <div className="flex flex-wrap gap-1.5">
              {DENTAL_CATEGORIES.map((c) => (
                <button
                  type="button"
                  key={c.key}
                  onClick={() => {
                    setCategoryTouched(true);
                    setForm((f) => ({ ...f, category: c.key, icon: iconTouched ? f.icon : c.icon }));
                  }}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-bold transition-all ${
                    form.category === c.key ? "bg-accent text-ink-on-accent shadow-sm" : "border border-line bg-surface-subtle text-ink-body hover:bg-surface-muted"
                  }`}
                >
                  <DentalIcon id={c.icon} size={14} mono={form.category === c.key} />
                  {ar ? c.ar : c.en}
                </button>
              ))}
            </div>
          </div>

          {/* Icon picker */}
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-ink-muted uppercase tracking-wider">
              {txt.icon}
              {!iconTouched && form.name && suggestIcon(form.name) === form.icon && (
                <span className={`text-accent lowercase font-bold ${ar ? "mr-2" : "ml-2"}`}>· {txt.suggested}</span>
              )}
            </label>
            <div className="grid grid-cols-8 sm:grid-cols-10 gap-1.5 p-3 bg-surface-subtle rounded-2xl border border-line max-h-44 overflow-y-auto custom-scrollbar">
              {DENTAL_ICONS.map((icon) => (
                <button
                  type="button"
                  key={icon.id}
                  title={ar ? icon.ar : icon.en}
                  onClick={() => {
                    setIconTouched(true);
                    setForm((f) => ({ ...f, icon: icon.id }));
                  }}
                  className={`aspect-square rounded-xl flex items-center justify-center transition-all ${
                    form.icon === icon.id
                      ? "bg-accent text-ink-on-accent shadow-md scale-105"
                      : "bg-surface text-ink-muted border border-line hover:border-accent-soft hover:text-accent"
                  }`}
                >
                  <DentalIcon id={icon.id} size={22} mono={form.icon === icon.id} />
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold text-ink-muted uppercase tracking-wider">{txt.duration}</label>
            <div className="relative">
              <Clock size={16} className={`absolute top-1/2 -translate-y-1/2 text-ink-muted ${isRTL ? "right-4" : "left-4"}`} />
              <input
                type="number"
                min={5}
                step={5}
                value={form.durationMinutes}
                onChange={(e) => setForm({ ...form, durationMinutes: e.target.value })}
                placeholder="45"
                className={`w-full py-3 bg-surface-subtle rounded-xl border border-line font-semibold text-ink text-sm outline-none focus:bg-surface focus:border-accent transition-all ${isRTL ? "pr-10 pl-4" : "pl-10 pr-4"}`}
              />
            </div>
            <p className="text-[11px] font-medium text-ink-muted">{txt.durationHint}</p>
          </div>

          {/* How the plan builder spreads this treatment over visits. Blank = 1 visit, no wait. */}
          <div className="space-y-1.5">
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1.5">
                <span className="block text-[11px] font-bold text-ink-muted uppercase tracking-wider">{ar ? "عدد الزيارات" : "Visits"}</span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  inputMode="numeric"
                  value={form.visits}
                  onChange={(e) => setForm({ ...form, visits: e.target.value })}
                  placeholder="1"
                  className="w-full py-3 px-4 bg-surface-subtle rounded-xl border border-line font-semibold text-ink text-sm tabular-nums outline-none focus:bg-surface focus:border-accent transition-all"
                />
              </label>
              <label className="space-y-1.5">
                <span className="block text-[11px] font-bold text-ink-muted uppercase tracking-wider">{ar ? "استنى بعدها (أيام)" : "Wait after (days)"}</span>
                <input
                  type="number"
                  min={0}
                  step={1}
                  inputMode="numeric"
                  value={form.waitDays}
                  onChange={(e) => setForm({ ...form, waitDays: e.target.value })}
                  placeholder="0"
                  className="w-full py-3 px-4 bg-surface-subtle rounded-xl border border-line font-semibold text-ink text-sm tabular-nums outline-none focus:bg-surface focus:border-accent transition-all"
                />
              </label>
            </div>
            <p className="text-[11px] font-medium text-ink-muted">{ar ? "فاضي = زيارة واحدة من غير انتظار." : "Blank = 1 visit, no wait."}</p>
          </div>

          {/*
            The rule that stops a full-arch selection turning a 200 EGP check-up into 6,400.
            Sits next to the price because it is part of what the price means.
          */}
          <div className="space-y-1.5 pt-3 border-t border-line">
            <label className="text-[11px] font-bold text-ink-muted uppercase tracking-wider">{txt.billing}</label>
            <div className="grid grid-cols-3 gap-2">
              {(["per_tooth", "flat", "per_arch"] as PricingMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setForm({ ...form, pricingMode: mode })}
                  className={`px-3 py-2.5 rounded-xl border text-xs font-bold transition-all ${
                    form.pricingMode === mode ? "border-accent bg-accent-tint text-accent shadow-sm" : "border-line bg-surface-subtle text-ink-muted hover:border-line-strong"
                  }`}
                >
                  {txt.billingModes[mode]}
                </button>
              ))}
            </div>
            <p className="text-[11px] font-medium text-ink-muted">{txt.billingHint[form.pricingMode]}</p>
          </div>

          <div className="flex items-center gap-3 pt-3 border-t border-line">
            <input
              id="service-requires-lab"
              type="checkbox"
              checked={form.requiresLab}
              onChange={(e) => setForm({ ...form, requiresLab: e.target.checked })}
              className="w-5 h-5 rounded text-accent focus:ring-accent cursor-pointer"
            />
            <label htmlFor="service-requires-lab" className="text-sm font-bold text-ink-body">{txt.lab}</label>
          </div>

          <div className="flex items-start gap-3">
            <input
              id="service-fits-lab"
              type="checkbox"
              checked={form.fitsLab}
              onChange={(e) => setForm({ ...form, fitsLab: e.target.checked })}
              className="mt-0.5 w-5 h-5 rounded text-accent focus:ring-accent cursor-pointer"
            />
            <label htmlFor="service-fits-lab" className="text-sm font-bold text-ink-body">
              {ar ? "تركيب شغل معمل (تثبيت / لصق)" : "Fits a lab case (cementation / fit)"}
              <span className="block text-[11px] font-medium text-ink-muted mt-0.5">
                {ar
                  ? "لما يتسجل العلاج ده «تم»، حالة المعمل اللي رجعت على نفس السن بتتعلّم «تم التركيب» لوحدها."
                  : "When this treatment is saved Completed, the patient's lab case that is back for that tooth is marked Fitted by itself."}
              </span>
            </label>
          </div>

          {form.requiresLab && (
            <div className="space-y-1.5 animate-in slide-in-from-top-2">
              <label className="text-[11px] font-bold text-ink-muted uppercase tracking-wider">
                {txt.labFee} ({currency})
              </label>
              <input
                required
                type="number"
                value={form.estimatedLabFee}
                onChange={(e) => setForm({ ...form, estimatedLabFee: e.target.value })}
                placeholder="500"
                className="w-full py-3 px-4 rounded-xl border border-warn/30 bg-warn-tint text-sm font-semibold text-ink outline-none focus:border-warn transition-all"
              />
            </div>
          )}

          {/* Below lg the Save stays pinned to the bottom of the scrolling form (clear of the
              phone's home bar), so it is never a long scroll past the icon grid away. */}
          <div className="max-lg:sticky max-lg:bottom-0 max-lg:-mx-7 max-lg:-mb-5 max-lg:border-t max-lg:border-line max-lg:bg-surface max-lg:px-7 max-lg:pt-3 max-lg:pb-[max(1.25rem,env(safe-area-inset-bottom))]">
            <button
              type="submit"
              data-tour="price-service-save"
              disabled={saving}
              className="w-full bg-accent text-ink-on-accent py-3.5 rounded-xl font-bold text-sm shadow-md active:scale-95 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <Save size={16} /> {service ? txt.update : txt.save}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
