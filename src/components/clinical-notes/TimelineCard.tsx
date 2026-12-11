"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Plus, Clock, CalendarDays, Inbox, ArrowDownWideNarrow, ArrowUpNarrowWide, MoveVertical, CalendarClock } from "lucide-react";
import Protect from "@/components/Protect";
import { Note, RelatedAppointment } from "./types";
import ServiceItem from "./ServiceItem";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import {
  GENERAL_GROUP_KEY,
  NO_NOTE_FILTER,
  NoteGroup,
  comingUpWords,
  filterNotes,
  groupNotesByVisit,
  insurerChips,
  isFiltering,
  moveItem,
  palmerToothText,
  planChipMaker,
  reorderedIndexes,
  sortNotes,
  type NoteFilter,
} from "./ordering";
import NotesFilters from "./NotesFilters";
import { NOT_BOOKED_WORDS, bookedWords, planVisitWords, type PlanDoc, type UpcomingVisit } from "@/lib/planBooking";
import ToothText from "@/components/teeth/ToothText";
import { teethLabel } from "@/lib/toothNumbering";
import { useToothNumbering } from "@/lib/useToothNumbering";

interface Props {
  services: Note[];
  appointments: RelatedAppointment[];
  onAddService: () => void;
  onEditService: (note: Note) => void;
  onDeleteService: (note: Note) => void;
  onMoveService: (note: Note) => void;
  onContinueService: (note: Note) => void;
  onCallReminderService?: (note: Note) => void;
  /** Persists a hand-arranged order. Only called while the timeline is in manual mode. */
  onReorder: (changes: { id: string; sortIndex: number }[]) => Promise<void> | void;
  /** Chair mode: no EGP chips on the cards. */
  hideMoney?: boolean;
  /** Chair mode: which notes the viewer may edit or delete; absent means all of them. */
  canEditNote?: (note: Note) => boolean;
  /** The lab order strip for a treatment, if it raised one. */
  renderLab?: (note: Note) => ReactNode;
  /** The patient's new plans: the "Plan · Visit" chip on cards from a plan job (part 9). */
  plans?: PlanDoc[];
  /** Plan visits still to do, shown on top as "Coming up" (part 9). */
  upcoming?: UpcomingVisit[];
}

export default function TimelineCard({
  services,
  appointments,
  onAddService,
  onEditService,
  onDeleteService,
  onMoveService,
  onContinueService,
  onCallReminderService,
  onReorder,
  hideMoney = false,
  canEditNote,
  renderLab,
  plans,
  upcoming = [],
}: Props) {
  const { language } = useLanguage();
  const { clinicalNoteSort, clinicalNoteGrouping, clinicalNoteDensity } = useUI();

  const isAr = language === "ar";
  const lang = isAr ? "ar" : "en";
  const compact = clinicalNoteDensity === "compact";
  const numbering = useToothNumbering();

  /**
   * Search and chips (part 9, W6): view-only, nothing saved. With no filter `shown` IS `services`,
   * so the order and the groups are exactly today's. While filtering, manual drag is off: arranging
   * a part of the list would rewrite every position from that part alone.
   */
  const [filter, setFilter] = useState<NoteFilter>(NO_NOTE_FILTER);
  const filtering = isFiltering(filter);
  // A Palmer clinic also finds a tooth by the label it sees ("UR6").
  const toothText = useMemo(() => palmerToothText(numbering), [numbering]);
  const shown = useMemo(() => filterNotes(services, filter, toothText), [services, filter, toothText]);
  // Each plan's visit schedule is built once for all the cards, not once per card.
  const planChipOf = useMemo(() => (plans ? planChipMaker(plans, lang) : null), [plans, lang]);
  const insurers = useMemo(() => insurerChips(services), [services]);
  const manual = clinicalNoteSort === "manual" && !filtering;

  const [dragId, setDragId] = useState<string | null>(null);

  const txt = {
    title: isAr ? "التاريخ الطبي والإجراءات" : "Clinical History & Procedures",
    subtitle: isAr ? "سجل زمني لجميع الإجراءات التي تمت للمريض" : "Chronological timeline of all procedures",
    addProcedure: isAr ? "إضافة إجراء جديد" : "Add New Procedure",
    emptyList: isAr ? "لا توجد إجراءات مسجلة بعد." : "No procedures recorded yet.",
    generalGroup: isAr ? "إجراءات غير مرتبطة بموعد" : "Not linked to a visit",
    visit: isAr ? "زيارة" : "Visit",
    manualHint: isAr
      ? "الترتيب اليدوي مفعّل — اسحب الإجراء أو استخدم الأسهم لترتيبه. الترتيب يظهر لكل من يفتح ملف المريض."
      : "Manual order is on — drag a service, or use the arrows, to arrange it. The order is what everyone opening this patient sees.",
    sortNewest: isAr ? "الأحدث أولاً" : "Newest first",
    sortOldest: isAr ? "الأقدم أولاً" : "Oldest first",
    sortManual: isAr ? "ترتيب يدوي" : "Manual order",
    changeInSettings: isAr ? "غيّره من الإعدادات ← واجهة الاستخدام" : "Change in Settings → Interface",
  };

  /**
   * The flat, ordered list. Grouping is layered on top of this rather than replacing it, so a
   * drag computes positions against one continuous sequence — otherwise moving a service to the
   * top of its group would collide with the indexes of the group above it.
   */
  const orderedNotes = useMemo(() => sortNotes(shown, clinicalNoteSort), [shown, clinicalNoteSort]);

  const groups: NoteGroup[] = useMemo(() => {
    if (clinicalNoteGrouping === "visit") return groupNotesByVisit(shown, appointments, clinicalNoteSort);
    return [{ key: "__all__", appointment: null, notes: orderedNotes, dateKey: 0 }];
  }, [shown, appointments, clinicalNoteGrouping, clinicalNoteSort, orderedNotes]);

  const applyOrder = (next: Note[]) => {
    const changes = reorderedIndexes(next);
    if (changes.length > 0) void onReorder(changes);
  };

  const moveByOffset = (noteId: string, offset: number) => {
    const from = orderedNotes.findIndex((n) => n.id === noteId);
    if (from === -1) return;
    applyOrder(moveItem(orderedNotes, from, from + offset));
  };

  const handleDrop = (targetId: string) => {
    if (!dragId || dragId === targetId) return;
    const from = orderedNotes.findIndex((n) => n.id === dragId);
    const to = orderedNotes.findIndex((n) => n.id === targetId);
    setDragId(null);
    if (from === -1 || to === -1) return;
    applyOrder(moveItem(orderedNotes, from, to));
  };

  const sortLabel =
    clinicalNoteSort === "manual" ? txt.sortManual : clinicalNoteSort === "oldest" ? txt.sortOldest : txt.sortNewest;
  const SortIcon = clinicalNoteSort === "manual" ? MoveVertical : clinicalNoteSort === "oldest" ? ArrowUpNarrowWide : ArrowDownWideNarrow;

  const formatDate = (raw?: string) => {
    if (!raw) return "";
    const d = new Date(`${raw}T00:00:00`);
    if (Number.isNaN(d.getTime())) return "";
    return d.toLocaleDateString(isAr ? "ar-EG" : "en-US", { day: "numeric", month: "short", year: "numeric" });
  };

  /**
   * The date shown beside a service.
   *
   * The treatment date the user picked always wins — createdAt only fills in when a note has no
   * date at all. Showing createdAt whenever it existed silently replaced a backdated procedure's
   * real date with today's, the moment it was typed in.
   */
  const displayDates = (note: Note) => {
    let displayDate = formatDate(note.date);
    const createdAtDate = note.createdAt && typeof note.createdAt.toDate === "function" ? note.createdAt.toDate() : null;

    if (!displayDate && createdAtDate) {
      displayDate = createdAtDate.toLocaleDateString(isAr ? "ar-EG" : "en-US", {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
    }

    // Only show a time when it belongs to the same calendar day as the displayed date — pairing
    // today's entry-time with a backdated date would suggest the treatment happened at that time.
    const displayTime =
      createdAtDate && createdAtDate.toISOString().slice(0, 10) === note.date
        ? createdAtDate.toLocaleTimeString(isAr ? "ar-EG" : "en-US", { hour: "2-digit", minute: "2-digit" })
        : "";

    return { displayDate, displayTime };
  };

  const renderService = (note: Note) => {
    const index = orderedNotes.findIndex((n) => n.id === note.id);
    return (
      <ServiceItem
        note={note}
        onEdit={onEditService}
        onDelete={onDeleteService}
        onMove={onMoveService}
        onContinue={onContinueService}
        onCallReminder={onCallReminderService}
        compact={compact}
        hideMoney={hideMoney}
        locked={canEditNote ? !canEditNote(note) : false}
        lab={renderLab?.(note)}
        planChip={planChipOf?.(note) ?? undefined}
        reorder={
          manual
            ? {
                onMoveUp: () => moveByOffset(note.id, -1),
                onMoveDown: () => moveByOffset(note.id, 1),
                canMoveUp: index > 0,
                canMoveDown: index > -1 && index < orderedNotes.length - 1,
              }
            : undefined
        }
      />
    );
  };

  return (
    /*
     * Phones (below `md`): this card already sits inside the patient file's tab card, and each
     * treatment inside it sat in a timeline column, in a framed wrapper, in its own card — four
     * boxes deep, leaving the treatment's name about half the screen to wrap in. Below `md` the
     * outer frame, the timeline rail and the wrapper go, and the treatment card is the one box.
     */
    <div className="bg-surface border border-line rounded-2xl shadow-sm hover:border-line-strong transition-colors overflow-hidden max-md:overflow-visible max-md:rounded-none max-md:border-0 max-md:shadow-none">
      {/* Header */}
      <div className="p-5 flex items-center justify-between border-b border-line gap-3 max-md:px-0 max-md:pt-0 max-md:pb-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 bg-surface border border-line rounded-xl flex items-center justify-center text-teal-500 shadow-sm shrink-0 max-md:hidden">
            <Clock size={18} />
          </div>
          <div className="min-w-0">
            {/* Wraps on a phone rather than cutting off at "Clinical Histor…". */}
            <h3 className="font-black text-ink text-lg md:truncate max-md:text-base max-md:leading-snug">{txt.title}</h3>
            <p className="text-[12px] font-semibold text-ink-muted md:truncate">{txt.subtitle}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {/* What arrangement is in force, so nobody wonders why the order changed. */}
          <span
            title={txt.changeInSettings}
            className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-surface border border-line text-[11px] font-bold text-ink-muted"
          >
            <SortIcon size={13} /> {sortLabel}
          </span>
          <Protect permission="clinical.edit">
            <button
              data-tour="clinical-add-procedure" onClick={onAddService}
              className="flex items-center gap-1.5 px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white font-bold text-sm rounded-xl transition-colors shadow-sm"
            >
              <Plus size={16} />
              <span className="hidden sm:inline">{txt.addProcedure}</span>
            </button>
          </Protect>
        </div>
      </div>

      {/* Timeline Content */}
      <div className={compact ? "p-4 sm:p-5 max-md:px-0 max-md:pb-0" : "p-5 sm:p-8 max-md:px-0 max-md:pb-0"}>
        {services.length > 0 && (
          <NotesFilters filter={filter} onChange={setFilter} insurers={insurers} shown={shown.length} total={services.length} isAr={isAr} />
        )}

        {/* Coming up (part 9, W6): plan visits still to do, from Active plans. Hidden while filtering. */}
        {upcoming.length > 0 && !filtering && (
          <section className="mb-6" aria-label={isAr ? "اللي جاي" : "Coming up"}>
            <h4 className="mb-2 flex items-center gap-2 text-[12px] font-bold uppercase tracking-wider text-ink-muted">
              <CalendarClock size={14} aria-hidden /> {isAr ? "اللي جاي" : "Coming up"}
            </h4>
            <div className="overflow-hidden rounded-xl border border-line bg-surface">
              {upcoming.map((v) => (
                <div
                  key={`${v.planId}:${v.visit}`}
                  aria-label={comingUpWords(v, lang)}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-4 py-3 last:border-b-0"
                >
                  <span className="text-[13.5px] font-bold text-ink">{planVisitWords(v.title, v.visit, lang)}</span>
                  <span className="min-w-0 flex-1 text-[13px] font-medium text-ink-body">
                    {v.items.map((it, i) => (
                      <span key={`${it.lineId}:${it.visit}`}>
                        {i > 0 && " · "}
                        {it.serviceName || (isAr ? "علاج" : "Treatment")}
                        {it.teeth.length > 0 && (
                          <span className="ms-1 text-ink-muted">
                            <ToothText text={teethLabel(it.teeth, numbering)} system={numbering} />
                          </span>
                        )}
                      </span>
                    ))}
                  </span>
                  <span
                    className={`shrink-0 rounded-full px-2.5 py-0.5 text-[12px] font-bold ${
                      v.booked ? "border border-line-strong bg-surface text-ink" : "bg-surface-muted text-ink-muted"
                    }`}
                  >
                    {v.booked ? bookedWords(v.booked.date, lang) : NOT_BOOKED_WORDS[lang]}
                  </span>
                </div>
              ))}
            </div>
          </section>
        )}

        {manual && services.length > 1 && (
          <p className="mb-4 text-[11px] font-bold text-teal-700 bg-teal-50 border border-teal-100 rounded-xl px-3 py-2 leading-relaxed">
            {txt.manualHint}
          </p>
        )}

        {orderedNotes.length === 0 ? (
          <div className="text-center py-10 bg-slate-50/50 rounded-xl border border-line border-dashed">
            <p className="text-sm font-medium text-slate-400">
              {filtering ? (isAr ? "مفيش علاجات بالبحث ده." : "No treatments match.") : txt.emptyList}
            </p>
          </div>
        ) : clinicalNoteGrouping === "visit" ? (
          <div className="space-y-6">
            {groups.map((group) => (
              <section key={group.key} className="rounded-2xl border border-line overflow-hidden max-md:overflow-visible max-md:rounded-none max-md:border-0">
                <header className="flex items-center gap-2.5 px-4 py-2.5 bg-surface-subtle border-b border-line max-md:flex-wrap max-md:gap-y-0.5 max-md:rounded-xl max-md:border max-md:px-3">
                  {group.key === GENERAL_GROUP_KEY ? (
                    <Inbox size={15} className="text-slate-400 shrink-0" />
                  ) : (
                    <CalendarDays size={15} className="text-teal-500 shrink-0" />
                  )}
                  <span className="text-sm font-bold text-slate-800 truncate">
                    {group.key === GENERAL_GROUP_KEY
                      ? txt.generalGroup
                      : `${txt.visit} — ${formatDate(group.appointment?.date) || "—"}`}
                  </span>
                  {group.appointment?.time && (
                    <span className="text-[11px] font-bold text-ink-muted shrink-0">{group.appointment.time}</span>
                  )}
                  {(group.appointment?.doctorName || group.appointment?.doctor) && (
                    <span className="text-[11px] font-bold text-slate-400 truncate">
                      Dr. {group.appointment.doctorName || group.appointment.doctor}
                    </span>
                  )}
                  <span className="ms-auto text-[11px] font-black text-slate-400 shrink-0">{group.notes.length}</span>
                </header>

                <div className={`p-3 max-md:px-0 ${compact ? "space-y-1.5" : "space-y-3"}`}>
                  {group.notes.map((note) => (
                    <div
                      key={note.id}
                      draggable={manual}
                      onDragStart={() => setDragId(note.id)}
                      onDragOver={(e) => manual && e.preventDefault()}
                      onDrop={() => handleDrop(note.id)}
                      onDragEnd={() => setDragId(null)}
                      className={dragId === note.id ? "opacity-40" : ""}
                    >
                      {renderService(note)}
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : (
          <div className="relative">
            {/* The continuous vertical line */}
            {!compact && <div className="absolute top-2 bottom-2 left-6 md:left-[120px] w-px bg-slate-200 max-md:hidden" />}

            <div className={compact ? "space-y-2" : "space-y-6"}>
              {orderedNotes.map((note) => {
                const { displayDate, displayTime } = displayDates(note);

                if (compact) {
                  return (
                    <div
                      key={note.id}
                      draggable={manual}
                      onDragStart={() => setDragId(note.id)}
                      onDragOver={(e) => manual && e.preventDefault()}
                      onDrop={() => handleDrop(note.id)}
                      onDragEnd={() => setDragId(null)}
                      className={`flex items-center gap-3 max-md:flex-col max-md:items-stretch max-md:gap-1 ${dragId === note.id ? "opacity-40" : ""}`}
                    >
                      <span className="w-[86px] shrink-0 text-[11px] font-bold text-ink-muted text-end max-md:w-auto max-md:text-start">
                        {displayDate}
                      </span>
                      <div className="flex-1 min-w-0">{renderService(note)}</div>
                    </div>
                  );
                }

                return (
                  <div
                    key={note.id}
                    draggable={manual}
                    onDragStart={() => setDragId(note.id)}
                    onDragOver={(e) => manual && e.preventDefault()}
                    onDrop={() => handleDrop(note.id)}
                    onDragEnd={() => setDragId(null)}
                    className={`relative flex flex-col md:flex-row gap-4 md:gap-8 group max-md:gap-1.5 ${
                      dragId === note.id ? "opacity-40" : ""
                    }`}
                  >
                    {/* Timestamp Section (Left) */}
                    <div className="md:w-[100px] shrink-0 pt-2 pl-12 md:pl-0 md:text-right flex flex-col max-md:flex-row max-md:items-baseline max-md:gap-2 max-md:pl-0 max-md:pt-0">
                      <span className="text-[15px] font-black text-ink">{displayDate}</span>
                      {displayTime && <span className="text-xs font-bold text-ink-muted">{displayTime}</span>}
                    </div>

                    {/* Timeline Node (Center Dot) */}
                    <div className="max-md:hidden absolute left-6 md:left-[120px] top-3 -translate-x-1/2 w-3 h-3 rounded-full border-2 border-white bg-teal-500 shadow-[0_0_0_2px_rgba(20,184,166,0.2)] group-hover:bg-teal-600 group-hover:scale-125 transition-all duration-300" />

                    {/* Content Section (Right) */}
                    <div className="flex-1 ml-12 md:ml-0 bg-surface rounded-xl border border-line shadow-sm hover:shadow-md hover:border-line-strong transition-all p-1 max-md:ml-0 max-md:border-0 max-md:p-0 max-md:shadow-none max-md:hover:shadow-none">
                      {renderService(note)}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
