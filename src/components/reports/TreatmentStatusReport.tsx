"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, Columns3, List, PhoneCall, Search, ShieldCheck, X } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { useClinic } from "@/context/ClinicContext";
import { useUI } from "@/context/UIContext";
import { setProcedureStatus } from "@/lib/moneyApi";
import { onSnapshot } from "firebase/firestore";
import { getClinicDoc } from "@/lib/db-utils";
import { findPayer, parsePayers, type Payer } from "@/lib/payers";
import { DataTable, Note, Num, PatientLink, Phone, fmt } from "@/components/reports/reportKit";
import type { ReportProps } from "@/components/reports/types";
import { dayText } from "@/lib/reportHelpers";
import {
  NO_TREATMENT_FILTERS,
  PRIVATE_FILTER,
  TREATMENT_STATES,
  applyStatePicks,
  buildTreatmentStatus,
  picksAfterReload,
  type StatePick,
  dentistOptions,
  filterTreatments,
  payerOptions,
  type TreatmentFilters,
  type TreatmentLine,
  type TreatmentState,
} from "@/lib/reports/treatmentStatus";

/**
 * What is planned, what is in progress, what got finished.
 *
 * Three people open this for three reasons, and it is one screen for all of them:
 *
 *  - the owner reads the three numbers — how much work is waiting, moving, and finished;
 *  - a dentist picks their own name and sees what they have left open;
 *  - reception presses "No booking" and gets the list to phone.
 *
 * The three numbers ARE the filter: pressing one narrows the screen to it, pressing it again shows
 * everything. They always describe the period on screen and never move with the filters below,
 * so a figure read out loud means the same thing whoever is looking.
 *
 * The same rows can be read two ways — a list, or a board with one column per state. In the list
 * the state is a dropdown: picking another one saves it to the treatment's card (state only — its
 * price and dentist stay as they are), so the patient's file, the visit and the home numbers all
 * read the new state. The board only looks.
 *
 * Every rule about which month a treatment belongs to is in lib/reports/treatmentStatus.
 */

type View = "list" | "board";
const VIEW_KEY = "alpha.treatments.view";
/** Cards drawn per board column before "Show more": a month of finished work is hundreds. */
const BOARD_STEP = 20;
/** How long a saved pick outlives a reload of the page's data (see StatePick). */
const FRESH_MS = 5000;

/** What the address bar asked for: the home's three numbers open this screen on one state. */
function fromUrl(): { state: TreatmentState | ""; view: View | null } {
  if (typeof window === "undefined") return { state: "", view: null };
  const q = new URLSearchParams(window.location.search);
  const state = q.get("state");
  const view = q.get("view");
  return {
    state: state === "Planned" || state === "Ongoing" || state === "Completed" ? state : "",
    view: view === "board" || view === "list" ? view : null,
  };
}

function rememberedView(): View {
  try {
    return window.localStorage.getItem(VIEW_KEY) === "board" ? "board" : "list";
  } catch {
    return "list";
  }
}

export default function TreatmentStatusReport({ data, allPatients, range, today, isAr }: ReportProps) {
  const { user } = useAuth();
  const { isAdmin } = useClinic();
  const canEdit = isAdmin || Boolean(user?.permissions?.includes("clinical.edit"));
  // States changed on this screen, by card id: the page's data was read once, and the change should
  // show at once without reading it all again. The server writes the same thing (route `status`).
  // Kept with the data they were made on: once the page reads fresh data (Refresh, another period)
  // that data is the truth, and an old pick must not paint over what somebody changed since. Only
  // a pick saved moments ago outlives a reload — that read may have left before the write landed.
  const [picks, setPicks] = useState<{ on: ReportProps["data"]["treatmentNotes"]; map: Record<string, StatePick> }>(() => ({ on: data.treatmentNotes, map: {} }));
  if (picks.on !== data.treatmentNotes) setPicks({ on: data.treatmentNotes, map: picksAfterReload(picks.map) });
  const [saving, setSaving] = useState<string | null>(null);
  const { showToast, confirm } = useUI();
  // The clinic's payer list names the insurer: some approval cards stored only its id.
  const [payers, setPayers] = useState<Payer[]>([]);
  useEffect(() => onSnapshot(getClinicDoc("settings", "payers"), (s) => setPayers(parsePayers(s.data())), () => setPayers([])), []);
  const payerName = (l: TreatmentLine) => {
    if (!l.payerId) return "";
    const p = findPayer(payers, l.payerId);
    return (p && (isAr && p.nameAr ? p.nameAr : p.name)) || l.payerName;
  };
  const notes = useMemo(() => applyStatePicks(data.treatmentNotes || [], picks.map, today), [data.treatmentNotes, picks.map, today]);
  const status = useMemo(
    () => buildTreatmentStatus(notes, allPatients, data.appointmentsAhead || [], range, today),
    [notes, data.appointmentsAhead, allPatients, range, today],
  );
  const changeState = async (l: TreatmentLine, to: TreatmentState) => {
    if (to === l.state || saving) return;
    // Reopening finished work wipes the day it was finished; finishing it again stamps today, which
    // can move it to another month (and an insurance service to another month's sheet). Ask first.
    if (l.state === "Completed") {
      const yes = await confirm(
        isAr
          ? `«${l.treatment}» لـ ${l.patientName} متسجّل إنه اتعمل. ترجّعه «${word(to)}»؟ تاريخ الانتهاء هيتمسح.`
          : `"${l.treatment}" for ${l.patientName} is marked done. Move it back to "${word(to)}"? Its finish date will be cleared.`,
        { title: isAr ? "ترجيع علاج خلصان" : "Reopen a finished treatment", confirmLabel: isAr ? "رجّعه" : "Reopen", cancelLabel: isAr ? "لا" : "No" },
      );
      if (!yes) return;
    }
    const id = l.stateNoteId;
    setSaving(id);
    try {
      await setProcedureStatus(id, to);
      // `from` is what the data on the page says for this card NOW — a reload may have landed while
      // the save was on its way, and a second change of the same row starts from the same data.
      setPicks((p) => ({ ...p, map: { ...p.map, [id]: { to, from: String(p.on?.find((n) => n.id === id)?.status ?? l.state), fresh: true } } }));
      window.setTimeout(() => setPicks((p) => (p.map[id]?.to === to ? { ...p, map: { ...p.map, [id]: { ...p.map[id], fresh: false } } } : p)), FRESH_MS);
      // Said out loud: with a tile pressed, the row leaves the list the moment it changes.
      showToast(isAr ? `اتحفظ: ${l.treatment} — ${l.patientName} ← ${word(to)}` : `Saved: ${l.treatment} — ${l.patientName} → ${word(to)}`, "success");
    } catch (e) {
      showToast(e instanceof Error && e.message ? e.message : isAr ? "متحفظش. جرّب تاني." : "Not saved. Try again.", "error");
    } finally {
      setSaving(null);
    }
  };
  const [filters, setFilters] = useState<TreatmentFilters>(() => ({ ...NO_TREATMENT_FILTERS, state: fromUrl().state }));
  const set = (patch: Partial<TreatmentFilters>) => setFilters((f) => ({ ...f, ...patch }));
  const [view, setViewState] = useState<View>(() => fromUrl().view || (typeof window === "undefined" ? "list" : rememberedView()));
  const setView = (v: View) => {
    setViewState(v);
    try {
      window.localStorage.setItem(VIEW_KEY, v);
    } catch {
      // A private window: the choice simply lasts until the page is left.
    }
  };

  const rows = useMemo(() => filterTreatments(status.lines, filters), [status.lines, filters]);
  const dentists = useMemo(() => dentistOptions(status.lines), [status.lines]);
  // Offered only when the list mixes payers: a clinic with private work alone has nothing to pick.
  const payerChoices = useMemo(() => {
    const options = payerOptions(status.lines);
    if (!options.some((o) => o.value !== PRIVATE_FILTER)) return [];
    return options.map((o) => {
      if (o.value === PRIVATE_FILTER) return { ...o, label: isAr ? "خاص" : "Private" };
      const p = findPayer(payers, o.value);
      return { ...o, label: (p && (isAr && p.nameAr ? p.nameAr : p.name)) || o.label };
    });
  }, [status.lines, payers, isAr]);
  const dirty = Boolean(filters.doctorId || filters.payerId || filters.search || filters.unbookedOnly);

  const word = (s: TreatmentState) =>
    isAr ? { Planned: "مخطط", Ongoing: "جاري", Completed: "اتعمل" }[s] : { Planned: "Planned", Ongoing: "In progress", Completed: "Done" }[s];
  const egp = isAr ? "ج.م" : "EGP";
  const control =
    "rounded-xl border border-line bg-surface px-2.5 py-2 text-[12.5px] font-bold text-ink-body outline-none transition focus:border-accent";
  const emptyText =
    status.lines.length === 0
      ? isAr
        ? "مفيش علاجات في الفترة دي."
        : "No treatments in this period."
      : isAr
        ? "مفيش علاجات بالاختيارات دي."
        : "No treatments match.";

  const toothChip = (tooth: string) => (
    <span dir="ltr" className="rounded-md bg-surface-muted px-1.5 py-0.5 font-figure text-[10.5px] font-bold text-ink-body">
      {tooth}
    </span>
  );
  // Insurance and company work look like private work otherwise; the owner asked to tell them apart.
  const payerChip = (name: string) =>
    name ? (
      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-line bg-surface-subtle px-1.5 py-0.5 text-[10.5px] font-black text-ink-body" title={isAr ? "مين بيدفع" : "Who pays"}>
        <ShieldCheck size={11} className="text-ink-muted" />
        {name}
      </span>
    ) : null;
  const olderChip = <span className="rounded-full bg-surface-muted px-1.5 py-0.5 text-[9.5px] font-black text-ink-body">{isAr ? "قديم" : "older"}</span>;
  const nextVisit = (l: TreatmentLine) =>
    l.state === "Completed" ? (
      <span className="text-ink-faint">—</span>
    ) : l.nextVisit ? (
      <span className="whitespace-nowrap font-figure text-[12.5px] text-ink-body">{dayText(l.nextVisit, isAr)}</span>
    ) : (
      <span className="whitespace-nowrap text-[11.5px] font-black text-danger">{isAr ? "مفيش حجز" : "No booking"}</span>
    );

  return (
    <div className="space-y-4">
      {/* --- the three numbers, which are also the filter ------------------------------------- */}
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        {TREATMENT_STATES.map((s) => {
          const on = filters.state === s;
          const total = status.totals[s];
          return (
            <button
              key={s}
              type="button"
              aria-pressed={on}
              onClick={() => set({ state: on ? "" : s })}
              className={`flex min-w-0 flex-col gap-1 rounded-2xl border p-3 text-start transition-colors sm:p-4 ${
                on ? "border-accent bg-accent text-ink-on-accent" : "border-line bg-surface text-ink hover:bg-surface-subtle"
              }`}
            >
              <span className={`text-[11.5px] font-black sm:text-[12.5px] ${on ? "" : "text-ink-muted"}`}>{word(s)}</span>
              <span className="font-figure text-[clamp(22px,7vw,34px)] font-extrabold leading-none">{total.count}</span>
              <span className={`font-figure text-[11px] sm:text-[12px] ${on ? "" : "text-ink-faint"}`}>
                {fmt(total.value)} {egp}
              </span>
            </button>
          );
        })}
      </div>

      {/* --- open work from before the period: one tap away, never mixed into the numbers ------ */}
      {status.older.count > 0 && (
        <button
          type="button"
          aria-pressed={filters.includeOlder}
          onClick={() => set({ includeOlder: !filters.includeOlder })}
          className="flex w-full flex-wrap items-center justify-between gap-2 rounded-2xl border border-line bg-surface-subtle px-4 py-3 text-start transition-colors hover:bg-surface-muted"
        >
          <span className="text-[12.5px] font-bold text-ink-body">
            {isAr
              ? `${status.older.count} علاج أقدم من ${dayText(range.start, true)} ولسه مخلصش · ${fmt(status.older.value)} ${egp}`
              : `${status.older.count} older treatments from before ${dayText(range.start, false)} are still not finished · ${fmt(status.older.value)} ${egp}`}
          </span>
          <span className="text-[12px] font-black text-ink">
            {filters.includeOlder ? (isAr ? "اخفيهم" : "Hide them") : isAr ? "اعرضهم" : "Show them"}
          </span>
        </button>
      )}

      {/* --- who and whom, and how to look at it ----------------------------------------------- */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="relative max-sm:w-full">
          <Search size={13} className="pointer-events-none absolute top-1/2 start-2.5 -translate-y-1/2 text-ink-faint" />
          <input
            value={filters.search}
            onChange={(e) => set({ search: e.target.value })}
            placeholder={isAr ? "اسم المريض أو رقمه" : "Patient name or phone"}
            className="w-44 max-sm:w-full rounded-xl border border-line bg-surface py-2 pe-2.5 ps-8 text-[12.5px] font-bold text-ink outline-none transition focus:border-accent"
          />
        </span>

        {dentists.length > 1 && (
          <select value={filters.doctorId} onChange={(e) => set({ doctorId: e.target.value })} className={control}>
            <option value="">{isAr ? "كل الأطباء" : "All dentists"}</option>
            {dentists.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        )}

        {payerChoices.length > 0 && (
          <select
            value={filters.payerId}
            onChange={(e) => set({ payerId: e.target.value })}
            aria-label={isAr ? "مين بيدفع" : "Payer"}
            className={control}
          >
            <option value="">{isAr ? "كل الجهات" : "Every payer"}</option>
            {payerChoices.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        )}

        <button
          type="button"
          aria-pressed={filters.unbookedOnly}
          onClick={() => set({ unbookedOnly: !filters.unbookedOnly })}
          className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-[12.5px] font-black transition-colors ${
            filters.unbookedOnly ? "border-ink bg-ink-strong text-white" : "border-line bg-surface text-ink-body hover:text-ink"
          }`}
        >
          <PhoneCall size={13} />
          {isAr ? "مفيش حجز" : "No booking"}
        </button>

        {dirty && (
          <button
            type="button"
            onClick={() => setFilters((f) => ({ ...NO_TREATMENT_FILTERS, state: f.state, includeOlder: f.includeOlder }))}
            className="inline-flex items-center gap-1 rounded-xl px-2.5 py-2 text-[12px] font-black text-ink-faint transition hover:text-ink"
          >
            <X size={13} />
            {isAr ? "امسح" : "Clear"}
          </button>
        )}

        <div className="ms-auto inline-flex rounded-xl border border-line bg-surface p-0.5" role="group" aria-label={isAr ? "طريقة العرض" : "View"}>
          {(
            [
              ["list", List, isAr ? "قائمة" : "List"],
              ["board", Columns3, isAr ? "لوحة" : "Board"],
            ] as const
          ).map(([v, Icon, label]) => (
            <button
              key={v}
              type="button"
              aria-pressed={view === v}
              onClick={() => setView(v)}
              className={`inline-flex items-center gap-1.5 rounded-[10px] px-3 py-1.5 text-[12.5px] font-black transition-colors ${
                view === v ? "bg-ink-strong text-white" : "text-ink-muted hover:text-ink"
              }`}
            >
              <Icon size={13} />
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* --- the board: one column per state ---------------------------------------------------- */}
      {view === "board" && (
        <Board
          key={`${filters.state}|${range.start}|${range.end}`}
          columns={(filters.state ? [filters.state] : TREATMENT_STATES).map((s) => ({ state: s, title: word(s), lines: rows.filter((l) => l.state === s) }))}
          isAr={isAr}
          emptyText={isAr ? "مفيش" : "Nothing here"}
          renderCard={(l) => (
            <div className="flex flex-col gap-1.5 rounded-xl border border-line bg-surface p-3">
              <div className="flex items-start justify-between gap-2">
                <PatientLink id={l.patientId} name={l.patientName} isAr={isAr} />
                <span className="shrink-0 font-figure text-[12.5px] font-bold text-ink">{fmt(l.price)}</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] font-medium text-ink-body">
                <span>{l.treatment}</span>
                {l.tooth && toothChip(l.tooth)}
                {payerChip(payerName(l))}
              </div>
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11.5px] text-ink-faint">
                <span className="inline-flex items-center gap-1.5">
                  <span className="font-figure">{dayText(l.date, isAr)}</span>
                  {l.older && olderChip}
                  {l.doctorName && <span>· {l.doctorName}</span>}
                </span>
                {l.state !== "Completed" && (
                  <span className="inline-flex items-center gap-1.5">
                    {!l.nextVisit && <Phone value={l.phone} />}
                    {nextVisit(l)}
                  </span>
                )}
              </div>
            </div>
          )}
        />
      )}

      {/* --- the list --------------------------------------------------------------------------- */}
      {view === "list" && (
        <DataTable<TreatmentLine>
          isAr={isAr}
          rows={rows}
          rowKey={(l) => l.id}
          exportName={`Treatments${filters.state ? `_${filters.state}` : ""}`}
          maxRows={25}
          emptyText={emptyText}
          columns={[
            { key: "patientName", label: isAr ? "المريض" : "Patient", render: (l) => <PatientLink id={l.patientId} name={l.patientName} isAr={isAr} /> },
            { key: "phone", label: isAr ? "الهاتف" : "Phone", render: (l) => <Phone value={l.phone} /> },
            {
              key: "treatment",
              label: isAr ? "العلاج" : "Treatment",
              exportValue: (l) => (l.tooth ? `${l.treatment} (${l.tooth})` : l.treatment),
              render: (l) => (
                <span className="inline-flex flex-wrap items-center gap-1.5 text-[13px] font-medium text-ink-body">
                  <span>{l.treatment}</span>
                  {l.tooth && toothChip(l.tooth)}
                  {payerChip(payerName(l))}
                </span>
              ),
            },
            {
              key: "payerName",
              label: isAr ? "مين بيدفع" : "Payer",
              // In the Excel file only: on screen the label sits next to the treatment.
              exportOnly: true,
              exportValue: (l) => payerName(l) || (isAr ? "خاص" : "Private"),
            },
            { key: "doctorName", label: isAr ? "الدكتور" : "Dentist", render: (l) => <span className="text-[13px] font-medium text-ink-body">{l.doctorName || "—"}</span> },
            {
              key: "state",
              label: isAr ? "الحالة" : "State",
              exportValue: (l) => word(l.state),
              render: (l) => {
                const look =
                  l.state === "Ongoing" ? "bg-ink-strong text-white border-ink-strong" : l.state === "Planned" ? "bg-surface-muted text-ink border-surface-muted" : "border-line text-ink-muted bg-surface";
                if (!canEdit) {
                  return <span className={`whitespace-nowrap rounded-full border px-2 py-0.5 text-[10.5px] font-black ${look}`}>{word(l.state)}</span>;
                }
                const busy = saving === l.stateNoteId;
                return (
                  <span className={`relative inline-flex items-center rounded-full border transition-opacity ${look} ${busy ? "opacity-50" : ""}`}>
                    <select
                      value={l.state}
                      disabled={Boolean(saving)}
                      onChange={(e) => changeState(l, e.target.value as TreatmentState)}
                      aria-label={isAr ? `حالة ${l.treatment} — ${l.patientName}` : `State of ${l.treatment} — ${l.patientName}`}
                      className="min-h-11 cursor-pointer appearance-none bg-transparent pe-8 ps-3.5 text-[11.5px] font-black text-inherit outline-none disabled:cursor-wait md:min-h-0 md:py-1 md:pe-6 md:ps-2.5"
                    >
                      {TREATMENT_STATES.map((s) => (
                        <option key={s} value={s} className="bg-surface text-ink">
                          {word(s)}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={14} className="pointer-events-none absolute end-3 md:end-2" />
                  </span>
                );
              },
            },
            {
              key: "date",
              label: isAr ? "التاريخ" : "Date",
              render: (l) => (
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-figure text-[12.5px] text-ink-faint">
                  {dayText(l.date, isAr)}
                  {l.older && olderChip}
                </span>
              ),
            },
            {
              key: "nextVisit",
              label: isAr ? "الزيارة الجاية" : "Next visit",
              exportValue: (l) => (l.state === "Completed" ? "" : l.nextVisit || (isAr ? "مفيش حجز" : "No booking")),
              render: nextVisit,
            },
            { key: "price", label: isAr ? "السعر" : "Price", align: "end", render: (l) => <Num v={l.price} /> },
          ]}
        />
      )}

      <Note>
        {isAr
          ? "«اتعمل» بيتحسب في الشهر اللي العلاج خلص فيه، حتى لو بدأ في شهر قبله. «مخطط» و«جاري» هما اللي لسه مفتوحين النهارده. العلاج اللي اتكمّل في زيارة تانية بيتحسب مرة واحدة. غيّر الحالة من القائمة هنا أو من كارت العلاج في ملف المريض، والاتنين بيتحفظوا في نفس المكان."
          : "Done counts in the month the treatment was finished, even if it began earlier. Planned and In progress are what is still open today. A treatment continued into a later visit counts once. Change a state from the list here or on the treatment's card in the patient's file — both save to the same place."}
      </Note>
    </div>
  );
}

/** One column per state. Each shows its first cards and grows on request, so a long month stays light. */
function Board({
  columns,
  isAr,
  emptyText,
  renderCard,
}: {
  columns: { state: TreatmentState; title: string; lines: TreatmentLine[] }[];
  isAr: boolean;
  emptyText: string;
  renderCard: (line: TreatmentLine) => ReactNode;
}) {
  const [shown, setShown] = useState<Partial<Record<TreatmentState, number>>>({});
  return (
    <div className={`grid grid-cols-1 gap-3 ${columns.length > 1 ? "lg:grid-cols-3" : ""}`}>
      {columns.map((col) => {
        const limit = shown[col.state] || BOARD_STEP;
        const rest = col.lines.length - limit;
        return (
          <section key={col.state} className="flex min-w-0 flex-col gap-2 rounded-2xl border border-line bg-surface-subtle p-2.5" aria-label={col.title}>
            <h3 className="flex items-center justify-between px-1.5 pt-1 text-[12.5px] font-black text-ink">
              {col.title}
              <span className="font-figure text-[12px] text-ink-muted">{col.lines.length}</span>
            </h3>
            {col.lines.length === 0 ? (
              <p className="px-1.5 py-6 text-center text-[12px] font-medium text-ink-faint">{emptyText}</p>
            ) : (
              <div className={`grid gap-2 ${columns.length === 1 ? "sm:grid-cols-2 lg:grid-cols-3" : ""}`}>
                {col.lines.slice(0, limit).map((l) => (
                  <div key={l.id}>{renderCard(l)}</div>
                ))}
              </div>
            )}
            {rest > 0 && (
              <button
                type="button"
                onClick={() => setShown((s) => ({ ...s, [col.state]: limit + BOARD_STEP }))}
                className="rounded-xl border border-line bg-surface px-3 py-2 text-[12px] font-black text-ink-body transition-colors hover:text-ink"
              >
                {isAr ? `اعرض كمان (${rest} باقي)` : `Show more (${rest} left)`}
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}
