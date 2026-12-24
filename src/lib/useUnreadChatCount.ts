"use client";

import { useEffect, useState } from "react";
import { onSnapshot, query, where } from "firebase/firestore";
import { getClinicCollection } from "@/lib/db-utils";
import { useAuth } from "@/context/AuthContext";
import { useClinic } from "@/context/ClinicContext";
import { waitingUnreadTotal } from "@/lib/chatUnread";

/**
 * How many patient WhatsApp messages nobody has opened yet, across every chat — not counting
 * chats the bot already answered (see chatWaitsForReading).
 *
 * Drives the count on the rail's WhatsApp icon, so it is mounted for the whole session, on every
 * page: never listen to the whole collection here (4,058 chats / 8 MB in one clinic, Dec 2026).
 * The Chats page asks the same two queries, and Firestore shares one listener between identical
 * queries, so having both open costs nothing extra. Keyed on the clinic as well as the user: a
 * super-admin switching tenants must not carry the previous clinic's count across.
 */
export function useUnreadChatCount(): number {
  const { user } = useAuth();
  const { clinicId } = useClinic();
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!user || !clinicId) return;
    let col: ReturnType<typeof getClinicCollection>;
    try {
      col = getClinicCollection("whatsapp_conversations");
    } catch {
      return; // the global clinic is not set yet; the next clinicId change re-runs this
    }
    type Rows = { id: string; data: Record<string, unknown> }[];
    // Shown once both reads are in, so the number does not climb in front of the person.
    let patientLast: Rows | null = null;
    let handedOver: Rows | null = null;
    const show = () => {
      if (patientLast && handedOver) setCount(waitingUnreadTotal(patientLast, handedOver));
    };
    const unsubs = [
      onSnapshot(
        query(col, where("lastDirection", "==", "in")),
        (snap) => {
          patientLast = snap.docs.map((d) => ({ id: d.id, data: d.data() }));
          show();
        },
        () => {
          patientLast = [];
          show();
        }
      ),
      onSnapshot(
        query(col, where("needsHuman", "==", true)),
        (snap) => {
          handedOver = snap.docs.map((d) => ({ id: d.id, data: d.data() }));
          show();
        },
        () => {
          handedOver = [];
          show();
        }
      ),
    ];
    return () => unsubs.forEach((u) => u());
  }, [user, clinicId]);

  // Signed out or between clinics: nothing to count, whatever the last listener reported.
  return user && clinicId ? count : 0;
}
