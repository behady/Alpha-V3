/**
 * A booking's tags with the patient's own added: the insurers on the patient's treatments and, for
 * a dentist the owner lets see patient money, what the patient still owes. Asked for one card at a
 * time (the big card, and a row once it is opened), never for the whole day's list.
 */
import { holdsPermission, seesPatientMoney } from "@/lib/permissions";

import { withPatientTags, type Tag } from "~/logic/card";
import { todayLabTag } from "~/logic/lab";

import { useSession } from "./SessionProvider";
import { useClock } from "./useClock";
import { useOpenLabCases } from "./useLab";
import { usePatientMoney } from "./usePatientMoney";
import { usePatientNotes } from "./usePatientNotes";

export function usePatientTags(tags: Tag[], patientId: string, on: boolean): Tag[] {
  const { lang, role, permissions } = useSession();
  const notes = usePatientNotes(patientId, on);
  const money = usePatientMoney(patientId, on && seesPatientMoney(role, permissions));
  const { today } = useClock();
  const open = useOpenLabCases(on && holdsPermission(role, permissions, "access.lab"));
  if (!on) return tags;
  // Work at the lab for this patient: "back" is worth knowing before the patient sits down.
  const lab = todayLabTag(open.filter((c) => c.patientId === patientId), { numbering: "fdi", lang, today });
  const own: Tag[] = lab ? tags.concat([{ label: lab, kind: "plain" }]) : tags;
  return withPatientTags(own, (notes ?? []).map((n) => n.payer), money.answer ? money.answer.totals.balance : null, lang);
}
