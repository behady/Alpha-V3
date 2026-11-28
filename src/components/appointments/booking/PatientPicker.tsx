"use client";

import { useRef, useEffect } from "react";
import { User, UserCheck, X } from "lucide-react";

interface Patient {
  id: string | number;
  name: string;
  phone?: string;
}

interface Props {
  searchTerm: string;
  setSearchTerm: (v: string) => void;
  selectedPatient: { id: string; name: string } | null;
  setSelectedPatient: (p: { id: string; name: string } | null) => void;
  filteredPatients: Patient[];
  showSuggestions: boolean;
  setShowSuggestions: (v: boolean) => void;
  txt: any;
}

export default function PatientPicker({
  searchTerm,
  setSearchTerm,
  selectedPatient,
  setSelectedPatient,
  filteredPatients,
  showSuggestions,
  setShowSuggestions,
  txt,
}: Props) {
  const patientRef = useRef<HTMLDivElement>(null);
  
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (patientRef.current && !patientRef.current.contains(e.target as Node)) {
        setShowSuggestions(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [setShowSuggestions]);

  return (
    <div className="relative space-y-1.5" ref={patientRef}>
      <div className="relative">
        <input
          type="text"
          value={selectedPatient ? selectedPatient.name : searchTerm} data-tour="booking-patient"
          onChange={(e) => {
            setSearchTerm(e.target.value);
            setSelectedPatient(null);
            setShowSuggestions(true);
          }}
          onFocus={() => setShowSuggestions(true)}
          placeholder={txt.searchPlaceholder}
          aria-label={txt.patient}
          // A picked patient reads as settled (quiet grey, a check), not as a green "success" box:
          // colour in the pop-up is kept for the appointment status.
          className={`w-full rounded-2xl border-2 py-3 ps-10 pe-10 text-[15px] font-bold outline-none transition-colors focus:border-ink ${
            selectedPatient ? "border-line-strong bg-surface-subtle text-ink" : "border-line bg-surface text-ink"
          }`}
        />
        {selectedPatient ? (
          <UserCheck size={18} className="pointer-events-none absolute top-3.5 text-ink start-3" aria-hidden="true" />
        ) : (
          <User size={18} className="pointer-events-none absolute top-3.5 text-slate-400 start-3" aria-hidden="true" />
        )}
        {selectedPatient && (
          <button
            type="button"
            onClick={() => {
              setSelectedPatient(null);
              setSearchTerm("");
            }}
            aria-label={txt.clearPatient || "Clear"}
            className="absolute top-3.5 end-3 text-slate-400 hover:text-ink transition-colors"
          >
            <X size={18} />
          </button>
        )}
      </div>
      {showSuggestions && searchTerm && !selectedPatient && (
        <div className="absolute start-0 end-0 top-full z-50 mt-1 max-h-48 overflow-y-auto rounded-2xl border border-slate-100 bg-surface shadow-xl">
          {filteredPatients.length > 0 ? (
            filteredPatients.map((p) => (
              <button
                key={p.id}
                type="button" data-tour="booking-patient-option"
                onClick={() => {
                  setSelectedPatient({ id: String(p.id), name: p.name });
                  setSearchTerm("");
                  setShowSuggestions(false);
                }}
                className="block w-full border-b border-line px-4 py-3 text-start transition-colors last:border-0 hover:bg-surface-subtle"
              >
                <p className="text-sm font-bold text-ink">{p.name}</p>
                {/* A phone number is left-to-right even in Arabic, or the "+" lands on the wrong end. */}
                {p.phone && (
                  <p className="text-xs text-ink-muted">
                    <bdi dir="ltr">{p.phone}</bdi>
                  </p>
                )}
              </button>
            ))
          ) : (
            <div className="p-3 text-center text-xs font-bold text-slate-400">{txt.notFound}</div>
          )}
        </div>
      )}
    </div>
  );
}
