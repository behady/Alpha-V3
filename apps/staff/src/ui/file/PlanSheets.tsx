/**
 * The Plan tab's three overlays — design/prototype/Profile.dc.html: one option opened, the start of
 * an agreed treatment, and the options shown to the patient side by side.
 */
import { useEffect, useRef, useState } from "react";
import { Animated, BackHandler, Easing, Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useSession } from "~/data/SessionProvider";
import type { OptionSheetView, ShowCard, StartJob } from "~/logic/plan";
import { fonts } from "~/theme";

import { Icon } from "../Icon";
import { Press } from "../Press";
import { Sheet } from "../Sheet";
import { Spinner } from "../Spinner";
import { sheetShown } from "../Toast";
import { Tooth } from "../Tooth";
import { Txt, alignFor } from "../Txt";
import { cardShadow } from "./Bits";
import { PILL } from "./PlanTab";

const fill = { position: "absolute", top: 0, bottom: 0, left: 0, right: 0 } as const;

/** Android's back button closes the overlay instead of leaving the file. */
function useBack(onClose: () => void) {
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      close.current();
      return true;
    });
    return () => back.remove();
  }, []);
}

const Problem = ({ text }: { text: string }) =>
  text ? (
    <Txt size={14} weight="600" color="#B91C1C" center lh={1.4} accessibilityRole="alert">
      {text}
    </Txt>
  ) : null;

// ── One option ───────────────────────────────────────────────────────────────

export function OptionSheet({
  view,
  busy: busyKey,
  error,
  onClose,
  onRename,
  onAddStep,
  onStart,
  onCopy,
  onSend,
  onRemove,
}: {
  view: OptionSheetView;
  /** "" or what is being saved: an option id (agreeing), "copy", "send", "remove", "name". */
  busy: string;
  error: string;
  onCopy: () => void;
  onSend: () => void;
  onRemove: () => void;
  onClose: () => void;
  onRename: (name: string) => void;
  onAddStep: () => void;
  onStart: () => void;
}) {
  const { lang } = useSession();
  const ar = lang === "ar";
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState<string | null>(null);
  const rise = useRef(new Animated.Value(0)).current;
  const busy = !!busyKey;
  const agreeing = busy && !["copy", "send", "remove", "name"].includes(busyKey);
  useBack(onClose);
  useEffect(() => {
    sheetShown(true);
    // Prototype: slides up from the bottom, .35s.
    Animated.timing(rise, { toValue: 1, duration: 350, easing: Easing.bezier(0.2, 0.8, 0.2, 1), useNativeDriver: Platform.OS !== "web" }).start();
    return () => sheetShown(false);
  }, [rise]);
  const look = PILL[view.pill];
  const saveName = () => {
    if (draft !== null && draft.trim() && draft.trim() !== view.title) onRename(draft);
    setDraft(null);
  };
  return (
    <View accessibilityViewIsModal style={[fill, { zIndex: 20, backgroundColor: "rgba(17,19,24,0.44)" }]}>
      <Press onPress={onClose} accessibilityLabel={ar ? "إغلاق" : "Close"} style={{ height: insets.top + 40 }} />
      <Animated.View style={{ flex: 1, borderTopLeftRadius: 24, borderTopRightRadius: 24, backgroundColor: "#F5F6F8", overflow: "hidden", transform: [{ translateY: rise.interpolate({ inputRange: [0, 1], outputRange: [600, 0] }) }] }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 12, padding: 16, backgroundColor: "#FFFFFF", borderBottomWidth: 1, borderBottomColor: "#EEF2F6" }}>
          <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: look.badge, alignItems: "center", justifyContent: "center" }}>
            <Txt m size={18} weight="700" color={look.badgeInk}>
              {view.letter}
            </Txt>
          </View>
          <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
            {draft !== null ? (
              <View style={{ flexDirection: "row", gap: 8, alignItems: "center" }}>
                <TextInput
                  value={draft}
                  onChangeText={setDraft}
                  autoFocus
                  onSubmitEditing={saveName}
                  accessibilityLabel={ar ? "اسم الاختيار" : "Option name"}
                  placeholder={ar ? "سمِّ هذا الاختيار" : "Name this option"}
                  placeholderTextColor="#94A3B8"
                  style={[{ flex: 1, minWidth: 0, height: 44, paddingHorizontal: 12, borderRadius: 12, borderWidth: 2, borderColor: "#FACC15", backgroundColor: "#FFFBEB", fontFamily: fonts.bodySemi, fontSize: 16, color: "#0F172A", textAlign: ar ? "right" : "left" }, Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null]}
                />
                <Press onPress={saveName} style={{ height: 44, paddingHorizontal: 14, borderRadius: 12, backgroundColor: "#111318", justifyContent: "center" }}>
                  <Txt weight="600" color="#FFFFFF">
                    {ar ? "حفظ" : "Save"}
                  </Txt>
                </Press>
              </View>
            ) : (
              <Press onPress={() => setDraft(view.title)} disabled={!view.canEdit} accessibilityLabel={ar ? "تغيير اسم الاختيار" : "Rename this option"} style={{ flexDirection: "row", alignItems: "center", gap: 8, minHeight: 32 }}>
                <Txt m size={18} weight="700" lh={1.2} style={{ flexShrink: 1 }}>
                  {view.title}
                </Txt>
                {view.canEdit ? <Icon name="pencil" size={16} color="#94A3B8" width={2.2} /> : null}
              </Press>
            )}
          </View>
          <Press onPress={onClose} accessibilityLabel={ar ? "إغلاق" : "Close"} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#F1F5F9", alignItems: "center", justifyContent: "center" }}>
            <Icon name="x" size={18} width={2.4} />
          </Press>
        </View>

        <ScrollView style={{ flex: 1 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 12 }}>
          {view.locked ? (
            <View style={{ paddingVertical: 12, paddingHorizontal: 16, borderRadius: 16, backgroundColor: "#DCFCE7" }}>
              <Txt lh={1.5} color="#166534">
                {ar ? "المريض اختار هذا الاختيار. خطواته موجودة في «لم يُنفذ بعد»." : "The patient chose this option. Its steps are in \"Still to do\"."}
              </Txt>
            </View>
          ) : null}
          {!view.visits.length ? (
            <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 16 }, cardShadow]}>
              <Txt color="#94A3B8">{ar ? "لا توجد خطوات بعد." : "No steps yet."}</Txt>
            </View>
          ) : null}
          {view.visits.map((v) => (
            <View key={v.label} style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 16, gap: 4 }, cardShadow]}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
                <Txt m weight="700">
                  {v.label}
                </Txt>
                <Txt size={13} color="#64748B">
                  {v.when}
                </Txt>
              </View>
              {v.steps.map((s) => (
                <View key={s.key} style={{ flexDirection: "row", alignItems: "center", gap: 12, minHeight: 56, paddingStart: 4 }}>
                  <View style={{ minWidth: 48, height: 28, paddingHorizontal: 8, borderRadius: 8, backgroundColor: "#FEF3C7", alignItems: "center", justifyContent: "center" }}>
                    <Txt m size={13} weight="700" color="#7A5C00" numberOfLines={1}>
                      {s.tooth}
                    </Txt>
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Txt lh={1.35}>{s.name}</Txt>
                    {s.price ? (
                      <Txt size={13} color="#64748B">
                        {s.price}
                      </Txt>
                    ) : null}
                    {s.note ? (
                      <Txt size={13} color="#475569" lh={1.45} numberOfLines={3}>
                        {s.note}
                      </Txt>
                    ) : null}
                  </View>
                </View>
              ))}
            </View>
          ))}
          {view.canEdit ? (
            <Press onPress={onAddStep} style={{ height: 52, borderRadius: 16, borderWidth: 1.5, borderStyle: "dashed", borderColor: "#CBD5E1", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
              <Txt weight="600">{ar ? "+ أضف خطوة" : "+ Add a step"}</Txt>
            </Press>
          ) : null}
          {view.total ? (
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", paddingVertical: 12, paddingHorizontal: 16, borderRadius: 16, backgroundColor: "#FFFFFF" }}>
              <Txt size={13} weight="600" color="#64748B">
                {ar ? "إجمالي الاختيار" : "Option total"}
              </Txt>
              <Txt m size={20} weight="700">
                {view.total}
              </Txt>
            </View>
          ) : null}
        </ScrollView>

        <View style={{ backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: "#E7EAF0", paddingTop: 12, paddingHorizontal: 16, paddingBottom: Math.max(24, 12 + insets.bottom), gap: 8 }}>
          {view.canEdit ? (
              <Press onPress={onStart} disabled={busy || !view.visits.length} accessibilityState={{ busy: agreeing }} style={{ height: 56, borderRadius: 16, backgroundColor: "#FACC15", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, opacity: view.visits.length ? 1 : 0.4 }}>
                {agreeing ? <Spinner size={20} color="#1A1206" /> : <Icon name="tick" size={20} color="#1A1206" width={2.6} />}
                <Txt weight="700" color="#1A1206">
                  {view.startLabel}
                </Txt>
              </Press>
          ) : null}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <Press onPress={onCopy} disabled={busy || !view.visits.length} accessibilityState={{ busy: busyKey === "copy" }} style={{ flex: 1, height: 52, borderRadius: 16, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", opacity: view.visits.length ? 1 : 0.45 }}>
              {busyKey === "copy" ? <Spinner size={18} color="#0F172A" /> : null}
              <Txt weight="600" numberOfLines={1}>
                {ar ? "انسخه كاختيار جديد" : "Copy as new option"}
              </Txt>
            </Press>
            <Press onPress={onSend} disabled={busy || !view.visits.length} accessibilityState={{ busy: busyKey === "send" }} style={{ flex: 1, height: 52, borderRadius: 16, backgroundColor: "#25D366", flexDirection: "row", gap: 8, alignItems: "center", justifyContent: "center", opacity: view.visits.length ? 1 : 0.45 }}>
              {busyKey === "send" ? <Spinner size={18} color="#FFFFFF" /> : null}
              <Txt weight="600" color="#FFFFFF" numberOfLines={1}>
                {ar ? "ابعته واتساب" : "Send on WhatsApp"}
              </Txt>
            </Press>
          </View>
          {view.canEdit ? (
            <Press onPress={onRemove} disabled={busy} accessibilityState={{ busy: busyKey === "remove" }} style={{ height: 44, alignItems: "center", justifyContent: "center" }}>
              <Txt weight="600" color="#B91C1C">
                {busyKey === "remove" ? (ar ? "جارٍ الحذف…" : "Removing…") : ar ? "احذف هذا الاختيار" : "Remove this option"}
              </Txt>
            </Press>
          ) : null}
          <Problem text={error} />
        </View>
      </Animated.View>
    </View>
  );
}

// ── Starting an agreed treatment ─────────────────────────────────────────────

export function StartSheet({ job, busy, error, onClose, onGo }: { job: StartJob; busy: boolean; error: string; onClose: () => void; onGo: () => void }) {
  const { lang } = useSession();
  const ar = lang === "ar";
  const sub = job.why
    ? job.why
    : job.charges
      ? job.price
        ? ar
          ? `بدء العلاج يضيف ${job.price} إلى حساب المريض، مرة واحدة.`
          : `Starting it adds ${job.price} to the patient's account, once.`
        : ar
          ? "بدء العلاج يضيف سعره إلى حساب المريض، مرة واحدة."
          : "Starting it adds its price to the patient's account, once."
      : ar
        ? "هذه الزيارة محسوبة مع الزيارة الأولى — لا يُضاف شيء على الحساب."
        : "This visit was charged with the first one — nothing is added to the account.";
  return (
    <Sheet open title={job.title || (ar ? "العلاج" : "Treatment")} sub={sub} onClose={onClose} closeLabel={ar ? "إلغاء" : "Cancel"}>
      {job.step ? (
        <Press onPress={onGo} disabled={busy} accessibilityState={{ busy }} style={{ height: 56, marginTop: 6, borderRadius: 16, backgroundColor: "#FACC15", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
          {busy ? <Spinner size={20} color="#1A1206" /> : null}
          <Txt weight="700" color="#1A1206">
            {ar ? "ابدأ الآن واكتب الملاحظة" : "Start now and write the note"}
          </Txt>
        </Press>
      ) : null}
      <Problem text={error} />
    </Sheet>
  );
}

// ── Shown to the patient ─────────────────────────────────────────────────────

export function ShowOptions({
  name,
  cards,
  chosen,
  busy,
  error,
  onChoose,
  onClose,
}: {
  name: string;
  cards: ShowCard[];
  /** Set once the patient picked: the "chosen" page. */
  chosen: { letter: string; title: string } | null;
  busy: string;
  error: string;
  onChoose: (card: ShowCard) => void;
  onClose: () => void;
}) {
  const { lang } = useSession();
  const ar = lang === "ar";
  const insets = useSafeAreaInsets();
  useBack(onClose);
  return (
    <View accessibilityViewIsModal style={[fill, { zIndex: 30, backgroundColor: "#F5F6F8" }]}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12, paddingTop: insets.top + 24, paddingHorizontal: 16, paddingBottom: 8 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Txt size={13} color="#64748B">
            {name}
          </Txt>
          <Txt m size={22} weight="700">
            {ar ? "اختيارات علاجك" : "Your treatment options"}
          </Txt>
        </View>
        <Press onPress={onClose} accessibilityLabel={ar ? "إغلاق" : "Close"} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", boxShadow: "0px 2px 8px rgba(17,19,24,0.08)" }}>
          <Icon name="x" size={18} width={2.4} />
        </Press>
      </View>
      {chosen ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 16, padding: 24 }}>
          <View style={{ width: 96, height: 96, borderRadius: 48, backgroundColor: "#FACC15", alignItems: "center", justifyContent: "center" }}>
            <Icon name="tick" size={44} color="#1A1206" width={2.8} />
          </View>
          <Txt m size={24} weight="700" center>
            {ar ? `تم اختيار ${chosen.letter}` : `Option ${chosen.letter} chosen`}
          </Txt>
          <Txt color="#475569" lh={1.5} center>
            {ar ? `${chosen.title}. خطواته الآن في قائمة ما لم يُنفذ، ويمكن للاستقبال حجز الزيارات.` : `${chosen.title}. Its steps are now in the to-do list, and the desk can book the visits.`}
          </Txt>
          <Press onPress={onClose} style={{ alignSelf: "stretch", height: 56, marginTop: 8, borderRadius: 16, backgroundColor: "#111318", alignItems: "center", justifyContent: "center" }}>
            <Txt weight="600" color="#FFFFFF">
              {ar ? "رجوع إلى الملف" : "Back to the file"}
            </Txt>
          </Press>
        </View>
      ) : (
        <View style={{ flex: 1 }}>
          <Txt size={13} color="#64748B" style={{ paddingHorizontal: 16, paddingBottom: 8 }}>
            {cards.length > 1 ? (ar ? `اسحب لمقارنة الاختيارات (${cards.length})` : `Swipe to compare the ${cards.length} options →`) : ar ? "طبيبك ينصح بهذا الاختيار" : "Your dentist recommends this option"}
          </Txt>
          <Problem text={error} />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} snapToInterval={312} decelerationRate="fast" style={{ flex: 1 }} contentContainerStyle={{ gap: 12, paddingTop: 4, paddingHorizontal: 24, paddingBottom: 24 + insets.bottom }}>
            {cards.map((c) => (
              <View key={`${c.planId}:${c.optionId}`} style={{ width: 300, backgroundColor: "#FFFFFF", borderRadius: 28, padding: 20, gap: 12, boxShadow: "0px 12px 32px rgba(17,19,24,0.08)" }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#111318", alignItems: "center", justifyContent: "center" }}>
                    <Txt m size={20} weight="700" color="#FFFFFF">
                      {c.letter}
                    </Txt>
                  </View>
                  <Txt m size={20} weight="700" lh={1.2} style={{ flex: 1, minWidth: 0 }}>
                    {c.title}
                  </Txt>
                </View>
                <View style={{ height: 112, borderRadius: 20, backgroundColor: "#F8FAFC", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
                  {c.teeth.map((tooth) => (
                    <View key={tooth.code} style={{ alignItems: "center", gap: 2 }}>
                      <Tooth layers={tooth.layers} flip={tooth.flip} width={44} height={68} />
                      <Txt m size={13} weight="700" color="#64748B">
                        {tooth.label}
                      </Txt>
                    </View>
                  ))}
                </View>
                <Txt size={13} color="#64748B" center style={{ marginTop: -6 }}>
                  {ar ? "الشكل بعد انتهاء العلاج" : "How it will look when finished"}
                </Txt>
                <View style={{ flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", gap: 8 }}>
                  <Txt m size={28} weight="700" numberOfLines={1} style={{ flexShrink: 0 }}>
                    {c.total}
                  </Txt>
                  <Txt size={13} color="#475569" style={{ flex: 1, minWidth: 0, textAlign: alignFor(lang, "end") }}>
                    {c.meta}
                  </Txt>
                </View>
                <ScrollView style={{ flex: 1 }} contentContainerStyle={{ gap: 6 }}>
                  {c.lines.map((x, i) => (
                    <View key={i} style={{ flexDirection: "row", gap: 8 }}>
                      <Txt lh={1.4} color="#94A3B8" style={{ width: 60 }}>
                        {x.visit}
                      </Txt>
                      <Txt lh={1.4} style={{ flex: 1 }}>
                        {x.text}
                      </Txt>
                    </View>
                  ))}
                </ScrollView>
                <Press onPress={() => onChoose(c)} disabled={!!busy} accessibilityState={{ busy: busy === c.optionId }} style={{ height: 60, borderRadius: 18, backgroundColor: "#FACC15", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 }}>
                  {busy === c.optionId ? <Spinner size={20} color="#1A1206" /> : null}
                  <Txt size={18} weight="700" color="#1A1206">
                    {ar ? "أختار هذا" : "I choose this"}
                  </Txt>
                </Press>
              </View>
            ))}
          </ScrollView>
        </View>
      )}
    </View>
  );
}
