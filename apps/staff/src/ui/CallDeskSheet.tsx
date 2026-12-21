/**
 * The dentist's "Call the desk" (desk part 10): pick who, and their phone rings with
 * "Dr … is calling you" (the website's staff summon). The sheet then shows when they answered.
 */
import { useState } from "react";
import { View } from "react-native";

import { useSession } from "~/data/SessionProvider";
import { callDesk, useDeskPeople, useSummonStatus } from "~/data/useSummon";
import type { DeskPerson } from "~/logic/desk/alerts";

import { Icon } from "./Icon";
import { Press } from "./Press";
import { Sheet } from "./Sheet";
import { Spinner } from "./Spinner";
import { Txt } from "./Txt";

export function CallDeskSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { session, lang } = useSession();
  const a = lang === "ar";
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const people = useDeskPeople(open);
  const [sent, setSent] = useState<{ id: string; to: DeskPerson } | null>(null);
  const [busy, setBusy] = useState("");
  const [warn, setWarn] = useState("");
  const status = useSummonStatus(clinicId, sent?.id ?? "");
  if (!open) return null;

  const call = async (p: DeskPerson) => {
    if (busy || session.phase !== "in") return;
    setBusy(p.uid);
    setWarn("");
    const id = await callDesk(clinicId, p, { uid: session.uid, staffId: session.me?.staffId ?? "", name: session.me?.name ?? "" });
    setBusy("");
    if (id) setSent({ id, to: p });
    else setWarn(a ? "ما اتبعتش. جرّب تاني." : "Not sent. Try again.");
  };
  const close = () => {
    setSent(null);
    setWarn("");
    onClose();
  };

  return (
    <Sheet open title={a ? "نادي الاستقبال" : "Call the desk"} onClose={close} gap={12}>
      {sent ? (
        <View style={{ alignItems: "center", gap: 10, paddingVertical: 12 }}>
          <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: status === "seen" ? "#DCFCE7" : "#FEF3C7", alignItems: "center", justifyContent: "center" }}>
            <Icon name={status === "seen" ? "tick" : "bell"} size={30} color={status === "seen" ? "#166534" : "#92400E"} />
          </View>
          <Txt m size={19} weight="700" center>
            {status === "seen" ? (a ? `${sent.to.name} جاي` : `${sent.to.name} is coming`) : a ? `بنادي ${sent.to.name}…` : `Calling ${sent.to.name}…`}
          </Txt>
          <Txt size={14} color="#64748B" center>
            {status === "seen" ? (a ? "شاف النداء ✓" : "They saw it ✓") : a ? "موبايله بيرن. هتعرف لما يرد." : "Their phone is ringing. You'll see when they answer."}
          </Txt>
        </View>
      ) : people === null ? (
        <View style={{ padding: 24, alignItems: "center" }}>
          <Spinner size={22} />
        </View>
      ) : people.length ? (
        people.map((p) => (
          <Press key={p.uid} accessibilityLabel={p.name} onPress={() => call(p)} style={{ height: 60, borderRadius: 16, backgroundColor: "#F5F6F8", flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 16 }}>
            <Icon name="bell" size={20} />
            <View style={{ flex: 1 }}>
              <Txt size={16} weight="600">
                {p.name}
              </Txt>
              <Txt size={13} color="#64748B">
                {p.role === "Receptionist" ? (a ? "استقبال" : "Reception") : a ? "مساعد" : "Assistant"}
              </Txt>
            </View>
            {busy === p.uid ? <Spinner size={18} /> : null}
          </Press>
        ))
      ) : (
        <Txt color="#475569">{a ? "مفيش حد في الاستقبال عنده حساب على البرنامج." : "Nobody at the desk has an account yet."}</Txt>
      )}
      {warn ? (
        <Txt color="#B91C1C" weight="600">
          {warn}
        </Txt>
      ) : null}
    </Sheet>
  );
}
