"use client";

/**
 * Picking a price list and taking money off a line, in one place.
 *
 * Every screen that prices a treatment gets this same control, so the discount a dentist gives at
 * the chair and the one a receptionist gives at the desk are the same kind of object. Before, each
 * screen did its own arithmetic and wrote the result into the description as a sentence.
 *
 * Three things it deliberately shows rather than hides:
 *
 *   - the before / minus / after line, because a discount that only appears as a smaller number is
 *     indistinguishable from a mistyped price;
 *   - the list's blanket percentage as a filled-in, editable line discount, not as a quietly
 *     cheaper price — that is what makes it reportable;
 *   - the ceiling, when the person is not an Admin, before they type something that gets refused.
 *
 * The server recomputes all of this and enforces the ceiling and the reason. What happens here is
 * a preview and a courtesy.
 */

import { useEffect, useMemo } from "react";
import { Tag, Percent, Info } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { applyDiscount, effectiveDiscountPercent, type DiscountMode } from "@/lib/discountMath";
import { discountReasonLabel, listsForBranch, priceListLabel, priceListLockHint, resolveActiveListId, type PriceList } from "@/lib/priceLists";
import { PRIVATE_PAYER_ID, findPayer, payerForPriceList, type Payer } from "@/lib/payers";
import { asksWhoPays, listToSettleOn } from "@/lib/treatmentFormRules";

export type DiscountState = {
  /** Who pays: a payer id. "" until the editor resolves it to Private. */
  payerId: string;
  priceListId: string;
  mode: DiscountMode;
  /** The percentage or the fixed amount, as typed. Empty string while the field is being cleared. */
  value: number | "";
  reason: string;
  /** A company's list was just picked and nobody has said yet whether the company or the patient pays. */
  askPayer?: boolean;
};

type Props = {
  /** Line total at list price, before any discount. */
  listTotal: number;
  priceLists: PriceList[];
  /**
   * The branch this treatment is being recorded at. Narrows the offered lists to the ones that
   * branch charges; omitted (or a clinic with no branches) offers everything, as before.
   */
  branchId?: string | null;
  /**
   * The clinic's payers, so the list can say who it bills.
   *
   * Optional, and an empty list simply means every list reads as private — a caller that has not
   * loaded them yet gets the screen it had before rather than a wrong company name.
   */
  payers?: readonly Payer[];
  reasons: string[];
  /** null = no ceiling (an Admin). */
  maxPercent: number | null;
  value: DiscountState;
  onChange: (next: DiscountState) => void;
  currency?: string;
  disabled?: boolean;
  /** This person may not pick another price list (`finance.pricelist` is off for them). Choosing who pays still moves the list. */
  lockList?: boolean;
  /** False until the clinic's own lists have loaded: a stored list is not judged before that. */
  listsReady?: boolean;
  /** Editing a saved treatment: handing it to the patient keeps the list and price it was saved with. */
  editing?: boolean;
};

export default function DiscountEditor({
  listTotal,
  priceLists,
  branchId = null,
  payers = [],
  reasons,
  maxPercent,
  value,
  onChange,
  currency,
  disabled = false,
  lockList = false,
  listsReady = true,
  editing = false,
}: Props) {
  const { language } = useLanguage();
  const ar = language === "ar";
  const money = currency || (ar ? "ج.م" : "EGP");

  const activeLists = useMemo(
    () => listsForBranch(priceLists, branchId).filter((l) => l.active),
    [priceLists, branchId]
  );
  const selectedList = activeLists.find((l) => l.id === value.priceListId) || null;
  const activePayers = useMemo(() => {
    const live = payers.filter((p) => p.active);
    return [...live.filter((p) => p.id === PRIVATE_PAYER_ID), ...live.filter((p) => p.id !== PRIVATE_PAYER_ID)];
  }, [payers]);
  // The payer is its own choice now; the list only prefills. An unresolved "" renders a select's
  // first option while the state holds nothing (the placeholder trap), so a BLANK is pinned to
  // Private. A stored payer is never replaced here: the payers arrive a beat after the note does,
  // and resolving "AXA" against a list that only holds Private yet would move the case to Private
  // and save it that way. A retired payer stays as recorded and is shown as such.
  const editorPayer = useMemo(() => findPayer(payers, value.payerId) ?? payerForPriceList(payers, value.priceListId), [payers, value.payerId, value.priceListId]);
  /** The options: every active payer, plus the stored one when it has been retired since. */
  const payerOptions = useMemo(() => {
    const stored = value.payerId ? payers.find((p) => p.id === value.payerId) : null;
    return stored && !activePayers.some((p) => p.id === stored.id) ? [...activePayers, stored] : activePayers;
  }, [activePayers, payers, value.payerId]);

  /**
   * Make the selected list real before anything reads it.
   *
   * `priceListId` starts as "", and a <select> whose value matches no option renders its FIRST
   * option — so the control said "Standard" while the state held nothing at all. Two things broke
   * quietly on the back of that: the blanket-discount prefill below is keyed on `selectedList`, so
   * a list running at 20% off filled in nothing unless you re-picked it by hand; and the note
   * saved without naming its list, leaving the server to guess a default that need not match what
   * the screen was showing. Resolving it here means what is displayed, what is stored and what the
   * price is read from are the same list.
   *
   * The blank payer is pinned in the SAME step. As two effects, both ran on one render from the same
   * `value`, so the list's write put the blank payer back and nothing pinned it again: picking a
   * company's list then billed the company or the patient depending on what had loaded first.
   */
  useEffect(() => {
    const next = listToSettleOn({ activeLists, listsReady, current: value.priceListId, branchId });
    const pinPayer = activePayers.length > 0 && !value.payerId;
    if (next === null && !pinPayer) return;
    onChange({ ...value, ...(next !== null ? { priceListId: next } : {}), ...(pinPayer ? { payerId: PRIVATE_PAYER_ID } : {}) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLists, listsReady, value.priceListId, activePayers, value.payerId]);

  /**
   * Prefill the list's blanket discount when the list changes.
   *
   * Only when nothing has been entered by hand: a percentage someone typed is a decision, and
   * having it overwritten by switching lists to check a price would be its own small betrayal.
   */
  useEffect(() => {
    if (!selectedList) return;
    const blanket = selectedList.generalDiscountPercent;
    if (blanket > 0 && value.mode === "none" && value.value === "") {
      onChange({ ...value, mode: "percent", value: blanket });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedList?.id]);

  const applied = applyDiscount(listTotal, value.mode, value.value === "" ? 0 : Number(value.value));
  const percent = effectiveDiscountPercent(listTotal, applied.discountAmount);
  const overCeiling = maxPercent !== null && percent > maxPercent + 0.001;
  const needsReason = applied.discountAmount > 0 && !value.reason.trim();

  const txt = {
    priceList: ar ? "قائمة الأسعار" : "Price list",
    discount: ar ? "الخصم" : "Discount",
    none: ar ? "بدون" : "None",
    percent: ar ? "نسبة %" : "Percent %",
    fixed: ar ? "مبلغ" : "Amount",
    reason: ar ? "سبب الخصم" : "Discount reason",
    pickReason: ar ? "اختار السبب…" : "Choose a reason…",
    before: ar ? "قبل" : "Before",
    off: ar ? "الخصم" : "Discount",
    after: ar ? "بعد" : "After",
    blanket: (n: number) => (ar ? `القائمة دي عليها خصم ${n}%` : `This list runs at ${n}% off`),
    ceiling: (n: number) => (ar ? `أقصى خصم مسموح ليك ${n}% — الأكتر بيتبعت للمالك يوافق عليه` : `You can discount up to ${n}%. More than that goes to the owner for approval.`),
    overCeiling: (n: string) =>
      ar ? `${n}% أكبر من المسموح ليك — هيتحفظ من غير الخصم الزيادة ويتبعت للمالك يوافق عليه` : `${n}% is above your limit. It saves without the extra discount and goes to the owner for approval.`,
    needsReason: ar ? "لازم تختار سبب للخصم" : "Choose a reason for this discount",
  };

  const set = (patch: Partial<DiscountState>) => onChange({ ...value, ...patch });
  /**
   * Picking an insurer also points the prefill at its own list, when it has one that is live here.
   *
   * A payer with no list of its own (Private, always) must not inherit another payer's: switching
   * back to Private used to keep the insurer's list, so the case was recorded as private at the
   * insurer's tariff. It drops back to the default list here instead.
   *
   * Not on a saved treatment: there only the payer moves, so correcting who pays never re-prices
   * work that was already charged.
   */
  const pickPayer = (payerId: string) => {
    const payer = findPayer(payers, payerId);
    const ownList = payer?.priceListId && activeLists.some((l) => l.id === payer.priceListId) ? payer.priceListId : null;
    const listOfAnother = !editing && !ownList && payerForPriceList(payers, value.priceListId).id !== PRIVATE_PAYER_ID;
    const priceListId = ownList || (listOfAnother ? resolveActiveListId(activeLists, null, null, branchId) : value.priceListId);
    onChange({ ...value, payerId, priceListId, askPayer: false });
  };
  const pickList = (priceListId: string) =>
    onChange({ ...value, priceListId, askPayer: asksWhoPays(payers, priceListId, value.payerId) });
  const listOwner = payerForPriceList(payers, value.priceListId);
  /** The answer to "who pays?". Keeps the list either way: the patient may pay a company's prices in cash. */
  const answerPayer = (payerId: string) => onChange({ ...value, payerId, askPayer: false });

  return (
    <div className="space-y-3">
      {/* Who pays, chosen outright. Any service can be billed to any payer; the price box is the price. */}
      {activePayers.length > 1 && (
        <div>
          <label className="mb-1 block text-[11px] font-black uppercase tracking-widest text-accent">
            <Info size={11} className="mr-1 inline" />
            {ar ? "مين بيدفع" : "Who pays"}
          </label>
          <select
            value={value.payerId || editorPayer.id}
            disabled={disabled}
            onChange={(e) => pickPayer(e.target.value)}
            className="w-full rounded-xl border border-line bg-slate-50/50 px-3 py-2.5 text-sm font-bold text-slate-700 outline-none transition focus:border-primary-500 focus:bg-surface disabled:opacity-60"
          >
            {payerOptions.map((p) => (
              <option key={p.id} value={p.id}>
                {p.id === PRIVATE_PAYER_ID ? (ar ? "خاص (العيادة)" : "Private (the clinic)") : ar ? p.nameAr || p.name : p.name}
                {p.active ? "" : ar ? " (موقوفة)" : " (retired)"}
              </option>
            ))}
          </select>
        </div>
      )}
      {/* Always shown, even with one list. Which prices a treatment was charged at is part of
          the record, and a clinic with a single list still benefits from seeing it named rather
          than having to remember that "no list shown" meant the standard one. */}
      {activeLists.length > 0 && (
        <div>
          <label className="mb-1 block text-[11px] font-black uppercase tracking-widest text-accent">
            <Tag size={11} className="mr-1 inline" />
            {txt.priceList}
            <span className="ms-1 normal-case tracking-normal text-slate-400">{ar ? "(بيملّي السعر بس)" : "(prefills the price only)"}</span>
          </label>
          {!selectedList && !listsReady ? (
            <p className="rounded-xl border border-line bg-slate-50/50 px-3 py-2.5 text-sm font-bold text-ink-muted">…</p>
          ) : activeLists.length > 1 ? (
            <select
              value={selectedList?.id ?? ""}
              disabled={disabled || lockList}
              title={lockList ? priceListLockHint(ar) : undefined}
              onChange={(e) => pickList(e.target.value)}
              className="w-full rounded-xl border border-line bg-slate-50/50 px-3 py-2.5 text-sm font-bold text-slate-700 outline-none transition focus:border-primary-500 focus:bg-surface disabled:opacity-60"
            >
              {activeLists.map((list) => {
                // The company behind the list, named in the option. A list called "AXA" that no
                // insurer points at bills exactly like the clinic's own, and looked identical here.
                const owner = payerForPriceList(payers, list.id);
                return (
                  <option key={list.id} value={list.id}>
                    {priceListLabel(list, ar)}
                    {owner.id !== PRIVATE_PAYER_ID ? ` · ${owner.name}` : ""}
                    {list.generalDiscountPercent > 0 ? ` — ${list.generalDiscountPercent}%` : ""}
                  </option>
                );
              })}
            </select>
          ) : (
            <p className="rounded-xl border border-line bg-slate-50/50 px-3 py-2.5 text-sm font-bold text-ink-body">
              {priceListLabel(activeLists[0], ar)}
            </p>
          )}
          {lockList && activeLists.length > 1 && <p className="mt-1 text-[11px] font-semibold text-ink-muted">{priceListLockHint(ar)}</p>}
          {value.askPayer && listOwner.id !== PRIVATE_PAYER_ID && (
            <div role="alert" className="mt-2 rounded-xl border border-accent/40 bg-accent-tint p-3">
              <p className="mb-2 text-sm font-black text-ink">{ar ? "مين هيدفع العلاج ده؟" : "Who pays for this treatment?"}</p>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { id: listOwner.id, label: ar ? listOwner.nameAr || listOwner.name : listOwner.name },
                  { id: PRIVATE_PAYER_ID, label: ar ? "المريض" : "The patient" },
                ].map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    disabled={disabled}
                    onClick={() => answerPayer(o.id)}
                    className="flex h-11 items-center justify-center rounded-lg border border-line-strong bg-surface px-3 text-sm font-bold text-ink transition-colors hover:border-ink disabled:opacity-60"
                  >
                    <span className="truncate">{o.label}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {selectedList && selectedList.generalDiscountPercent > 0 && (
            <p className="mt-1 text-[11px] font-semibold text-primary-600">
              {txt.blanket(selectedList.generalDiscountPercent)}
            </p>
          )}
        </div>
      )}

      <div>
        <label className="mb-1 block text-[11px] font-black uppercase tracking-widest text-accent">
          <Percent size={11} className="mr-1 inline" />
          {txt.discount}
        </label>
        <div className="flex gap-2">
          <select
            value={value.mode}
            disabled={disabled}
            onChange={(e) => {
              const mode = e.target.value as DiscountMode;
              set({ mode, value: mode === "none" ? "" : value.value, reason: mode === "none" ? "" : value.reason });
            }}
            className="w-32 rounded-xl border border-line bg-slate-50/50 px-3 py-2.5 text-sm font-bold text-slate-700 outline-none transition focus:border-primary-500 focus:bg-surface disabled:opacity-60"
          >
            <option value="none">{txt.none}</option>
            <option value="percent">{txt.percent}</option>
            <option value="fixed">{txt.fixed}</option>
          </select>
          {value.mode !== "none" && (
            <input
              type="number"
              min={0}
              max={value.mode === "percent" ? 100 : undefined}
              step="any"
              inputMode="decimal"
              disabled={disabled}
              value={value.value}
              onChange={(e) => set({ value: e.target.value === "" ? "" : Number(e.target.value) })}
              placeholder={value.mode === "percent" ? "10" : "100"}
              className={`flex-1 rounded-xl border bg-slate-50/50 px-3 py-2.5 text-sm font-bold tabular-nums text-slate-700 outline-none transition focus:bg-surface disabled:opacity-60 ${
                overCeiling ? "border-rose-300 focus:border-rose-500" : "border-line focus:border-primary-500"
              }`}
            />
          )}
        </div>

        {maxPercent !== null && applied.discountAmount === 0 && (
          <p className="mt-1 flex items-start gap-1 text-[11px] font-medium text-slate-400">
            <Info size={11} className="mt-0.5 shrink-0" />
            {txt.ceiling(maxPercent)}
          </p>
        )}
        {overCeiling && (
          <p className="mt-1 text-[11px] font-bold text-rose-600">{txt.overCeiling(percent.toFixed(1))}</p>
        )}
      </div>

      {applied.discountAmount > 0 && (
        <div>
          <label className="mb-1 block text-[11px] font-black uppercase tracking-widest text-accent">
            {txt.reason}
          </label>
          <select
            value={value.reason}
            disabled={disabled}
            onChange={(e) => set({ reason: e.target.value })}
            className={`w-full rounded-xl border bg-slate-50/50 px-3 py-2.5 text-sm font-bold text-slate-700 outline-none transition focus:bg-surface disabled:opacity-60 ${
              needsReason ? "border-amber-300 focus:border-amber-500" : "border-line focus:border-primary-500"
            }`}
          >
            <option value="">{txt.pickReason}</option>
            {reasons.map((reason) => (
              <option key={reason} value={reason}>
                {discountReasonLabel(reason, ar)}
              </option>
            ))}
          </select>
          {needsReason && <p className="mt-1 text-[11px] font-bold text-amber-600">{txt.needsReason}</p>}
        </div>
      )}

      {/* The whole point: what came off is visible, not folded into a smaller number. */}
      {applied.discountAmount > 0 && (
        <div className="flex items-center justify-between gap-2 rounded-xl bg-primary-50/70 px-3 py-2.5 text-sm">
          <span className="font-medium text-ink-muted line-through tabular-nums">
            {applied.listPrice.toLocaleString()}
          </span>
          <span className="font-bold text-rose-600 tabular-nums">
            −{applied.discountAmount.toLocaleString()}
          </span>
          <span className="font-black text-primary-700 tabular-nums">
            {applied.net.toLocaleString()} <span className="text-[10px] font-bold">{money}</span>
          </span>
        </div>
      )}
    </div>
  );
}

/** Everything a caller needs to send to the API, from the editor's state. */
export function discountPayload(state: DiscountState) {
  return {
    payerId: state.payerId || null,
    priceListId: state.priceListId || null,
    discountMode: state.mode,
    discountValue: state.value === "" ? null : Number(state.value),
    discountReason: state.reason.trim() || null,
  };
}

export const EMPTY_DISCOUNT: DiscountState = {
  payerId: "",
  priceListId: "",
  mode: "none",
  value: "",
  reason: "",
};
