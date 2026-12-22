/**
 * The desk app's pages — design/desk-prototype/Main.dc.html (PAGES): one scrolling bar at the
 * bottom, in this order. A page the person has no website permission for is not shown (spec
 * 2026-12-09 section 3), with the website's own permission names.
 */
import { holdsPermission } from "@/lib/permissions";

import type { Lang } from "../format";

export type DeskPageId = "index" | "calendar" | "chats" | "patients" | "money" | "calls" | "recalls" | "lab" | "stock" | "insurance" | "me";

export type DeskPage = {
  /** The route's file name under src/app-desk/(pages). */
  id: DeskPageId;
  en: string;
  ar: string;
  /** The prototype's icon path (24 × 24, stroke). */
  icon: string;
  /** The website permission the page needs; null = everyone at the desk. */
  permission: string | null;
};

export const DESK_PAGES: readonly DeskPage[] = [
  { id: "index", en: "To-do", ar: "المهام", icon: "M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2", permission: null },
  { id: "calendar", en: "Calendar", ar: "المواعيد", icon: "M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM8 3v4M16 3v4M3 10h18", permission: "access.appointments" },
  { id: "chats", en: "Chats", ar: "المحادثات", icon: "M4 5h16v11H9l-5 4z", permission: "access.patients" },
  { id: "patients", en: "Patients", ar: "المرضى", icon: "M11 4a7 7 0 1 0 0 14a7 7 0 1 0 0-14M20 20l-4-4", permission: "access.patients" },
  { id: "money", en: "Money", ar: "الحسابات", icon: "M3 7h18v10H3zM12 9.5a2.5 2.5 0 1 0 0 5a2.5 2.5 0 1 0 0-5M6 10v4M18 10v4", permission: "access.finance" },
  { id: "calls", en: "Calls", ar: "المكالمات", icon: "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2", permission: null },
  { id: "recalls", en: "Recalls", ar: "الاستدعاء", icon: "M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4M12 8v4l3 2", permission: "access.patients" },
  { id: "lab", en: "Lab", ar: "المعمل", icon: "M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3M7.5 14h9", permission: "access.lab" },
  { id: "stock", en: "Stock", ar: "المخزون", icon: "M4 8l8-4 8 4v8l-8 4-8-4zM4 8l8 4 8-4M12 12v8", permission: "access.inventory" },
  { id: "insurance", en: "Insurance", ar: "التأمين", icon: "M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4", permission: "access.finance" },
  { id: "me", en: "Me", ar: "أنا", icon: "M12 4a4 4 0 1 0 0 8a4 4 0 1 0 0-8M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6", permission: null },
];

/** The pages this person may open, in the bar's order. */
export function deskPages(role: string, permissions: string[] | undefined): DeskPage[] {
  return DESK_PAGES.filter((p) => holdsPermission(role, permissions ?? null, p.permission));
}

export function pageLabel(p: DeskPage, lang: Lang): string {
  return lang === "ar" ? p.ar : p.en;
}
