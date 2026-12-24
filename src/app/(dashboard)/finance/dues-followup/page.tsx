"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { AlertCircle, ChevronDown, Loader2, MessageSquareText, Phone, RefreshCcw, Search, SlidersHorizontal, User, Wallet, X } from "lucide-react";
import { auth } from "@/lib/firebase";
import { useClinic } from "@/context/ClinicContext";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import PermissionGuard from "@/components/PermissionGuard";
import PageHeader, { headerButtonGhost } from "@/components/dashboard/PageHeader";
import QuickPaymentModal from "@/components/QuickPaymentModal";
import { currencyUnit } from "@/lib/currencyUnit";
import { applyDuesView, ORTHO_SERVICE, servicesOnList, type DuePatient, type DuesSort } from "@/lib/duesFollowup";

/**
 * Follow-up dues: the desk's call list for patients who still owe.
 *
 * Asked for by a clinic's desk: no clinic-wide totals, just each patient, what they owe per
 * service (the dropdown), and Call / File / Pay / Notes. The Collect dues page stays as it was.
 * Money is never written here: Pay opens the same payment pop-up the desk already uses.
 */

type Note = { id: string; patientId: string; text: string; at: string; byName: string };
type Loaded = { patients: DuePatient[]; notes: Record<string, Note[]>; today: string };

const PAGE = 40;

export default function DuesFollowupPage() {
  const { language, isRTL } = useLanguage();
  const { clinicId } = useClinic();
  const { showToast } = useUI();
  const isAr = language === "ar";

  const [data, setData] = useState<Loaded | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [sort, setSort] = useState<DuesSort>("oldest");
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [servicesOpen, setServicesOpen] = useState(false);
  const [shown, setShown] = useState(PAGE);

  const [open, setOpen] = useState<string | null>(null);
  const [notesFor, setNotesFor] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [payFor, setPayFor] = useState<{ id: string; name: string; phone: string } | null>(null);

  const txt = {
    eyebrow: isAr ? "المالية" : "Finance",
    title: isAr ? "متابعة المديونيات" : "Follow-up dues",
    subtitle: isAr ? "المرضى اللي عليهم فلوس للعيادة، وعليهم إيه في كل خدمة." : "Patients who still owe the clinic, and what they owe for each service.",
    search: isAr ? "ابحث بالاسم أو رقم التليفون..." : "Search by name or phone...",
    from: isAr ? "من" : "From",
    to: isAr ? "إلى" : "To",
    clearDates: isAr ? "مسح التاريخ" : "Clear dates",
    sortOldest: isAr ? "الأقدم أولاً" : "Oldest first",
    sortNewest: isAr ? "الأحدث أولاً" : "Newest first",
    sortName: isAr ? "بالاسم" : "By name",
    services: isAr ? "الخدمات" : "Services",
    servicesHint: isAr ? "شيل العلامة من الخدمة اللي مش عايزها تظهر." : "Untick a service to hide it.",
    showAll: isAr ? "إظهار الكل" : "Show all",
    hiddenCount: (n: number) => (isAr ? `${n.toLocaleString("ar-EG")} مخفية` : `${n} hidden`),
    ortho: isAr ? "تقويم (أقساط متأخرة)" : "Ortho (late instalments)",
    orthoShort: isAr ? "تقويم" : "Ortho",
    teeth: isAr ? "سن" : "Tooth",
    left: isAr ? "باقي" : "Left",
    of: isAr ? "من" : "of",
    owes: isAr ? "عليه" : "Owes",
    since: isAr ? "من يوم" : "Since",
    call: isAr ? "اتصال" : "Call",
    file: isAr ? "الملف" : "Profile",
    pay: isAr ? "دفع" : "Pay",
    notes: isAr ? "ملاحظات" : "Notes",
    noPhone: isAr ? "مفيش رقم" : "No phone",
    notePlaceholder: isAr ? "اكتب اللي حصل في المكالمة... مثلاً: وعد يدفع يوم السبت" : "What happened on the call... e.g. promised to pay Saturday",
    save: isAr ? "حفظ الملاحظة" : "Save note",
    noNotes: isAr ? "لسه مفيش ملاحظات." : "No notes yet.",
    saved: isAr ? "اتحفظت الملاحظة" : "Note saved",
    saveFailed: isAr ? "الملاحظة ما اتحفظتش" : "Could not save the note",
    empty: isAr ? "مفيش حد عليه فلوس. كله متحصّل." : "Nobody owes anything. Everything is collected.",
    noMatch: isAr ? "مفيش نتايج بالبحث أو الفلتر ده." : "No one matches this search or filter.",
    more: isAr ? "عرض المزيد" : "Show more",
    refresh: isAr ? "تحديث" : "Refresh",
    loading: isAr ? "بنحسب مين عليه إيه..." : "Working out who owes what...",
    by: isAr ? "بواسطة" : "by",
  };

  const nf = useMemo(() => new Intl.NumberFormat(isAr ? "ar-EG" : "en-US", { maximumFractionDigits: 0 }), [isAr]);
  const money = (n: number) => `${nf.format(Math.round(n))} ${currencyUnit("EGP", isAr)}`;
  const day = (ymd: string) => {
    if (!ymd) return "—";
    const [y, m, d] = ymd.split("-").map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(isAr ? "ar-EG" : "en-GB", { day: "numeric", month: "short", year: "numeric" });
  };
  const when = (iso: string) => (iso ? new Date(iso).toLocaleString(isAr ? "ar-EG" : "en-GB", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "");
  const serviceLabel = (s: string) => (s === ORTHO_SERVICE ? txt.orthoShort : s || (isAr ? "علاج" : "Treatment"));

  // The services a desk hides are remembered on this device, per clinic: hiding ortho once is enough.
  const hiddenKey = clinicId ? `duesFollowup.hidden.${clinicId}` : "";
  useEffect(() => {
    if (!hiddenKey) return;
    try {
      const raw = localStorage.getItem(hiddenKey);
      setHidden(new Set(raw ? (JSON.parse(raw) as string[]) : []));
    } catch {
      setHidden(new Set());
    }
  }, [hiddenKey]);
  const toggleService = (s: string) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      if (hiddenKey) localStorage.setItem(hiddenKey, JSON.stringify([...next]));
      return next;
    });
  };
  const showAllServices = () => {
    setHidden(new Set());
    if (hiddenKey) localStorage.removeItem(hiddenKey);
  };

  const load = useCallback(async () => {
    if (!clinicId) return;
    setLoading(true);
    setError("");
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error(isAr ? "انتهت الجلسة" : "Session expired");
      const res = await fetch(`/api/finance/dues-followup?clinicId=${encodeURIComponent(clinicId)}`, { headers: { Authorization: `Bearer ${token}` } });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || "Could not load the list");
      setData({ patients: json.patients, notes: json.notes || {}, today: json.today });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the list");
    } finally {
      setLoading(false);
    }
  }, [clinicId, isAr]);

  useEffect(() => {
    void load();
  }, [load]);

  const allServices = useMemo(() => (data ? servicesOnList(data.patients) : []), [data]);
  const rows = useMemo(
    () => (data ? applyDuesView(data.patients, { search, from, to, hidden, sort }) : []),
    [data, search, from, to, hidden, sort],
  );
  useEffect(() => setShown(PAGE), [search, from, to, hidden, sort]);

  const saveNote = async (patientId: string) => {
    const text = draft.trim();
    if (!text || !clinicId) return;
    setSaving(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch("/api/finance/dues-followup", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ clinicId, patientId, text }),
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || "failed");
      setData((d) => (d ? { ...d, notes: { ...d.notes, [patientId]: [json.note as Note, ...(d.notes[patientId] || [])] } } : d));
      setDraft("");
      showToast(txt.saved, "success");
    } catch {
      showToast(txt.saveFailed, "error");
    } finally {
      setSaving(false);
    }
  };

  const sortButtons: { key: DuesSort; label: string }[] = [
    { key: "oldest", label: txt.sortOldest },
    { key: "newest", label: txt.sortNewest },
    { key: "name", label: txt.sortName },
  ];
  // "·" reads as an Arabic zero (٠) beside Arabic digits: Arabic uses a comma.
  const sep = isAr ? "، " : " · ";
  const btn = "inline-flex items-center justify-center gap-1.5 min-h-11 px-3.5 rounded-xl text-sm font-bold border transition-colors";

  return (
    <PermissionGuard permission="access.finance">
      <div className="min-h-full pb-24 lg:pb-10 text-slate-800" dir={isRTL ? "rtl" : "ltr"}>
        <div className="max-w-[1100px] mx-auto p-4 md:p-6 space-y-4">
          <PageHeader eyebrow={txt.eyebrow} title={txt.title} subtitle={txt.subtitle} backHref="/finance">
            {/* On a phone the icon alone: the title needs the room. */}
            <button type="button" onClick={() => void load()} disabled={loading} aria-label={txt.refresh} className={`${headerButtonGhost} max-lg:w-9 max-lg:justify-center max-lg:border-line max-lg:bg-surface max-lg:px-0 max-lg:text-ink-body max-lg:hover:bg-surface-muted max-lg:hover:text-ink-body`}>
              {loading ? <Loader2 size={16} className="animate-spin" /> : <RefreshCcw size={16} />}
              <span className="max-lg:hidden">{txt.refresh}</span>
            </button>
          </PageHeader>

          {error && (
            <div className="flex items-start gap-3 bg-rose-50 border border-rose-200 rounded-2xl p-4">
              <AlertCircle size={18} className="text-rose-500 shrink-0 mt-0.5" />
              <p className="text-sm font-bold text-rose-700">{error}</p>
            </div>
          )}

          {/* Search, dates, sort, services */}
          <div className="bg-surface rounded-2xl border border-line p-3 md:p-4 shadow-sm space-y-3">
            <div className="relative">
              <Search size={18} className={`absolute top-1/2 -translate-y-1/2 text-slate-400 ${isRTL ? "right-3.5" : "left-3.5"}`} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={txt.search}
                className={`w-full min-h-12 rounded-xl border border-line bg-surface-subtle text-base font-semibold outline-none focus:border-slate-400 ${isRTL ? "pr-11 pl-3" : "pl-11 pr-3"}`}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-2 text-sm font-bold text-ink-muted">
                {txt.from}
                <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="min-h-11 rounded-xl border border-line bg-surface-subtle px-2 text-sm font-semibold" />
              </label>
              <label className="inline-flex items-center gap-2 text-sm font-bold text-ink-muted">
                {txt.to}
                <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="min-h-11 rounded-xl border border-line bg-surface-subtle px-2 text-sm font-semibold" />
              </label>
              {(from || to) && (
                <button type="button" onClick={() => { setFrom(""); setTo(""); }} className={`${btn} bg-surface border-line text-ink-muted hover:bg-surface-muted`}>
                  <X size={14} /> {txt.clearDates}
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-xl border border-line bg-surface-subtle p-1 gap-1">
                {sortButtons.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => setSort(s.key)}
                    className={`min-h-10 px-3 rounded-lg text-sm font-bold transition-colors ${sort === s.key ? "bg-slate-900 text-white" : "text-ink-body hover:bg-surface-muted"}`}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setServicesOpen((v) => !v)}
                className={`${btn} ${hidden.size > 0 ? "bg-amber-50 border-amber-200 text-amber-800" : "bg-surface border-line text-ink-body hover:bg-surface-muted"}`}
              >
                <SlidersHorizontal size={16} />
                {txt.services}
                {hidden.size > 0 && <span className="text-xs">({txt.hiddenCount(hidden.size)})</span>}
              </button>
            </div>

            {servicesOpen && (
              <div className="rounded-xl border border-line bg-surface-subtle p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-ink-muted">{txt.servicesHint}</p>
                  {hidden.size > 0 && (
                    <button type="button" onClick={showAllServices} className="text-xs font-black text-ink-body underline">
                      {txt.showAll}
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {[...allServices, ...[...hidden].filter((s) => !allServices.includes(s))].map((s) => {
                    const on = !hidden.has(s);
                    return (
                      <label key={s} className={`inline-flex items-center gap-2 min-h-10 px-3 rounded-lg border text-sm font-bold cursor-pointer ${on ? "bg-surface border-line text-ink" : "bg-surface-muted border-line text-slate-400 line-through"}`}>
                        <input type="checkbox" checked={on} onChange={() => toggleService(s)} className="w-4 h-4" />
                        {serviceLabel(s)}
                      </label>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* The list */}
          {loading && !data ? (
            <div className="flex items-center justify-center gap-2 py-16 text-ink-muted font-bold">
              <Loader2 size={18} className="animate-spin" /> {txt.loading}
            </div>
          ) : data && data.patients.length === 0 ? (
            <p className="text-center py-16 text-ink-muted font-bold">{txt.empty}</p>
          ) : data && rows.length === 0 ? (
            <p className="text-center py-16 text-ink-muted font-bold">{txt.noMatch}</p>
          ) : (
            <div className="space-y-3">
              {rows.slice(0, shown).map((p) => {
                const isOpen = open === p.patientId;
                const owes = p.items.reduce((s, i) => s + i.left, 0);
                const notes = data?.notes[p.patientId] || [];
                const notesOpen = notesFor === p.patientId;
                return (
                  <div key={p.patientId} className="bg-surface rounded-2xl border border-line shadow-sm overflow-hidden">
                    <div className="p-3 md:p-4 flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => setOpen(isOpen ? null : p.patientId)}
                        aria-expanded={isOpen}
                        className="flex-1 min-w-[200px] flex items-center gap-3 text-start"
                      >
                        <ChevronDown size={20} className={`shrink-0 text-slate-400 transition-transform ${isOpen ? "rotate-180" : ""}`} />
                        <span className="min-w-0">
                          <span className="block text-base md:text-lg font-black text-ink truncate">{p.name || (isAr ? "بدون اسم" : "No name")}</span>
                          <span className="block text-sm font-bold text-ink-muted mt-0.5">
                            {txt.owes} {money(owes)}{sep}{txt.since} {day(p.items[0]?.date || "")}
                          </span>
                          {notes[0] && (
                            <span className="block text-xs font-semibold text-amber-800 mt-1 truncate">
                              <MessageSquareText size={12} className="inline -mt-0.5 me-1" />
                              {notes[0].text}
                            </span>
                          )}
                        </span>
                      </button>

                      {/* Four buttons in one row, phone included. */}
                      <div className="grid grid-cols-4 gap-1.5 w-full sm:flex sm:w-auto sm:gap-2 [&>*]:px-2 sm:[&>*]:px-3.5">
                        {p.phone ? (
                          <a href={`tel:${p.phone}`} className={`${btn} bg-emerald-50 border-emerald-200 text-emerald-800 hover:bg-emerald-100`}>
                            <Phone size={16} /> {txt.call}
                          </a>
                        ) : (
                          <span className={`${btn} bg-surface-subtle border-line text-slate-400`}>
                            <Phone size={16} /> {txt.noPhone}
                          </span>
                        )}
                        <Link href={`/patients/${p.patientId}?tab=finance`} className={`${btn} bg-surface border-line text-ink-body hover:bg-surface-muted`}>
                          <User size={16} /> {txt.file}
                        </Link>
                        <button
                          type="button"
                          onClick={() => setPayFor({ id: p.patientId, name: p.name, phone: p.phone })}
                          className={`${btn} bg-slate-900 border-slate-900 text-white hover:bg-slate-800`}
                        >
                          <Wallet size={16} /> {txt.pay}
                        </button>
                        <button
                          type="button"
                          onClick={() => { setNotesFor(notesOpen ? null : p.patientId); setDraft(""); }}
                          className={`${btn} ${notesOpen ? "bg-amber-100 border-amber-300 text-amber-900" : "bg-amber-50 border-amber-200 text-amber-800 hover:bg-amber-100"}`}
                        >
                          <MessageSquareText size={16} /> {txt.notes}
                          {notes.length > 0 && <span className="text-xs">({nf.format(notes.length)})</span>}
                        </button>
                      </div>
                    </div>

                    {/* What they owe, service by service */}
                    {isOpen && (
                      <div className="border-t border-line bg-surface-subtle divide-y divide-line">
                        {p.items.map((it) => (
                          <div key={it.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-sm">
                            <div className="min-w-0">
                              <p className="font-bold text-ink truncate">
                                {it.kind === "ortho" ? txt.ortho : serviceLabel(it.service)}
                                {it.teeth && <span className="text-ink-muted font-semibold">{sep}{txt.teeth} {it.teeth}</span>}
                              </p>
                              <p className="text-xs font-semibold text-ink-muted">{day(it.date)}</p>
                            </div>
                            <div className="text-end shrink-0">
                              <p className="font-black text-ink">{txt.left} {money(it.left)}</p>
                              {it.kind === "treatment" && it.price > it.left + 0.5 && (
                                <p className="text-xs font-semibold text-ink-muted">{txt.of} {money(it.price)}</p>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Notes: added, never written over */}
                    {notesOpen && (
                      <div className="border-t border-line p-3 md:p-4 space-y-3 bg-amber-50/40">
                        <textarea
                          value={draft}
                          onChange={(e) => setDraft(e.target.value)}
                          placeholder={txt.notePlaceholder}
                          rows={2}
                          maxLength={1000}
                          className="w-full rounded-xl border border-line bg-surface p-3 text-base font-semibold outline-none focus:border-slate-400"
                        />
                        <button
                          type="button"
                          onClick={() => void saveNote(p.patientId)}
                          disabled={saving || !draft.trim()}
                          className={`${btn} bg-slate-900 border-slate-900 text-white hover:bg-slate-800 disabled:opacity-40`}
                        >
                          {saving && <Loader2 size={16} className="animate-spin" />} {txt.save}
                        </button>
                        {notes.length === 0 ? (
                          <p className="text-sm font-semibold text-ink-muted">{txt.noNotes}</p>
                        ) : (
                          <ul className="space-y-2">
                            {notes.map((n) => (
                              <li key={n.id} className="rounded-xl bg-surface border border-line p-3">
                                <p className="text-sm font-semibold text-ink whitespace-pre-wrap">{n.text}</p>
                                <p className="text-xs font-semibold text-ink-muted mt-1">
                                  {when(n.at)}
                                  {n.byName && `${sep}${txt.by} ${n.byName}`}
                                </p>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
              {rows.length > shown && (
                <button type="button" onClick={() => setShown((n) => n + PAGE)} className={`${btn} w-full bg-surface border-line text-ink-body hover:bg-surface-muted`}>
                  {txt.more}
                </button>
              )}
            </div>
          )}
        </div>

        <QuickPaymentModal
          isOpen={!!payFor}
          onClose={() => setPayFor(null)}
          onSave={() => void load()}
          patients={[]}
          preSelectedPatient={payFor}
        />
      </div>
    </PermissionGuard>
  );
}
