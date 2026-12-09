/**
 * A visit-note line someone has typed but not saved yet.
 *
 * The booking pop-up and the side panel have their own Save and close buttons. A line typed into
 * the "Add a line" box was lost without a word when the person pressed those instead of the box's
 * own Save. Now Save sends the typed line too (`flushNoteDraft`), and closing asks first
 * (`settleDraftBeforeLeaving`).
 */

import { cleanLineText } from "@/lib/noteLines";

export type DraftOutcome = "none" | "saved" | "failed";

/** Send a typed line, if there is one. Never throws. */
export async function flushNoteDraft(draft: string, send: (text: string) => Promise<unknown>): Promise<DraftOutcome> {
  if (!draft.trim()) return "none";
  const text = cleanLineText(draft);
  if (!text) return "failed";
  try {
    await send(text);
    return "saved";
  } catch {
    return "failed";
  }
}

/**
 * May the screen close? With nothing typed: yes, without asking. Otherwise ask "Save this note
 * line?": yes saves it (and a failed save keeps the screen open, so the words are still there);
 * no leaves without it.
 */
export async function settleDraftBeforeLeaving(
  hasDraft: boolean,
  ask: () => Promise<boolean>,
  flush: () => Promise<DraftOutcome>
): Promise<boolean> {
  if (!hasDraft) return true;
  if (!(await ask())) return true;
  return (await flush()) !== "failed";
}
