/**
 * The desk's Chats page (desk part 7): the clinic's WhatsApp, as the website's chat screen shows it.
 *
 * The list (All / Unread / Needs you / Mine, search), then a thread: the patient's lines, the bot's
 * and the desk's in one stream with ticks, a box that sends words, a photo or a ready answer, the
 * bot's on/off switch, and Open patient / Book. Sending goes through `/api/whatsapp/reply` (the
 * clinic on screen, always), the switch through `/api/whatsapp/bot-switch`; opening a thread reads
 * it and the first reply claims it, as the website does. Prototype: apps/staff/design/desk-prototype/Chats.dc.html.
 */
import { holdsPermission } from "@/lib/permissions";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { FlatList, Image, KeyboardAvoidingView, Linking, Platform, ScrollView, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { callApi } from "~/data/api";
import { takeShot } from "~/data/media";
import { useSession } from "~/data/SessionProvider";
import { useClock } from "~/data/useClock";
import { useDay } from "~/data/useDay";
import { useClinicSchedule, useDeskTeam } from "~/data/useDeskCalendar";
import { claimChat, markRead, uploadOutbound, useChatList, useCustomReady, useThread } from "~/data/useDeskChats";
import { saveErrorText } from "~/logic/api";
import { columnsFor } from "~/logic/desk/calendar";
import {
  authorWord,
  boxState,
  botQuiet,
  CHAT_CHIPS,
  chatName,
  chatTags,
  chipCountChats,
  dayGroups,
  fillReady,
  lastActivity,
  mediaWord,
  previewOf,
  readyAnswers,
  replyBody,
  shownChats,
  tickOf,
  unreadTotal,
  waitsForReading,
  whenWord,
  type Chat,
  type ChatChip,
  type Line,
} from "~/logic/desk/chats";
import { avatarOf, phoneShown } from "~/logic/patients";
import { fonts, shadow } from "~/theme";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { Spinner } from "~/ui/Spinner";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

import { BookingSheet, type BookingOpen } from "./BookingSheet";
import { PatientSheet, Sheet, SheetHead, type PatientMode } from "./Patients";

export function Chats() {
  const { session, lang, uid } = useSession();
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const { now, today } = useClock();
  const list = useChatList();
  const myUid = uid ?? "";
  const [q, setQ] = useState("");
  const [chip, setChip] = useState<ChatChip>("all");
  const [openId, setOpenId] = useState<string | null>(null);
  // A tapped message alert lands here with ?chat=<id>: open that chat.
  const params = useLocalSearchParams<{ chat?: string; tap?: string }>();
  const askedId = typeof params.chat === "string" ? params.chat : "";
  const tapId = typeof params.tap === "string" ? params.tap : "";
  useEffect(() => {
    if (askedId) setOpenId(askedId);
  }, [askedId, tapId]);

  const rows = useMemo(() => shownChats(list.chats, chip, q, myUid), [list.chats, chip, q, myUid]);
  const needs = chipCountChats(list.chats, "needs", myUid);
  const unread = unreadTotal(list.chats);
  const open = openId ? list.chats.find((c) => c.id === openId) ?? null : null;
  const head = !list.ready ? (a ? "بيحمّل…" : "Loading…") : a ? `${needs} محتاجينك · ${unread} مش مقروءة` : `${needs} need you · ${unread} unread`;

  return (
    <View style={{ flex: 1, backgroundColor: "#F5F6F8" }}>
      <View style={{ paddingTop: Math.max(20, insets.top + 8), paddingHorizontal: 16, gap: 12, paddingBottom: 8 }}>
        <View style={{ gap: 2 }}>
          <Txt m size={22} weight="700">
            {a ? "واتساب" : "Chats"}
          </Txt>
          <Txt size={13} color="#64748B">
            {head}
          </Txt>
        </View>
        <View style={{ height: 52, borderRadius: 16, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: "#E2E8F0", flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14 }}>
          <Icon name="search" size={18} color="#64748B" />
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder={a ? "الاسم أو الرقم" : "Name or number"}
            placeholderTextColor="#94A3B8"
            accessibilityLabel={a ? "دوّر في الشاتات" : "Search chats"}
            style={[{ flex: 1, minWidth: 0, fontSize: 16, color: "#0F172A", fontFamily: a ? fonts.ar : fonts.body, textAlign: a ? "right" : "left" }, Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : null]}
          />
          {q ? (
            <Press accessibilityLabel={a ? "امسح" : "Clear"} onPress={() => setQ("")} style={{ width: 32, height: 32, borderRadius: 16, alignItems: "center", justifyContent: "center" }}>
              <Icon name="x" size={16} color="#64748B" />
            </Press>
          ) : null}
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginHorizontal: -16, paddingHorizontal: 16, flexGrow: 0 }}>
          {CHAT_CHIPS.map((c) => {
            const on = chip === c.id;
            return (
              <Press
                key={c.id}
                onPress={() => setChip(c.id)}
                accessibilityState={{ selected: on }}
                style={{ height: 40, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, borderColor: on ? "#111318" : "#E2E8F0", backgroundColor: on ? "#111318" : "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 6 }}
              >
                <Txt size={14} weight="600" color={on ? "#FFFFFF" : "#0F172A"}>
                  {a ? c.ar : c.en}
                </Txt>
                <Txt size={12} color={on ? "#FFFFFF" : "#0F172A"} style={{ opacity: 0.65 }}>
                  {String(chipCountChats(list.chats, c.id, myUid))}
                </Txt>
              </Press>
            );
          })}
          <View style={{ width: 16 }} />
        </ScrollView>
      </View>

      {!list.ready ? (
        <View style={{ paddingTop: 40 }}>
          <Spinner size={26} />
        </View>
      ) : list.failed ? (
        <View style={{ padding: 24 }}>
          <Txt size={15} color="#475569" center>
            {a ? "مقدرناش نجيب الشاتات. اتأكد من النت." : "Could not load the chats. Check the internet."}
          </Txt>
        </View>
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(c) => c.id}
          initialNumToRender={20}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 120 + insets.bottom, gap: 8 }}
          ListEmptyComponent={
            <View style={[{ backgroundColor: "#FFFFFF", borderRadius: 20, padding: 20, marginTop: 8 }, shadow.card]}>
              <Txt size={15} color="#475569" center>
                {q.trim() || chip !== "all" ? (a ? "مفيش شات بالشكل ده. جرّب اسم أو رقم تاني." : "No chats match · try another name or number") : a ? "لسه مفيش رسايل." : "No messages yet."}
              </Txt>
            </View>
          }
          renderItem={({ item: c }) => <ChatRow c={c} lang={lang} now={now} onPress={() => setOpenId(c.id)} />}
        />
      )}

      {open && session.phase === "in" ? <Thread key={open.id} chat={open} claimMs={list.claimMs} facts={list.facts} today={today} onClose={() => setOpenId(null)} /> : null}
    </View>
  );
}

function ChatRow({ c, lang, now, onPress }: { c: Chat; lang: "en" | "ar"; now: number; onPress: () => void }) {
  const a = lang === "ar";
  const name = chatName(c, lang);
  const av = avatarOf(name);
  // A chat the bot already answered shows no green count: nothing waits there.
  const unread = waitsForReading(c) ? Number(c.unreadCount) || 0 : 0;
  const tags = chatTags(c, now, lang);
  return (
    <Press accessibilityLabel={a ? `افتح شات ${name}` : `Open chat with ${name}`} onPress={onPress} style={[{ minHeight: 76, borderRadius: 20, backgroundColor: "#FFFFFF", padding: 14, flexDirection: "row", alignItems: "center", gap: 12 }, shadow.card]}>
      <View style={{ width: 46, height: 46, borderRadius: 23, backgroundColor: av.bg, alignItems: "center", justifyContent: "center" }}>
        <Txt m size={15} weight="700" color={av.ink}>
          {av.initials}
        </Txt>
      </View>
      <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Txt size={16} weight={unread ? "700" : "600"} numberOfLines={1} style={{ flex: 1 }}>
            {name}
          </Txt>
          <Txt size={12} color={unread ? "#16A34A" : "#94A3B8"} weight={unread ? "700" : "400"}>
            {whenWord(lastActivity(c), now, lang)}
          </Txt>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <Txt size={13} color="#64748B" numberOfLines={1} style={{ flex: 1 }}>
            {previewOf(c, lang)}
          </Txt>
          {unread ? (
            <View style={{ minWidth: 22, height: 22, borderRadius: 11, backgroundColor: "#16A34A", alignItems: "center", justifyContent: "center", paddingHorizontal: 6 }}>
              <Txt size={12} weight="700" color="#FFFFFF">
                {String(unread)}
              </Txt>
            </View>
          ) : null}
        </View>
        {tags.length ? (
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 2 }}>
            {tags.map((t) => (
              <View key={t.text} style={{ paddingHorizontal: 8, height: 22, borderRadius: 11, backgroundColor: t.bg, justifyContent: "center" }}>
                <Txt size={11} weight="600" color={t.ink}>
                  {t.text}
                </Txt>
              </View>
            ))}
          </View>
        ) : null}
      </View>
    </Press>
  );
}

type Item = { kind: "day"; key: string; text: string } | { kind: "line"; key: string; line: Line };

function Thread({ chat, claimMs, facts, today, onClose }: { chat: Chat; claimMs: number; facts: Record<string, unknown> | null; today: string; onClose: () => void }) {
  const { session, lang, uid, role, permissions } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const myName = session.phase === "in" ? session.me.name : "";
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const { now } = useClock();
  const thread = useThread(chat.id);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState<"" | "send" | "photo" | "template" | "bot">("");
  const [readyOpen, setReadyOpen] = useState(false);
  const [patientOpen, setPatientOpen] = useState<PatientMode | null>(null);
  const [booking, setBooking] = useState<BookingOpen | null>(null);
  const custom = useCustomReady(readyOpen);
  const team = useDeskTeam();
  const schedule = useClinicSchedule();
  const day = useDay(today);
  const columns = useMemo(() => columnsFor(team, day.rows, lang), [team, day.rows, lang]);
  const sentOnce = useRef(false);

  const name = chatName(chat, lang);
  const patientId = typeof chat.patientId === "string" ? chat.patientId : "";
  const phone = typeof chat.phone === "string" ? chat.phone : "";
  const box = boxState(chat, now, lang);
  const quiet = botQuiet(chat, thread.lines, now, claimMs);
  const canBook = holdsPermission(role, permissions, "appointments.add");

  // Opening the thread reads it, and every new line read while it is open.
  const unread = Number(chat.unreadCount) || 0;
  useEffect(() => {
    if (unread > 0 && clinicId) markRead(clinicId, chat.id);
  }, [unread, clinicId, chat.id]);

  const items: Item[] = useMemo(() => {
    const out: Item[] = [];
    for (const g of dayGroups(thread.lines, now, lang)) {
      out.push({ kind: "day", key: `d-${g.key}`, text: g.day });
      for (const l of g.lines) out.push({ kind: "line", key: l.id, line: l });
    }
    return out.reverse();
  }, [thread.lines, now, lang]);

  const post = async (extra: Record<string, unknown>): Promise<boolean> => {
    const res = await callApi<{ mode?: string }>("/api/whatsapp/reply", replyBody(clinicId, chat, extra));
    if (!res.ok) {
      say(saveErrorText(res, lang));
      return false;
    }
    if (!chat.assignedTo && uid && !sentOnce.current) claimChat(clinicId, chat.id, uid, myName);
    sentOnce.current = true;
    if (res.data.mode === "queued") say(a ? "العيادة مش متوصلة بواتساب — الرسالة اتحطت في قائمة الإرسال اليدوي." : "This clinic has no WhatsApp line — the message went to the manual send list.");
    return true;
  };

  const send = async () => {
    const body = text.trim();
    if (!body || busy || box.blocked || !phone) return;
    setBusy("send");
    if (await post({ text: body })) setText("");
    setBusy("");
  };

  const sendPhoto = async () => {
    if (busy || box.blocked || !phone) return;
    const shot = await takeShot("photo");
    if (!shot) return;
    setBusy("photo");
    try {
      const up = await uploadOutbound(clinicId, shot.uri, shot.mime);
      if (await post({ text: text.trim(), media: { url: up.url, mime: shot.mime, kind: "image", filename: up.name } })) setText("");
    } catch {
      say(a ? "الصورة متبعتتش. جرّب تاني." : "The photo did not go. Try again.");
    }
    setBusy("");
  };

  const sendTemplate = async () => {
    if (busy || !phone) return;
    setBusy("template");
    if (await post({ template: "followup" })) say(a ? "اتبعتت رسالة المتابعة ✓" : "Follow-up sent ✓");
    setBusy("");
  };

  const flipBot = async () => {
    if (busy) return;
    setBusy("bot");
    const res = await callApi("/api/whatsapp/bot-switch", { clinicId, conversationId: chat.id, on: quiet });
    if (!res.ok) say(saveErrorText(res, lang));
    else say(quiet ? (a ? "البوت رجع يرد" : "Bot is answering again") : a ? "البوت اتقفل في الشات ده" : "Bot is off in this chat");
    setBusy("");
  };

  const call = () => {
    Linking.openURL(`tel:${phone.replace(/[^\d+]/g, "")}`).catch(() => say(a ? "الموبايل ده مش بيعمل مكالمات" : "This device cannot make calls"));
  };

  const ready = useMemo(() => readyAnswers(facts, custom, lang), [facts, custom, lang]);
  const isWeb = Platform.OS === "web";

  return (
    <Sheet onClose={onClose} label={a ? "اقفل الشات" : "Close the chat"}>
      <KeyboardAvoidingView behavior={isWeb ? undefined : "padding"} style={{ flex: 1 }}>
        <SheetHead title={name} sub={phone ? phoneShown(phone, lang) : ""} onClose={onClose} closeLabel={a ? "اقفل" : "Close"} avatar={avatarOf(name)} />

        {/* Bot, call, patient, book */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0, backgroundColor: "#FFFFFF", borderBottomWidth: 1, borderBottomColor: "#E7EAF0" }} contentContainerStyle={{ gap: 8, paddingHorizontal: 16, paddingVertical: 10 }}>
          <Press
            accessibilityLabel={quiet ? (a ? "شغّل البوت" : "Turn the bot on") : a ? "اقفل البوت" : "Turn the bot off"}
            onPress={flipBot}
            style={{ height: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: quiet ? "#F1F5F9" : "#DCFCE7", flexDirection: "row", alignItems: "center", gap: 8 }}
          >
            <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: quiet ? "#94A3B8" : "#16A34A" }} />
            <Txt size={14} weight="600" color={quiet ? "#334155" : "#166534"}>
              {busy === "bot" ? "…" : quiet ? (a ? "البوت مقفول" : "Bot off") : a ? "البوت شغال" : "Bot on"}
            </Txt>
          </Press>
          {phone && !isWeb ? <Chipish label={a ? "اتصل" : "Call"} icon="phone" onPress={call} /> : null}
          {patientId ? <Chipish label={a ? "ملف المريض" : "Open patient"} icon="person" onPress={() => setPatientOpen("card")} /> : null}
          {canBook ? <Chipish label={a ? "احجز" : "Book"} icon="calendar" onPress={() => setBooking({ mode: "new", column: columns[0]?.id ?? "", date: today, time: null, ...(patientId ? { patientId } : {}) })} /> : null}
        </ScrollView>

        {chat.needsHuman === true ? (
          <View style={{ backgroundColor: "#FEF2F2", paddingHorizontal: 16, paddingVertical: 10 }}>
            <Txt size={13} color="#B91C1C" weight="600">
              {a ? "البوت حوّل الشات ده ليك. رد إنت." : "The bot handed this chat to you. Please answer."}
            </Txt>
          </View>
        ) : null}

        {!thread.ready ? (
          <View style={{ flex: 1, paddingTop: 40 }}>
            <Spinner size={26} />
          </View>
        ) : (
          <FlatList
            inverted
            data={items}
            keyExtractor={(i) => i.key}
            style={{ flex: 1, backgroundColor: "#EFEAE2" }}
            contentContainerStyle={{ padding: 12, gap: 6 }}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={
              <View style={{ padding: 20 }}>
                <Txt size={14} color="#64748B" center>
                  {a ? "لسه مفيش رسايل هنا." : "No messages here yet."}
                </Txt>
              </View>
            }
            renderItem={({ item }) =>
              item.kind === "day" ? (
                <View style={{ alignSelf: "center", backgroundColor: "#FFFFFF", borderRadius: 10, paddingHorizontal: 10, paddingVertical: 4, marginVertical: 6 }}>
                  <Txt size={12} color="#475569" weight="600">
                    {item.text}
                  </Txt>
                </View>
              ) : (
                <Bubble l={item.line} lang={lang} />
              )
            }
          />
        )}

        {/* The box */}
        <View style={{ backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: "#E7EAF0", paddingHorizontal: 12, paddingTop: 10, paddingBottom: 10 + insets.bottom, gap: 8 }}>
          {box.blocked ? (
            <View style={{ gap: 8 }}>
              <Txt size={13} color="#92400E">
                {box.why}
              </Txt>
              {box.template ? (
                <Press accessibilityLabel={a ? "ابعت رسالة المتابعة" : "Send the follow-up"} onPress={sendTemplate} style={{ height: 48, borderRadius: 24, backgroundColor: "#111318", alignItems: "center", justifyContent: "center" }}>
                  {busy === "template" ? (
                    <Spinner size={18} color="#FFFFFF" />
                  ) : (
                    <Txt size={15} weight="700" color="#FFFFFF">
                      {a ? "ابعت رسالة المتابعة" : "Send the follow-up"}
                    </Txt>
                  )}
                </Press>
              ) : null}
            </View>
          ) : (
            <>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <SmallButton label={a ? "ردود جاهزة" : "Ready answers"} onPress={() => setReadyOpen(true)} />
                <SmallButton label={busy === "photo" ? (a ? "بيرفع…" : "Uploading…") : a ? "📷 صورة" : "📷 Photo"} onPress={sendPhoto} />
              </View>
              <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 8 }}>
                <TextInput
                  value={text}
                  onChangeText={setText}
                  multiline
                  placeholder={a ? "اكتب رسالة" : "Type a message"}
                  placeholderTextColor="#94A3B8"
                  accessibilityLabel={a ? "الرسالة" : "Message"}
                  maxLength={4000}
                  style={[
                    { flex: 1, minHeight: 48, maxHeight: 140, borderRadius: 24, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#F8FAFC", paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12, fontSize: 16, color: "#0F172A", fontFamily: a ? fonts.ar : fonts.body, textAlign: a ? "right" : "left" },
                    isWeb ? ({ outlineStyle: "none" } as object) : null,
                  ]}
                />
                <Press
                  accessibilityLabel={a ? "ابعت" : "Send"}
                  onPress={send}
                  style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: text.trim() ? "#16A34A" : "#CBD5E1", alignItems: "center", justifyContent: "center" }}
                >
                  {busy === "send" ? <Spinner size={18} color="#FFFFFF" /> : <Txt size={18} color="#FFFFFF" weight="700">{a ? "◀" : "▶"}</Txt>}
                </Press>
              </View>
            </>
          )}
        </View>
      </KeyboardAvoidingView>

      {readyOpen ? (
        <Sheet onClose={() => setReadyOpen(false)} label={a ? "اقفل" : "Close"}>
          <SheetHead title={a ? "ردود جاهزة" : "Ready answers"} sub={a ? "دوس على رد يتحط في الرسالة" : "Tap one to put it in the message"} onClose={() => setReadyOpen(false)} closeLabel={a ? "اقفل" : "Close"} />
          <ScrollView contentContainerStyle={{ padding: 16, gap: 8, paddingBottom: 40 + insets.bottom }}>
            {ready.length ? (
              ready.map((r) => (
                <Press
                  key={r.id}
                  accessibilityLabel={r.title}
                  onPress={() => {
                    const filled = fillReady(r.text, typeof chat.patientName === "string" ? chat.patientName : "");
                    setText((t) => (t.trim() ? `${t.trim()} ${filled}` : filled));
                    setReadyOpen(false);
                  }}
                  style={[{ backgroundColor: "#FFFFFF", borderRadius: 16, padding: 14, gap: 4 }, shadow.card]}
                >
                  <Txt size={15} weight="700">
                    {r.title}
                  </Txt>
                  <Txt size={13} color="#475569" numberOfLines={3}>
                    {r.text}
                  </Txt>
                </Press>
              ))
            ) : (
              <Txt size={14} color="#64748B" center>
                {a ? "مفيش ردود جاهزة. بتتضاف من الموقع: واتساب ← الإعدادات." : "No ready answers yet. Add them on the website: WhatsApp → Settings."}
              </Txt>
            )}
          </ScrollView>
        </Sheet>
      ) : null}

      {patientOpen && patientId ? (
        <PatientSheet
          id={patientId}
          mode={patientOpen}
          fresh={{ id: patientId, name: typeof chat.patientName === "string" ? chat.patientName : name, phone, fileId: "" }}
          today={today}
          owes={null}
          payerName={(id) => id}
          onMode={setPatientOpen}
          onClose={() => setPatientOpen(null)}
          onBook={() => {
            setPatientOpen(null);
            setBooking({ mode: "new", column: columns[0]?.id ?? "", date: today, time: null, patientId });
          }}
        />
      ) : null}

      {booking ? (
        <BookingSheet
          open={booking}
          columns={columns}
          team={team}
          schedule={schedule}
          today={today}
          nowMin={new Date(now).getHours() * 60 + new Date(now).getMinutes()}
          onClose={() => setBooking(null)}
          onSaved={() => setBooking(null)}
        />
      ) : null}
    </Sheet>
  );
}

function Chipish({ label, icon, onPress }: { label: string; icon: "phone" | "person" | "calendar"; onPress: () => void }) {
  return (
    <Press accessibilityLabel={label} onPress={onPress} style={{ height: 40, paddingHorizontal: 14, borderRadius: 20, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", flexDirection: "row", alignItems: "center", gap: 6 }}>
      <Icon name={icon} size={16} />
      <Txt size={14} weight="600">
        {label}
      </Txt>
    </Press>
  );
}

function SmallButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Press accessibilityLabel={label} onPress={onPress} style={{ height: 36, paddingHorizontal: 12, borderRadius: 18, backgroundColor: "#F1F5F9", justifyContent: "center" }}>
      <Txt size={13} weight="600" color="#334155">
        {label}
      </Txt>
    </Press>
  );
}

function Bubble({ l, lang }: { l: Line; lang: "en" | "ar" }) {
  const out = l.direction === "out";
  const who = authorWord(l, lang);
  const tick = out ? tickOf(l.status) : null;
  const isImage = !!l.mediaUrl && (l.mime.startsWith("image/") || l.kind === "image");
  const file = mediaWord(l, lang);
  const words = l.text || l.transcript;
  return (
    <View style={{ alignSelf: out ? "flex-end" : "flex-start", maxWidth: "82%", backgroundColor: out ? (l.author === "bot" ? "#E0F2FE" : "#D9FDD3") : "#FFFFFF", borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, gap: 4 }}>
      {who ? (
        <Txt size={11} weight="700" color="#0369A1">
          {who}
        </Txt>
      ) : null}
      {isImage ? <Image source={{ uri: l.mediaUrl }} style={{ width: 200, height: 200, borderRadius: 10 }} resizeMode="cover" accessibilityLabel={lang === "ar" ? "صورة" : "Photo"} /> : file && !isImage ? (
        <Txt size={14} color="#334155">
          {file}
        </Txt>
      ) : null}
      {words ? (
        <Txt size={15} color="#0F172A">
          {words}
        </Txt>
      ) : null}
      <View style={{ flexDirection: "row", alignSelf: "flex-end", alignItems: "center", gap: 4 }}>
        <Txt size={11} color="#64748B">
          {whenWord(l.at, l.at + 1, lang)}
        </Txt>
        {tick ? (
          <Txt size={11} weight="700" color={tick.color}>
            {tick.mark}
          </Txt>
        ) : null}
      </View>
      {l.status === "failed" ? (
        <Txt size={11} color="#DC2626">
          {lang === "ar" ? "موصلتش" : "Not delivered"}
        </Txt>
      ) : null}
    </View>
  );
}
