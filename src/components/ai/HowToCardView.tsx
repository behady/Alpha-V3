"use client";

import React, { useState } from "react";
import { BookOpen, MousePointerClick } from "lucide-react";
import type { HowToCard } from "@/lib/sara/howTo";

/**
 * A "how do I…" answer in the chat: the lesson film, the steps, the full article and, where one
 * exists, the walkthrough that rings the real buttons.
 *
 * The film plays here, inside the card. A phone gets the upright film and a computer the wide
 * one, the same choice the website makes; the picture shown before the tap is the article's own
 * thumbnail, which already carries its play button.
 */
export default function HowToCardView({
  card,
  isAr,
  onShowOnScreen,
}: {
  card: HowToCard;
  isAr: boolean;
  /** Starts the guided lesson. Absent where the chat cannot run one. */
  onShowOnScreen?: (tutorialId: string) => void;
}) {
  const [film, setFilm] = useState<null | "phone" | "pc">(null);
  const video = card.video;
  const play = () => setFilm(typeof window !== "undefined" && window.matchMedia("(max-width: 1023px)").matches ? "phone" : "pc");

  return (
    <div className="mt-2 rounded-xl border border-line bg-surface-subtle p-2.5" dir={isAr ? "rtl" : "ltr"}>
      {video && !film && (
        <button
          type="button"
          onClick={play}
          aria-label={isAr ? `شغّل فيديو ${card.title}` : `Play the video: ${card.title}`}
          className="block w-full overflow-hidden rounded-lg bg-ink-slab active:scale-[0.99] transition-transform"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={video.posterPc} alt="" loading="lazy" className="block aspect-video w-full object-cover" />
        </button>
      )}
      {video && film && (
        <video
          key={film}
          controls
          autoPlay
          playsInline
          preload="metadata"
          // The subtitles live on the website, another origin: without this they are not loaded.
          crossOrigin="anonymous"
          poster={film === "phone" ? video.posterPhone : video.posterPc}
          className="mx-auto block max-h-[62vh] w-full rounded-lg bg-black"
        >
          <source src={film === "phone" ? video.phone : video.pc} type="video/mp4" />
          {(film === "phone" ? video.subtitlesPhone : video.subtitlesPc) && (
            <track kind="subtitles" srcLang="en" label="English" src={film === "phone" ? video.subtitlesPhone : video.subtitlesPc} default />
          )}
        </video>
      )}

      {card.summary && <p className={`text-[12px] leading-relaxed text-ink-body ${video ? "mt-2" : ""}`}>{card.summary}</p>}

      {card.steps.length > 0 && (
        <ol className={`space-y-1 ${video ? "mt-2.5" : ""}`}>
          {card.steps.map((step, i) => (
            <li key={i} className="flex gap-2 text-[12px] leading-relaxed text-ink-body">
              <span className="mt-[1px] flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-ink-slab text-[10px] font-black text-white tabular-nums">
                {i + 1}
              </span>
              <span className="min-w-0">{step}</span>
            </li>
          ))}
        </ol>
      )}

      {card.note && <p className="mt-2 text-[11px] leading-relaxed text-ink-muted">{card.note}</p>}

      {(card.articleUrl || (card.tutorialId && onShowOnScreen)) && (
        <div className="mt-2.5 flex flex-wrap gap-2">
          {card.tutorialId && onShowOnScreen && (
            <button
              type="button"
              onClick={() => onShowOnScreen(card.tutorialId!)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-ink-slab px-3 py-1.5 text-[12px] font-bold text-white active:scale-[0.98] transition-transform"
            >
              <MousePointerClick size={13} />
              {isAr ? "ورّيني على الشاشة" : "Show me on screen"}
            </button>
          )}
          {card.articleUrl && (
            <a
              href={card.articleUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 text-[12px] font-bold text-ink-body active:scale-[0.98] transition-transform"
            >
              <BookOpen size={13} />
              {isAr ? "اقرا الشرح بالصور" : "Read the article"}
            </a>
          )}
        </div>
      )}
    </div>
  );
}
