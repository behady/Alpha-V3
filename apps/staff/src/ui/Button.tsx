/**
 * The prototype's four buttons:
 *  main    — the one yellow button of a screen (yellow is a fill, never a text colour)
 *  dark    — a strong second action ("Open alphadental.app")
 *  outline — white with a hairline border
 *  link    — words only ("Forgot password?")
 */
import type { ReactNode } from "react";

import { colors, radius } from "~/theme";

import { Press } from "./Press";
import { Txt } from "./Txt";

type Variant = "main" | "dark" | "outline" | "link";

const LOOK: Record<Variant, { height: number; bg: string; ink: string; border?: string; size: number; weight: "600" | "700" }> = {
  main: { height: 56, bg: colors.accent, ink: colors.onAccent, size: 16, weight: "700" },
  dark: { height: 56, bg: colors.slab, ink: "#FFFFFF", size: 16, weight: "600" },
  outline: { height: 56, bg: colors.card, ink: colors.ink, border: colors.line, size: 16, weight: "600" },
  link: { height: 44, bg: "transparent", ink: colors.body, size: 15, weight: "600" },
};

export function Button({ label, onPress, variant = "outline", disabled, left }: { label: string; onPress: () => void; variant?: Variant; disabled?: boolean; left?: ReactNode }) {
  const look = LOOK[variant];
  return (
    <Press
      onPress={onPress}
      disabled={disabled}
      accessibilityState={{ disabled: !!disabled }}
      style={{
        height: look.height,
        borderRadius: radius.button,
        backgroundColor: look.bg,
        borderWidth: look.border ? 1 : 0,
        borderColor: look.border,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
        opacity: disabled ? 0.45 : 1,
      }}>
      {left}
      <Txt size={look.size} weight={look.weight} color={look.ink}>
        {label}
      </Txt>
    </Press>
  );
}
