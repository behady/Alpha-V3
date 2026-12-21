/**
 * "New approval": the insurer, a photo of the paper, the website's AI reading, a short review, save.
 * See logic/desk/approvalScan for what is sent and why.
 */
import type { Payer } from "@/lib/payers";
import { useState } from "react";
import { ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { callApi } from "~/data/api";
import { takeShot, uploadApprovalPaper } from "~/data/media";
import { usePatientBook } from "~/data/PatientBook";
import { useSession } from "~/data/SessionProvider";
import { useDeskTeam } from "~/data/useDeskCalendar";
import {
  checkText,
  firstChoice,
  hardChecks,
  readingOf,
  reviewLines,
  reviewTotals,
  saveRefusal,
  scanPayers,
  scanSaveBody,
  softChecks,
  type Reading,
  type WhoChoice,
} from "~/logic/desk/approvalScan";
import { isDentistMember } from "~/logic/desk/calendar";
import { egp } from "~/logic/desk/visit";
import { Icon } from "~/ui/Icon";
import { Press } from "~/ui/Press";
import { Spinner } from "~/ui/Spinner";
import { say } from "~/ui/Toast";
import { Txt } from "~/ui/Txt";

import { Card, Chip, Label } from "./BookingSheet";
import { Field, Sheet, SheetHead } from "./Patients";

type Step = { kind: "pick" } | { kind: "reading" } | { kind: "review"; r: Reading; docPath: string } | { kind: "failed"; text: string };

/** The reader is given up to a minute and a half, as the website's route allows. */
const READ_WAIT_MS = 150_000;

export function ApprovalScan({ payers, onClose, onSaved }: { payers: Payer[]; onClose: () => void; onSaved: (patientId: string) => void }) {
  const { session, lang } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const a = lang === "ar";
  const insets = useSafeAreaInsets();
  const book = usePatientBook();
  const team = useDeskTeam();
  const dentists = team.filter((m) => m.active && isDentistMember(m));
  const choices = scanPayers(payers);
  const [payerId, setPayerId] = useState(choices.length === 1 ? choices[0].id : "");
  const [step, setStep] = useState<Step>({ kind: "pick" });
  const [who, setWho] = useState<WhoChoice | null>(null);
  const [dentistId, setDentistId] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [owners, setOwners] = useState<Array<{ id: string; name: string; fileId: string }>>([]);
  const payer = choices.find((p) => p.id === payerId);

  const shoot = async () => {
    if (!payer) return say(a ? "اختار شركة التأمين" : "Choose the insurer");
    const shot = await takeShot("photo");
    if (!shot) return;
    setStep({ kind: "reading" });
    try {
      const up = await uploadApprovalPaper(clinicId, shot);
      const res = await callApi("/api/insurance/read", { clinicId, payerId: payer.id, docId: up.docId, docPath: up.docPath }, "POST", READ_WAIT_MS);
      if (!res.ok) {
        const unclear = res.data.reason === "unclear_photo";
        const text = unclear
          ? a ? "الصورة مش واضحة. صوّرها تاني في نور كويس والورقة كلها في الكادر." : "The photo is not clear. Retake it in good light with the whole paper in the frame."
          : String(res.data.error || (a ? "القراءة ما نجحتش. جرّب تاني." : "Reading failed. Try again."));
        return setStep({ kind: "failed", text });
      }
      const r = readingOf(res.data, payer.format ?? "metlife");
      if (!r) return setStep({ kind: "failed", text: a ? "القراءة ما نجحتش. جرّب تاني." : "Reading failed. Try again." });
      book.open();
      setWho(firstChoice(r));
      setStep({ kind: "review", r, docPath: up.docPath });
    } catch {
      setStep({ kind: "failed", text: a ? "الصورة ما اترفعتش. اتأكد من النت وجرّب تاني." : "The photo did not upload. Check the signal and try again." });
    }
  };

  const save = async (allowSameCard = false, ownerId = "") => {
    if (step.kind !== "review" || !payer || !who) return;
    const choice: WhoChoice = ownerId ? { kind: "existing", patientId: ownerId } : who;
    if (choice.kind === "new" && !choice.name.trim()) return setProblem(a ? "اكتب اسم المريض." : "Type the patient's name.");
    setBusy(true);
    setProblem("");
    const res = await callApi<{ claimId: string; patientId: string }>(
      "/api/insurance/claims",
      scanSaveBody({ clinicId, payerId: payer.id, docPath: step.docPath, r: step.r, who: choice, dentistId, allowSameCard }),
    );
    setBusy(false);
    if (res.ok) {
      say(a ? "الموافقة اتحفظت" : "Approval saved");
      onSaved(String(res.data.patientId || ""));
      return;
    }
    const refusal = saveRefusal(res.status, res.data, lang);
    setProblem(refusal.text);
    setOwners(refusal.owners ?? []);
  };

  const body = () => {
    if (step.kind === "reading") {
      return (
        <View style={{ padding: 40, alignItems: "center", gap: 14 }}>
          <Spinner size={28} />
          <Txt size={15} color="#475569" center>
            {a ? "بنقرا الورقة… ممكن تاخد لحد دقيقة." : "Reading the paper… this can take up to a minute."}
          </Txt>
        </View>
      );
    }
    if (step.kind === "failed") {
      return (
        <View style={{ padding: 16, gap: 12 }}>
          <Card>
            <Txt size={15} weight="600" color="#B91C1C">
              {step.text}
            </Txt>
          </Card>
          <Press onPress={() => setStep({ kind: "pick" })} style={{ height: 52, borderRadius: 16, backgroundColor: "#111318", alignItems: "center", justifyContent: "center" }}>
            <Txt size={15} weight="700" color="#FFFFFF">
              {a ? "صوّر تاني" : "Take it again"}
            </Txt>
          </Press>
        </View>
      );
    }
    if (step.kind === "pick") {
      return (
        <View style={{ padding: 16, gap: 16 }}>
          <View style={{ gap: 6 }}>
            <Label>{a ? "شركة التأمين" : "Insurer"}</Label>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {choices.map((p) => (
                <Chip key={p.id} h={44} on={payerId === p.id} onPress={() => setPayerId(p.id)} label={p.name} />
              ))}
            </View>
            {choices.length === 0 ? (
              <Txt size={14} color="#64748B">
                {a ? "مفيش شركة تأمين ليها ورقة موافقة معروفة. ظبطها من الموقع." : "No insurer with a known approval paper. Set one up on the website."}
              </Txt>
            ) : null}
          </View>
          <Press disabled={!payer} onPress={shoot} style={{ height: 56, borderRadius: 18, backgroundColor: "#111318", flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10, opacity: payer ? 1 : 0.4 }}>
            <Icon name="camera" size={20} color="#FFFFFF" />
            <Txt size={16} weight="700" color="#FFFFFF">
              {a ? "صوّر ورقة الموافقة" : "Take a photo of the approval"}
            </Txt>
          </Press>
          <Txt size={13} color="#64748B">
            {a ? "الورقة كلها في الكادر، في نور كويس، من غير ضل." : "The whole paper in the frame, good light, no shadow."}
          </Txt>
        </View>
      );
    }
    const r = step.r;
    const h = r.extraction.header;
    const hard = hardChecks(r);
    const soft = softChecks(r);
    const lines = reviewLines(r);
    const totals = reviewTotals(r);
    const candidates = r.match.kind === "candidates" ? r.match.candidates : [];
    const exactId = r.match.kind === "exact" ? r.match.patientId : "";
    const known = [exactId, ...candidates.map((c) => c.patientId)].filter(Boolean);
    const nameOf = (id: string) => book.byId.get(id)?.name || candidates.find((c) => c.patientId === id)?.name || id;
    return (
      <View style={{ padding: 16, gap: 12 }}>
        {r.duplicate ? (
          <Card>
            <Txt size={15} weight="600" color="#B45309">
              {a ? "الموافقة دي متسجلة قبل كده." : "This approval is already saved."}
            </Txt>
          </Card>
        ) : null}
        <Card gap={4}>
          <Label>{payer?.name || ""}</Label>
          <Txt size={17} weight="700">
            {a ? `موافقة ${h.approvalNumber || "؟"}` : `Approval ${h.approvalNumber || "?"}`}
          </Txt>
          <Txt size={13} color="#64748B">
            {[h.approvalDate || "", h.paperPatientName, h.certificateNumber].filter(Boolean).join(" · ")}
          </Txt>
        </Card>
        <Card gap={6}>
          {lines.map((l, i) => (
            <View key={i} style={{ flexDirection: "row", gap: 8 }}>
              <Txt size={14} style={{ flex: 1 }}>
                {l.text}
              </Txt>
              <Txt size={14} weight="600">
                {egp(l.approved, lang)}
              </Txt>
            </View>
          ))}
          <View style={{ flexDirection: "row", justifyContent: "space-between", paddingTop: 6, borderTopWidth: 1, borderTopColor: "#EEF1F5" }}>
            <Txt size={13} color="#64748B">
              {a ? `الموافقة ${egp(totals.approved, lang)}` : `Approved ${egp(totals.approved, lang)}`}
            </Txt>
            <Txt size={13} weight="600" color="#B45309">
              {a ? `نصيب المريض ${egp(totals.share, lang)}` : `Patient's share ${egp(totals.share, lang)}`}
            </Txt>
          </View>
        </Card>
        {hard.length ? (
          <Card gap={6}>
            <Txt size={15} weight="700" color="#B91C1C">
              {a ? "حاجات ما اتقرتش صح:" : "Some parts were not read right:"}
            </Txt>
            {hard.map((c) => (
              <Txt key={c.id} size={14} color="#B91C1C">
                {`• ${checkText(c, lang)}`}
              </Txt>
            ))}
            <Txt size={13} color="#64748B">
              {a ? "صوّرها تاني، أو صلّحها من الموقع." : "Take it again, or fix it on the website."}
            </Txt>
          </Card>
        ) : null}
        {soft.length ? (
          <Card gap={4}>
            {soft.map((c) => (
              <Txt key={c.id} size={13} color="#B45309">
                {`• ${checkText(c, lang)}`}
              </Txt>
            ))}
          </Card>
        ) : null}
        <Card gap={8}>
          <Label>{a ? "المريض" : "Patient"}</Label>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {known.map((id) => (
              <Chip key={id} h={40} on={who?.kind === "existing" && who.patientId === id} onPress={() => setWho({ kind: "existing", patientId: id })} label={nameOf(id)} />
            ))}
            <Chip h={40} on={who?.kind === "new"} onPress={() => setWho({ kind: "new", name: h.paperPatientName || "", phone: "" })} label={a ? "مريض جديد" : "New patient"} />
          </View>
          {who?.kind === "new" ? (
            <>
              <Field a={a} label={a ? "الاسم" : "Name"} value={who.name} onChange={(v) => setWho({ ...who, name: v })} max={80} />
              <Field a={a} label={a ? "الموبايل (لو موجود)" : "Mobile (optional)"} value={who.phone} onChange={(v) => setWho({ ...who, phone: v })} keyboard="phone-pad" max={20} />
            </>
          ) : null}
        </Card>
        <Card gap={8}>
          <Label>{a ? "الدكتور (لو معروف)" : "Dentist (if known)"}</Label>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {dentists.map((d) => (
              <Chip key={d.id} h={40} on={dentistId === d.id} onPress={() => setDentistId(dentistId === d.id ? "" : d.id)} label={d.name} />
            ))}
          </View>
        </Card>
        {problem ? (
          <Card gap={8}>
            <Txt size={14} weight="600" color="#B91C1C">
              {problem}
            </Txt>
            {owners.map((o) => (
              <Press key={o.id} onPress={() => save(false, o.id)} style={{ height: 44, borderRadius: 14, borderWidth: 1, borderColor: "#E2E8F0", alignItems: "center", justifyContent: "center" }}>
                <Txt size={14} weight="600">
                  {a ? `أيوه، ${o.name}` : `Yes, ${o.name}`}
                </Txt>
              </Press>
            ))}
            {owners.length ? (
              <Press onPress={() => save(true)} style={{ height: 44, borderRadius: 14, borderWidth: 1, borderColor: "#E2E8F0", alignItems: "center", justifyContent: "center" }}>
                <Txt size={14} weight="600">
                  {a ? "لأ، ده شخص تاني" : "No, someone else"}
                </Txt>
              </Press>
            ) : null}
          </Card>
        ) : null}
      </View>
    );
  };

  const canSave = step.kind === "review" && hardChecks(step.r).length === 0 && !step.r.duplicate;
  return (
    <Sheet onClose={onClose} label={a ? "اقفل" : "Close"}>
      <SheetHead title={a ? "موافقة جديدة" : "New approval"} sub="" onClose={onClose} closeLabel={a ? "اقفل" : "Close"} />
      <ScrollView contentContainerStyle={{ paddingBottom: 16 }} keyboardShouldPersistTaps="handled">
        {body()}
      </ScrollView>
      {step.kind === "review" ? (
        <View style={{ padding: 16, paddingBottom: 16 + insets.bottom, gap: 8, backgroundColor: "#FFFFFF", borderTopWidth: 1, borderTopColor: "#E7EAF0", flexDirection: "row" }}>
          <Press onPress={() => setStep({ kind: "pick" })} style={{ flex: 1, height: 56, borderRadius: 18, borderWidth: 1, borderColor: "#E2E8F0", alignItems: "center", justifyContent: "center" }}>
            <Txt size={15} weight="600">
              {a ? "صوّر تاني" : "Retake"}
            </Txt>
          </Press>
          <Press disabled={!canSave || busy} onPress={() => save()} style={{ flex: 2, height: 56, borderRadius: 18, backgroundColor: "#111318", alignItems: "center", justifyContent: "center", opacity: canSave && !busy ? 1 : 0.4 }}>
            {busy ? (
              <Spinner size={20} color="#FFFFFF" />
            ) : (
              <Txt size={16} weight="700" color="#FFFFFF">
                {a ? "احفظ الموافقة" : "Save the approval"}
              </Txt>
            )}
          </Press>
        </View>
      ) : null}
    </Sheet>
  );
}
