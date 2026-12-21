"use client";

/**
 * Marketing → Ads, Advisor mode: today's suggestions (approve or say no, one by one or all), what
 * the system has learned, the changes it made (each with Undo) and the big Stop all button.
 * Nothing here changes Meta by itself: every change is one press by a person.
 */
import { useState } from "react";
import { Loader2, OctagonX, Undo2 } from "lucide-react";
import type { AdAction, SuggestionsDoc } from "@/lib/ads/advisorServer";
import { DROP_WHY_AR } from "@/lib/ads/guard";
import { adsApi } from "./api";
import { actionText, actorText, moveText } from "./adsText";

export type AdvisorData = {
  today: string;
  suggestions: SuggestionsDoc | null;
  playbook: { notes: string[]; updatedAt: number | null };
  actions: Array<AdAction & { id: string }>;
};

const WHY_AR: Record<string, string> = {
  ...DROP_WHY_AR,
  changed_since: "حد غيّرها على ميتا بعد الاقتراح",
  meta_refused: "ميتا رفضت التغيير",
  expired: "الاقتراح ده كان لامبارح",
  already_undone: "اترجعت قبل كده",
  nothing_to_undo: "مفيش حاجة نرجعها",
};
const whyText = (why: string | undefined, isAr: boolean) => (isAr ? WHY_AR[why ?? ""] ?? "محصلش" : why ?? "failed");

const card = "rounded-2xl border border-line bg-surface p-5";
const title = "text-sm font-black tracking-tight text-ink";

export default function AdvisorPanel({ clinicId, isAr, autopilot, data, reload }: { clinicId: string; isAr: boolean; autopilot: boolean; data: AdvisorData; reload: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [confirmStop, setConfirmStop] = useState(false);
  const s = data.suggestions;
  const pending = (s?.moves ?? []).filter((m) => m.status === "pending");
  const decided = (s?.moves ?? []).filter((m) => m.status !== "pending");

  const send = async (key: string, path: string, body: Record<string, unknown>, done: (json: Record<string, unknown>) => string) => {
    setBusy(key);
    setNote(null);
    const r = await adsApi(path, { clinicId, ...body });
    setBusy(null);
    setNote(r.status === 200 && r.json.ok ? done(r.json) : whyText(String(r.json.reason ?? r.json.why ?? ""), isAr));
    reload();
  };
  const approve = (ids: string[], key: string) =>
    send(key, "/api/marketing/ads/approve", { day: s?.day, moveIds: ids }, (j) => {
      const res = (j.results as Array<{ ok: boolean; why?: string }>) ?? [];
      const bad = res.filter((r) => !r.ok);
      if (bad.length === 0) return isAr ? "اتنفذ ✓" : "Done ✓";
      return isAr ? `اتنفذ ${res.length - bad.length}، ومتنفذش ${bad.length}: ${whyText(bad[0].why, true)}` : `${res.length - bad.length} done, ${bad.length} not: ${bad[0].why}`;
    });
  const reject = (ids: string[], key: string) => send(key, "/api/marketing/ads/reject", { day: s?.day, moveIds: ids }, () => (isAr ? "تمام، مش هنعملها" : "OK, skipped"));
  const undo = (actionId: string) => send(actionId, "/api/marketing/ads/undo", { actionId }, () => (isAr ? "رجعناها زي ما كانت ✓" : "Put back ✓"));
  const stopAll = () =>
    send("stop", "/api/marketing/ads/stop-all", { confirm: "STOP" }, (j) => {
      setConfirmStop(false);
      const failed = (j.failed as string[]) ?? [];
      return failed.length ? (isAr ? `اتوقف كله ما عدا: ${failed.join("، ")}` : `Stopped all except: ${failed.join(", ")}`) : isAr ? "كل الحملات اتوقفت والسيستم اتقفل" : "All campaigns stopped; the system is off";
    });

  const btn = "rounded-lg px-3 py-1.5 text-xs font-black disabled:opacity-60 max-lg:min-h-10";

  return (
    <div className="space-y-5">
      <div className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className={title}>
            {autopilot ? (isAr ? "اللي الطيار الآلي عمله النهارده" : "What Autopilot did today") : isAr ? "اقتراحات النهارده" : "Today's suggestions"}
          </div>
          {pending.length > 1 && (
            <button type="button" disabled={!!busy} onClick={() => void approve(pending.map((m) => m.id), "all")} className={`${btn} bg-slate-900 text-white`}>
              {busy === "all" ? <Loader2 size={13} className="animate-spin" /> : isAr ? `وافق على الكل (${pending.length})` : `Approve all (${pending.length})`}
            </button>
          )}
        </div>
        {note && <div className="mt-2 rounded-lg bg-surface-subtle px-3 py-2 text-[12px] font-black text-ink">{note}</div>}
        {!s ? (
          <div className="mt-2 text-[13px] font-bold text-ink-muted">
            {isAr ? "الاقتراحات بتيجي كل يوم الصبح الساعة ٣. لو لسه مفيش، استنى بكرة." : "Suggestions arrive every morning around 3 am. None yet — check tomorrow."}
          </div>
        ) : pending.length === 0 && decided.length === 0 ? (
          <div className="mt-2 text-[13px] font-bold text-ink-muted">{isAr ? "مفيش حاجة تتغير النهارده. الإعلانات ماشية." : "Nothing to change today."}</div>
        ) : null}
        <div className="mt-3 space-y-3">
          {pending.map((m) => (
            <div key={m.id} className="rounded-xl border border-line p-3">
              <div className="text-[14px] font-black text-ink">{moveText(m, isAr)}</div>
              {m.reason && <div className="mt-1 text-[12px] font-bold text-ink-body">{m.reason}</div>}
              {m.evidence && <div className="mt-0.5 font-figure text-[11px] font-semibold text-ink-faint">{m.evidence}</div>}
              <div className="mt-2 flex gap-2">
                <button type="button" disabled={!!busy} onClick={() => void approve([m.id], m.id)} className={`${btn} bg-emerald-600 text-white`}>
                  {busy === m.id ? <Loader2 size={13} className="animate-spin" /> : m.kind === "propose_idea" ? (isAr ? "فكرة حلوة" : "Good idea") : isAr ? "موافق، نفّذ" : "Approve"}
                </button>
                <button type="button" disabled={!!busy} onClick={() => void reject([m.id], `r${m.id}`)} className={`${btn} bg-slate-100 text-slate-700`}>
                  {isAr ? "لأ" : "No"}
                </button>
              </div>
            </div>
          ))}
          {decided.map((m) => (
            <div key={m.id} className="flex items-start justify-between gap-3 border-b border-line py-2 text-[12px] font-bold text-ink-muted">
              <span>{moveText(m, isAr)}</span>
              <span className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-black ${m.status === "applied" ? "bg-emerald-600 text-white" : m.status === "failed" ? "bg-warn text-white" : "bg-slate-200 text-slate-700"}`}>
                {m.status === "applied" ? (isAr ? "اتنفذ" : "Done") : m.status === "rejected" ? (isAr ? "اترفض" : "Skipped") : whyText(m.error, isAr)}
              </span>
            </div>
          ))}
        </div>
        {s && s.dropped.length > 0 && (
          <details className="mt-3 text-[12px] font-bold text-ink-muted">
            <summary className="cursor-pointer">{isAr ? `${s.dropped.length} اقتراح منعناهم عشان الأمان` : `${s.dropped.length} blocked by the safety rules`}</summary>
            <div className="mt-1 space-y-1">
              {s.dropped.map((d, i) => (
                <div key={i}>• {moveText(d.move, isAr)} — {whyText(d.why, isAr)}</div>
              ))}
            </div>
          </details>
        )}
      </div>

      {data.playbook.notes.length > 0 && (
        <div className={card}>
          <div className={title}>{isAr ? "اللي اتعلمناه عن إعلاناتك" : "What we've learned about your ads"}</div>
          <ul className="mt-2 space-y-1 text-[13px] font-bold text-ink-body">
            {data.playbook.notes.map((n, i) => <li key={i}>• {n}</li>)}
          </ul>
        </div>
      )}

      {data.actions.length > 0 && (
        <div className={card}>
          <div className={title}>{isAr ? "التغييرات اللي اتعملت" : "Changes made"}</div>
          <div className="mt-2">
            {data.actions.map((a) => (
              <div key={a.id} className="flex items-center justify-between gap-3 border-b border-line py-2">
                <div className="min-w-0">
                  <div className="text-[13px] font-bold text-ink">{actionText(a, isAr)}</div>
                  <div className="font-figure text-[11px] font-semibold text-ink-faint">
                    {new Date(a.at).toLocaleString(isAr ? "ar-EG" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                    {a.by?.name ? ` · ${actorText(a.by.uid, a.by.name, isAr)}` : ""}
                  </div>
                </div>
                {a.kind !== "undo" && !a.undoneBy && (
                  <button type="button" disabled={!!busy} onClick={() => void undo(a.id)} className={`${btn} flex shrink-0 items-center gap-1 bg-slate-100 text-slate-700`}>
                    {busy === a.id ? <Loader2 size={13} className="animate-spin" /> : <Undo2 size={13} />} {isAr ? "رجّعها" : "Undo"}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      <div className={card}>
        {!confirmStop ? (
          <button type="button" onClick={() => setConfirmStop(true)} className="flex w-full items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-3 text-sm font-black text-white max-lg:min-h-12">
            <OctagonX size={18} /> {isAr ? "وقّف كل الإعلانات دلوقتي" : "Stop all ads now"}
          </button>
        ) : (
          <div className="space-y-2 text-center">
            <div className="text-[13px] font-black text-ink">
              {isAr ? "متأكد؟ كل الحملات اللي سيبتها للسيستم هتقف، والسيستم هيتقفل." : "Sure? Every campaign you gave the system stops, and the Advisor switches off."}
            </div>
            <div className="flex justify-center gap-2">
              <button type="button" disabled={!!busy} onClick={() => void stopAll()} className={`${btn} bg-rose-600 text-white`}>
                {busy === "stop" ? <Loader2 size={13} className="animate-spin" /> : isAr ? "أيوه، وقّف كله" : "Yes, stop everything"}
              </button>
              <button type="button" onClick={() => setConfirmStop(false)} className={`${btn} bg-slate-100 text-slate-700`}>{isAr ? "لأ" : "Cancel"}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
