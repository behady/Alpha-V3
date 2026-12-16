"use client";

/**
 * The buttons under Sara's one question («الطربوش إيه؟» [زيركون] [اي ماكس]). Tapping one sends its
 * words as the person's own message, the same as typing them (owner 2026-12-16).
 */

import type { QuestionChoice } from "@/lib/sara/treatmentDraft";

export default function ChoiceButtons({
  choices,
  disabled,
  onChoose,
}: {
  choices: readonly QuestionChoice[] | undefined;
  disabled: boolean;
  onChoose: (say: string) => void;
}) {
  if (!choices || choices.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {choices.map((c) => (
        <button
          key={c.say}
          type="button"
          onClick={() => onChoose(c.say)}
          disabled={disabled}
          className="px-3 py-1.5 rounded-full border border-teal-300 bg-teal-50 text-teal-800 text-[12px] font-black hover:bg-teal-100 disabled:opacity-40 transition-all active:scale-[0.97]"
        >
          <bdi>{c.label}</bdi>
        </button>
      ))}
    </div>
  );
}
