"use client";

/**
 * The phone / tablet Add screen (narrow sheet only; owner, 2026-12-11). ONE full-screen picker in
 * place of a waiting row and a small list: a big search box and the treatment list (the same rows
 * as the sheet's treatment cell). Picking a treatment adds it on the marked teeth and closes. A
 * treatment that needs teeth, with none marked, asks "Which teeth?" on the same screen first.
 *
 * Above everything on the page: the builder's tap-outside layer is z-40 and an open cell list z-60.
 */

import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, Check, Search, X } from "lucide-react";
import { serviceNeedsTeeth, type BuilderCtx, type ServiceLike } from "./builderState";
import { treatmentOptions } from "./pickOptions";

const UPPER = [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28];
const LOWER = [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38];

export default function AddPicker({
  services,
  ctx,
  marked,
  currencyLabel,
  onAdd,
  onClose,
}: {
  services: readonly ServiceLike[];
  ctx: BuilderCtx;
  /** The teeth marked on the chart (may be none). */
  marked: readonly number[];
  currencyLabel: string;
  onAdd: (svc: ServiceLike, teeth: number[]) => void;
  onClose: () => void;
}) {
  const ar = ctx.lang === "ar";
  const [q, setQ] = useState("");
  /** The treatment waiting for its teeth ("Which teeth?" step). */
  const [svc, setSvc] = useState<ServiceLike | null>(null);
  const [teeth, setTeeth] = useState<number[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);

  // The latest close, for Escape (the screen is set up once, when it opens).
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    searchRef.current?.focus({ preventScroll: true });
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    // The page under the screen does not scroll while it is open.
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, []);

  const options = treatmentOptions(services, ctx, "", currencyLabel);
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = options.filter((o) => {
    if (!words.length) return true;
    const hay = `${o.label} ${o.sub || ""} ${o.find || ""}`.toLowerCase();
    const compact = hay.replace(/\s+/g, "");
    return words.every((w) => hay.includes(w) || compact.includes(w));
  });
  const markedText = marked.map(ctx.toothLabel).join(" ");
  const Back = ar ? ArrowRight : ArrowLeft;

  const pick = (key: string) => {
    const s = services.find((x) => String(x.id) === key);
    if (!s) return;
    if (serviceNeedsTeeth(s) && marked.length === 0) {
      setSvc(s);
      setTeeth([]);
      return;
    }
    onAdd(s, marked.slice());
  };

  const toggle = (t: number) => setTeeth((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ar ? "ضيف علاج" : "Add a treatment"}
      dir={ar ? "rtl" : "ltr"}
      className="fixed inset-0 z-[210] flex flex-col bg-surface pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)]"
    >
      <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-2.5">
        {svc ? (
          <button
            type="button"
            aria-label={ar ? "رجوع للعلاجات" : "Back to the treatments"}
            onClick={() => setSvc(null)}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-body hover:bg-surface-subtle"
          >
            <Back size={20} aria-hidden />
          </button>
        ) : null}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[17px] font-black text-ink">
            {svc ? (ar ? "أنهي أسنان؟" : "Which teeth?") : ar ? "ضيف علاج" : "Add a treatment"}
          </span>
          <span className="block truncate text-[12.5px] font-medium text-ink-muted">
            {svc
              ? (ar && svc.nameAr) || svc.name
              : markedText
                ? ar ? `على ${markedText}` : `On ${markedText}`
                : ar ? "مفيش أسنان متعلّمة" : "No teeth marked"}
          </span>
        </span>
        <button
          type="button"
          aria-label={ar ? "اقفل" : "Close"}
          onClick={onClose}
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-ink-body hover:bg-surface-subtle"
        >
          <X size={20} aria-hidden />
        </button>
      </div>

      {!svc ? (
        <>
          <div className="shrink-0 px-3 pt-3 pb-2">
            <label className="flex h-12 items-center gap-2 rounded-xl border border-line-strong bg-surface px-3 focus-within:border-ink-slab">
              <Search size={18} className="shrink-0 text-ink-muted" aria-hidden />
              <input
                ref={searchRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={ar ? "دوّر على علاج" : "Search treatments"}
                aria-label={ar ? "دوّر على علاج" : "Search treatments"}
                className="min-w-0 flex-1 bg-transparent text-[16px] font-semibold text-ink outline-none placeholder:text-ink-faint"
              />
            </label>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-3">
            {shown.length === 0 && (
              <p className="px-4 py-6 text-center text-[14px] font-medium text-ink-muted">{ar ? "مفيش علاج بالاسم ده" : "No treatment by that name"}</p>
            )}
            {shown.map((o) => (
              <button
                key={o.key}
                type="button"
                onClick={() => pick(o.key)}
                className="flex min-h-[56px] w-full flex-col justify-center border-b border-line px-4 py-2.5 text-start transition-colors hover:bg-surface-subtle active:bg-surface-muted"
              >
                <span className="block text-[15px] font-bold text-ink">{o.label}</span>
                {o.sub && <span className="block text-[12.5px] font-medium text-ink-muted">{o.sub}</span>}
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-3">
            {[UPPER, LOWER].map((row, r) => (
              <div key={r} className="mb-4">
                <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-muted">{r === 0 ? (ar ? "الفك العلوي" : "Upper") : ar ? "الفك السفلي" : "Lower"}</p>
                {/* Chart order, left to right as the dentist faces the patient, in Arabic too. */}
                <div dir="ltr" className="grid grid-cols-8 gap-1.5">
                  {row.map((t) => {
                    const on = teeth.includes(t);
                    return (
                      <button
                        key={t}
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggle(t)}
                        className={`h-11 rounded-lg border text-[13px] font-bold tabular-nums transition-colors ${
                          on ? "border-ink-slab bg-ink-slab text-white" : "border-line bg-surface text-ink hover:border-line-strong"
                        }`}
                      >
                        {ctx.toothLabel(t)}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
          <div className="shrink-0 border-t border-line px-3 py-2.5">
            <button
              type="button"
              disabled={teeth.length === 0}
              onClick={() => onAdd(svc, teeth)}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-ink-slab text-[15px] font-bold text-white disabled:opacity-40"
            >
              <Check size={17} aria-hidden />
              {teeth.length
                ? ar ? `تمام · ${teeth.length === 1 ? "سنة" : `${teeth.length} أسنان`}` : `Done · ${teeth.length === 1 ? "1 tooth" : `${teeth.length} teeth`}`
                : ar ? "اختار سنة على الأقل" : "Pick at least one tooth"}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
