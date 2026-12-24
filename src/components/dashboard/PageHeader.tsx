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
 * From lg up the strip is ONE height on every page (PageHeaderStrip in the dashboard layout), so
 * moving between pages never shifts what is under it: the title, then one small line holding the
 * eyebrow and the subtitle. Whatever a page puts beside it is 36px tall — use the classes at the
 * bottom of this file rather than a size of your own.
 */
export default function PageHeader({
  title,
  phoneTitle,
  subtitle,
  phoneSubtitle = false,
  eyebrow,
  backHref,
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
  /** Where this page sits — a breadcrumb, a date. Opens the small line under the title. */
  eyebrow?: React.ReactNode;
  /** Renders a back arrow before the title. For detail pages under a list. */
  backHref?: string;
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
    register(hideOnPhone);
    return () => unregister(hideOnPhone);
  }, [register, unregister, hideOnPhone]);

  if (!ctx?.slot) return null;

  const Back = isRTL ? ArrowRight : ArrowLeft;
  const hasTitleBlock = !!(title || eyebrow || backHref);
  /* A one-word title keeps its full width on a phone and the branch picker's name gives way;
     only a longer one (a patient's name) is cut short to make room. */
  const phoneText = phoneTitle ?? title;
  const shortTitle = typeof phoneText === "string" && phoneText.length <= 12;

  return createPortal(
    <div
      className="flex min-h-9 w-full items-center justify-between gap-2 lg:h-11 lg:gap-4"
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
          <h1 className="truncate text-[19px] font-semibold tracking-tight text-white lg:text-[21px] lg:leading-[26px]">
            {phoneTitle ? (
              <>
                <span className="lg:hidden">{phoneTitle}</span>
                <span className="hidden lg:inline">{title}</span>
              </>
            ) : (
              title
            )}
          </h1>
          {(eyebrow || subtitle) && (
            <p
              title={typeof subtitle === "string" ? subtitle : undefined}
              className={`${phoneSubtitle && subtitle ? "shrink-0 whitespace-nowrap text-[12px]" : "hidden"} font-medium text-white/55 lg:block lg:truncate lg:text-[12.5px] lg:leading-[18px]`}
            >
              {eyebrow && <span className="hidden font-semibold text-white/75 lg:inline">{eyebrow}</span>}
              {/* A drawn dot, not "·": beside Arabic digits that character reads as a zero. */}
              {eyebrow && subtitle && <span aria-hidden className="mx-2 hidden size-1 rounded-full bg-white/35 align-middle lg:inline-block" />}
              {subtitle}
            </p>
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
 * Everything beside the title: one size (36px tall, 13px bold), one look. The band is black, so a
 * page's usual white-card styles are wrong there. Primary is for the one thing the page is for;
 * everything else is a ghost, and a choice between a few things is a segment with the chosen one
 * in yellow. BranchSelector's `compact` form matches these.
 */
export const headerButtonPrimary =
  "inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full bg-[#FACC15] px-3.5 text-sm font-bold text-ink shadow-sm transition-all md:text-[13px] lg:px-4 hover:brightness-105 active:scale-[0.98] disabled:opacity-50";

export const headerButtonGhost =
  "inline-flex h-9 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border border-white/15 bg-white/5 px-3 text-sm font-bold text-white/85 transition-colors md:text-[13px] lg:px-4 hover:bg-white/15 hover:text-white disabled:opacity-50";

/** A select or a date box. */
export const headerField =
  "h-9 min-w-0 cursor-pointer rounded-full border border-white/15 bg-white/5 px-3 text-[13px] font-bold text-white/85 outline-none [color-scheme:dark] focus:border-white/40";

/** The pill a row of tabs sits in, and each tab inside it. */
export const headerSegment =
  "inline-flex max-w-full items-center gap-1 rounded-full border border-white/15 bg-white/5 p-1 lg:h-9 lg:p-[3px]";

export const headerSegmentTab = (active: boolean) =>
  `inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[13px] font-bold transition-colors lg:h-7 ${
    active ? "bg-[#FACC15] text-ink" : "text-white/65 hover:bg-white/10 hover:text-white"
  }`;
