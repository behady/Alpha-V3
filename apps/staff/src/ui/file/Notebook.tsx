/**
 * The patient's notebook — design/prototype/Profile.dc.html: a card on the file that opens a page of
 * ruled paper. A note is saved through the website (`/api/patients/notebook`), signed by the
 * server; nothing is written from the phone. A save that fails keeps the text.
 */
import { NOTEBOOK_MAX_CHARS, cleanNotebookText } from "@/lib/patientNotebook";
import { useEffect, useState } from "react";
import { Animated, BackHandler, Easing, KeyboardAvoidingView, Platform, ScrollView, TextInput, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { callApi } from "~/data/api";
import { playPaper, usePaperSound } from "~/data/paper";
import { useSession } from "~/data/SessionProvider";
import { saveErrorText } from "~/logic/api";
import type { NotebookView } from "~/logic/notebook";
import { t } from "~/logic/strings";
import { fonts } from "~/theme";

import { Icon } from "../Icon";
import { frames, useMoves, useRun } from "../Motion";
import { Press } from "../Press";
import { SpeakButton } from "../SpeakButton";
import { say, sheetShown } from "../Toast";
import { Txt } from "../Txt";

/** The punched holes along the top of the paper (prototype: one every 28 px). */
function Holes({ height }: { height: number }) {
  return (
    <View style={{ height, flexDirection: "row", overflow: "hidden", borderBottomWidth: 1, borderStyle: "dashed", borderBottomColor: "#E7DFC9", direction: "ltr" }}>
      {Array.from({ length: 24 }, (_, i) => (
        <View key={i} style={{ width: 28, height: "100%", justifyContent: "center" }}>
          <View style={{ marginLeft: 7, width: 10, height: 10, borderRadius: 5, backgroundColor: "#E2E8F0", borderWidth: 0.5, borderColor: "#94A3B8" }} />
        </View>
      ))}
    </View>
  );
}

/** Ruled paper: a blue line every 32 px and the red margin. Drawn, because the phone has no repeating background. */
function Rules({ height, margin }: { height: number; margin: number }) {
  const { lang } = useSession();
  return (
    <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, height }}>
      {Array.from({ length: Math.ceil(height / 32) }, (_, i) => (
        <View key={i} style={{ position: "absolute", left: 0, right: 0, top: 31 + i * 32, height: 1, backgroundColor: "#D6E4F0" }} />
      ))}
      <View style={[{ position: "absolute", top: 0, bottom: 0, width: 2, backgroundColor: "#F4B6B6" }, lang === "ar" ? { right: margin } : { left: margin }]} />
    </View>
  );
}

/** nbWiggle: the card's pencil rocks a little, for ever. */
function Wiggle() {
  const v = useRun(2400, useMoves());
  return (
    <Animated.View style={{ transformOrigin: "20% 80%", transform: [{ rotate: frames(v, [[0, "0deg"], [0.5, "-8deg"], [1, "0deg"]]) }] }}>
      <Icon name="pencil" size={22} color="#7A5C00" width={2} />
    </Animated.View>
  );
}

/** 28 steps, as a pencil writes: the prototype's `steps(28, end)`. */
const WRITE = (t: number) => Math.floor(t * 28) / 28;

/** nbInk + nbPencil: a note just written appears from its first letter to its last, a pencil running ahead of it. */
function Ink({ children }: { children: React.ReactNode }) {
  const { lang } = useSession();
  const on = useMoves();
  const v = useRun(1100, on, { once: true, rest: 1, ease: WRITE });
  const rtl = lang === "ar";
  return (
    <View>
      {children}
      {on ? (
        <>
          {/* The blank paper still over the words, drawn back as they are written. */}
          <Animated.View pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, overflow: "hidden", backgroundColor: "#FFFDF5", transformOrigin: rtl ? "left" : "right", transform: [{ scaleX: v.interpolate({ inputRange: [0, 1], outputRange: [1, 0] }) }] }}>
            {Array.from({ length: 12 }, (_, i) => (
              <View key={i} style={{ position: "absolute", left: 0, right: 0, top: 31 + i * 32, height: 1, backgroundColor: "#D6E4F0" }} />
            ))}
          </Animated.View>
          <Animated.View pointerEvents="none" style={[{ position: "absolute", top: 2, opacity: frames(v, [[0, 1], [0.9, 1], [1, 0]], Easing.linear), transform: [{ translateX: v.interpolate({ inputRange: [0, 1], outputRange: [0, rtl ? -260 : 260] }) }, { rotate: "-20deg" }] }, rtl ? { right: -8 } : { left: -8 }]}>
            <Icon name="pencil" size={28} color="#7A5C00" width={2} />
          </Animated.View>
        </>
      ) : null}
    </View>
  );
}

export function NotebookCard({ view, onOpen }: { view: NotebookView; onOpen: () => void }) {
  const { lang } = useSession();
  return (
    <Press onPress={onOpen} accessibilityLabel={view.aria} style={{ borderRadius: 16, backgroundColor: "#FFFDF5", overflow: "hidden", paddingBottom: 12, gap: 4, boxShadow: "0px 1px 2px rgba(15,23,42,0.06), 0px 6px 16px rgba(120,90,20,0.08)" }}>
      <Holes height={22} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 4, paddingHorizontal: 16 }}>
        <Wiggle />
        <Txt hand size={26} weight="700" style={{ flex: 1, lineHeight: 28 }}>
          {t("nb.title", lang)}
        </Txt>
        <Txt size={13} weight="600" color="#7A5C00">
          {view.count}
        </Txt>
      </View>
      <Txt lh={1.5} numberOfLines={2} style={{ paddingHorizontal: 16 }}>
        {view.last}
      </Txt>
      {view.lastSign ? (
        <Txt hand size={18} color="#64748B" style={{ paddingHorizontal: 16, lineHeight: 20 }}>
          {view.lastSign}
        </Txt>
      ) : null}
    </Press>
  );
}

export function NotebookPage({ view, patientId, onClose }: { view: NotebookView; patientId: string; onClose: () => void }) {
  const { session, lang } = useSession();
  const insets = useSafeAreaInsets();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [paper, setPaper] = useState(0);
  // The entry "Hide" was pressed on once: a second press hides it.
  const [sure, setSure] = useState("");
  // A note that was not here when the page opened was just written: it appears as if being written.
  const [first] = useState(() => view.list.map((n) => n.id));
  const [sound, flipSound] = usePaperSound();
  const moves = useMoves();
  const opening = useRun(600, moves, { once: true, rest: 1, ease: Easing.bezier(0.2, 0.8, 0.2, 1) });
  const dim = useRun(300, moves, { once: true, rest: 1, ease: Easing.out(Easing.ease) });
  // The page is heard opening, once.
  useEffect(() => playPaper("open"), []);
  const shut = () => {
    playPaper("close");
    onClose();
  };

  useEffect(() => {
    sheetShown(true);
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => {
      sheetShown(false);
      back.remove();
    };
  }, [onClose]);

  const save = async () => {
    const clean = cleanNotebookText(draft);
    if (!clean.ok) {
      if (clean.reason === "tooLong") setError(t("nb.tooLong", lang));
      return;
    }
    setBusy(true);
    setError("");
    playPaper("save");
    const res = await callApi("/api/patients/notebook", { clinicId, patientId, text: clean.text });
    setBusy(false);
    if (res.ok) {
      setDraft("");
      say(t("nb.saved", lang));
    } else setError(res.kind === "refused" && res.reason === "tooLong" ? t("nb.tooLong", lang) : saveErrorText(res, lang));
  };

  const hide = async (entryId: string) => {
    if (sure !== entryId) return setSure(entryId);
    setSure("");
    const res = await callApi("/api/patients/notebook", { clinicId, entryId }, "DELETE");
    say(t(res.ok || (!res.ok && res.reason === "alreadyHidden") ? "nb.hidden" : "nb.hideFailed", lang));
  };

  const can = !!draft.trim() && !busy;
  return (
    <KeyboardAvoidingView accessibilityViewIsModal behavior={Platform.OS === "web" ? undefined : "padding"} style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, zIndex: 25 }}>
      <Animated.View pointerEvents="none" style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, backgroundColor: "rgba(17,19,24,0.5)", opacity: dim }} />
      {/* nbOpen: the page swings down from its top edge, like a pad being opened. */}
      <Animated.View
        style={{
          flex: 1,
          marginTop: insets.top + 44,
          marginHorizontal: 10,
          marginBottom: insets.bottom + 10,
          borderRadius: 12,
          backgroundColor: "#FFFDF5",
          overflow: "hidden",
          boxShadow: "0px 24px 48px rgba(17,19,24,0.35)",
          opacity: frames(opening, [[0, 0], [0.6, 1], [1, 1]], Easing.linear),
          transformOrigin: "top",
          transform: [{ perspective: 1100 }, { rotateX: opening.interpolate({ inputRange: [0, 1], outputRange: ["-78deg", "0deg"] }) }, { translateY: opening.interpolate({ inputRange: [0, 1], outputRange: [30, 0] }) }],
        }}>
        <Holes height={26} />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 8, paddingBottom: 4, paddingStart: 16, paddingEnd: 8 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt hand size={32} weight="700" style={{ lineHeight: 34 }}>
              {t("nb.title", lang)}
            </Txt>
            <Txt size={13} color="#64748B">
              {view.who}
            </Txt>
          </View>
          <Press onPress={flipSound} accessibilityRole="switch" accessibilityState={{ checked: sound }} accessibilityLabel={lang === "ar" ? "صوت الورق" : "Paper sound"} style={{ width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" }}>
            <Svg width={22} height={22} viewBox="0 0 24 24" fill="none">
              <Path d="M4 9h4l5-4v14l-5-4H4z" stroke="#475569" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
              <Path d={sound ? "M16 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12" : "M17 9l5 6M22 9l-5 6"} stroke="#475569" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          </Press>
          <Press onPress={shut} accessibilityLabel={t("nb.close", lang)} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#F3EEDF", alignItems: "center", justifyContent: "center" }}>
            <Icon name="x" size={20} width={2.4} />
          </Press>
        </View>
        <ScrollView style={{ flex: 1 }} contentContainerStyle={{ flexGrow: 1 }} keyboardShouldPersistTaps="handled">
          <View onLayout={(e) => setPaper(e.nativeEvent.layout.height)} style={{ flexGrow: 1, minHeight: 320, paddingBottom: 32, paddingStart: 56, paddingEnd: 16 }}>
            <Rules height={Math.max(paper, 320)} margin={43} />
            {view.empty ? (
              <Txt hand size={22} color="#94A3B8" style={{ lineHeight: 32 }}>
                {t("nb.empty", lang)}
              </Txt>
            ) : null}
            {view.list.map((n) => (
              <View key={n.id}>
                {first.includes(n.id) ? (
                  <Txt color="#1E293B" style={{ lineHeight: 32 }}>
                    {n.text}
                  </Txt>
                ) : (
                  <Ink>
                    <Txt color="#1E293B" style={{ lineHeight: 32 }}>
                      {n.text}
                    </Txt>
                  </Ink>
                )}
                <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 12, height: 32 }}>
                  {n.canHide ? (
                    <Press onPress={() => hide(n.id)} hitSlop={8} style={{ height: 32, justifyContent: "center" }}>
                      <Txt size={13} weight="600" color={sure === n.id ? "#B91C1C" : "#64748B"}>
                        {t(sure === n.id ? "nb.hideSure" : "nb.hide", lang)}
                      </Txt>
                    </Press>
                  ) : null}
                  <Txt hand size={20} color="#475569" style={{ lineHeight: 32 }}>
                    {n.sign}
                  </Txt>
                </View>
              </View>
            ))}
          </View>
        </ScrollView>
        <View style={{ borderTopWidth: 1, borderStyle: "dashed", borderTopColor: "#E7DFC9", paddingTop: 8, paddingHorizontal: 12, paddingBottom: 12, gap: 8, backgroundColor: "#FFFBEB" }}>
          <View style={{ height: 64, overflow: "hidden" }}>
            <Rules height={64} margin={43} />
            <TextInput
              value={draft}
              onChangeText={(v) => {
                setDraft(v);
                if (error) setError("");
              }}
              multiline
              maxLength={NOTEBOOK_MAX_CHARS}
              placeholder={view.placeholder}
              placeholderTextColor="#94A3B8"
              accessibilityLabel={t("nb.new", lang)}
              style={[{ height: 64, paddingVertical: 0, paddingStart: 52, paddingEnd: 8, fontFamily: fonts.body, fontSize: 16, lineHeight: 32, color: "#1E293B", textAlignVertical: "top", textAlign: lang === "ar" ? "right" : "left" }, Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null]}
            />
          </View>
          {error ? (
            <Txt size={14} weight="600" color="#B91C1C">
              {error}
            </Txt>
          ) : null}
          <View style={{ flexDirection: "row", gap: 8 }}>
            <SpeakButton shape="square" border="#E7DFC9" value={draft} onChange={setDraft} max={NOTEBOOK_MAX_CHARS} disabled={busy} label={lang === "ar" ? "قول الملاحظة" : "Speak the note"} />
            <Press onPress={save} disabled={!can} style={{ flex: 1, height: 56, borderRadius: 16, backgroundColor: "#FACC15", alignItems: "center", justifyContent: "center", opacity: can ? 1 : 0.45 }}>
              <Txt weight="600" color="#1A1206">
                {busy ? t("nb.saving", lang) : error ? t("nb.retry", lang) : view.save}
              </Txt>
            </Press>
          </View>
        </View>
      </Animated.View>
    </KeyboardAvoidingView>
  );
}
