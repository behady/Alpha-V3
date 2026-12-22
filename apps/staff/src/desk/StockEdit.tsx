/**
 * The Stock page's sheets that change what the cupboard holds (they need `inventory.add`):
 *   - Edit: one row's item and brand, its running-low level, its photo; move it to another drawer;
 *     delete it from this one (always asks first, and says what happens to stock still on it);
 *   - Add an item: from the built-in catalogue, or the clinic's own;
 *   - Add a brand of an item already in the drawer.
 * The same calls, with the same fields, as the website's stock page (logic/desk/stock.ts).
 */
import { MAX_WARN_AT } from "@/lib/stock/low";
import { UNIT_NAMES, unitLabel } from "@/lib/stock/catalog";
import type { StockDrawer } from "@/lib/stock/types";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { takeShot, uploadStockPhoto } from "~/data/media";
import { addFromCatalog, brandBody, brandLabel, catalogHits, drawerName, editFormOf, editPatches, itemName, ownItemBody, stockErrorText, type EditForm } from "~/logic/desk/stock";
import { Press } from "~/ui/Press";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

import { Card, Chip, Label } from "./BookingSheet";
import { Sheet, SheetHead } from "./Patients";
import type { StockCtx } from "./Stock";
import { MainButton, PickSheet, Pill, SearchBox, Stepper, TextBox, Thumb, Warn } from "./StockParts";

/** The count unit: the box in the form. Its list (`UnitPick`) is drawn by the sheet's owner, beside the sheet, so it covers the screen. */
function UnitBox({ unit, onOpen, a }: { unit: string; onOpen: () => void; a: boolean }) {
  return (
    <View style={{ gap: 6 }}>
      <Label>{a ? "وحدة العدّ" : "Count unit"}</Label>
      <Press onPress={onOpen} accessibilityLabel={a ? "وحدة العدّ" : "Count unit"} style={{ height: 52, borderRadius: 14, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", paddingHorizontal: 14 }}>
        <Txt size={16} weight="600" style={{ flex: 1 }}>
          {unitLabel(unit, 1, a)}
        </Txt>
        <Txt size={14} color="#64748B">
          ▾
        </Txt>
      </Press>
    </View>
  );
}

/** The website's own list of count units. */
function UnitPick({ unit, onPick, onClose, a }: { unit: string; onPick: (u: string) => void; onClose: () => void; a: boolean }) {
  return <PickSheet a={a} title={a ? "وحدة العدّ" : "Count unit"} picked={unit} options={Object.keys(UNIT_NAMES).map((u) => ({ id: u, label: unitLabel(u, 1, a) }))} onPick={onPick} onClose={onClose} />;
}

export function EditLineSheet({ ctx, lineId, onClose }: { ctx: StockCtx; lineId: string; onClose: () => void }) {
  const { snap, maps, a, lang, store, clinicId } = ctx;
  const insets = useSafeAreaInsets();
  const line = snap.lines.find((l) => l.id === lineId)!;
  const item = maps.items.get(line.itemId);
  const variant = maps.variants.get(line.variantId);
  const drawer = maps.drawers.get(line.drawerId);
  const generic = variant?.isGeneric !== false;
  const [f, setF] = useState<EditForm>(() => editFormOf(item, variant));
  const [busy, setBusy] = useState<"" | "save" | "move" | "delete" | "photo">("");
  const [warn, setWarn] = useState("");
  const [toDrawer, setToDrawer] = useState("");
  const [picking, setPicking] = useState(false);
  const [unitOpen, setUnitOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const set = (p: Partial<EditForm>) => {
    setF((x) => ({ ...x, ...p }));
    setWarn("");
  };
  const close = a ? "اقفل" : "Close";
  const out = editPatches(item, variant, f);
  const nothing = !out.error && !out.item && !out.variant;
  const others = snap.drawers.filter((d) => d.id !== line.drawerId);
  const inDrawers = new Set(snap.lines.filter((l) => l.itemId === line.itemId).map((l) => l.drawerId)).size;
  const onHandAll = snap.lines.filter((l) => l.variantId === line.variantId).reduce((n, l) => n + l.qty, 0);
  const unitNow = unitLabel(item?.unit || "box", line.qty, a);

  const save = async () => {
    if (busy) return;
    if (out.error) return setWarn(out.error === "name" ? (a ? "الصنف محتاج اسم." : "The item needs a name.") : a ? "الماركة محتاجة اسم." : "A brand needs a name.");
    setBusy("save");
    const first = out.item ? await store.call("update-item", out.item) : null;
    const second = first && !first.ok ? first : out.variant ? await store.call("update-variant", out.variant) : first;
    setBusy("");
    if (second && !second.ok) return setWarn(stockErrorText(second, lang));
    say(a ? "اتحفظ." : "Saved.");
    onClose();
  };

  const move = async () => {
    if (busy || !toDrawer) return;
    setBusy("move");
    const res = await store.call("move-line", { lineId, toDrawerId: toDrawer });
    setBusy("");
    if (!res.ok) return setWarn(stockErrorText(res, lang));
    const code = maps.drawers.get(toDrawer)?.code || "";
    say(a ? `اتنقل لـ ${code}.` : `Moved to ${code}.`);
    onClose();
  };

  const remove = async () => {
    if (busy) return;
    setBusy("delete");
    const res = await store.call("remove-line", { lineId, writeOff: line.qty > 0 });
    setBusy("");
    if (!res.ok) {
      setAsking(false);
      return setWarn(stockErrorText(res, lang));
    }
    say(a ? "اتمسح من الدرج." : "Deleted from this drawer.");
    onClose();
  };

  /** A brand's box gets the photo; while there is no brand yet, the item itself does. */
  const photograph = async () => {
    if (busy) return;
    const shot = await takeShot("photo");
    if (!shot) return;
    const kind = variant && !variant.isGeneric ? "variant" : "item";
    const id = kind === "variant" ? line.variantId : line.itemId;
    setBusy("photo");
    try {
      const url = await uploadStockPhoto(clinicId, kind, id, shot);
      const res = await store.call("set-photo", { kind, id, photoUrl: url });
      if (!res.ok) setWarn(stockErrorText(res, lang));
      else say(a ? "اتحفظت الصورة." : "Photo saved.");
    } catch {
      setWarn(a ? "الصورة ما اترفعتش. جرّب تاني." : "The photo did not upload. Try again.");
    }
    setBusy("");
  };

  const photo = variant?.photoUrl || item?.photoUrl || null;

  return (
    <>
      <Sheet onClose={onClose} label={close}>
        <SheetHead title={a ? "تعديل" : "Edit"} sub={[itemName(item, a), generic ? "" : brandLabel(variant), drawer?.code, `${line.qty} ${unitNow}`].filter(Boolean).join(" · ")} onClose={onClose} closeLabel={close} />
        <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 + insets.bottom }} keyboardShouldPersistTaps="handled">
          <Card>
            <Label>{a ? "الصنف" : "The item"}</Label>
            <TextBox a={a} label={a ? "الاسم بالعربي" : "Name (Arabic)"} value={f.nameAr} onChange={(v) => set({ nameAr: v })} />
            <TextBox a={a} ltr label={a ? "الاسم بالإنجليزي" : "Name (English)"} value={f.nameEn} onChange={(v) => set({ nameEn: v })} />
            <UnitBox a={a} unit={f.unit} onOpen={() => setUnitOpen(true)} />
            <TextBox a={a} ltr label={a ? "الوحدة فيها إيه" : "What one unit holds"} value={f.per} onChange={(v) => set({ per: v })} placeholder="50 pcs" />
            {inDrawers > 1 ? (
              <Txt size={13} lh={1.4} color="#64748B">
                {a ? `الصنف ده موجود في ${inDrawers} أدراج. اسمه ووحدته هيتغيروا فيهم كلهم.` : `This item sits in ${inDrawers} drawers. Its name and unit change in all of them.`}
              </Txt>
            ) : null}
          </Card>

          <Card>
            <Label>{generic ? (a ? "الماركة (لسه مفيش)" : "Brand (none yet)") : a ? "الماركة" : "The brand"}</Label>
            <TextBox a={a} ltr label={a ? "الماركة" : "Brand"} value={f.brand} onChange={(v) => set({ brand: v })} placeholder="3M" />
            <TextBox a={a} ltr label={a ? "المنتج" : "Product"} value={f.product} onChange={(v) => set({ product: v })} placeholder="Filtek Z350" />
            <TextBox a={a} ltr label={a ? "اللون / المقاس" : "Shade / size"} value={f.spec} onChange={(v) => set({ spec: v })} placeholder="A2" />
            <TextBox a={a} label={a ? "المورّد" : "Supplier"} value={f.supplier} onChange={(v) => set({ supplier: v })} />
            <TextBox a={a} ltr keyboard="decimal-pad" max={10} label={`${a ? "السعر لكل" : "Price per"} ${unitLabel(f.unit, 1, a)} (${a ? "جنيه" : "EGP"})`} value={f.price} onChange={(v) => set({ price: v })} />
            <TextBox a={a} ltr keyboard="number-pad" max={32} label={a ? "الباركود" : "Barcode"} value={f.barcode} onChange={(v) => set({ barcode: v })} />
            {generic ? (
              <Txt size={13} lh={1.4} color="#64748B">
                {a ? "اكتب اسم الماركة عشان السطر ده يبقى الماركة دي. سيبه فاضي لو مش عايز ماركة." : "Type a brand name to turn this row into that brand. Leave it empty to keep it without a brand."}
              </Txt>
            ) : null}
          </Card>

          <Card>
            <Label>{a ? "تنبيه النواقص" : "Running-low warning"}</Label>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <Txt size={15}>{a ? "نبّهني لما يبقى" : "Warn me at"}</Txt>
              <Stepper value={f.warn} onChange={(n) => set({ warn: Math.min(MAX_WARN_AT, n) })} label={a ? "حد التنبيه" : "Warning level"} />
              <Txt size={15}>{`${unitLabel(f.unit, f.warn, a)} ${a ? "أو أقل" : "or fewer"}`}</Txt>
            </View>
            <Txt size={13} lh={1.4} color="#64748B">
              {a ? `بيبقى أصفر ويتبعت تنبيه أول ما يوصل للرقم ده، في كل الأدراج مع بعض. الموجود دلوقتي ${onHandAll}.` : `It turns yellow and an alert is sent once it reaches this number, all drawers added up. There ${onHandAll === 1 ? "is" : "are"} ${onHandAll} now.`}
            </Txt>
          </Card>

          <Warn text={warn} />
          <MainButton label={nothing ? (a ? "مفيش تغيير" : "Nothing changed") : a ? "احفظ التعديلات" : "Save changes"} disabled={nothing} busy={busy === "save"} onPress={save} />

          <Card>
            <Label>{a ? "الصورة" : "Photo"}</Label>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
              <Thumb uri={photo} size={64} />
              <Pill icon="camera" busy={busy === "photo"} label={photo ? (a ? "صوّر تاني" : "Retake") : a ? "صوّر العلبة" : "Photograph the box"} onPress={photograph} />
            </View>
          </Card>

          {others.length ? (
            <Card>
              <Label>{a ? "انقل لدرج تاني" : "Move to another drawer"}</Label>
              <Press onPress={() => setPicking(true)} accessibilityLabel={a ? "اختار الدرج" : "Choose the drawer"} style={{ height: 52, borderRadius: 14, borderWidth: 1, borderColor: toDrawer ? "#111318" : "#E2E8F0", backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", paddingHorizontal: 14 }}>
                <Txt size={15} weight="600" color={toDrawer ? "#0F172A" : "#94A3B8"} style={{ flex: 1 }} numberOfLines={1}>
                  {toDrawer ? `${maps.drawers.get(toDrawer)?.code} · ${drawerName(maps.drawers.get(toDrawer), a)}` : a ? "اختار الدرج…" : "Choose the drawer…"}
                </Txt>
                <Txt size={14} color="#64748B">
                  ▾
                </Txt>
              </Press>
              {toDrawer ? <Pill dark busy={busy === "move"} label={a ? `انقل لـ ${maps.drawers.get(toDrawer)?.code}` : `Move to ${maps.drawers.get(toDrawer)?.code}`} onPress={move} /> : null}
              <Txt size={13} lh={1.4} color="#64748B">
                {a ? "بيتنقل بالكمية اللي عليه. النقل مش استهلاك." : "It goes with what is on it. Moving is not usage."}
              </Txt>
            </Card>
          ) : null}

          {asking ? (
            <View style={{ borderRadius: 18, borderWidth: 1, borderColor: "#FECACA", backgroundColor: "#FEF2F2", padding: 14, gap: 12 }}>
              <Txt size={14} lh={1.5} color="#7F1D1D">
                {line.qty > 0
                  ? a
                    ? `السطر ده لسه عليه ${line.qty} ${unitNow}. لو مسحته هيتحسبوا مستهلكين، والمسح هيتسجل باسمك.`
                    : `This row still has ${line.qty} ${unitNow}. Deleting it writes them off: they will count as used, and the delete is recorded under your name.`
                  : a
                    ? "تمسح السطر ده من الدرج؟ مفيش عليه كمية. المسح هيتسجل باسمك."
                    : "Delete this row from the drawer? There is nothing on it. The delete is recorded under your name."}
              </Txt>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Press accessibilityLabel={a ? "أيوه، امسح" : "Yes, delete"} onPress={remove} disabled={!!busy} style={{ height: 44, paddingHorizontal: 16, borderRadius: 22, backgroundColor: "#B91C1C", justifyContent: "center" }}>
                  <Txt size={14} weight="700" color="#FFFFFF">
                    {busy === "delete" ? "…" : a ? "أيوه، امسح" : "Yes, delete"}
                  </Txt>
                </Press>
                <Pill label={a ? "خلّيه" : "Keep it"} onPress={() => setAsking(false)} />
              </View>
            </View>
          ) : (
            <View style={{ flexDirection: "row" }}>
              <Pill danger label={a ? "امسح من الدرج ده" : "Delete from this drawer"} onPress={() => setAsking(true)} />
            </View>
          )}
        </ScrollView>
      </Sheet>
      {picking ? (
        <PickSheet
          a={a}
          title={a ? "انقل لدرج تاني" : "Move to another drawer"}
          picked={toDrawer}
          options={others.map((d) => ({ id: d.id, tag: d.code, label: drawerName(d, a), sub: a ? d.roomAr || d.roomEn : d.roomEn || d.roomAr }))}
          onPick={(id) => {
            setToDrawer(id);
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      ) : null}
      {unitOpen ? (
        <UnitPick
          a={a}
          unit={f.unit}
          onPick={(u) => {
            set({ unit: u });
            setUnitOpen(false);
          }}
          onClose={() => setUnitOpen(false)}
        />
      ) : null}
    </>
  );
}

/** Pick from the catalogue, or type the clinic's own item; it lands in this drawer. */
export function AddItemSheet({ ctx, drawer, onClose }: { ctx: StockCtx; drawer: StockDrawer; onClose: () => void }) {
  const { snap, a, lang, store } = ctx;
  const insets = useSafeAreaInsets();
  const [own, setOwn] = useState(false);
  const [q, setQ] = useState("");
  const [f, setF] = useState({ nameAr: "", nameEn: "", unit: "box", per: "", qty: "" });
  const [busy, setBusy] = useState("");
  const [warn, setWarn] = useState("");
  const [unitOpen, setUnitOpen] = useState(false);
  const close = a ? "اقفل" : "Close";
  const have = new Set(snap.items.map((i) => i.catalogKey).filter(Boolean));
  const hits = catalogHits(q, 40);
  const named = !!(f.nameAr.trim() || f.nameEn.trim());

  const done = () => {
    say(a ? "اتضاف للدرج." : "Added to this drawer.");
    onClose();
  };

  const addCatalog = async (key: string) => {
    if (busy) return;
    const move = addFromCatalog(snap, drawer.id, key);
    if (move.kind === "already") return say(a ? "موجود في الدرج ده." : "Already in this drawer.");
    if (move.kind === "noBrand") return setWarn(a ? "الصنف ده مفيش له ماركة تتحط." : "That item has no brand to place.");
    setBusy(key);
    setWarn("");
    const res = await store.call(move.kind === "line" ? "add-line" : "add-item", move.body);
    setBusy("");
    if (!res.ok) return setWarn(stockErrorText(res, lang));
    done();
  };

  const addOwn = async () => {
    if (busy || !named) return;
    setBusy("own");
    setWarn("");
    const res = await store.call("add-item", ownItemBody(f, drawer));
    setBusy("");
    if (!res.ok) return setWarn(stockErrorText(res, lang));
    done();
  };

  return (
    <>
    <Sheet onClose={onClose} label={close}>
      <SheetHead title={a ? "ضيف صنف" : "Add an item"} sub={`${drawer.code} · ${drawerName(drawer, a)}`} onClose={onClose} closeLabel={close} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 + insets.bottom }} keyboardShouldPersistTaps="handled">
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Chip grow on={!own} onPress={() => setOwn(false)} label={a ? "من الكتالوج" : "From the catalogue"} />
          <Chip grow on={own} onPress={() => setOwn(true)} label={a ? "صنف من عندي" : "My own item"} />
        </View>
        <Warn text={warn} />
        {!own ? (
          <>
            <SearchBox a={a} value={q} onChange={setQ} placeholder={a ? "دوّر: فلو، بوند، جلافز…" : "Search: bond, gloves, فلو…"} />
            <View style={{ borderRadius: 16, backgroundColor: "#FFFFFF", overflow: "hidden" }}>
              {hits.map((c, i) => (
                <Press key={c.key} onPress={() => addCatalog(c.key)} disabled={!!busy} accessibilityLabel={a ? c.ar : c.en} style={{ minHeight: 56, paddingHorizontal: 14, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 10, borderTopWidth: i ? 1 : 0, borderTopColor: "#F1F5F9" }}>
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Txt size={15} weight="600" numberOfLines={1}>
                      {a ? c.ar : c.en}
                    </Txt>
                    <Txt size={13} color="#64748B" numberOfLines={1}>
                      {have.has(c.key) ? (a ? "في الدولاب" : "in the cupboard") : a ? c.en : c.ar}
                    </Txt>
                  </View>
                  <Txt size={14} weight="700" color="#0F172A">
                    {busy === c.key ? "…" : "+"}
                  </Txt>
                </Press>
              ))}
              {!hits.length ? (
                <View style={{ padding: 18 }}>
                  <Txt size={14} color="#64748B" center>
                    {a ? "مش في الكتالوج. دوس «صنف من عندي»." : "Not in the catalogue. Tap “My own item”."}
                  </Txt>
                </View>
              ) : null}
            </View>
          </>
        ) : (
          <>
            <Card>
              <TextBox a={a} label={a ? "اسم الصنف" : "Name (Arabic)"} value={f.nameAr} onChange={(v) => setF({ ...f, nameAr: v })} />
              <TextBox a={a} ltr label={a ? "الاسم بالإنجليزي (اختياري)" : "Name (English)"} value={f.nameEn} onChange={(v) => setF({ ...f, nameEn: v })} />
              <UnitBox a={a} unit={f.unit} onOpen={() => setUnitOpen(true)} />
              <TextBox a={a} ltr label={a ? "الوحدة فيها إيه" : "What one unit holds"} value={f.per} onChange={(v) => setF({ ...f, per: v })} placeholder="50 pcs" />
              <TextBox a={a} ltr keyboard="number-pad" max={5} label={a ? "كام دلوقتي" : "How many now"} value={f.qty} onChange={(v) => setF({ ...f, qty: v })} placeholder="0" />
            </Card>
            <MainButton label={named ? (a ? "ضيف" : "Add") : a ? "لسه ناقص: اسم الصنف" : "Still needed: the item's name"} disabled={!named} busy={busy === "own"} onPress={addOwn} />
          </>
        )}
      </ScrollView>
    </Sheet>
    {unitOpen ? (
      <UnitPick
        a={a}
        unit={f.unit}
        onPick={(u) => {
          setF({ ...f, unit: u });
          setUnitOpen(false);
        }}
        onClose={() => setUnitOpen(false)}
      />
    ) : null}
    </>
  );
}

/** A brand of an item already in this drawer, added by hand (without a delivery). */
export function AddBrandSheet({ ctx, drawer, onClose }: { ctx: StockCtx; drawer: StockDrawer; onClose: () => void }) {
  const { snap, maps, a, lang, store } = ctx;
  const insets = useSafeAreaInsets();
  const itemIds = [...new Set(snap.lines.filter((l) => l.drawerId === drawer.id).map((l) => l.itemId))];
  // With several items in the drawer nothing is picked for the person: a list that starts on its
  // first line files the brand under whatever happens to be first.
  const [f, setF] = useState({ itemId: itemIds.length === 1 ? itemIds[0] : "", brand: "", product: "", spec: "", barcode: "", qty: "" });
  const [busy, setBusy] = useState(false);
  const [warn, setWarn] = useState("");
  const close = a ? "اقفل" : "Close";
  const missing = [!f.itemId ? (a ? "الصنف" : "the item") : "", !f.brand.trim() ? (a ? "الماركة" : "the brand") : ""].filter(Boolean);

  const add = async () => {
    if (busy || missing.length) return;
    setBusy(true);
    setWarn("");
    const res = await store.call("add-variant", brandBody(f, drawer.id));
    setBusy(false);
    if (!res.ok) return setWarn(stockErrorText(res, lang));
    say(a ? "اتضافت الماركة." : "Brand added.");
    onClose();
  };

  return (
    <Sheet onClose={onClose} label={close}>
      <SheetHead title={a ? "ضيف ماركة" : "Add a brand"} sub={`${drawer.code} · ${drawerName(drawer, a)}`} onClose={onClose} closeLabel={close} />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 + insets.bottom }} keyboardShouldPersistTaps="handled">
        <Card>
          <Label>{a ? "لأي صنف" : "Of which item"}</Label>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {itemIds.map((id) => (
              <Chip key={id} on={f.itemId === id} onPress={() => setF({ ...f, itemId: id })} label={itemName(maps.items.get(id), a) || id} />
            ))}
          </View>
        </Card>
        <Card>
          <TextBox a={a} ltr label={a ? "الماركة" : "Brand"} value={f.brand} onChange={(v) => setF({ ...f, brand: v })} placeholder="3M" />
          <TextBox a={a} ltr label={a ? "المنتج" : "Product"} value={f.product} onChange={(v) => setF({ ...f, product: v })} placeholder="Filtek Z350" />
          <TextBox a={a} ltr label={a ? "اللون / المقاس" : "Shade / size"} value={f.spec} onChange={(v) => setF({ ...f, spec: v })} placeholder="A2" />
          <TextBox a={a} ltr keyboard="number-pad" max={32} label={a ? "الباركود (اختياري)" : "Barcode (optional)"} value={f.barcode} onChange={(v) => setF({ ...f, barcode: v })} />
          <TextBox a={a} ltr keyboard="number-pad" max={5} label={a ? "كام هنا دلوقتي" : "How many here now"} value={f.qty} onChange={(v) => setF({ ...f, qty: v })} placeholder="0" />
        </Card>
        <Warn text={warn} />
        <MainButton label={missing.length ? `${a ? "لسه ناقص: " : "Still needed: "}${missing.join(a ? "، " : ", ")}` : a ? "ضيف" : "Add"} disabled={!!missing.length} busy={busy} onPress={add} />
      </ScrollView>
    </Sheet>
  );
}
