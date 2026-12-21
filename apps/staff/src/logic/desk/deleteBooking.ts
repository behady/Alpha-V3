/**
 * Deleting a booking from the desk app (owner, 2026-12-19): the website's /api/appointments/delete,
 * same rules. It first asks the route what the visit holds (GET), then deletes (POST) with the
 * choice the screen offered: keep the treatments in the patient's file, or delete them too — the
 * second only when no money was paid against them.
 */
type Lang = "en" | "ar";

export type DeleteService = { noteId: string; name: string; tooth: string; cost: number; paid: number };
export type DeletePreview = { services: DeleteService[]; hasPayments: boolean };

/** The route's preview, read defensively. */
export function previewOf(data: Record<string, unknown>): DeletePreview {
  const list = Array.isArray(data.services) ? (data.services as Record<string, unknown>[]) : [];
  return {
    services: list.map((s) => ({
      noteId: String(s.noteId ?? ""),
      name: String(s.name ?? "").trim(),
      tooth: String(s.tooth ?? "").trim(),
      cost: Number(s.cost) || 0,
      paid: Number(s.paid) || 0,
    })),
    hasPayments: data.hasPayments === true,
  };
}

/** "Delete the treatments too" is offered only when there are some and nothing was paid on them. */
export const mayDeleteServices = (p: DeletePreview): boolean => p.services.length > 0 && !p.hasPayments;

export const previewBody = (clinicId: string, appointmentId: string) => ({ clinicId, appointmentId });
export const deleteBookingBody = (clinicId: string, appointmentId: string, servicesAction: "keep" | "delete") => ({ clinicId, appointmentId, servicesAction });

/** One line per treatment: "Filling · 16 · 400 EGP". */
export function serviceLine(s: DeleteService, lang: Lang): string {
  const cost = s.cost > 0 ? `${Math.round(s.cost).toLocaleString("en-US")} ${lang === "ar" ? "ج.م" : "EGP"}` : "";
  return [s.name || (lang === "ar" ? "علاج" : "Treatment"), s.tooth, cost].filter(Boolean).join(" · ");
}

/** The route refuses deleting paid treatments with 409 HAS_PAYMENTS; said in the reader's language. */
export function deleteRefusal(reason: string, lang: Lang): string | null {
  if (reason !== "HAS_PAYMENTS") return null;
  return lang === "ar"
    ? "فيه فلوس اتدفعت على علاج الزيارة دي. امسح الميعاد بس، والعلاج يفضل في الملف."
    : "Money was paid on this visit's treatment. Delete the booking only; the treatment stays in the file.";
}
