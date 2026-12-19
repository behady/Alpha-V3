"use client";

import { Plus, Trash2 } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { RULE_LIMITS, type BotOffer } from "@/lib/bot/rules/types";

/**
 * The running offers. Every offer has an end date: the day after it, the bot stops offering it on
 * its own and refuses to quote its price. The welcome messages are what a chat that came from an
 * ad gets first, each one its own bubble.
 */
export default function OffersBox({
  offers,
  todayKey,
  readOnly,
  onChange,
}: {
  offers: BotOffer[];
  todayKey: string;
  readOnly?: boolean;
  onChange: (next: BotOffer[]) => void;
}) {
  const { language } = useLanguage();
  const isAr = language === "ar";
  const full = offers.length >= RULE_LIMITS.offers;
  const set = (i: number, patch: Partial<BotOffer>) => onChange(offers.map((o, j) => (j === i ? { ...o, ...patch } : o)));
  const in30 = () => {
    const [y, m, d] = todayKey.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d) + 30 * 86_400_000).toISOString().slice(0, 10);
  };
  const field = "w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm text-ink placeholder:text-ink-faint";

  return (
    <section className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
      <div className="mb-1 flex items-center gap-2">
        <h3 className="text-sm font-black text-ink">{isAr ? "العروض" : "Offers"}</h3>
        <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-black text-ink-body">
          {offers.length}/{RULE_LIMITS.offers}
        </span>
      </div>
      <p className="mb-3 text-xs font-bold leading-relaxed text-ink-muted">
        {isAr ? "كل عرض ليه يوم بيخلص فيه. بعده البوت مش هيقول العرض ولا سعره." : "Every offer has a last day. After it, the bot will not mention the offer or its price."}
      </p>
      <div className="space-y-3">
        {offers.map((o, i) => {
          const ended = o.endsOn < todayKey;
          const welcome = o.welcome ?? [];
          return (
            <div key={o.id} className={`space-y-2 rounded-xl border p-3 ${ended ? "border-amber-300 bg-amber-50" : "border-line bg-surface-subtle"}`}>
              {ended && <p className="text-xs font-black text-amber-800">{isAr ? "العرض ده خلص — البوت مش بيقوله" : "This offer has ended — the bot no longer mentions it"}</p>}
              <textarea
                value={o.text}
                readOnly={readOnly}
                maxLength={RULE_LIMITS.offerText}
                rows={2}
                dir="auto"
                onChange={(e) => set(i, { text: e.target.value })}
                placeholder={isAr ? "مثال: تبييض الأسنان بالليزر" : "e.g. Laser teeth whitening"}
                className={field}
              />
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="text-xs font-bold text-ink-muted">
                  {isAr ? "السعر (اختياري)" : "Price (optional)"}
                  <input value={o.price ?? ""} readOnly={readOnly} dir="auto" onChange={(e) => set(i, { price: e.target.value })} className={`${field} mt-1`} />
                </label>
                <label className="text-xs font-bold text-ink-muted">
                  {isAr ? "آخر يوم" : "Last day"}
                  <input type="date" value={o.endsOn} readOnly={readOnly} onChange={(e) => set(i, { endsOn: e.target.value })} className={`${field} mt-1`} dir="ltr" />
                </label>
              </div>
              <div className="space-y-1.5">
                <p className="text-xs font-bold text-ink-muted">{isAr ? "رسايل الترحيب للي جاي من الإعلان (كل واحدة رسالة لوحدها)" : "Welcome messages for chats from the ad (each one a separate message)"}</p>
                {welcome.map((w, k) => (
                  <div key={k} className="flex gap-2">
                    <textarea
                      value={w}
                      readOnly={readOnly}
                      rows={2}
                      dir="auto"
                      maxLength={RULE_LIMITS.welcome.chars}
                      onChange={(e) => set(i, { welcome: welcome.map((x, j) => (j === k ? e.target.value : x)) })}
                      className={field}
                    />
                    {!readOnly && (
                      <button type="button" aria-label={isAr ? "امسح" : "Remove"} onClick={() => set(i, { welcome: welcome.filter((_, j) => j !== k) })} className="shrink-0 rounded-lg p-1 text-ink-muted hover:text-ink">
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                ))}
                {!readOnly && welcome.length < RULE_LIMITS.welcome.n && (
                  <button type="button" onClick={() => set(i, { welcome: [...welcome, ""] })} className="text-xs font-black text-ink-body underline">
                    {isAr ? "+ رسالة ترحيب" : "+ Welcome message"}
                  </button>
                )}
              </div>
              {!readOnly && (
                <button type="button" onClick={() => onChange(offers.filter((_, j) => j !== i))} className="inline-flex items-center gap-1 text-xs font-black text-red-700">
                  <Trash2 size={13} />
                  {isAr ? "امسح العرض" : "Delete offer"}
                </button>
              )}
            </div>
          );
        })}
      </div>
      {!readOnly && !full && (
        <button
          type="button"
          onClick={() => onChange([...offers, { id: `o${Date.now().toString(36)}`, text: "", endsOn: in30() }])}
          className="mt-3 inline-flex items-center gap-1 rounded-xl bg-ink-slab px-3 py-2 text-xs font-black text-white"
        >
          <Plus size={14} />
          {isAr ? "عرض جديد" : "New offer"}
        </button>
      )}
    </section>
  );
}
