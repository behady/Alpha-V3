"use client";

/**
 * One ortho clinical case: /patients/{patientId}/ortho/{caseId}.
 *
 * The page only reads the two ids out of the address and puts the title in the black band.
 * Everything about the case (loading it, the four steps, saving) lives in OrthoWorkspace.
 */

import { useState } from "react";
import { useParams } from "next/navigation";
import { useLanguage } from "@/context/LanguageContext";
import { useHistoryOpen } from "@/lib/useHistoryOpen";
import PermissionGuard from "@/components/PermissionGuard";
import PageHeader from "@/components/dashboard/PageHeader";
import OrthoWorkspace from "@/components/orthoClinical/OrthoWorkspace";

/** A hand-edited address can carry a broken escape; that is a wrong link, not a crash. */
function readParam(raw: unknown): string {
  if (typeof raw !== "string" || !raw) return "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return "";
  }
}

export default function OrthoClinicalCasePage() {
  const params = useParams();
  const { language } = useLanguage();
  const ar = language === "ar";

  // Patient ids can be Arabic names, so the address is decoded the way the patient file does it.
  const id = readParam(params?.id);
  const caseId = readParam(params?.caseId);
  useHistoryOpen("ortho_case", id);

  // The case knows the patient's name; until it arrives the band says what kind of page this is.
  const [patientName, setPatientName] = useState("");
  const kind = ar ? "حالة تقويم" : "Ortho case";

  return (
    // Dentists pass by role as well, the same rule the Ortho tab and the routes use.
    <PermissionGuard permission="access.clinical" allowedRoles={["Dentist"]}>
      <PageHeader
        eyebrow={patientName ? kind : undefined}
        title={patientName || kind}
        backHref={`/patients/${encodeURIComponent(id)}?tab=ortho`}
      />
      <OrthoWorkspace patientId={id} caseId={caseId} onPatientName={setPatientName} />
    </PermissionGuard>
  );
}
