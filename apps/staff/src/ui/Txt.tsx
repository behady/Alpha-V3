/**
 * All text in the app. Sizes, weights and colours are passed as the prototype states them
 * (font-size 16, weight 600, Montserrat for `m`), so a screen reads like the prototype's own markup.
 */
import { Platform, Text, type TextProps, type TextStyle } from "react-native";

import { useSession } from "~/data/SessionProvider";
import { colors, fonts } from "~/theme";

type Weight = "400" | "600" | "700";

export type TxtProps = TextProps & {
  size?: number;
  weight?: Weight;
  /** Montserrat — headings, names, numbers and times. */
  m?: boolean;
  /** The notebook's handwriting. */
  hand?: boolean;
  color?: string;
  /** Line height as the prototype gives it: a multiple of the size (1.45), not pixels. */
  lh?: number;
  center?: boolean;
  opacity?: number;
};

const ARABIC = /[؀-ۿ]/;

/**
 * Which way a line of text leans. On a phone "left" means the side a line starts from, so inside an
 * Arabic (right-to-left) screen it is already the right, and "right" would land on the left. A
 * browser takes both words literally. `end` is the far side: a time, a total.
 */
export function alignFor(lang: "en" | "ar", side: "start" | "end" = "start"): "left" | "right" {
  const literal = Platform.OS === "web" && lang === "ar";
  return (side === "start") !== literal ? "left" : "right";
}

function textOf(children: unknown): string {
  if (typeof children === "string" || typeof children === "number") return String(children);
  if (Array.isArray(children)) return children.map(textOf).join("");
  return "";
}

/** Montserrat has no Arabic letters, so Arabic text always takes Cairo (the website's Arabic face) at the same weight. */
export function fontFor(weight: Weight, m: boolean, arabic: boolean): string {
  if (arabic) return weight === "700" ? fonts.arBold : weight === "600" ? fonts.arSemi : fonts.ar;
  if (m) return weight === "600" ? fonts.headingSemi : fonts.heading;
  return weight === "700" ? fonts.bodyBold : weight === "600" ? fonts.bodySemi : fonts.body;
}

export function Txt({ size = 16, weight = "400", m = false, hand = false, color = colors.ink, lh, center, opacity, style, children, ...rest }: TxtProps) {
  const { lang } = useSession();
  const arabic = ARABIC.test(textOf(children));
  const base: TextStyle = {
    fontFamily: hand && !arabic ? (weight === "700" ? fonts.handBold : fonts.hand) : fontFor(weight, m, arabic),
    fontSize: size,
    color,
    textAlign: center ? "center" : alignFor(lang),
    ...(lh ? { lineHeight: Math.round(size * lh) } : null),
    ...(opacity === undefined ? null : { opacity }),
    ...(Platform.OS === "android" ? { includeFontPadding: false } : null),
  };
  return (
    <Text {...rest} style={[base, style]}>
      {children}
    </Text>
  );
}
