/**
 * A booking's tags with the patient's own added: the insurers on the patient's treatments and, for
 * a dentist the owner lets see patient money, what the patient still owes. Asked for one card at a
 * time (the big card, and a row once it is opened), never for the whole day's list.
 */
import { seesPatientMoney } from "@/lib/permissions";

import { withPatientTags, type Tag } from "~/logic/card";

import { useSession } from "./SessionProvider";
import { usePatientMoney } from "./usePatientMoney";
import { usePatientNotes } from "./usePatientNotes";

export function usePatientTags(tags: Tag[], patientId: string, on: boolean): Tag[] {
  const { lang, role, permissions } = useSession();
  const notes = usePatientNotes(patientId, on);
  const money = usePatientMoney(patientId, on && seesPatientMoney(role, permissions));
  if (!on) return tags;
  return withPatientTags(tags, (notes ?? []).map((n) => n.payer), money.answer ? money.answer.totals.balance : null, lang);
}
