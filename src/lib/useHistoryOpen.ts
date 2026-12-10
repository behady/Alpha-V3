"use client";

import { useEffect } from "react";
import { useClinic } from "@/context/ClinicContext";
import { signalLater } from "@/lib/historySignalLater";

/**
 * Tells the clinic's history that a patient's file (or a page of it) was opened: once per mount
 * per patient, and only once the clinic on screen is known. The server keeps one row per person,
 * patient and ten minutes, so a reload or a quick back-and-forth is not counted twice.
 */
export function useHistoryOpen(action: string, patientId: string | null | undefined, enabled = true): void {
  const { clinicId } = useClinic();
  useEffect(() => {
    if (!enabled || !patientId || !clinicId) return;
    signalLater({ kind: "open", action, patientId, clinicId });
  }, [action, patientId, clinicId, enabled]);
}
