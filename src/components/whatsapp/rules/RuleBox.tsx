"use client";

import { useState } from "react";
import { Plus, X } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";

/**
 * One box of lines on the Bot rules page (always do / never say / send to the team when). Each
 * line is its own row with a remove button; a new line is typed in the field at the bottom. The
 * count against the box's limit is always in view, so a full box is never a surprise.
 */
export default function RuleBox({
  title,
  hint,
  lines,
  limit,
  readOnly,
  onChange,
}: {
  title: string;
  hint: string;
  lines: string[];
  limit: { n: number; chars: number };
  readOnly?: boolean;
  onChange: (next: string[]) => void;
}) {
  const { language } = useLanguage();
  const isAr = language === "ar";
  const [draft, setDraft] = useState("");
  const full = lines.length >= limit.n;

  const add = () => {
    const line = draft.replace(/\s+/g, " ").trim().slice(0, limit.chars);
    if (!line || full || lines.includes(line)) return;
    onChange([...lines, line]);
    setDraft("");
  };

  return (
    <section className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <div className="mb-1 flex items-center gap-2">
        <h3 className="text-sm font-black text-ink">{title}</h3>
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-black ${full ? "bg-amber-100 text-amber-800" : "bg-surface-muted text-ink-body"}`}>
          {lines.length}/{limit.n}
        </span>
      </div>
      <p className="mb-3 text-xs font-bold leading-relaxed text-ink-muted">{hint}</p>
      {lines.length > 0 && (
        <ul className="mb-3 space-y-1.5">
          {lines.map((line, i) => (
            <li key={`${i}-${line}`} className="flex items-start gap-2 rounded-xl bg-surface-subtle px-3 py-2 text-sm text-ink" dir="auto">
              <span className="flex-1 leading-relaxed">{line}</span>
              {!readOnly && (
                <button
                  type="button"
                  aria-label={isAr ? "امسح السطر" : "Remove line"}
                  onClick={() => onChange(lines.filter((_, j) => j !== i))}
                  className="shrink-0 rounded-lg p-1 text-ink-muted hover:bg-surface-muted hover:text-ink"
                >
                  <X size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!readOnly && (
        <div className="flex gap-2">
          <input
            value={draft}
            maxLength={limit.chars}
            disabled={full}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
            dir="auto"
            placeholder={full ? (isAr ? "الصندوق مليان — امسح سطر الأول" : "Box is full — remove a line first") : isAr ? "اكتب سطر جديد..." : "Type a new line..."}
            className="min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-faint disabled:bg-surface-subtle"
          />
          <button
            type="button"
            onClick={add}
            disabled={full || !draft.trim()}
            className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-ink-slab px-3 py-2 text-xs font-black text-white disabled:opacity-40"
          >
            <Plus size={14} />
            {isAr ? "زوّد" : "Add"}
          </button>
        </div>
      )}
    </section>
  );
}
