/**
 * The patient's notebook — design/prototype/Profile.dc.html: a card on the file that opens a page of
 * ruled paper. A note is saved through the website (`/api/patients/notebook`), signed by the
 * server; nothing is written from the phone. A save that fails keeps the text.
 */
import { NOTEBOOK_MAX_CHARS, cleanNotebookText } from "@/lib/patientNotebook";
import { useEffect, useState } from "react";
import { BackHandler, KeyboardAvoidingView, Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { callApi } from "~/data/api";
import { useSession } from "~/data/SessionProvider";
import { saveErrorText } from "~/logic/api";
import type { NotebookView } from "~/logic/notebook";
import { t } from "~/logic/strings";
import { fonts } from "~/theme";

import { Icon } from "../Icon";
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

export function NotebookCard({ view, onOpen }: { view: NotebookView; onOpen: () => void }) {
  const { lang } = useSession();
  return (
    <Press onPress={onOpen} accessibilityLabel={view.aria} style={{ borderRadius: 16, backgroundColor: "#FFFDF5", overflow: "hidden", paddingBottom: 12, gap: 4, boxShadow: "0px 1px 2px rgba(15,23,42,0.06), 0px 6px 16px rgba(120,90,20,0.08)" }}>
      <Holes height={22} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingTop: 4, paddingHorizontal: 16 }}>
        <Icon name="pencil" size={22} color="#7A5C00" width={2} />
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
    <KeyboardAvoidingView accessibilityViewIsModal behavior={Platform.OS === "web" ? undefined : "padding"} style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, zIndex: 25, backgroundColor: "rgba(17,19,24,0.5)" }}>
      <View style={{ flex: 1, marginTop: insets.top + 44, marginHorizontal: 10, marginBottom: insets.bottom + 10, borderRadius: 12, backgroundColor: "#FFFDF5", overflow: "hidden", boxShadow: "0px 24px 48px rgba(17,19,24,0.35)" }}>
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
          <Press onPress={onClose} accessibilityLabel={t("nb.close", lang)} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: "#F3EEDF", alignItems: "center", justifyContent: "center" }}>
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
                <Txt color="#1E293B" style={{ lineHeight: 32 }}>
                  {n.text}
                </Txt>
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
      </View>
    </KeyboardAvoidingView>
  );
}
