"use client";

/**
 * One ortho clinical case: /patients/{patientId}/ortho/{caseId}.
 *
 * The page only reads the two ids out of the address and puts the title in the black band.
 * Everything about the case (loading it, the four steps, saving) lives in OrthoWorkspace.
 */

import { useState } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, ArrowRight, Lock } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useAuth } from "@/context/AuthContext";
import { useClinic } from "@/context/ClinicContext";
import { useHistoryOpen } from "@/lib/useHistoryOpen";
import { permissionsInClinic } from "@/lib/permissions";
import { mayOpenOrthoClinical } from "@/lib/orthoClinical/client";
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
  const { user, loading } = useAuth();
  const { clinicId, role, isAdmin } = useClinic();

  // Patient ids can be Arabic names, so the address is decoded the way the patient file does it.
  const id = readParam(params?.id);
  const caseId = readParam(params?.caseId);
  useHistoryOpen("ortho_case", id);

  // The case knows the patient's name; until it arrives the band says what kind of page this is.
  const [patientName, setPatientName] = useState("");
  const kind = ar ? "حالة تقويم" : "Ortho case";

  if (loading) return null;

  // The door is the routes' own: Owner/Admin, a Dentist, or `access.clinical`, all as held in THIS
  // clinic. The shared PermissionGuard reads the person's general role and permissions instead,
  // which are another clinic's for someone who works in two.
  const mayOpen = mayOpenOrthoClinical({ isAdmin, role, permissions: permissionsInClinic(user, clinicId) });
  const backHref = `/patients/${encodeURIComponent(id)}?tab=ortho`;
  const Back = ar ? ArrowRight : ArrowLeft;

  return (
    <>
      <PageHeader eyebrow={patientName ? kind : undefined} title={patientName || kind} backHref={backHref} />
      {mayOpen ? (
        // Keyed on the case, so nothing held for one case (unsaved changes, the step on screen) can
        // ever be carried into another.
        <OrthoWorkspace key={caseId} patientId={id} caseId={caseId} onPatientName={setPatientName} />
      ) : (
        <div className="flex min-h-[60vh] flex-col items-center justify-center px-6 py-10 text-center animate-in fade-in">
          <div className="grid size-16 place-items-center rounded-full bg-surface-muted text-ink-muted">
            <Lock size={28} />
          </div>
          <h2 className="mt-5 text-lg font-black text-ink">{ar ? "مالكش صلاحية على الصفحة دي" : "You do not have access to this page"}</h2>
          <p className="mt-2 max-w-md text-sm text-ink-body">
            {ar
              ? "حالة التقويم جزء من السجل الطبي للمريض. اطلب الصلاحية من مدير العيادة."
              : "The ortho case is part of the patient's clinical record. Ask the clinic's admin for access."}
          </p>
          <Link
            href={backHref}
            className="mt-7 inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-ink-slab px-6 text-[15px] font-black text-white hover:bg-ink"
          >
            <Back size={18} />
            {ar ? "رجوع لملف المريض" : "Back to patient"}
          </Link>
        </div>
      )}
    </>
  );
}
