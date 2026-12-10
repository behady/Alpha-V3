"use client";

/**
 * The link-ask's own small dialog (part 8, after review). It does not use the app's one shared
 * confirm slot (confirmBridge / useUI().confirm): a question asked right after a save would
 * otherwise replace — or be replaced by — another prompt in that slot (the lab-order offer, a
 * sent-sheet warning) and one of the two answers would be lost.
 *
 * Each question gets its own element on the page, and questions wait their turn: a booking with two
 * planned treatments asks about one, then the other.
 */

import { createRoot } from "react-dom/client";

export type LinkAskText = { question: string; yes: string; no: string; title: string; rtl: boolean };

let queue: Promise<unknown> = Promise.resolve();

/** Resolves true on "yes", false on "no", Escape or a tap outside. Never throws. */
export function askInOwnDialog(text: LinkAskText): Promise<boolean> {
  const turn = queue.then(() => showOne(text)).catch(() => false);
  queue = turn;
  return turn;
}

function showOne(text: LinkAskText): Promise<boolean> {
  if (typeof document === "undefined") return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const host = document.createElement("div");
    host.setAttribute("data-plan-link-ask", "");
    document.body.appendChild(host);
    const root = createRoot(host);
    let settled = false;
    const done = (answer: boolean) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("keydown", onKey);
      root.unmount();
      host.remove();
      resolve(answer);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") done(false);
    };
    window.addEventListener("keydown", onKey);
    root.render(
      <div
        className="fixed inset-0 z-[240] flex items-end justify-center bg-ink-slab/30 p-4 sm:items-center"
        role="dialog"
        aria-modal="true"
        aria-label={text.title}
        dir={text.rtl ? "rtl" : "ltr"}
        onClick={(e) => {
          if (e.target === e.currentTarget) done(false);
        }}
      >
        <div className="w-full max-w-[400px] rounded-2xl border border-line bg-surface p-5 shadow-2xl">
          <p className="text-[11.5px] font-bold uppercase tracking-wider text-ink-muted">{text.title}</p>
          <p className="mt-1.5 text-[15px] font-bold leading-snug text-ink">{text.question}</p>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              autoFocus
              onClick={() => done(true)}
              className="h-10 flex-1 rounded-xl bg-accent text-[13.5px] font-bold text-ink-on-accent hover:bg-accent-strong"
            >
              {text.yes}
            </button>
            <button
              type="button"
              onClick={() => done(false)}
              className="h-10 flex-1 rounded-xl border border-line bg-surface text-[13.5px] font-bold text-ink hover:bg-surface-subtle"
            >
              {text.no}
            </button>
          </div>
        </div>
      </div>,
    );
  });
}
