"use client";

import { orthoVisitTag } from "@/lib/ortho/visitTag";

/**
 * "Ortho" (the ortho tint the money card uses) or a red "Emergency" on an appointment card, from
 * the two fields the booking stores (lib/ortho/visitTag). Nothing for an ordinary visit. Status
 * colours are the card's own and are not touched.
 */
export default function OrthoVisitTag({
  appointment,
  isAr,
  size = "sm",
}: {
  appointment: { visitType?: unknown; orthoEmergency?: unknown };
  isAr: boolean;
  size?: "xs" | "sm";
}) {
  const tag = orthoVisitTag(appointment);
  if (!tag) return null;
  const box = size === "xs" ? "h-4 px-1.5 text-[10px]" : "h-5 px-2 text-[11px]";
  return tag === "emergency" ? (
    <span className={`shrink-0 inline-flex items-center rounded-full bg-danger font-bold text-white whitespace-nowrap ${box}`}>
      {isAr ? "طوارئ تقويم" : "Emergency"}
    </span>
  ) : (
    <span className={`shrink-0 inline-flex items-center rounded-full border border-ortho-line bg-ortho-tint font-bold text-ortho whitespace-nowrap ${box}`}>
      {isAr ? "تقويم" : "Ortho"}
    </span>
  );
}
