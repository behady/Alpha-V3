"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { usePageHeaderSlot } from "@/context/PageHeaderContext";
import { useLanguage } from "@/context/LanguageContext";

/**
 * The page's own title row, rendered up inside the layout's black band.
 *
 * Put one of these at the top of a page and delete whatever heading the page used to draw for
 * itself — two headings stacked is the thing this component exists to prevent. Anything passed as
 * children lands on the right (the left, in Arabic) as the page's actions.
 *
 *   <PageHeader title={t("patients")} subtitle={`${count} records`}>
 *     <button onClick={() => setOpen(true)}>New patient</button>
 *   </PageHeader>
 *
 * On a phone (below lg) the whole strip is ONE line, title then controls (owner, 2026-12-22: "the
 * header is too thick"). So the eyebrow and an explaining subtitle are not drawn there, and a page
 * brings at most a period button (PeriodPicker), the branch picker and one action; anything more
 * belongs in the page's body. `phoneTitle` is a shorter title for that line, `phoneSubtitle` keeps
 * a subtitle that is a fact rather than an explanation (a patient's age).
 *
 * `compact` collapses the strip to a single slim line. Use it on pages locked to the viewport
 * height — the calendar and the reception desk — where every pixel the header takes is a row of
 * appointments the receptionist cannot see.
 */
export default function PageHeader({
  title,
  phoneTitle,
  subtitle,
  phoneSubtitle = false,
  eyebrow,
  backHref,
  compact = false,
  hideOnPhone = false,
  children,
}: {
  /** Optional: a page may put only actions in the band (the phone home does). With no title,
      eyebrow or back link the title block is not drawn at all, so it leaves no gap. */
  title?: React.ReactNode;
  /** A shorter title for the phone's single line. Defaults to `title`. */
  phoneTitle?: React.ReactNode;
  subtitle?: React.ReactNode;
  /** Keep the subtitle on a phone, small, beside the title. */
  phoneSubtitle?: boolean;
  /** Small line above the title — a breadcrumb, a date, a clinic name. */
  eyebrow?: React.ReactNode;
  /** Renders a back arrow before the title. For detail pages under a list. */
  backHref?: string;
  compact?: boolean;
  /**
   * Below lg, draw no title strip at all: the black band is then the nav row alone. The home
   * screens use it (owner's request, 2026-11-28) — on a phone the strip cost a fifth of the
   * screen, and the home-view tabs moved up into the nav row (see TopNav).
   */
  hideOnPhone?: boolean;
  children?: React.ReactNode;
}) {
  const ctx = usePageHeaderSlot();
  const { isRTL } = useLanguage();
  const register = ctx?.register;
  const unregister = ctx?.unregister;

  useEffect(() => {
    if (!register || !unregister) return;
    register(compact, hideOnPhone);
    return () => unregister(compact, hideOnPhone);
  }, [register, unregister, compact, hideOnPhone]);

  if (!ctx?.slot) return null;

  const Back = isRTL ? ArrowRight : ArrowLeft;
  const hasTitleBlock = !!(title || eyebrow || backHref);
  /* A one-word title keeps its full width on a phone and the branch picker's name gives way;
     only a longer one (a patient's name) is cut short to make room. */
  const phoneText = phoneTitle ?? title;
  const shortTitle = typeof phoneText === "string" && phoneText.length <= 12;

  return createPortal(
    <div
      className="flex min-h-9 w-full items-center justify-between gap-2 lg:min-h-0 lg:gap-4"
    >
      {hasTitleBlock && (
      <div className={`flex min-w-0 max-w-full items-center gap-2 lg:gap-3 ${shortTitle ? "max-lg:shrink-0" : ""}`}>
        {backHref && (
          <Link
            href={backHref}
            className="grid size-9 shrink-0 place-items-center rounded-full border border-white/15 bg-white/5 text-white/70 transition-colors hover:bg-white/15 hover:text-white"
          >
            <Back size={17} />
          </Link>
        )}
        <div className={`min-w-0 ${phoneSubtitle ? "max-lg:flex max-lg:items-baseline max-lg:gap-2" : ""}`}>
          {eyebrow && (
            <p className="hidden truncate lg:block text-[11px] font-bold uppercase tracking-[0.14em] text-white/45">{eyebrow}</p>
          )}
          <h1
            className={`truncate font-semibold tracking-tight text-white ${
              compact ? "text-[19px] lg:text-xl" : "text-[19px] lg:text-[1.7rem] lg:leading-tight"
            }`}
          >
            {phoneTitle ? (
              <>
                <span className="lg:hidden">{phoneTitle}</span>
                <span className="hidden lg:inline">{title}</span>
              </>
            ) : (
              title
            )}
          </h1>
          {subtitle && !compact && (
            <p className={`${phoneSubtitle ? "shrink-0 whitespace-nowrap text-[12px]" : "hidden"} font-medium text-white/55 lg:mt-0.5 lg:block lg:truncate lg:text-[13px]`}>{subtitle}</p>
          )}
        </div>
      </div>
      )}

      {/* Below lg the controls share the title's line. They give way four times as fast as the
          title does, and inside them only the branch picker shrinks (its name truncates), so the
          row is never wider than the phone: in Arabic an overflow goes off the left edge, where
          nothing can scroll to it. Not overflow-x-auto here: a branch picker's dropdown inside a
          scroll box would be clipped. */}
      {children && (
        <div className={`flex min-w-0 max-w-full shrink-[4] items-center justify-end gap-1.5 lg:shrink-0 lg:gap-2 ${hasTitleBlock ? "" : "ms-auto lg:ms-0"}`}>
          {children}
        </div>
      )}
    </div>,
    ctx.slot
  );
}

/**
 * The buttons inside a PageHeader sit on black, so the page's usual white-card button styles are
 * invisible there. These two give a consistent pair without every page inventing its own.
 */
export const headerButtonPrimary =
  "inline-flex items-center gap-2 rounded-full bg-[#FACC15] px-4 py-2 text-sm font-bold text-ink shadow-sm transition-all max-lg:h-9 max-lg:shrink-0 max-lg:whitespace-nowrap max-lg:px-3.5 max-lg:py-0 max-lg:text-[13px] hover:brightness-105 active:scale-[0.98] disabled:opacity-50";

export const headerButtonGhost =
  "inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-4 py-2 text-sm font-bold text-white/85 transition-colors max-lg:h-9 max-lg:shrink-0 max-lg:whitespace-nowrap max-lg:px-3 max-lg:py-0 max-lg:text-[13px] hover:bg-white/15 hover:text-white disabled:opacity-50";
