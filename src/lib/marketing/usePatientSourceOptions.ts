"use client";

import { useEffect, useState } from "react";
import { getDoc } from "firebase/firestore";
import { getClinicDoc } from "@/lib/db-utils";
import type { AdSource } from "./patientSource";

/** What the pickers offered before a clinic saved its own list. */
export const DEFAULT_PATIENT_SOURCES = ["Walk-in", "Social Media", "Friend / Family", "Other Doctor", "Google"];

export type PatientSourceOptions = {
  sources: string[];
  ads: AdSource[];
  /** When on, a new patient cannot be saved without a source. Missing field = off. */
  requireOnNew: boolean;
  /** False until both documents have been read (or failed), so a form can wait before judging "required". */
  ready: boolean;
};

function readAds(raw: unknown): AdSource[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (a): a is AdSource => !!a && typeof a.id === "string" && typeof a.name === "string" && typeof a.lastSeen === "string",
  );
}

/** One-off read of the clinic's source list, its "required" switch, and the recent Meta ads. */
export function usePatientSourceOptions(): PatientSourceOptions {
  const [state, setState] = useState<PatientSourceOptions>({
    sources: DEFAULT_PATIENT_SOURCES,
    ads: [],
    requireOnNew: false,
    ready: false,
  });

  useEffect(() => {
    let alive = true;
    Promise.all([
      getDoc(getClinicDoc("settings", "patient_sources")).catch(() => null),
      getDoc(getClinicDoc("settings", "ad_sources")).catch(() => null),
    ]).then(([src, ads]) => {
      if (!alive) return;
      const s = src && src.exists() ? src.data() : {};
      setState({
        sources: Array.isArray(s.sources) && s.sources.length > 0 ? s.sources : DEFAULT_PATIENT_SOURCES,
        ads: ads && ads.exists() ? readAds(ads.data().ads) : [],
        requireOnNew: s.requireOnNew === true,
        ready: true,
      });
    });
    return () => {
      alive = false;
    };
  }, []);

  return state;
}
