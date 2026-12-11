"use client";

/**
 * "Ortho visit" beside the visit-kind pickers in the booking pop-up, and the "Emergency" tick that
 * appears once it is on. Shown only when the clinic's ortho add-on is on (the pop-up decides).
 *
 * Two plain toggle buttons, the same pill look as the New/Old switches next to them: one tap turns
 * each on or off, and the word on the button says what it is.
 */
export default function OrthoVisitPicker({
  ortho,
  emergency,
  onOrtho,
  onEmergency,
  isAr,
  isPhone = false,
}: {
  ortho: boolean;
  emergency: boolean;
  onOrtho: (next: boolean) => void;
  onEmergency: (next: boolean) => void;
  isAr: boolean;
  isPhone?: boolean;
}) {
  const label = isPhone ? "text-sm font-semibold text-ink-body" : "text-base font-semibold text-ink-body";
  const pill = "h-9 rounded-full px-4 text-sm font-bold transition-colors";
  return (
    <div className="flex items-center gap-3">
      <span className={label}>{isAr ? "تقويم" : "Ortho"}</span>
      <div role="group" aria-label={isAr ? "زيارة تقويم" : "Ortho visit"} className="flex gap-1 rounded-full bg-surface-muted p-1">
        <button
          type="button"
          aria-pressed={ortho}
          onClick={() => onOrtho(!ortho)}
          className={`${pill} ${ortho ? "bg-ortho text-white" : "text-ink-body hover:text-ink"}`}
        >
          {isAr ? "زيارة تقويم" : "Ortho visit"}
        </button>
        {ortho && (
          <button
            type="button"
            aria-pressed={emergency}
            onClick={() => onEmergency(!emergency)}
            className={`${pill} ${emergency ? "bg-danger text-white" : "text-ink-body hover:text-danger"}`}
          >
            {isAr ? "طوارئ" : "Emergency"}
          </button>
        )}
      </div>
    </div>
  );
}
