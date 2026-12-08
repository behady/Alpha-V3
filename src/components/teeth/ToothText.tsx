import type { ToothNumbering } from "@/lib/toothNumbering";

/**
 * Tooth text already labelled for the clinic ("16, 17" or "UR6, UR7").
 *
 * Palmer is wrapped in an LTR-isolated <bdi> so "UR6, UR7" keeps its order inside Arabic text.
 * International is rendered bare, exactly as the screens rendered it before the setting existed.
 */
export default function ToothText({ text, system }: { text: string; system: ToothNumbering }) {
  if (system === "palmer") return <bdi dir="ltr">{text}</bdi>;
  return <>{text}</>;
}
