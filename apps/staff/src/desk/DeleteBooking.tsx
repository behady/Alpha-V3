/**
 * "Delete this booking" at the foot of the booking's Appointment tab (owner, 2026-12-19). Shown only
 * to people with "appointments.delete". It reads what the visit holds first, and asks: the
 * treatments stay in the patient's file unless she chooses (and may) delete them too.
 */
import { useState } from "react";
import { View } from "react-native";

import { holdsPermission } from "@/lib/permissions";
import { callApi } from "~/data/api";
import { useSession } from "~/data/SessionProvider";
import { saveErrorText } from "~/logic/api";
import { deleteBookingBody, deleteRefusal, mayDeleteServices, previewBody, previewOf, serviceLine, type DeletePreview } from "~/logic/desk/deleteBooking";
import { Press } from "~/ui/Press";
import { Spinner } from "~/ui/Spinner";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

import { Card } from "./BookingSheet";

export function DeleteBooking({ appointmentId, onDeleted }: { appointmentId: string; onDeleted: () => void }) {
  const { session, lang, role, permissions } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const a = lang === "ar";
  const [step, setStep] = useState<"idle" | "checking" | "ask">("idle");
  const [busy, setBusy] = useState<"" | "keep" | "delete">("");
  const [preview, setPreview] = useState<DeletePreview | null>(null);
  const [warn, setWarn] = useState("");
  if (!appointmentId || !holdsPermission(role, permissions, "appointments.delete")) return null;

  const check = async () => {
    setWarn("");
    setStep("checking");
    const res = await callApi("/api/appointments/delete", previewBody(clinicId, appointmentId), "GET");
    if (!res.ok) {
      setStep("idle");
      return setWarn(saveErrorText(res, lang));
    }
    setPreview(previewOf(res.data));
    setStep("ask");
  };
  const remove = async (servicesAction: "keep" | "delete") => {
    if (busy) return;
    setBusy(servicesAction);
    setWarn("");
    const res = await callApi("/api/appointments/delete", deleteBookingBody(clinicId, appointmentId, servicesAction));
    setBusy("");
    if (!res.ok) return setWarn((!res.ok && deleteRefusal(res.reason, lang)) || saveErrorText(res, lang));
    say(a ? "الميعاد اتمسح" : "Booking deleted");
    onDeleted();
  };

  const warnLine = warn ? (
    <Txt size={13} weight="600" color="#B91C1C">
      {warn}
    </Txt>
  ) : null;

  if (step !== "ask" || !preview) {
    return (
      <View style={{ gap: 6 }}>
        <Press
          onPress={() => void check()}
          disabled={step === "checking"}
          accessibilityLabel={a ? "امسح الميعاد" : "Delete this booking"}
          style={{ height: 48, borderRadius: 14, borderWidth: 1, borderColor: "#FECACA", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}
        >
          {step === "checking" ? (
            <Spinner size={18} />
          ) : (
            <Txt size={15} weight="600" color="#B91C1C">
              {a ? "امسح الميعاد" : "Delete this booking"}
            </Txt>
          )}
        </Press>
        {warnLine}
      </View>
    );
  }

  const n = preview.services.length;
  const red = { height: 48, borderRadius: 14, backgroundColor: "#DC2626", alignItems: "center" as const, justifyContent: "center" as const };
  const plain = { height: 48, borderRadius: 14, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", alignItems: "center" as const, justifyContent: "center" as const };
  return (
    <Card gap={10}>
      <Txt size={15} weight="700">
        {a ? "تمسح الميعاد ده؟" : "Delete this booking?"}
      </Txt>
      {n ? (
        <View style={{ gap: 4 }}>
          <Txt size={13} color="#475569">
            {a ? "العلاج المسجّل في الزيارة دي:" : "Treatment recorded on this visit:"}
          </Txt>
          {preview.services.map((s) => (
            <Txt key={s.noteId || s.name} size={14} weight="600">
              {`• ${serviceLine(s, lang)}`}
            </Txt>
          ))}
          <Txt size={13} color="#475569">
            {preview.hasPayments
              ? a
                ? "فيه فلوس اتدفعت عليه، فهيفضل في ملف المريض."
                : "Money was paid on it, so it stays in the patient's file."
              : a
                ? "لو مسحت الميعاد بس، العلاج يفضل في ملف المريض."
                : "Delete the booking only, and the treatment stays in the patient's file."}
          </Txt>
        </View>
      ) : (
        <Txt size={13} color="#475569">
          {a ? "مفيش علاج مسجّل عليه. المسح بيتسجل باسمك." : "No treatment is recorded on it. The delete is recorded under your name."}
        </Txt>
      )}
      <Press onPress={() => void remove("keep")} disabled={!!busy} accessibilityLabel={a ? "أيوه، امسح الميعاد" : "Yes, delete the booking"} style={red}>
        {busy === "keep" ? (
          <Spinner size={18} color="#FFFFFF" />
        ) : (
          <Txt size={15} weight="700" color="#FFFFFF">
            {n ? (a ? "امسح الميعاد بس" : "Delete the booking only") : a ? "أيوه، امسحه" : "Yes, delete it"}
          </Txt>
        )}
      </Press>
      {mayDeleteServices(preview) ? (
        <Press onPress={() => void remove("delete")} disabled={!!busy} style={{ ...plain, borderColor: "#FECACA" }}>
          {busy === "delete" ? (
            <Spinner size={18} />
          ) : (
            <Txt size={15} weight="600" color="#B91C1C">
              {a ? `امسح الميعاد والعلاج (${n})` : `Delete the booking and its treatment (${n})`}
            </Txt>
          )}
        </Press>
      ) : null}
      <Press onPress={() => setStep("idle")} disabled={!!busy} style={plain}>
        <Txt size={15} weight="600">
          {a ? "لا، سيبه" : "No, keep it"}
        </Txt>
      </Press>
      {warnLine}
    </Card>
  );
}
