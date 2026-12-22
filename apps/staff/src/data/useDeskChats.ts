/**
 * The desk's Chats page data (desk part 7), read as the website's chat screen reads it:
 * `whatsapp_conversations` live, a thread's newest 200 lines live, the clinic's claim minutes and
 * ready answers from `settings/whatsapp`, the desk's own ready answers (`whatsapp_quick_replies`).
 *
 * Writes the website's chat screen also makes from the browser: opening a thread clears its unread
 * count, and the first reply claims it. Sending goes through `/api/whatsapp/reply`, the bot switch
 * through `/api/whatsapp/bot-switch`.
 */
import { collection, doc, getDoc, limit, onSnapshot, orderBy, query, updateDoc } from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { useEffect, useState } from "react";

import { DEFAULT_CLAIM_MS, lineOf, type Chat, type Line } from "~/logic/desk/chats";

import { db, storage } from "./firebase";
import { useSession } from "./SessionProvider";

export type ChatList = { ready: boolean; failed: boolean; chats: Chat[]; claimMs: number; facts: Record<string, unknown> | null };

export function useChatList(): ChatList {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const [state, setState] = useState<{ key: string; chats: Chat[]; failed: boolean } | null>(null);
  const [settings, setSettings] = useState<{ key: string; claimMs: number; facts: Record<string, unknown> | null } | null>(null);

  useEffect(() => {
    if (!clinicId) return;
    return onSnapshot(
      collection(db, "clinics", clinicId, "whatsapp_conversations"),
      (snap) => setState({ key: clinicId, failed: false, chats: snap.docs.map((d) => ({ ...(d.data() as Record<string, unknown>), id: d.id })) }),
      () => setState({ key: clinicId, failed: true, chats: [] }),
    );
  }, [clinicId]);

  useEffect(() => {
    if (!clinicId) return;
    let alive = true;
    getDoc(doc(db, "clinics", clinicId, "settings", "whatsapp"))
      .then((snap) => {
        if (!alive) return;
        const d = snap.data() ?? {};
        const m = Number(d.botHumanClaimMinutes);
        setSettings({
          key: clinicId,
          claimMs: Number.isFinite(m) && m >= 0 ? Math.min(1440, Math.round(m)) * 60 * 1000 : DEFAULT_CLAIM_MS,
          facts: d.botFacts && typeof d.botFacts === "object" ? (d.botFacts as Record<string, unknown>) : null,
        });
      })
      .catch(() => alive && setSettings({ key: clinicId, claimMs: DEFAULT_CLAIM_MS, facts: null }));
    return () => {
      alive = false;
    };
  }, [clinicId]);

  const mine = state && state.key === clinicId ? state : null;
  const set = settings && settings.key === clinicId ? settings : null;
  return { ready: !!mine, failed: mine?.failed ?? false, chats: mine?.chats ?? [], claimMs: set?.claimMs ?? DEFAULT_CLAIM_MS, facts: set?.facts ?? null };
}

export function useThread(chatId: string): { ready: boolean; lines: Line[] } {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const [state, setState] = useState<{ key: string; lines: Line[] } | null>(null);
  useEffect(() => {
    if (!clinicId || !chatId) return;
    const key = `${clinicId}:${chatId}`;
    return onSnapshot(
      query(collection(db, "clinics", clinicId, "whatsapp_conversations", chatId, "messages"), orderBy("at", "desc"), limit(200)),
      (snap) => setState({ key, lines: snap.docs.map((d) => lineOf(d.id, d.data() as Record<string, unknown>)).reverse() }),
      () => setState({ key, lines: [] }),
    );
  }, [clinicId, chatId]);
  const mine = state && state.key === `${clinicId}:${chatId}` ? state : null;
  return { ready: !!mine, lines: mine?.lines ?? [] };
}

export function useCustomReady(open: boolean): Array<{ id: string; title: string; text: string }> {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const [rows, setRows] = useState<Array<{ id: string; title: string; text: string }>>([]);
  useEffect(() => {
    if (!clinicId || !open) return;
    return onSnapshot(
      query(collection(db, "clinics", clinicId, "whatsapp_quick_replies"), orderBy("createdAt", "asc")),
      (snap) => setRows(snap.docs.map((d) => ({ id: d.id, title: String(d.data().title || ""), text: String(d.data().text || "") }))),
      () => setRows([]),
    );
  }, [clinicId, open]);
  return rows;
}

/** Opening a thread reads it (the website's own write). */
export function markRead(clinicId: string, chatId: string): void {
  updateDoc(doc(db, "clinics", clinicId, "whatsapp_conversations", chatId), { unreadCount: 0, lastReadAtMs: Date.now() }).catch(() => {});
}

/** The first reply claims the thread when nobody has it (the website's own write). */
export function claimChat(clinicId: string, chatId: string, uid: string, name: string): void {
  updateDoc(doc(db, "clinics", clinicId, "whatsapp_conversations", chatId), { assignedTo: uid, assignedName: name, assignedAtMs: Date.now() }).catch(() => {});
}

/** A photo for the patient: into the clinic's outbound WhatsApp folder, as the website uploads it. */
export async function uploadOutbound(clinicId: string, uri: string, mime: string): Promise<{ url: string; name: string }> {
  const name = `photo.${mime === "image/png" ? "png" : "jpg"}`;
  const path = `clinics/${clinicId}/whatsapp_media/outbound/${Date.now()}_${name}`;
  const blob = await (await fetch(uri)).blob();
  const file = ref(storage, path);
  await uploadBytes(file, blob, { contentType: mime });
  return { url: await getDownloadURL(file), name };
}
