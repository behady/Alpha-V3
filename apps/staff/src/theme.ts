/**
 * The look, as numbers. Every value is copied from the approved prototype
 * (design/prototype/*.dc.html) and matches the website's tokens in src/app/globals.css.
 * Yellow is a FILL (the one main button, the logo mark), never a text colour.
 */
export const colors = {
  page: "#F5F6F8",
  card: "#FFFFFF",
  ink: "#0F172A",
  slab: "#111318",
  body: "#475569",
  muted: "#64748B",
  faint: "#94A3B8",
  line: "#E2E8F0",
  lineStrong: "#CBD5E1",
  chip: "#F1F5F9",
  accent: "#FACC15",
  onAccent: "#1A1206",
  accentInk: "#7A5C00",
  accentTint: "#FEF9E6",
  accentChip: "#FEF3C7",
  danger: "#C51F1F",
  dangerText: "#B91C1C",
  dangerLine: "#FCA5A5",
  dangerTint: "#FEF2F2",
  success: "#166534",
  info: "#1D4FD8",
  infoTint: "#EFF6FF",
} as const;

/** Loaded in src/app/_layout.tsx. The prototype uses 400 and 600 for text, 600 and 700 for headings. */
export const fonts = {
  heading: "Montserrat_700Bold",
  headingSemi: "Montserrat_600SemiBold",
  body: "IBMPlexSans_400Regular",
  bodySemi: "IBMPlexSans_600SemiBold",
  bodyBold: "IBMPlexSans_700Bold",
  // Arabic is Cairo, the website's own Arabic face (owner, 2026-12-16: the first one looked ugly).
  ar: "Cairo_400Regular",
  arSemi: "Cairo_600SemiBold",
  arBold: "Cairo_700Bold",
  /** The notebook's handwriting (prototype: Caveat). It has no Arabic letters: Arabic falls back to Cairo. */
  hand: "Caveat_500Medium",
  handBold: "Caveat_700Bold",
} as const;

export const space = [0, 4, 8, 12, 16, 20, 24, 32] as const;
export const radius = { field: 16, button: 16, card: 20, hero: 24, chip: 999 } as const;

/** The prototype's own shadows, value for value (React Native draws CSS box-shadow on the phone and the web alike). */
export const shadow = {
  /** the Today / Tomorrow switch */
  soft: { boxShadow: "0px 2px 12px rgba(17,19,24,0.06)" },
  /** a row in the day list */
  card: { boxShadow: "0px 8px 24px rgba(17,19,24,0.06)" },
  /** the big patient card */
  hero: { boxShadow: "0px 12px 32px rgba(17,19,24,0.10)" },
  /** the "Day finished" card */
  quiet: { boxShadow: "0px 12px 32px rgba(17,19,24,0.08)" },
  /** the settings card on Me */
  hairline: { boxShadow: "0px 1px 2px rgba(15,23,42,0.04)" },
} as const;
