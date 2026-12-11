import type { HistorySignal } from "@/lib/historySignal";

/**
 * Tells the clinic's history about a print or an export, loading the sender only when it is
 * used: the print and export helpers are also imported by tests that run outside the browser,
 * where Firebase must never start. Never throws.
 */
export function signalLater(signal: HistorySignal): void {
  try {
    void import("@/lib/historySignal").then((m) => m.sendHistorySignal(signal)).catch(() => {});
  } catch {
    /* a lost signal is never worth breaking the print */
  }
}
