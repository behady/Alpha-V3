"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ChevronDown, History as HistoryIcon, Search, X } from "lucide-react";
import { useLanguage } from "@/context/LanguageContext";
import { useClinic } from "@/context/ClinicContext";
import { auth } from "@/lib/firebase";
import type { HistoryRow } from "@/lib/history";
import { HISTORY_KIND_OPTIONS, changeLines, historySentence } from "@/lib/historyText";
import ActivityLogs from "@/components/settings/ActivityLogs";

/**
 * The clinic's history: who changed what, who opened, printed or exported what, and who signed
 * in, one plain sentence per row, newest first. Read through /api/history, which only answers an
 * owner, an admin or the platform's own staff; nobody's browser can read the rows directly.
 *
 * The old activity log stays one tap away ("Older log") for everything recorded before this.
 */

type ScreenRow = HistoryRow & { id: string; at: number | null };
type Person = { uid: string; name: string };
type PatientPick = { id: string; name: string };

const CAIRO = "Africa/Cairo";

async function getJson(params: Record<string, string>): Promise<Record<string, unknown>> {
  const user = auth.currentUser;
  if (!user) throw new Error("signed-out");
  const token = await user.getIdToken();
  const res = await fetch(`/api/history?${new URLSearchParams(params).toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || json.ok !== true) throw new Error(res.status === 403 ? "forbidden" : "failed");
  return json;
}

export default function HistoryScreen() {
  const { language, isRTL } = useLanguage();
  const isAr = language === "ar";
  const lang = isAr ? "ar" : "en";
  const { clinicId } = useClinic();
  const searchParams = useSearchParams();

  const [showOld, setShowOld] = useState(false);
  const [people, setPeople] = useState<Person[]>([]);
  const [byUid, setByUid] = useState("all");
  const [kind, setKind] = useState("all");
  const [day, setDay] = useState("");
  const [patient, setPatient] = useState<PatientPick | null>(() => {
    const id = searchParams?.get("patient") || "";
    return id ? { id, name: "" } : null;
  });
  const [find, setFind] = useState("");
  const [matches, setMatches] = useState<PatientPick[]>([]);

  const [rows, setRows] = useState<ScreenRow[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<"" | "forbidden" | "failed">("");
  const [open, setOpen] = useState<Record<string, boolean>>({});

  const filterParams = useMemo(() => {
    const p: Record<string, string> = {};
    if (clinicId) p.clinicId = clinicId;
    if (patient) p.patientId = patient.id;
    if (byUid !== "all") p.byUid = byUid;
    if (kind !== "all") p.kind = kind;
    if (day) p.day = day;
    return p;
  }, [clinicId, patient, byUid, kind, day]);

  // The first page, again whenever a filter changes. The list of people comes with the first load.
  const peopleLoaded = useRef(false);
  useEffect(() => {
    if (!clinicId) return;
    let cancelled = false;
    setLoading(true);
    setError("");
    setOpen({});
    const params = { ...filterParams, ...(peopleLoaded.current ? {} : { people: "1" }) };
    getJson(params)
      .then((json) => {
        if (cancelled) return;
        setRows((json.rows as ScreenRow[]) || []);
        setCursor(typeof json.cursor === "string" ? json.cursor : null);
        if (Array.isArray(json.people)) {
          peopleLoaded.current = true;
          setPeople(json.people as Person[]);
        }
      })
      .catch((e: Error) => {
        if (!cancelled) setError(e.message === "forbidden" ? "forbidden" : "failed");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [clinicId, filterParams]);

  // A patient named in the address (?patient=) gets their name from their own rows once loaded.
  useEffect(() => {
    if (!patient || patient.name) return;
    const named = rows.find((r) => r.patientId === patient.id && r.patientName);
    if (named?.patientName) setPatient({ id: patient.id, name: named.patientName });
  }, [rows, patient]);

  // Patient search, a beat after typing stops.
  useEffect(() => {
    const term = find.trim();
    if (!clinicId || term.length < 2) {
      setMatches([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      getJson({ clinicId, find: term })
        .then((json) => {
          if (!cancelled) setMatches((json.patients as PatientPick[]) || []);
        })
        .catch(() => {
          if (!cancelled) setMatches([]);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [clinicId, find]);

  const loadMore = useCallback(async () => {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const json = await getJson({ ...filterParams, cursor });
      setRows((prev) => [...prev, ...((json.rows as ScreenRow[]) || [])]);
      setCursor(typeof json.cursor === "string" ? json.cursor : null);
    } catch {
      setError("failed");
    } finally {
      setLoadingMore(false);
    }
  }, [cursor, loadingMore, filterParams]);

  const timeOf = (ms: number | null) =>
    ms
      ? new Date(ms).toLocaleTimeString(isAr ? "ar-EG" : "en-GB", { timeZone: CAIRO, hour: "2-digit", minute: "2-digit" })
      : "";
  const dayOf = (d: string) => {
    if (!d) return "";
    const date = new Date(`${d}T12:00:00Z`);
    return date.toLocaleDateString(isAr ? "ar-EG" : "en-GB", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long", year: "numeric" });
  };

  const selectClass =
    "w-full rounded-xl border border-line bg-surface-subtle px-4 py-3 font-semibold text-ink outline-none transition-all focus:border-accent focus:bg-surface";

  if (showOld) {
    return (
      <div className="w-full space-y-4" dir={isRTL ? "rtl" : "ltr"}>
        <button
          type="button"
          onClick={() => setShowOld(false)}
          className="rounded-xl border border-line bg-surface px-4 py-2 text-[13px] font-bold text-ink-body transition-colors hover:text-ink"
        >
          {isAr ? "رجوع للسجل الجديد" : "Back to history"}
        </button>
        <ActivityLogs />
      </div>
    );
  }

  return (
    <div className="w-full space-y-8 pb-4" dir={isRTL ? "rtl" : "ltr"}>
      <div className="rounded-[1.75rem] bg-ink-slab px-6 py-6 text-white shadow-lg shadow-ink-slab/15 sm:px-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0 space-y-2">
            <p className="flex items-center gap-2 text-[10px] font-black uppercase tracking-[0.22em] text-white/70">
              <HistoryIcon size={12} />
              {isAr ? "السجل" : "History"}
            </p>
            <p className="max-w-xl text-[15px] font-bold leading-relaxed text-white sm:text-base">
              {isAr
                ? "مين عدّل إيه، ومين فتح أو طبع أو صدّر إيه، ومين دخل — بالاسم والوقت."
                : "Who changed what, who opened, printed or exported what, and who signed in — by name and time."}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowOld(true)}
            className="shrink-0 text-[12px] font-bold text-white/70 underline underline-offset-4 transition-colors hover:text-white"
          >
            {isAr ? "السجل القديم" : "Older log"}
          </button>
        </div>
      </div>

      <div>
        <div className="mb-5 grid grid-cols-1 gap-3 md:grid-cols-4">
          <div className="relative">
            {patient ? (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface px-4 py-3">
                <span className="min-w-0 truncate font-semibold text-ink">
                  {patient.name || (isAr ? "مريض واحد" : "One patient")}
                </span>
                <button
                  type="button"
                  onClick={() => setPatient(null)}
                  aria-label={isAr ? "إلغاء اختيار المريض" : "Clear the patient"}
                  className="shrink-0 rounded-lg p-1 text-ink-muted hover:text-ink"
                >
                  <X size={16} />
                </button>
              </div>
            ) : (
              <>
                <Search size={16} className="absolute start-4 top-1/2 -translate-y-1/2 text-ink-muted" />
                <input
                  value={find}
                  onChange={(e) => setFind(e.target.value)}
                  placeholder={isAr ? "اسم المريض..." : "Patient name..."}
                  className="w-full rounded-xl border border-line bg-surface-subtle py-3 pe-4 ps-10 font-semibold text-ink outline-none transition-all focus:border-accent focus:bg-surface"
                />
                {matches.length > 0 && (
                  <ul className="absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-xl border border-line bg-surface shadow-lg">
                    {matches.map((m) => (
                      <li key={m.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setPatient(m);
                            setFind("");
                            setMatches([]);
                          }}
                          className="w-full px-4 py-2.5 text-start text-sm font-semibold text-ink hover:bg-surface-subtle"
                        >
                          {m.name}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </div>
          <select value={byUid} onChange={(e) => setByUid(e.target.value)} className={selectClass} aria-label={isAr ? "الشخص" : "Person"}>
            <option value="all">{isAr ? "كل الأشخاص" : "Everyone"}</option>
            {people.map((p) => (
              <option key={p.uid} value={p.uid}>
                {p.name}
              </option>
            ))}
          </select>
          <select value={kind} onChange={(e) => setKind(e.target.value)} className={selectClass} aria-label={isAr ? "النوع" : "Type"}>
            <option value="all">{isAr ? "كل الأنواع" : "Everything"}</option>
            {HISTORY_KIND_OPTIONS.map((k) => (
              <option key={k.id} value={k.id}>
                {isAr ? k.ar : k.en}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-2">
            <input
              type="date"
              value={day}
              onChange={(e) => setDay(e.target.value)}
              aria-label={isAr ? "اليوم" : "Day"}
              className={selectClass}
            />
            {day && (
              <button
                type="button"
                onClick={() => setDay("")}
                aria-label={isAr ? "كل الأيام" : "All days"}
                className="shrink-0 rounded-lg p-2 text-ink-muted hover:text-ink"
              >
                <X size={16} />
              </button>
            )}
          </div>
        </div>

        {loading && (
          <p className="rounded-2xl border border-line px-4 py-8 text-center text-sm font-semibold text-ink-muted">
            {isAr ? "جاري التحميل..." : "Loading..."}
          </p>
        )}
        {!loading && error && (
          <p className="rounded-2xl border border-line px-4 py-8 text-center text-sm font-semibold text-ink-muted">
            {error === "forbidden"
              ? isAr
                ? "السجل للمالك والمدير فقط."
                : "The history is for the owner and admins only."
              : isAr
                ? "تعذّر تحميل السجل. حاول مرة أخرى."
                : "Could not load the history. Try again."}
          </p>
        )}
        {!loading && !error && rows.length === 0 && (
          <p className="rounded-2xl border border-line px-4 py-8 text-center text-sm font-semibold text-ink-muted">
            {isAr ? "لا يوجد شيء مسجّل بهذه الفلاتر." : "Nothing recorded for these filters."}
          </p>
        )}

        {!loading && !error && rows.length > 0 && (
          <ol className="space-y-2">
            {rows.map((row, i) => {
              const newDay = i === 0 || rows[i - 1].day !== row.day;
              const lines = changeLines(row, lang);
              const expanded = !!open[row.id];
              return (
                <li key={row.id}>
                  {newDay && (
                    <p className="px-1 pb-2 pt-4 text-[11px] font-black uppercase tracking-[0.18em] text-ink-muted first:pt-0">
                      {dayOf(row.day)}
                    </p>
                  )}
                  <div className="rounded-2xl border border-line bg-surface px-4 py-3">
                    <div className="flex items-start gap-3">
                      <span className="w-14 shrink-0 pt-0.5 text-[12px] font-bold tabular-nums text-ink-muted">{timeOf(row.at)}</span>
                      <p className="min-w-0 flex-1 break-words text-sm font-semibold leading-relaxed text-ink">{historySentence(row, lang)}</p>
                      {lines.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setOpen((o) => ({ ...o, [row.id]: !o[row.id] }))}
                          aria-expanded={expanded}
                          aria-label={isAr ? "التفاصيل" : "Details"}
                          className="shrink-0 rounded-lg p-1 text-ink-muted transition-colors hover:text-ink"
                        >
                          <ChevronDown size={16} className={`transition-transform ${expanded ? "rotate-180" : ""}`} />
                        </button>
                      )}
                    </div>
                    {expanded && lines.length > 0 && (
                      <dl className="mt-3 space-y-1.5 border-t border-line pt-3 ps-[3.75rem]">
                        {lines.map((l, k) => (
                          <div key={k} className="flex flex-wrap items-baseline gap-x-2 text-xs">
                            <dt className="font-bold text-ink-body">{l.field}</dt>
                            <dd className="min-w-0 break-words text-ink-muted">
                              {l.from !== "—" && (
                                <>
                                  <span className="line-through decoration-ink-muted/50">{l.from}</span>
                                  <span className="px-1.5">{isRTL ? "←" : "→"}</span>
                                </>
                              )}
                              <span className="font-semibold text-ink">{l.to}</span>
                            </dd>
                          </div>
                        ))}
                        <div className="pt-1 text-[11px] text-ink-muted">
                          {row.device ? `${row.device} · ` : ""}
                          {row.via}
                        </div>
                      </dl>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}

        {!loading && !error && cursor && (
          <div className="mt-4 flex justify-center">
            <button
              type="button"
              onClick={() => void loadMore()}
              disabled={loadingMore}
              className="rounded-xl border border-line bg-surface px-4 py-2 text-[13px] font-bold text-ink-body transition-colors hover:text-ink disabled:opacity-50"
            >
              {loadingMore ? (isAr ? "جاري التحميل..." : "Loading...") : isAr ? "حمّل أقدم" : "Load older"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
