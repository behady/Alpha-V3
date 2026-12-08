"use client";

/**
 * The clinic's teeth numbering — "fdi" (16) or "palmer" (UR6) — for any screen that shows a tooth.
 *
 * Read from `clinics/{cid}/settings/clinic_info.toothNumbering`. No context already carries that
 * document (ClinicContext listens to `clinics/{cid}` only), and the chart alone renders 32 teeth
 * on pages that also show treatment cards, so this keeps ONE Firestore listener per clinic and
 * every component that asks shares it through a small store. The listener closes a minute after
 * the last component using it goes away, so moving between pages does not re-read the document.
 *
 * International until the document says otherwise: while loading, with no clinic, when the field
 * is missing (every clinic today) or holds anything but "palmer", and when it cannot be read.
 */

import { useCallback, useSyncExternalStore } from "react";
import { doc, onSnapshot } from "firebase/firestore";
import { db } from "@/lib/firebase";
import { useClinic } from "@/context/ClinicContext";
import { readToothNumbering, type ToothNumbering } from "@/lib/toothNumbering";

type Entry = {
  value: ToothNumbering;
  listeners: Set<() => void>;
  stop: (() => void) | null;
  closeTimer: ReturnType<typeof setTimeout> | null;
};

const CLOSE_AFTER_MS = 60_000;
const entries = new Map<string, Entry>();

function entryFor(clinicId: string): Entry {
  let entry = entries.get(clinicId);
  if (!entry) {
    entry = { value: "fdi", listeners: new Set(), stop: null, closeTimer: null };
    entries.set(clinicId, entry);
  }
  return entry;
}

function subscribe(clinicId: string, onChange: () => void): () => void {
  const entry = entryFor(clinicId);
  entry.listeners.add(onChange);
  if (entry.closeTimer) {
    clearTimeout(entry.closeTimer);
    entry.closeTimer = null;
  }
  if (!entry.stop) {
    entry.stop = onSnapshot(
      doc(db, "clinics", clinicId, "settings", "clinic_info"),
      (snap) => {
        const next = readToothNumbering(snap.exists() ? snap.get("toothNumbering") : undefined);
        if (next === entry.value) return;
        entry.value = next;
        for (const listener of entry.listeners) listener();
      },
      // A member who cannot read the document keeps International. The listener is dead after an
      // error (permission-denied while the sign-in token is not ready, or a sign-out and back in
      // within the minute), so forget it: the next component that asks opens a fresh one.
      () => {
        entry.stop = null;
      }
    );
  }
  return () => {
    entry.listeners.delete(onChange);
    if (entry.listeners.size > 0 || entry.closeTimer) return;
    entry.closeTimer = setTimeout(() => {
      entry.closeTimer = null;
      if (entry.listeners.size > 0) return;
      entry.stop?.();
      entry.stop = null;
    }, CLOSE_AFTER_MS);
  };
}

export function useToothNumbering(): ToothNumbering {
  const { clinicId } = useClinic();
  const subscribeToClinic = useCallback(
    (onChange: () => void) => (clinicId ? subscribe(clinicId, onChange) : () => undefined),
    [clinicId]
  );
  return useSyncExternalStore(
    subscribeToClinic,
    () => (clinicId ? entries.get(clinicId)?.value ?? "fdi" : "fdi"),
    () => "fdi"
  );
}
