/**
 * "Fix this payment" (owner, 2026-12-19): change the amount or the way it was paid, or delete it.
 * Opened from the patient file's Finance tab and from the Money page. The website's route checks
 * the permission, the closed day, the branch and the treatment's total again; what it refuses is
 * said here in its own words.
 */
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { holdsPermission } from "@/lib/permissions";
import { callApi } from "~/data/api";
import { useSession } from "~/data/SessionProvider";
import { saveErrorText } from "~/logic/api";
import { deleteBody, fixPatch, formOf, oneLanguage, PAY_METHODS, savedToast, updateBody, type PayFix } from "~/logic/desk/payEdit";
import { methodName } from "~/logic/desk/patientTabs";
import { egp, shortDate } from "~/logic/desk/visit";
import { Press } from "~/ui/Press";
import { Spinner } from "~/ui/Spinner";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

import { Card, Chip } from "./BookingSheet";
import { Field, Sheet, SheetHead } from "./Patients";

/** Whether this person may fix or delete payments at all (the route checks again). */
export function usePayFixRights(): { edit: boolean; del: boolean } {
  const { role, permissions } = useSession();
  return { edit: holdsPermission(role, permissions, "finance.edit"), del: holdsPermission(role, permissions, "finance.delete") };
}

export function PaymentFix({ pay, today, onClose }: { pay: PayFix; today: string; onClose: () => void }) {
  const { session, lang } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const rights = usePayFixRights();
  const [form, setForm] = useState(() => formOf(pay));
  const [busy, setBusy] = useState<"" | "save" | "delete">("");
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);

  const refusal = (res: Parameters<typeof saveErrorText>[0]) => {
    if (!res.ok && res.kind === "refused" && typeof res.data.error === "string" && res.data.error.trim()) return oneLanguage(res.data.error.trim(), lang);
    return saveErrorText(res, lang);
  };

  const save = async () => {
    if (busy) return;
    const out = fixPatch(pay, form, lang);
    if ("problem" in out) {
      setError(out.problem);
      return;
    }
    setBusy("save");
    setError("");
    const res = await callApi("/api/finance/ledger", updateBody(clinicId, pay.id, out.patch));
    setBusy("");
    if (!res.ok) {
      setError(refusal(res));
      return;
    }
    say(savedToast("fixed", lang));
    onClose();
  };

  const remove = async () => {
    if (busy) return;
    setBusy("delete");
    setError("");
    const res = await callApi("/api/finance/ledger", deleteBody(clinicId, pay.id));
    setBusy("");
    if (!res.ok) {
      setAsking(false);
      setError(refusal(res));
      return;
    }
    say(savedToast("deleted", lang));
    onClose();
  };

  const methods = PAY_METHODS.includes(pay.method as (typeof PAY_METHODS)[number]) || !pay.method ? [...PAY_METHODS] : [...PAY_METHODS, pay.method];
  const close = a ? "اقفل" : "Close";

  return (
    <Sheet onClose={onClose} label={close}>
      <SheetHead
        title={a ? "تعديل الدفعة" : "Fix this payment"}
        sub={[pay.who, shortDate(pay.date, today, lang), egp(pay.amount, lang)].filter(Boolean).join(" · ")}
        onClose={onClose}
        closeLabel={close}
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 32 + insets.bottom }} keyboardShouldPersistTaps="handled">
        {rights.edit ? (
          <Card gap={12}>
            <Field label={a ? "المبلغ" : "Amount"} value={form.amount} onChange={(v) => setForm((f) => ({ ...f, amount: v }))} keyboard="number-pad" a={a} max={9} />
            <View style={{ gap: 6 }}>
              <Txt size={13} weight="600" color="#475569">
                {a ? "اتدفع إزاي" : "Paid by"}
              </Txt>
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
                {methods.map((m) => (
                  <Chip key={m} h={40} on={form.method === m} onPress={() => setForm((f) => ({ ...f, method: m }))} label={methodName(m, lang)} />
                ))}
              </View>
            </View>
            <Press
              onPress={() => void save()}
              disabled={!!busy}
              accessibilityState={{ busy: busy === "save" }}
              style={{ height: 52, borderRadius: 16, backgroundColor: "#111318", alignItems: "center", justifyContent: "center", opacity: busy && busy !== "save" ? 0.5 : 1 }}
            >
              {busy === "save" ? (
                <Spinner size={20} color="#FFFFFF" />
              ) : (
                <Txt size={16} weight="700" color="#FFFFFF">
                  {a ? "احفظ التعديل" : "Save the change"}
                </Txt>
              )}
            </Press>
          </Card>
        ) : null}

        {error ? (
          <View style={{ backgroundColor: "#FEF2F2", borderRadius: 14, padding: 12 }}>
            <Txt size={14} color="#991B1B">
              {error}
            </Txt>
          </View>
        ) : null}

        {rights.del ? (
          asking ? (
            <Card gap={10}>
              <Txt size={15} weight="700">
                {a ? `تمسح دفعة ${egp(pay.amount, lang)}؟` : `Delete this ${egp(pay.amount, lang)} payment?`}
              </Txt>
              <Txt size={13} color="#475569">
                {a ? "مش هترجع تاني. اللي عليه هيزيد بنفس المبلغ، والمسح بيتسجل باسمك." : "It can't be brought back. What the patient owes goes up by the same amount, and the delete is recorded under your name."}
              </Txt>
              <View style={{ flexDirection: "row", gap: 8 }}>
                <Press onPress={() => setAsking(false)} disabled={!!busy} style={{ flex: 1, height: 48, borderRadius: 14, borderWidth: 1, borderColor: "#E2E8F0", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
                  <Txt size={15} weight="600">
                    {a ? "لا، سيبها" : "No, keep it"}
                  </Txt>
                </Press>
                <Press onPress={() => void remove()} disabled={!!busy} accessibilityState={{ busy: busy === "delete" }} style={{ flex: 1, height: 48, borderRadius: 14, backgroundColor: "#DC2626", alignItems: "center", justifyContent: "center" }}>
                  {busy === "delete" ? (
                    <Spinner size={18} color="#FFFFFF" />
                  ) : (
                    <Txt size={15} weight="700" color="#FFFFFF">
                      {a ? "أيوه، امسحها" : "Yes, delete it"}
                    </Txt>
                  )}
                </Press>
              </View>
            </Card>
          ) : (
            <Press onPress={() => setAsking(true)} disabled={!!busy} style={{ height: 48, borderRadius: 14, borderWidth: 1, borderColor: "#FECACA", backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center" }}>
              <Txt size={15} weight="600" color="#B91C1C">
                {a ? "امسح الدفعة" : "Delete this payment"}
              </Txt>
            </Press>
          )
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
