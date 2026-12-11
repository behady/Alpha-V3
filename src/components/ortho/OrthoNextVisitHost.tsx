"use client";

/**
 * "Book next visit" from the patient's Ortho tab (spec 2026-12-11 §3): the booking pop-up for this
 * patient, already set as an ortho visit with the visit's orthodontist, the next ortho day about
 * four weeks on, and the time and length of the patient's last ortho visit when there is one.
 * The desk can change any of it. NOTHING is saved until the pop-up's own confirm; the save is the
 * dashboard's (saveBooking), the same way the calls card books.
 *
 * The dentists, services and clinic schedule are read once when it opens (not live), and the
 * pop-up is shown only after that, so a late answer never resets the form under the desk's hands.
 */

import { useEffect, useMemo, useState } from "react";
import { getDoc, getDocs } from "firebase/firestore";
import BookingModal from "@/components/BookingModal";
import { useAuth } from "@/context/AuthContext";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import { auth } from "@/lib/firebase";
import { currentClinicId, getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { saveBooking } from "@/lib/bookingService";
import { parseClinicSchedule, type ClinicScheduleConfig } from "@/lib/clinicSchedule";
import { isDentistStaff } from "@/lib/staffRoles";
import { nextOrthoVisitDate, normalizeOrthoDays } from "@/lib/ortho/orthoDays";
import type { OrthoVisit } from "@/lib/ortho/clinical";

export type OrthoNextVisitRequest = {
  patientId: string;
  patientName: string;
  visit: OrthoVisit;
  /** The last ortho visit's time ("04:30 PM") and length in minutes; "" / 0 = not known. */
  time: string;
  duration: number;
};

type Dentist = { id: string; name: string; doesOrtho: boolean; orthoDays: number[] };

async function sendOwnerAlert(alertKey: string, message: string) {
  try {
    const u = auth.currentUser;
    if (!u) return;
    await fetch("/api/whatsapp/owner-alert", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${await u.getIdToken()}` },
      body: JSON.stringify({ alertKey, message, clinicId: currentClinicId() }),
    });
  } catch (e) {
    console.warn("Owner WhatsApp alert", e);
  }
}

export default function OrthoNextVisitHost({ request, onClose }: { request: OrthoNextVisitRequest | null; onClose: () => void }) {
  const { user } = useAuth();
  const { language } = useLanguage();
  const { showToast } = useUI();
  const isAr = language === "ar";
  const [ready, setReady] = useState<{
    request: OrthoNextVisitRequest;
    doctors: Dentist[];
    services: Record<string, unknown>[];
    config: ClinicScheduleConfig;
  } | null>(null);

  useEffect(() => {
    if (!request) return;
    let live = true;
    Promise.all([getDocs(getClinicCollection("staff")), getDocs(getClinicCollection("services")), getDoc(getClinicDoc("settings", "clinic_info"))])
      .then(([staff, services, info]) => {
        if (!live) return;
        setReady({
          request,
          doctors: staff.docs
            .map((d) => ({ id: d.id, ...d.data() }) as { id: string; name?: string; role?: string; isDentist?: boolean; doesOrtho?: unknown; orthoDays?: unknown })
            .filter((s) => isDentistStaff(s))
            .map((s) => ({ id: s.id, name: String(s.name || ""), doesOrtho: s.doesOrtho === true, orthoDays: normalizeOrthoDays(s.orthoDays) })),
          services: services.docs.map((d) => ({ id: d.id, ...d.data() })),
          config: parseClinicSchedule(info.exists() ? (info.data() as Record<string, unknown>) : null),
        });
      })
      .catch((e) => {
        console.error("Book next ortho visit: could not read the clinic's dentists or hours", e);
        if (!live) return;
        showToast(isAr ? "مقدرناش نفتح الحجز، جرّب تاني" : "Could not open the booking, try again", "error");
        onClose();
      });
    return () => {
      live = false;
    };
    // Read once per request; onClose / showToast / language are not reasons to read again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request]);

  const open = ready && request && ready.request === request ? ready : null;
  // Worked out once per opening and kept stable: a new value would re-open the form from scratch.
  const preset = useMemo(() => {
    if (!open) return null;
    const { visit, time, duration } = open.request;
    const dentist = open.doctors.find((d) => d.id === visit.doctorId);
    return {
      doctor: dentist?.name || "",
      date: nextOrthoVisitDate({ from: visit.date, orthoDays: dentist?.orthoDays ?? [], clinicOffDays: open.config.offDays }),
      time,
      ortho: duration > 0 ? { duration } : {},
      patient: { id: open.request.patientId, name: open.request.patientName },
    };
  }, [open]);

  if (!open || !preset) return null;

  // Typed as the dashboard's own save handler is: the pop-up's payload is what saveBooking takes.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const onSave = async (data: any) => {
    try {
      await saveBooking(
        data,
        { uid: user?.uid || "", name: user?.name || "System", role: user?.role || "", language: language as "en" | "ar" },
        sendOwnerAlert,
      );
      showToast(isAr ? "الزيارة الجاية اتحجزت" : "Next visit booked", "success");
      onClose();
    } catch (error) {
      console.error("Booking the next ortho visit failed:", error);
      showToast(isAr ? "الحجز ما اتحفظش" : "The booking was not saved", "error");
    }
  };

  return (
    <BookingModal
      isOpen={true}
      inlineDesktop={false}
      wide
      onClose={onClose}
      onSave={onSave}
      patients={[{ id: preset.patient.id, name: preset.patient.name }]}
      doctors={open.doctors}
      servicesList={open.services}
      settingsConfig={open.config}
      preSelectedPatient={preset.patient}
      {...(preset.doctor ? { preSelectedDoctor: preset.doctor } : {})}
      preSelectedDate={preset.date}
      {...(preset.time ? { preSelectedTime: preset.time } : {})}
      preSelectedOrtho={preset.ortho}
    />
  );
}
