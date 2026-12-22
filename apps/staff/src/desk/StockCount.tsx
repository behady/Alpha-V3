/**
 * The Count tab: the walk through the whole cupboard, as the website's count does it. Drawers in
 * code order, one screen each, with the last count filled in; change only what moved and press
 * Next. The whole walk is saved as ONE count, so a drawer passed without a change is recorded at
 * exactly what it held. "Used" on the review is worked out (last + delivered − today), never typed.
 *
 * The walk is kept on the phone as it goes — the numbers and which drawer — so a locked phone or
 * a look at another page carries on from where it stopped.
 */
import { useState } from "react";
import { Image, View } from "react-native";

import { useCountDraft } from "~/data/useStock";
import { drawerLines, drawerName, stockErrorText, typed, walkChanges } from "~/logic/desk/stock";
import { dayShort } from "~/logic/format";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

import type { StockCtx } from "./Stock";
import { CodeBadge, LowTag, MainButton, Notice, Pill, Stepper, Thumb, Warn } from "./StockParts";

export function CountWalk({ ctx, onCupboard }: { ctx: StockCtx; onCupboard: () => void }) {
  const { snap, maps, a, lang, today, rights, store } = ctx;
  const drawers = snap.drawers;
  const kept = useCountDraft("walk", today, snap.lines.map((l) => l.id));
  const [busy, setBusy] = useState(false);
  const [warn, setWarn] = useState("");
  const [saved, setSaved] = useState<null | { changed: number }>(null);

  if (!rights.count) return <Notice text={a ? "العدّ محتاج صلاحية «تعديل المخزون»." : "Counting needs the “edit stock” permission."} />;

  if (saved) {
    return (
      <View style={{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 20, gap: 12 }}>
        <Txt m size={22} weight="700">
          {a ? "اتحفظ. شكراً." : "Saved. Thank you."}
        </Txt>
        <Txt size={15} lh={1.5} color="#475569">
          {a
            ? `${saved.changed} سطر اتغير. الاستهلاك اتحسب من آخر عدّ والتوريدات وأرقام النهارده.`
            : `${saved.changed} line${saved.changed === 1 ? "" : "s"} changed. Usage is now worked out from the last count, the deliveries and today's numbers.`}
        </Txt>
        <View style={{ flexDirection: "row" }}>
          <Pill dark label={a ? "ارجع للدولاب" : "Back to the cupboard"} onPress={onCupboard} />
        </View>
      </View>
    );
  }

  if (!kept.ready) return null;

  const values = kept.values;
  const i = Math.min(drawers.length, Math.max(0, kept.step));
  const go = (n: number) => {
    setWarn("");
    kept.set({ values, step: n });
  };
  const last = snap.counts[snap.counts.length - 1];

  // --- the review ---------------------------------------------------------------------------
  if (i >= drawers.length) {
    const changes = walkChanges(snap, values, today);
    const save = async () => {
      if (busy) return;
      setBusy(true);
      setWarn("");
      const res = await store.call<{ changed?: number }>("save-count", { date: today, values, scope: "all" });
      setBusy(false);
      if (!res.ok) return setWarn(stockErrorText(res, lang));
      kept.clear();
      setSaved({ changed: typeof res.data.changed === "number" ? res.data.changed : changes.length });
      say(a ? "اتحفظ العدّ." : "Count saved.");
    };
    return (
      <>
        <View style={{ gap: 4 }}>
          <Txt size={13} weight="600" color="#64748B">
            {a ? "العدّ · مراجعة" : "Count · review"}
          </Txt>
          <Txt m size={20} weight="700">
            {`${changes.length} ${a ? "سطر اتغير" : changes.length === 1 ? "line changed" : "lines changed"}${last ? ` ${a ? "من" : "since"} ${dayShort(last.date, lang)}` : ""}`}
          </Txt>
          <Txt size={14} lh={1.45} color="#475569">
            {a ? "الباقي اتأكد إنه زي ما هو. «المستخدم» محسوب مش مكتوب." : "Everything else is confirmed as unchanged. “Used” is worked out, not typed."}
          </Txt>
        </View>
        <View style={{ backgroundColor: "#FFFFFF", borderRadius: 20, overflow: "hidden" }}>
          {changes.map((c, k) => {
            const l = snap.lines.find((x) => x.id === c.lineId)!;
            const d = maps.drawers.get(l.drawerId);
            const row = drawerLines(snap, maps, l.drawerId, a).find((r) => r.id === c.lineId);
            return (
              <View key={c.lineId} style={{ paddingHorizontal: 14, paddingVertical: 10, gap: 6, borderTopWidth: k ? 1 : 0, borderTopColor: "#F1F5F9" }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  {d ? <CodeBadge code={d.code} /> : null}
                  <Txt size={15} weight="600" style={{ flex: 1 }} numberOfLines={1}>
                    {row?.title || ""}
                  </Txt>
                </View>
                {row?.sub ? (
                  <Txt size={13} color="#475569" numberOfLines={1}>
                    {row.sub}
                  </Txt>
                ) : null}
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                  <Txt size={13} color="#64748B">{`${a ? "آخر" : "Last"} ${c.before}${c.delivered ? ` · ${a ? "اتورّد" : "delivered"} ${c.delivered}` : ""}`}</Txt>
                  <View style={{ paddingHorizontal: 8, height: 24, borderRadius: 8, backgroundColor: "#FACC15", justifyContent: "center" }}>
                    <Txt m size={14} weight="700" color="#1A1206">{`${a ? "النهارده" : "Today"} ${c.after}`}</Txt>
                  </View>
                  <Txt size={13} weight="600">{`${a ? "المستخدم" : "Used"} ${c.used}`}</Txt>
                </View>
              </View>
            );
          })}
          {!changes.length ? (
            <View style={{ padding: 16 }}>
              <Txt size={14} lh={1.45} color="#64748B">
                {a ? "مفيش تغييرات. الحفظ بيسجل إن كل الأدراج اتراجعت النهارده." : "No changes. Saving records that every drawer was checked today."}
              </Txt>
            </View>
          ) : null}
        </View>
        <Warn text={warn} />
        <MainButton yellow label={a ? "احفظ العدّ" : "Save count"} onPress={save} busy={busy} />
        <View style={{ flexDirection: "row" }}>
          <Pill label={a ? "رجوع" : "Back"} onPress={() => go(drawers.length - 1)} disabled={busy} />
        </View>
      </>
    );
  }

  // --- one drawer of the walk -----------------------------------------------------------------
  const d = drawers[i];
  const rows = drawerLines(snap, maps, d.id, a);
  const typedCount = Object.keys(values).length;
  return (
    <>
      {kept.restored && (typedCount > 0 || i > 0) ? (
        <View style={{ borderRadius: 16, borderWidth: 1, borderColor: "#FACC15", backgroundColor: "#FFFFFF", padding: 12, gap: 8 }}>
          <Txt size={14} lh={1.45} color="#475569">
            {`${a ? "بنكمّل من حيث وقفت." : "Carrying on from where you stopped."}${typedCount ? (a ? ` ${typedCount} رقم كتبتهم لسه موجودين.` : ` ${typedCount} number${typedCount === 1 ? "" : "s"} you typed ${typedCount === 1 ? "is" : "are"} still here.`) : ""}`}
          </Txt>
          <View style={{ flexDirection: "row" }}>
            <Pill label={a ? "ابدأ من الأول" : "Start over"} onPress={kept.clear} />
          </View>
        </View>
      ) : null}

      <View style={{ gap: 6 }}>
        <Txt size={13} weight="600" color="#64748B">
          {`${a ? "درج" : "Drawer"} ${i + 1} ${a ? "من" : "of"} ${drawers.length}`}
        </Txt>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
          <CodeBadge code={d.code} big />
          <Txt m size={20} weight="700" style={{ flex: 1 }} numberOfLines={2}>
            {drawerName(d, a)}
          </Txt>
        </View>
        <Txt size={14} lh={1.45} color="#475569">
          {`${[a ? d.roomAr || d.roomEn : d.roomEn || d.roomAr, d.cabinetWhere].filter(Boolean).join(" · ")}. ${a ? "آخر عدّ متكتب. غيّر اللي اتحرك بس ودوس التالي؛ عدّ العلب مش القطع." : "The last count is filled in. Change only what moved, then press Next; count boxes, not pieces."}`}
        </Txt>
        <View style={{ height: 6, borderRadius: 3, backgroundColor: "#E2E8F0", overflow: "hidden", flexDirection: "row" }}>
          <View style={{ width: `${Math.round(((i + 1) / drawers.length) * 100)}%`, backgroundColor: "#111318" }} />
        </View>
      </View>

      {d.photoUrl ? <Image source={{ uri: d.photoUrl }} accessibilityLabel={a ? "صورة الدرج" : "Photo of the drawer"} style={{ width: "100%", height: 140, borderRadius: 16, backgroundColor: "#E2E8F0" }} /> : null}

      {rows.map((r) => {
        const cur = values[r.id] ?? r.qty;
        const changed = cur !== r.qty;
        return (
          <View key={r.id} style={{ backgroundColor: "#FFFFFF", borderRadius: 18, padding: 12, flexDirection: "row", alignItems: "center", gap: 10, borderWidth: 1, borderColor: changed ? "#FACC15" : "#FFFFFF" }}>
            <Thumb uri={r.photoUrl} />
            <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
              <Txt size={15} weight="700" numberOfLines={2}>
                {r.title}
              </Txt>
              <Txt size={13} color="#475569" numberOfLines={2}>
                {r.sub}
              </Txt>
              {r.low ? <LowTag kind={r.low} a={a} /> : null}
            </View>
            <View style={{ alignItems: "center", gap: 2 }}>
              <Stepper value={cur} onChange={(n) => kept.set({ values: typed(values, r.id, r.qty, n), step: i })} changed={changed} label={`${r.title} ${r.sub}`.trim()} />
              <Txt size={12} color="#64748B">
                {changed ? `${a ? "كان" : "was"} ${r.qty} · ${r.unit}` : r.unit}
              </Txt>
            </View>
          </View>
        );
      })}
      {!rows.length ? <Notice text={a ? "الدرج ده فاضي. دوس التالي." : "This drawer is empty. Press Next."} /> : null}

      <View style={{ flexDirection: "row", gap: 10, alignItems: "center" }}>
        <Pill label={a ? "رجوع" : "Back"} onPress={() => go(i - 1)} disabled={i === 0} />
        <View style={{ flex: 1 }}>
          <MainButton label={i === drawers.length - 1 ? (a ? "راجع واحفظ" : "Review and save") : a ? "التالي" : "Next"} onPress={() => go(i + 1)} />
        </View>
      </View>
    </>
  );
}
