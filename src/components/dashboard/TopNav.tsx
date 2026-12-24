"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ChevronDown,
  Languages,
  LayoutDashboard,
  LifeBuoy,
  Lock,
  LogOut,
  Rocket,
  Settings,
  ShieldCheck,
  Wand2,
} from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useAuth } from "@/context/AuthContext";
import { useClinic } from "@/context/ClinicContext";
import HomeViewTabs from "@/components/dashboard/HomeViewTabs";
import { getClinicLogo } from "@/lib/clinicLogo";
import ClinicSwitcher from "@/components/dashboard/ClinicSwitcher";
import NotificationBell from "@/components/NotificationBell";
import { DIRECT_KEYS, SECTION_GROUPS, type NavItem } from "@/components/dashboard/navGroups";
import { SETUP_ROUTE } from "@/lib/setupWizard";

/**
 * The black bar across the top of the app, replacing the left rail.
 *
 * Thirteen destinations do not fit across a bar as labelled links, so the three groups that were
 * headings in the old rail became dropdown menus here. Dashboard stays a direct link because it
 * is the one thing people click without reading.
 */
export default function TopNav({
  items,
  showSettings,
  isSuperAdmin,
  onLogout,
  onReturnToSuperAdmin,
}: {
  items: NavItem[];
  showSettings: boolean;
  isSuperAdmin: boolean;
  onLogout: () => void;
  onReturnToSuperAdmin: () => void;
}) {
  const pathname = usePathname();
  const { t, language, toggleLanguage } = useLanguage();
  const { user } = useAuth();
  const { clinicId, role, isAdmin, isReadOnly } = useClinic();
  // The stored role is an English id; the band under the name reads it in the screen's language.
  const roleText = role
    ? language === "ar"
      ? ({ Admin: "مدير", Owner: "المالك", Dentist: "طبيب", Receptionist: "استقبال", Assistant: "مساعد" } as Record<string, string>)[role] ?? role
      : role
    : "";

  const [logoUrl, setLogoUrl] = useState("");
  /** Which dropdown is open: a group title, "account", or null. One at a time. */
  const [open, setOpen] = useState<string | null>(null);
  const navRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const url = clinicId ? (await getClinicLogo()).url : "";
      if (!cancelled) setLogoUrl(url);
    })();
    return () => {
      cancelled = true;
    };
  }, [clinicId]);

  // Close on navigation, on click-away and on Escape. All three matter: without the first, the
  // menu you just used stays hanging over the page you asked for.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOpen(null);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (navRef.current && !navRef.current.contains(e.target as Node)) setOpen(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(null);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const isRouteActive = (href: string) =>
    pathname === href || (href !== "/" && pathname.startsWith(href));

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const labelFor = (key: string) => t(key as any) || key.charAt(0).toUpperCase() + key.slice(1);

  const dashboard = items.find((i) => i.key === "dashboard");
  const directItems = DIRECT_KEYS.map((key) => items.find((i) => i.key === key)).filter((i): i is NavItem => Boolean(i));
  const settingsLabel = labelFor("settings");
  const onSettings = isRouteActive("/settings");

  /**
   * The clinic setup, one press from anywhere: details, hours, prices, online booking, team,
   * insurance and WhatsApp. Admins only, as the wizard itself is — it sends anyone else home.
   * It carries the page it was pressed on, so finishing returns there rather than to Settings.
   */
  const showQuickSetup = isAdmin && !isReadOnly;
  const onSetup = pathname === SETUP_ROUTE;
  const quickSetupHref = onSetup ? SETUP_ROUTE : `${SETUP_ROUTE}?back=${encodeURIComponent(pathname)}`;
  const quickSetupLabel = language === "ar" ? "إعداد سريع للعيادة" : "Quick clinic setup";

  const groups = SECTION_GROUPS.map((section) => {
    // In the group's own order, so a menu reads the way it was laid out rather than in whatever
    // order the item table happens to list destinations.
    const groupItems = section.keys
      .map((key) => items.find((item) => item.key === key))
      .filter((item): item is NavItem => Boolean(item));
    return {
      title: language === "ar" ? section.titleAr : section.titleEn,
      id: section.titleEn,
      items: groupItems,
      active: groupItems.some((item) => isRouteActive(item.href)),
      // The count rides on the group button so an unread WhatsApp message is visible without
      // opening the menu it is hiding in.
      badge: groupItems.reduce((sum, item) => sum + (item.badge ?? 0), 0),
    };
  }).filter((g) => g.items.length > 0);

  // Between lg and xl (a small laptop, a tablet lying down) the bar holds everything it holds on a wide
  // screen in three quarters of the width. Left at full size, the last menu button slid under the
  // Settings gear and the bell and took their presses. So in that range everything is drawn tighter:
  // slimmer buttons here, a shorter clinic pill, and the account shown as its initials alone. From xl
  // to 2xl (most laptops) the English labels with a long clinic or account name still ran over, so the
  // buttons keep a little less padding there and the account name is cut short rather than pushing.
  const pill = "inline-flex h-9 items-center gap-1.5 rounded-full px-2.5 text-[14px] font-bold transition-colors whitespace-nowrap xl:px-3 xl:text-[15px] 2xl:px-4";
  const pillActive = "bg-[#FACC15] text-ink";
  const pillIdle = "text-white/65 hover:bg-white/10 hover:text-white";
  const initials = (user?.name || "?")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join("")
    .toUpperCase();

  const menuPanel =
    "absolute top-full mt-2 z-[200] min-w-[240px] rounded-2xl border border-line bg-surface p-2 shadow-[0_20px_50px_-12px_rgba(0,0,0,0.35)] animate-in fade-in slide-in-from-top-2 duration-150";

  const menuRow =
    "flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-[13.5px] font-bold transition-colors";

  return (
    <div ref={navRef} className="flex h-14 items-center gap-3 px-4 lg:h-16 xl:px-5 2xl:px-7">
      {/* --- BRAND + CLINIC --- */}
      <Link href="/" className="flex shrink-0 items-center gap-2.5">
        {logoUrl ? (
          /* A white tile, never a black one: a dark logo on a black bar disappears. */
          <span className="grid size-9 place-items-center overflow-hidden rounded-xl bg-white p-1">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={logoUrl} alt="" className="max-h-full max-w-full object-contain" />
          </span>
        ) : (
          <span className="grid size-9 place-items-center rounded-xl bg-[#FACC15] text-ink">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m12 3-1.912 5.813a2 2 0 0 1-1.275 1.275L3 12l5.813 1.912a2 2 0 0 1 1.275 1.275L12 21l1.912-5.813a2 2 0 0 1 1.275-1.275L21 12l-5.813-1.912a2 2 0 0 1-1.275-1.275L12 3Z" /></svg>
          </span>
        )}
        <span className="hidden text-[16px] font-black tracking-tight text-white xl:block">Alpha</span>
      </Link>

      <div className="hidden shrink-0 lg:block">
        <ClinicSwitcher variant="topbar" />
      </div>

      {/* --- NAV --- */}
      <nav className="hidden min-w-0 flex-1 items-center gap-1 lg:flex" data-tour="topnav">
        {dashboard && (
          <Link
            href="/"
            data-tour="nav-dashboard"
            className={`${pill} ${pathname === "/" ? pillActive : pillIdle}`}
          >
            <LayoutDashboard size={16} strokeWidth={2.4} />
            {labelFor("dashboard")}
          </Link>
        )}

        {/* Buttons of their own, with nothing under them — see DIRECT_KEYS. */}
        {directItems.map((item) => (
          <Link
            key={item.key}
            href={item.href}
            data-tour={`nav-${String(item.href).replace(/^\//, "")}`}
            className={`${pill} ${isRouteActive(item.href) ? pillActive : pillIdle}`}
          >
            <item.icon size={16} strokeWidth={2.4} />
            <span className={item.locked ? "opacity-60" : ""}>{labelFor(item.key)}</span>
            {item.locked && <Lock size={13} className="opacity-50" />}
          </Link>
        ))}

        {groups.map((group) => (
          <div key={group.id} className="relative">
            <button
              type="button"
              onClick={() => setOpen(open === group.id ? null : group.id)}
              data-tour={`nav-group-${group.id.toLowerCase().replace(/[^a-z]+/g, "-")}`}
              /* Lets a guided lesson ring this button when the destination it wants is inside the
                 closed menu — see findVisibleAnchor in TutorialOverlay. */
              data-tour-opens={group.items
                .map((item) => `nav-${String(item.href).replace(/^\//, "")}`)
                .join(" ")}
              className={`${pill} ${group.active ? pillActive : pillIdle}`}
            >
              {group.title}
              {group.badge > 0 && (
                <span className="grid h-[18px] min-w-[18px] place-items-center rounded-full bg-[#c0392b] px-1 text-[10px] font-black text-white">
                  {group.badge > 99 ? "99+" : group.badge}
                </span>
              )}
              <ChevronDown
                size={14}
                className={`transition-transform ${open === group.id ? "rotate-180" : ""}`}
              />
            </button>

            {open === group.id && (
              <div className={`${menuPanel} start-0`}>
                {group.items.map((item) => {
                  const active = isRouteActive(item.href);
                  return (
                    <Link
                      key={item.key}
                      href={item.href}
                      data-tour={`nav-${String(item.href).replace(/^\//, "")}`}
                      className={`${menuRow} ${active ? "bg-[#FACC15] text-ink" : "text-ink-body hover:bg-surface-subtle hover:text-ink"}`}
                    >
                      <item.icon size={18} strokeWidth={active ? 2.5 : 2} className="shrink-0" />
                      <span className={`truncate ${item.locked ? "opacity-60" : ""}`}>{labelFor(item.key)}</span>
                      {item.locked && <Lock size={14} className="ms-auto shrink-0 opacity-50" />}
                      {(item.badge ?? 0) > 0 && (
                        <span className="ms-auto grid h-[20px] min-w-[20px] place-items-center rounded-full bg-[#c0392b] px-1 text-[11px] font-black text-white">
                          {(item.badge ?? 0) > 99 ? "99+" : item.badge}
                        </span>
                      )}
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        ))}
      </nav>

      {/* --- HOME VIEW TABS, on a phone --- */}
      {/* Below lg the home screens have no title strip (PageHeader hideOnPhone), so the
          owner / calendar / dentist tabs live here, in the middle of the nav row. From lg up each
          home screen draws them in its own strip, as before. */}
      {pathname === "/" && (
        <div className="flex min-w-0 flex-1 justify-center lg:hidden">
          <HomeViewTabs />
        </div>
      )}

      {/* --- SETTINGS / BELL / ACCOUNT --- */}
      <div className="ms-auto flex shrink-0 items-center gap-2">
        {/* From lg up only (owner's request, 2026-11-28): on a phone Quick setup is the first row
            of the account menu beside this, and the band has no room for a button most people
            press once. */}
        {showQuickSetup && (
          <Link
            href={quickSetupHref}
            data-tour="nav-quick-setup"
            title={quickSetupLabel}
            aria-label={quickSetupLabel}
            aria-current={onSetup ? "page" : undefined}
            // Lit and unlit are two whole sets of classes, never one laid over the other: two
            // colours on one element are settled by stylesheet order, not by which is written
            // last. The Settings gear beside this never lit up for that reason.
            className={`hidden size-9 place-items-center rounded-full border transition-colors lg:grid ${
              onSetup
                ? "border-[#FACC15]/40 bg-[#FACC15] text-ink"
                : "border-white/15 bg-white/5 text-[#FACC15] hover:bg-white/15"
            }`}
          >
            <Wand2 size={17} />
          </Link>
        )}

        {showSettings && (
          <Link
            href="/settings"
            data-tour="nav-settings"
            title={settingsLabel}
            aria-label={settingsLabel}
            aria-current={onSettings ? "page" : undefined}
            className={`hidden size-9 place-items-center rounded-full border transition-colors lg:grid ${
              onSettings
                ? "border-[#FACC15]/40 bg-[#FACC15] text-ink"
                : "border-white/15 bg-white/5 text-white/70 hover:bg-white/15 hover:text-white"
            }`}
          >
            <Settings size={17} />
          </Link>
        )}

        {/* The wrapper carries the tour anchor: the bell is its own component with its own DOM. */}
        <div data-tour="notification-bell" className="grid place-items-center">
          <NotificationBell variant="dark" />
        </div>

        <div className="relative">
          <button
            type="button"
            data-tour="account-menu"
            /* Lets a guided lesson ring this button to reach Getting started and Help. */
            data-tour-opens="menu-welcome menu-help"
            onClick={() => setOpen(open === "account" ? null : "account")}
            className="flex items-center gap-2.5 rounded-full py-1 ps-1 pe-2 transition-colors hover:bg-white/10"
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#FACC15] text-[13px] font-black text-ink">
              {initials}
            </span>
            <span className="hidden min-w-0 max-w-[130px] text-start md:block lg:hidden xl:block 2xl:max-w-[180px]">
              <span className="block truncate text-[13px] font-bold leading-tight text-white">
                {user?.name || "—"}
              </span>
              <span className="block truncate text-[11px] font-medium leading-tight text-white/50">
                {roleText || (language === "ar" ? "مستخدم" : "Member")}
              </span>
            </span>
            <ChevronDown size={14} className={`hidden text-white/50 transition-transform md:block lg:hidden xl:block ${open === "account" ? "rotate-180" : ""}`} />
          </button>

          {open === "account" && (
            <div className={`${menuPanel} end-0`}>
              <div className="border-b border-line px-3 pb-2.5 pt-1.5 md:hidden lg:block xl:hidden">
                <p className="truncate text-[13px] font-black text-ink">{user?.name || "—"}</p>
                <p className="truncate text-[11px] font-medium text-ink-muted">{roleText}</p>
              </div>

              {showQuickSetup && (
                <Link href={quickSetupHref} className={`${menuRow} text-ink-body hover:bg-surface-subtle hover:text-ink`}>
                  <Wand2 size={18} className="shrink-0" />
                  {quickSetupLabel}
                </Link>
              )}
              <Link href="/welcome" data-tour="menu-welcome" className={`${menuRow} text-ink-body hover:bg-surface-subtle hover:text-ink`}>
                <Rocket size={18} className="shrink-0" />
                {language === "ar" ? "البداية" : "Getting started"}
              </Link>
              <Link href="/help" data-tour="menu-help" className={`${menuRow} text-ink-body hover:bg-surface-subtle hover:text-ink`}>
                <LifeBuoy size={18} className="shrink-0" />
                {language === "ar" ? "مركز المساعدة" : "Help Center"}
              </Link>
              <button
                type="button"
                onClick={() => {
                  toggleLanguage();
                  setOpen(null);
                }}
                className={`${menuRow} text-ink-body hover:bg-surface-subtle hover:text-ink`}
              >
                <Languages size={18} className="shrink-0" />
                {language === "ar" ? "English" : "العربية"}
              </button>

              {isSuperAdmin && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(null);
                    onReturnToSuperAdmin();
                  }}
                  className={`${menuRow} text-[#008f72] hover:bg-emerald-50`}
                >
                  <ShieldCheck size={18} className="shrink-0" />
                  Return to Hub
                </button>
              )}

              <div className="mt-1 border-t border-line pt-1">
                <button
                  type="button"
                  onClick={() => {
                    setOpen(null);
                    onLogout();
                  }}
                  className={`${menuRow} text-[#c0392b] hover:bg-rose-50`}
                >
                  <LogOut size={18} className="shrink-0" />
                  {language === "ar" ? "تسجيل الخروج" : "Logout"}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
