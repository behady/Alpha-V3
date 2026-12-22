/**
 * One drawer of the cupboard, opened from the Stock page: its rows A to Z, each with its number.
 * Changing the numbers and pressing Save count IS a count — of this drawer, today (the website's
 * drawer page does the same). Numbers typed and not saved stay on the phone until saved or undone.
 * With `inventory.add` a row can be edited, moved or removed, and an item or a brand added here.
 */
import { useState } from "react";
import { Image, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { takeShot, uploadStockPhoto } from "~/data/media";
import { useCountDraft } from "~/data/useStock";
import { changedIn, drawerLines, stockErrorText, typed, type LineRow } from "~/logic/desk/stock";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

import { Sheet, SheetHead } from "./Patients";
import type { StockCtx } from "./Stock";
import { AddBrandSheet, AddItemSheet, EditLineSheet } from "./StockEdit";
import { LowTag, MainButton, Pill, Stepper, Thumb, Warn } from "./StockParts";

export function DrawerSheet({ ctx, drawerId, onClose }: { ctx: StockCtx; drawerId: string; onClose: () => void }) {
  const { snap, maps, a, lang, today, rights, clinicId, store } = ctx;
  const insets = useSafeAreaInsets();
  const drawer = maps.drawers.get(drawerId)!;
  const rows = drawerLines(snap, maps, drawerId, a);
  const kept = useCountDraft(`drawer:${drawerId}`, today, rows.map((r) => r.id));
  const changed = changedIn(rows, kept.values);
  const [busy, setBusy] = useState<"" | "count" | "photo">("");
  const [warn, setWarn] = useState("");
  const [editing, setEditing] = useState("");
  const [adding, setAdding] = useState<"" | "item" | "brand">("");
  const close = a ? "اقفل" : "Close";

  const save = async () => {
    if (busy) return;
    setBusy("count");
    setWarn("");
    const res = await store.call("save-count", { date: today, values: kept.values, scope: drawerId });
    setBusy("");
    if (!res.ok) return setWarn(stockErrorText(res, lang));
    kept.clear();
    say(a ? "اتحفظ. الدرج ده اتعدّ النهارده." : "Saved. This drawer is counted for today.");
  };

  const photograph = async () => {
    if (busy) return;
    const shot = await takeShot("photo");
    if (!shot) return;
    setBusy("photo");
    setWarn("");
    try {
      const url = await uploadStockPhoto(clinicId, "drawer", drawer.id, shot);
      const res = await store.call("set-photo", { kind: "drawer", id: drawer.id, photoUrl: url });
      if (!res.ok) setWarn(stockErrorText(res, lang));
      else say(a ? "اتحفظت صورة الدرج." : "Drawer photo saved.");
    } catch {
      setWarn(a ? "الصورة ما اترفعتش. جرّب تاني." : "The photo did not upload. Try again.");
    }
    setBusy("");
  };

  const where = [a ? drawer.roomAr || drawer.roomEn : drawer.roomEn || drawer.roomAr, `${a ? "دولاب" : "Cabinet"} ${drawer.cabinetLetter}`, drawer.cabinetWhere].filter(Boolean).join(" · ");

  return (
    <>
      <Sheet onClose={onClose} label={close}>
        <SheetHead title={`${drawer.code} · ${a ? drawer.nameAr || drawer.nameEn : drawer.nameEn || drawer.nameAr}`} sub={where} onClose={onClose} closeLabel={close} />
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 32 + (changed ? 0 : insets.bottom) }} keyboardShouldPersistTaps="handled">
          {drawer.photoUrl ? <Image source={{ uri: drawer.photoUrl }} accessibilityLabel={a ? "صورة الدرج" : "Photo of the drawer"} style={{ width: "100%", height: 150, borderRadius: 16, backgroundColor: "#E2E8F0" }} /> : null}
          {drawer.tracked ? (
            <Txt size={13} lh={1.45} color="#475569">
              {a ? "درج لكل مريض: الزرعات والجرافت بتتسجّل «اتستخدم لمريض» من الموقع." : "Per-patient drawer: implants and grafts are recorded as “Used on a patient” on the website."}
            </Txt>
          ) : rights.count && rows.length ? (
            <Txt size={13} lh={1.45} color="#475569">
              {a ? "اكتب عندك كام ودوس احفظ العدّ. عدّ العلب مش القطع." : "Type how many you have, then press Save count. Count boxes, not pieces."}
            </Txt>
          ) : null}

          {rows.map((r) => (
            <RowCard
              key={r.id}
              r={r}
              a={a}
              value={kept.values[r.id] ?? r.qty}
              canCount={rights.count && kept.ready}
              canManage={rights.manage}
              onType={(n) => kept.set({ values: typed(kept.values, r.id, r.qty, n), step: 0 })}
              onEdit={() => setEditing(r.id)}
            />
          ))}
          {!rows.length ? (
            <View style={{ backgroundColor: "#FFFFFF", borderRadius: 18, padding: 20 }}>
              <Txt size={15} color="#64748B" center>
                {a ? "لسه مفيش حاجة هنا." : "Nothing lives here yet."}
              </Txt>
            </View>
          ) : null}

          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {rights.manage ? <Pill icon="plus" label={a ? "ضيف صنف هنا" : "Add an item here"} onPress={() => setAdding("item")} /> : null}
            {rights.manage && rows.length ? <Pill icon="plus" label={a ? "ضيف ماركة" : "Add a brand"} onPress={() => setAdding("brand")} /> : null}
            {rights.count ? <Pill icon="camera" busy={busy === "photo"} label={drawer.photoUrl ? (a ? "صوّر الدرج تاني" : "Retake the drawer photo") : a ? "صوّر الدرج" : "Photograph the drawer"} onPress={photograph} /> : null}
          </View>
          <Warn text={warn} />
        </ScrollView>

        {changed > 0 ? (
          <View style={{ backgroundColor: "#111318", paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12 + insets.bottom, gap: 10 }}>
            <Txt size={14} color="#FFFFFF">
              {`${changed} ${a ? "اتغير في الدرج ده" : "changed in this drawer"}${kept.restored ? (a ? " · اتكتبوا قبل كده ولسه ما اتحفظوش" : " · typed earlier, not saved yet") : ""}`}
            </Txt>
            <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
              <Pill label={a ? "تراجع" : "Undo"} onPress={kept.clear} disabled={busy === "count"} />
              <View style={{ flex: 1 }}>
                <MainButton yellow label={a ? "احفظ العدّ" : "Save count"} onPress={save} busy={busy === "count"} />
              </View>
            </View>
          </View>
        ) : null}
      </Sheet>
      {editing && rows.some((r) => r.id === editing) ? <EditLineSheet ctx={ctx} lineId={editing} onClose={() => setEditing("")} /> : null}
      {adding === "item" ? <AddItemSheet ctx={ctx} drawer={drawer} onClose={() => setAdding("")} /> : null}
      {adding === "brand" ? <AddBrandSheet ctx={ctx} drawer={drawer} onClose={() => setAdding("")} /> : null}
    </>
  );
}

function RowCard({ r, a, value, canCount, canManage, onType, onEdit }: { r: LineRow; a: boolean; value: number; canCount: boolean; canManage: boolean; onType: (n: number) => void; onEdit: () => void }) {
  const changed = value !== r.qty;
  return (
    <View style={{ backgroundColor: "#FFFFFF", borderRadius: 18, padding: 12, gap: 10, borderWidth: 1, borderColor: changed ? "#FACC15" : "#FFFFFF" }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
        <Thumb uri={r.photoUrl} />
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Txt size={15} weight="700" numberOfLines={2}>
            {r.title}
          </Txt>
          <Txt size={13} color="#475569" numberOfLines={2}>
            {r.sub}
          </Txt>
          {r.low ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
              <LowTag kind={r.low} a={a} />
              <Txt size={12} color="#64748B">
                {r.lowNote}
              </Txt>
            </View>
          ) : null}
        </View>
        {canCount ? (
          <View style={{ alignItems: "center", gap: 2 }}>
            <Stepper value={value} onChange={onType} changed={changed} label={`${r.title} ${r.sub}`.trim()} />
            <Txt size={12} color="#64748B">
              {changed ? `${a ? "كان" : "was"} ${r.qty} · ${r.unit}` : r.unit}
            </Txt>
          </View>
        ) : (
          <View style={{ alignItems: "flex-end" }}>
            <Txt m size={20} weight="700">
              {String(r.qty)}
            </Txt>
            <Txt size={12} color="#64748B">
              {r.unit}
            </Txt>
          </View>
        )}
      </View>
      {canManage ? (
        <View style={{ flexDirection: "row", borderTopWidth: 1, borderTopColor: "#F1F5F9", paddingTop: 8 }}>
          <Pill icon="pencil" label={a ? "تعديل" : "Edit"} onPress={onEdit} />
        </View>
      ) : null}
    </View>
  );
}
