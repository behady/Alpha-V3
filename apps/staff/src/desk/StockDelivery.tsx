/**
 * The Delivery tab: the boxes that came. Each line is an item's brand, the drawer it goes to, how
 * many and the price of one. Receive adds the boxes to those drawers and posts ONE Supplies
 * expense to the clinic's accounts — the website's own `receive-delivery`, nothing written here.
 *
 * Receiving cannot be taken back, so it is two presses: the first reads the delivery back (how
 * many, from whom, how much, and any line left without a price), the second does it.
 */
import { toAsciiDigits } from "@/lib/stock/input";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { takeShot, uploadStockPhoto } from "~/data/media";
import { addDaysYmd } from "~/logic/calendar";
import { dayShort } from "~/logic/format";
import { brandChoices, brandLabel, defaultDrawerFor, deliveryBody, deliveryCheck, deliveryLineView, drawerName, itemName, money, stockErrorText, type DeliveryLine, type NewVariant } from "~/logic/desk/stock";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

import { Card, Chip, Label, newKey } from "./BookingSheet";
import { Sheet, SheetHead } from "./Patients";
import type { DeliveryDraft, StockCtx } from "./Stock";
import { CodeBadge, MainButton, Notice, PickSheet, Pill, Stepper, TextBox, Warn } from "./StockParts";

const priceOf = (text: string): number => {
  const n = Number(toAsciiDigits(text).replace(",", ".").replace(/[^\d.]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
};

/** Which of the Delivery tab's sheets is open. The page draws it (`DeliverySheets`): a sheet covers the screen only from outside the scrolling list. */
export type DeliverySheet = null | { kind: "add" } | { kind: "drawer"; key: string };

export function Delivery({ ctx, draft, setDraft, openSheet, onCupboard }: { ctx: StockCtx; draft: DeliveryDraft; setDraft: (d: DeliveryDraft) => void; openSheet: (s: DeliverySheet) => void; onCupboard: () => void }) {
  const { snap, maps, a, lang, today, rights, store, clinicId } = ctx;
  const [busy, setBusy] = useState<"" | "photo" | "receive">("");
  const [warn, setWarn] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState<null | { total: number; date: string }>(null);
  /** The price boxes as they are typed ("12." is not yet a number). */
  const [prices, setPrices] = useState<Record<string, string>>({});

  if (!rights.count) return <Notice text={a ? "استلام التوريد محتاج صلاحية «تعديل المخزون»." : "Receiving a delivery needs the “edit stock” permission."} />;

  // Nobody is picked for the person: a supplier that was only the first of a list would be saved as fact.
  const supplier = draft.supplier ?? "";
  const date = draft.date || today;
  const lines = draft.lines;
  const set = (p: Partial<DeliveryDraft>) => {
    setDraft({ ...draft, ...p });
    setConfirming(false);
    setWarn("");
  };
  const setLine = (key: string, p: Partial<DeliveryLine>) => set({ lines: lines.map((l) => (l.key === key ? { ...l, ...p } : l)) });
  const check = deliveryCheck(lines, supplier);
  const noDrawer = lines.filter((l) => !l.drawerId).length;

  if (done) {
    return (
      <View style={{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 20, gap: 12 }}>
        <Txt m size={22} weight="700">
          {a ? "اتستلم." : "Received."}
        </Txt>
        <Txt size={15} lh={1.5} color="#475569">
          {done.total > 0
            ? a
              ? `المخزون زاد في الأدراج اللي اخترتها. ${money(done.total)} جنيه اتسجلوا في الحسابات تحت «مستلزمات» بتاريخ ${dayShort(done.date, lang)}.`
              : `Stock is up in the drawers you chose. ${money(done.total)} EGP is in the accounts under Supplies, dated ${dayShort(done.date, lang)}.`
            : a
              ? "المخزون زاد في الأدراج اللي اخترتها. مفيش مصروف اتسجل لأن مفيش أسعار."
              : "Stock is up in the drawers you chose. No expense was posted, because no prices were typed."}
        </Txt>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          <Pill dark label={a ? "توريد تاني" : "Another delivery"} onPress={() => setDone(null)} />
          <Pill label={a ? "ارجع للدولاب" : "Back to the cupboard"} onPress={onCupboard} />
        </View>
      </View>
    );
  }

  const photograph = async () => {
    if (busy) return;
    const shot = await takeShot("photo");
    if (!shot) return;
    setBusy("photo");
    try {
      const url = await uploadStockPhoto(clinicId, "invoice", date.replace(/-/g, ""), shot);
      set({ invoiceUrl: url });
    } catch {
      setWarn(a ? "الصورة ما اترفعتش. جرّب تاني." : "The photo did not upload. Try again.");
    }
    setBusy("");
  };

  const receive = async () => {
    if (busy || !lines.length || noDrawer) return;
    setBusy("receive");
    setWarn("");
    const res = await store.call<{ total?: number }>("receive-delivery", deliveryBody(date, supplier, draft.invoiceUrl, lines));
    setBusy("");
    if (!res.ok) {
      setConfirming(false);
      return setWarn(stockErrorText(res, lang));
    }
    const total = typeof res.data.total === "number" ? res.data.total : check.total;
    setDraft({ supplier: null, date: "", invoiceUrl: null, lines: [] });
    setPrices({});
    setConfirming(false);
    setDone({ total, date });
    say(total > 0 ? (a ? `اتستلم. مصروف مستلزمات ${money(total)} جنيه اتسجل.` : `Received. Supplies expense of ${money(total)} EGP posted.`) : a ? "اتستلم." : "Received.");
  };

  return (
    <>
      <Txt size={14} lh={1.45} color="#475569">
        {a ? "ضيف العلب اللي وصلت. لما تدوس استلام، المخزون بيزيد ومصروف «مستلزمات» بيتسجل في الحسابات." : "Add the boxes that came. When you press Receive, stock goes up and a Supplies expense is posted to the accounts."}
      </Txt>

      <Card>
        <TextBox a={a} label={a ? "المورّد" : "Supplier"} value={supplier} onChange={(v) => set({ supplier: v })} />
        {snap.suppliers.length ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {snap.suppliers.slice(0, 6).map((s) => (
              <Chip key={s} on={supplier.trim() === s} onPress={() => set({ supplier: s })} label={s} />
            ))}
          </View>
        ) : null}
        <View style={{ gap: 6 }}>
          <Label>{a ? "التاريخ" : "Date"}</Label>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Chip grow on={date === today} onPress={() => set({ date: today })} label={a ? "النهارده" : "Today"} />
            <Chip grow on={date === addDaysYmd(today, -1)} onPress={() => set({ date: addDaysYmd(today, -1) })} label={a ? "امبارح" : "Yesterday"} />
          </View>
        </View>
        <View style={{ flexDirection: "row" }}>
          <Pill icon="camera" busy={busy === "photo"} label={draft.invoiceUrl ? (a ? "الفاتورة اتضافت ✓" : "Invoice attached ✓") : a ? "صوّر الفاتورة" : "Photograph the invoice"} onPress={photograph} />
        </View>
      </Card>

      {lines.map((l) => {
        const view = deliveryLineView(maps, l, a);
        const d = maps.drawers.get(l.drawerId);
        const text = prices[l.key] ?? (l.price > 0 ? String(l.price) : "");
        return (
          <View key={l.key} style={{ backgroundColor: "#FFFFFF", borderRadius: 18, padding: 12, gap: 10 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Txt size={15} weight="700" numberOfLines={2}>
                  {view.title}
                </Txt>
                {view.sub || l.newVariant ? (
                  <Txt size={13} color="#475569" numberOfLines={1}>
                    {[view.sub, l.newVariant ? (a ? "ماركة جديدة" : "new brand") : ""].filter(Boolean).join(" · ")}
                  </Txt>
                ) : null}
              </View>
              <Press accessibilityLabel={`${a ? "شيل" : "Remove"} ${view.title}`} onPress={() => set({ lines: lines.filter((x) => x.key !== l.key) })} style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }}>
                <Icon name="x" size={18} color="#64748B" />
              </Press>
            </View>
            <Press accessibilityLabel={a ? "اختار الدرج" : "Choose the drawer"} onPress={() => openSheet({ kind: "drawer", key: l.key })} style={{ minHeight: 48, borderRadius: 14, borderWidth: 1, borderColor: d ? "#E2E8F0" : "#FCA5A5", flexDirection: "row", alignItems: "center", paddingHorizontal: 12, gap: 8 }}>
              {d ? <CodeBadge code={d.code} /> : null}
              <Txt size={14} weight="600" color={d ? "#0F172A" : "#B91C1C"} style={{ flex: 1 }} numberOfLines={1}>
                {d ? drawerName(d, a) : a ? "اختار الدرج…" : "Choose the drawer…"}
              </Txt>
              <Txt size={14} color="#64748B">
                ▾
              </Txt>
            </Press>
            <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 12 }}>
              <View style={{ gap: 6 }}>
                <Label>{`${a ? "الكمية" : "How many"} (${view.unit})`}</Label>
                <Stepper value={l.qty} min={1} onChange={(n) => setLine(l.key, { qty: n })} label={`${view.title} ${a ? "الكمية" : "quantity"}`} />
              </View>
              <View style={{ flex: 1 }}>
                <TextBox
                  a={a}
                  ltr
                  keyboard="decimal-pad"
                  max={10}
                  label={`${a ? "سعر الواحدة (جنيه)" : "Price of one (EGP)"}`}
                  placeholder="0"
                  value={text}
                  onChange={(v) => {
                    setPrices((p) => ({ ...p, [l.key]: v }));
                    setLine(l.key, { price: priceOf(v) });
                  }}
                />
              </View>
            </View>
          </View>
        );
      })}

      <View style={{ flexDirection: "row" }}>
        <Pill icon="plus" dark={!lines.length} label={lines.length ? (a ? "ضيف سطر كمان" : "Add another line") : a ? "ضيف أول سطر" : "Add the first line"} onPress={() => openSheet({ kind: "add" })} />
      </View>

      {lines.length ? (
        <View style={{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 14, gap: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between" }}>
            <Txt size={14} color="#475569">{`${check.units} ${a ? "وحدة" : check.units === 1 ? "unit" : "units"} · ${lines.length} ${a ? "سطر" : lines.length === 1 ? "line" : "lines"}`}</Txt>
            <Txt m size={20} weight="700">{`${money(check.total)} ${a ? "جنيه" : "EGP"}`}</Txt>
          </View>
          {confirming ? (
            <View style={{ borderRadius: 14, borderWidth: 1, borderColor: "#FACC15", backgroundColor: "#FEF9E6", padding: 12, gap: 6 }}>
              <Txt size={14} lh={1.5} weight="600">
                {a
                  ? `هتستلم ${check.units} وحدة${supplier.trim() ? ` من ${supplier.trim()}` : ""}، ومصروف ${money(check.total)} جنيه هيتسجل بتاريخ ${dayShort(date, lang)}. الاستلام ما بيترجعش.`
                  : `You are receiving ${check.units} unit${check.units === 1 ? "" : "s"}${supplier.trim() ? ` from ${supplier.trim()}` : ""}, and a ${money(check.total)} EGP expense is posted, dated ${dayShort(date, lang)}. Receiving cannot be taken back.`}
              </Txt>
              {check.noPrice ? (
                <Txt size={13} lh={1.45} color="#B91C1C">
                  {a ? `${check.noPrice} سطر من غير سعر: مش هيتحسبوا في المصروف.` : `${check.noPrice} line${check.noPrice === 1 ? " has" : "s have"} no price: ${check.noPrice === 1 ? "it adds" : "they add"} nothing to the expense.`}
                </Txt>
              ) : null}
              {check.noSupplier ? (
                <Txt size={13} lh={1.45} color="#B91C1C">
                  {a ? "مفيش مورّد مكتوب." : "No supplier is typed."}
                </Txt>
              ) : null}
            </View>
          ) : null}
          {noDrawer ? <Warn text={a ? "في سطر من غير درج. اختار الدرج الأول." : "A line has no drawer. Choose its drawer first."} /> : null}
          <Warn text={warn} />
          {confirming ? (
            <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
              <Pill label={a ? "رجوع" : "Back"} onPress={() => setConfirming(false)} disabled={busy === "receive"} />
              <View style={{ flex: 1 }}>
                <MainButton yellow label={a ? "أيوه، استلم" : "Yes, receive"} onPress={receive} busy={busy === "receive"} />
              </View>
            </View>
          ) : (
            <MainButton label={a ? "استلام" : "Receive"} disabled={!!noDrawer} onPress={() => setConfirming(true)} />
          )}
        </View>
      ) : null}
      {!lines.length ? <Warn text={warn} /> : null}
    </>
  );
}

/** The Delivery tab's sheets, drawn by the page above everything: add a line, or choose a line's drawer. */
export function DeliverySheets({ ctx, sheet, draft, setDraft, onClose }: { ctx: StockCtx; sheet: DeliverySheet; draft: DeliveryDraft; setDraft: (d: DeliveryDraft) => void; onClose: () => void }) {
  const { snap, a } = ctx;
  if (!sheet) return null;
  if (sheet.kind === "add") {
    return (
      <AddLineSheet
        ctx={ctx}
        onClose={onClose}
        onAdd={(line) => {
          setDraft({ ...draft, lines: [...draft.lines, line] });
          onClose();
        }}
      />
    );
  }
  const line = draft.lines.find((l) => l.key === sheet.key);
  if (!line) return null;
  return (
    <PickSheet
      a={a}
      title={a ? "يتحط في أي درج؟" : "Which drawer does it go in?"}
      picked={line.drawerId}
      options={snap.drawers.map((d) => ({ id: d.id, tag: d.code, label: drawerName(d, a), sub: a ? d.roomAr || d.roomEn : d.roomEn || d.roomAr }))}
      onPick={(id) => {
        setDraft({ ...draft, lines: draft.lines.map((l) => (l.key === line.key ? { ...l, drawerId: id } : l)) });
        onClose();
      }}
      onClose={onClose}
    />
  );
}

/** A delivery line is picked in two steps: the item, then which brand of it came (or a new brand). */
function AddLineSheet({ ctx, onClose, onAdd }: { ctx: StockCtx; onClose: () => void; onAdd: (line: DeliveryLine) => void }) {
  const { snap, maps, a } = ctx;
  const [itemId, setItemId] = useState("");
  const [fresh, setFresh] = useState(false);
  const [f, setF] = useState({ brand: "", product: "", spec: "", barcode: "" });
  const insets = useSafeAreaInsets();
  const close = a ? "اقفل" : "Close";

  if (!itemId) {
    const items = [...snap.items].sort((x, y) => itemName(x, a).localeCompare(itemName(y, a), a ? "ar" : "en"));
    return (
      <PickSheet
        a={a}
        title={a ? "إيه اللي وصل؟" : "What came?"}
        sub={a ? "اختار الصنف" : "Choose the item"}
        options={items.map((i) => ({ id: i.id, label: itemName(i, a), sub: [a ? i.nameEn : i.nameAr, i.per].filter(Boolean).join(" · ") }))}
        onPick={setItemId}
        onClose={onClose}
        empty={a ? "الصنف مش في الدولاب. ضيفه الأول من الدرج بتاعه (ضيف صنف هنا)." : "That item is not in the cupboard. Add it first from its drawer (Add an item here)."}
      />
    );
  }

  const item = maps.items.get(itemId);
  const { brands, generic } = brandChoices(snap, itemId);
  const add = (variantId: string | null, newVariant: NewVariant | null, price: number) => onAdd({ key: newKey(), variantId, newVariant, drawerId: defaultDrawerFor(snap, maps, itemId, variantId || undefined), qty: 1, price });
  const named = !!f.brand.trim();

  return (
    <Sheet onClose={onClose} label={close}>
      <SheetHead title={itemName(item, a)} sub={a ? "أي ماركة وصلت؟" : "Which brand came?"} onClose={onClose} closeLabel={close} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 + insets.bottom }} keyboardShouldPersistTaps="handled">
        {!fresh ? (
          <>
            <View style={{ borderRadius: 16, backgroundColor: "#FFFFFF", overflow: "hidden" }}>
              {brands.map((v, i) => (
                <Press key={v.id} accessibilityLabel={brandLabel(v)} onPress={() => add(v.id, null, v.lastPrice || 0)} style={{ minHeight: 56, paddingHorizontal: 14, paddingVertical: 8, justifyContent: "center", borderTopWidth: i ? 1 : 0, borderTopColor: "#F1F5F9" }}>
                  <Txt size={15} weight="600" numberOfLines={1}>
                    {brandLabel(v)}
                  </Txt>
                  {v.lastPrice ? (
                    <Txt size={13} color="#64748B">{`${a ? "آخر سعر" : "last price"} ${money(v.lastPrice)}`}</Txt>
                  ) : null}
                </Press>
              ))}
              {generic ? (
                <Press accessibilityLabel={a ? "من غير ماركة" : "No brand"} onPress={() => add(generic.id, null, generic.lastPrice || 0)} style={{ minHeight: 56, paddingHorizontal: 14, justifyContent: "center", borderTopWidth: brands.length ? 1 : 0, borderTopColor: "#F1F5F9" }}>
                  <Txt size={15} weight="600" color="#475569">
                    {a ? "من غير ماركة" : "No brand"}
                  </Txt>
                </Press>
              ) : null}
            </View>
            <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
              <Pill icon="plus" label={a ? "ماركة جديدة" : "A new brand"} onPress={() => setFresh(true)} />
              <Pill label={a ? "صنف تاني" : "Another item"} onPress={() => setItemId("")} />
            </View>
          </>
        ) : (
          <>
            <Card>
              <TextBox a={a} ltr label={a ? "الماركة" : "Brand"} value={f.brand} onChange={(v) => setF({ ...f, brand: v })} placeholder="3M" />
              <TextBox a={a} ltr label={a ? "المنتج" : "Product"} value={f.product} onChange={(v) => setF({ ...f, product: v })} placeholder="Filtek Z350" />
              <TextBox a={a} ltr label={a ? "اللون / المقاس" : "Shade / size"} value={f.spec} onChange={(v) => setF({ ...f, spec: v })} placeholder="A2" />
              <TextBox a={a} ltr keyboard="number-pad" max={32} label={a ? "الباركود (اختياري)" : "Barcode (optional)"} value={f.barcode} onChange={(v) => setF({ ...f, barcode: v })} />
            </Card>
            <MainButton
              label={named ? (a ? "ضيف السطر" : "Add the line") : a ? "لسه ناقص: الماركة" : "Still needed: the brand"}
              disabled={!named}
              onPress={() => add(null, { itemId, brand: f.brand.trim(), product: f.product.trim(), spec: f.spec.trim(), barcode: f.barcode.trim() || null, photoUrl: null }, 0)}
            />
            <View style={{ flexDirection: "row" }}>
              <Pill label={a ? "رجوع" : "Back"} onPress={() => setFresh(false)} />
            </View>
          </>
        )}
      </ScrollView>
    </Sheet>
  );
}
