"use client";

import { useState, useEffect, useCallback, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Search, Phone, MapPin, UserX, Loader2, Facebook, Instagram, Users, ChevronRight } from "lucide-react";
import { db } from "@/lib/firebase";
import { collection, getDocs, query, orderBy, limit, startAfter } from "firebase/firestore";
import { loadPatients } from "@/lib/patientList";
import NewPatientModal from "@/components/NewPatientModal";
import { patientMatchesSearch } from "@/lib/flexibleSearch";
import { useLanguage } from "@/context/LanguageContext";
import PermissionGuard from "@/components/PermissionGuard";
import PageHeader, { headerButtonPrimary } from "@/components/dashboard/PageHeader";
import Protect from "@/components/Protect";
import { useActiveBranch } from "@/lib/useActiveBranch";
import BranchSelector from "@/components/shared/BranchSelector";
import { getClinicCollection, getClinicDoc } from "@/lib/db-utils";
import { foldArabicDigits } from "@/lib/phoneNumber";

const PAGE_SIZE = 15;

const getAvatarStyle = (name: string) => {
  const styles = [
    'bg-blue-100 text-blue-700',
    'bg-teal-100 text-teal-700',
    'bg-indigo-100 text-indigo-700',
    'bg-violet-100 text-violet-700',
    'bg-sky-100 text-sky-700',
  ];
  const charCode = name.charCodeAt(0) || 0;
  return `${styles[charCode % styles.length]} shadow-sm border border-white/60`;
};

export default function PatientsPage() {
  const { language, isRTL } = useLanguage();
  const router = useRouter();
  const { branches, allowedBranches, activeBranchId, setActiveBranchId, canChooseAll } = useActiveBranch();
  
  const [patients, setPatients] = useState<any[]>([]);
  const [searchTerm, setSearchTerm] = useState("");
  const [isModalOpen, setIsModalOpen] = useState(false);

  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [lastVisible, setLastVisible] = useState<any>(null);
  const [hasMore, setHasMore] = useState(true);
  const latestRun = useRef(0);

  const t = {
    en: { 
      title: "Patients",
      addBtn: "New Patient", 
      searchPlaceholder: "Search name or phone...", 
      loading: "Loading directory...", 
      noPatients: "Directory is empty",
      loadMore: "Load More Patients",
      call: "Call"
    },
    ar: { 
      title: "المرضى",
      addBtn: "مريض جديد", 
      searchPlaceholder: "بحث بالاسم أو الهاتف...", 
      loading: "جاري تحميل الدليل...", 
      noPatients: "الدليل فارغ",
      loadMore: "تحميل المزيد",
      call: "اتصال بـ"
    }
  }[language];

  const fetchPatients = useCallback(async (isLoadMore = false, currentLastVisible = null) => {
    if (!isLoadMore) setLoading(true);
    else setLoadingMore(true);

    // Only the newest question may answer: the plain first page can arrive after a quick search.
    const run = ++latestRun.current;
    try {
      const rawSearch = searchTerm.trim();

      // Names and phones both filter in the browser: phones are stored "+20\u2026" but typed "01\u2026",
      // and a Firestore prefix query can match neither the other form nor digits mid-number.
      // loadPatients() downloads the whole list once and keeps it live, so typing on costs nothing.
      if (rawSearch) {
          const everyone = await loadPatients();
          if (run !== latestRun.current) return;
          setPatients(everyone.filter((p) =>
            patientMatchesSearch(rawSearch, String(p.name || ""), p.phone ? String(p.phone) : undefined)
          ));
          setLastVisible(null);
          setHasMore(false);
          return;
      }

      const after = isLoadMore && currentLastVisible ? [startAfter(currentLastVisible)] : [];
      const snap = await getDocs(query(getClinicCollection("patients"), orderBy("name", "asc"), ...after, limit(PAGE_SIZE)));
      if (run !== latestRun.current) return;
      const data = snap.docs.map(doc => ({ id: doc.id, ...(doc.data() as any) }));

      if (isLoadMore) setPatients(prev => [...prev, ...data]);
      else setPatients(data);
      
      setLastVisible(snap.docs[snap.docs.length - 1]);
      setHasMore(snap.docs.length === PAGE_SIZE);
    } catch (error) { 
        console.error("Fetch Error:", error); 
    } finally { 
        if (run === latestRun.current) {
          setLoading(false);
          setLoadingMore(false);
        }
    }
  }, [searchTerm]);

  useEffect(() => {
    const delayDebounceFn = setTimeout(() => {
      setLastVisible(null); 
      fetchPatients(false, null);
    }, 500);
    return () => clearTimeout(delayDebounceFn);
  }, [searchTerm, fetchPatients]);

  const renderSourceBadge = (source?: string) => {
      const s = (source || "").toLowerCase();
      if (s.includes("facebook") || s.includes("fb")) return <div className="absolute -bottom-0.5 -right-0.5 bg-surface p-[1.5px] rounded-full shadow-sm border border-slate-100"><Facebook size={8} className="text-accent fill-blue-600" /></div>;
      if (s.includes("instagram") || s.includes("insta")) return <div className="absolute -bottom-0.5 -right-0.5 bg-surface p-[1.5px] rounded-full shadow-sm border border-slate-100"><Instagram size={8} className="text-pink-600" /></div>;
      if (s.includes("friend") || s.includes("refer") || s.includes("patient")) return <div className="absolute -bottom-0.5 -right-0.5 bg-surface p-[1.5px] rounded-full shadow-sm border border-slate-100"><Users size={8} className="text-emerald-600" /></div>;
      return null;
  };

  return (
    <PermissionGuard permission="access.patients">
      <div className="min-h-full bg-white pb-24 lg:pb-10 font-sans text-slate-800 selection:bg-accent-soft selection:text-ink">
        
        {/* The title and "add patient" moved up into the layout's black band. The search box
            stayed here and stayed sticky: it filters the list directly underneath it, so it
            belongs with the list rather than with the chrome. The language switch and the bell
            that used to sit alongside the title are gone — both live in the top bar now, and
            that bell was decorative: a permanent red dot on a button that did nothing. */}
        <PageHeader title={t.title}>
          {/* Which branch's figures these are; the same remembered choice as the dashboard. Nothing for a single-site clinic. */}
          <BranchSelector branches={branches} allowed={allowedBranches} value={activeBranchId} onChange={setActiveBranchId} allowAll={canChooseAll} compact />
          <Protect permission="patients.add">
            <button onClick={() => setIsModalOpen(true)} data-tour="patients-add" aria-label={t.addBtn} className={headerButtonPrimary}>
              <Plus size={16} strokeWidth={3} />
              <span className="hidden sm:inline">{t.addBtn}</span>
            </button>
          </Protect>
        </PageHeader>

        <div className="sticky top-0 z-40 bg-white/90 backdrop-blur-xl border-b border-slate-100 shadow-sm transition-all">
           <div className="max-w-[1600px] mx-auto w-full px-4 py-3">
              <div className="relative w-full group shadow-sm">
                 <div className="absolute inset-y-0 start-0 ps-3.5 flex items-center pointer-events-none">
                    <Search size={16} className="text-slate-400 group-focus-within:text-ink transition-colors" />
                 </div>
                  <input
                    type="text"
                    placeholder={t.searchPlaceholder} data-tour="patients-search"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="block w-full ps-10 pe-4 py-3 bg-surface-subtle hover:bg-surface-muted border border-line focus:border-ink focus:bg-white rounded-2xl text-sm font-bold text-slate-800 placeholder-slate-400 transition-all outline-none"
                 />
              </div>
           </div>
        </div>

        {/* MAIN PATIENTS CONTENT - Expanded to max-w-[1600px] */}
        <div className="max-w-[1600px] mx-auto p-4 pt-6 space-y-3 animate-in fade-in">
          
          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 md:gap-4">
              {[...Array(6)].map((_, i) => (
                <div key={i} className="flex items-center bg-surface p-3 sm:p-4 rounded-[1.25rem] border border-slate-200/60 shadow-sm animate-pulse w-full">
                  <div className="flex items-center w-full pl-2 sm:pl-3 gap-4">
                    <div className="flex items-center gap-3 flex-1">
                      <div className="w-8 h-8 sm:w-10 sm:h-10 rounded-full bg-slate-200 shrink-0"></div>
                      <div className="flex flex-col gap-2 w-full">
                        <div className="h-4 bg-slate-200 rounded-md w-2/3"></div>
                        <div className="h-3 bg-slate-200 rounded-md w-1/3"></div>
                      </div>
                    </div>
                    <div className="flex items-center gap-4 shrink-0">
                      <div className="hidden sm:flex flex-col items-end gap-2 w-20">
                         <div className="h-3 bg-slate-200 rounded-md w-full"></div>
                      </div>
                      <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-slate-200 shrink-0"></div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : patients.length > 0 ? (
            <>
              {/* PREMIUM DATA TABLE (Desktop) */}
              <div className="hidden md:block bg-white border border-slate-200 shadow-sm rounded-[1.5rem] overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-start border-collapse whitespace-nowrap">
                    <thead>
                      <tr className="border-b-2 border-slate-200 bg-slate-100/80">
                        <th className="py-4 px-6 text-[11px] font-bold text-slate-600 uppercase tracking-widest text-center">{language === 'ar' ? 'المريض' : 'Patient'}</th>
                        <th className="py-4 px-6 text-[11px] font-bold text-slate-600 uppercase tracking-widest text-center">{language === 'ar' ? 'رقم الهاتف' : 'Phone'}</th>
                        <th className="py-4 px-6 text-[11px] font-bold text-slate-600 uppercase tracking-widest text-center">{language === 'ar' ? 'العنوان' : 'Address'}</th>
                        <th className="py-4 px-6 text-[11px] font-bold text-slate-600 uppercase tracking-widest text-end">{language === 'ar' ? 'إجراء' : 'Action'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {patients.map((p, index) => (
                        <tr
                          key={p.id}
                          data-tour="patient-row"
                          onClick={() => router.push(`/patients/${p.id}`)}
                          className="group hover:bg-slate-50 transition-all duration-300 cursor-pointer hover:shadow-sm"
                          style={{ animationDelay: `${(index % PAGE_SIZE) * 30}ms`, animationFillMode: 'both' }}
                        >
                          <td className="py-4 px-6">
                            <div className="flex items-center gap-4 w-[260px] mx-auto text-start">
                              <div className="relative shrink-0 transition-transform duration-300 group-hover:scale-105">
                                <div className={`w-11 h-11 rounded-full ${getAvatarStyle(p.name)} flex items-center justify-center font-black text-base`}>
                                  {p.name.charAt(0).toUpperCase()}
                                </div>
                                {renderSourceBadge(p.referral || p.source)}
                              </div>
                              <h3 className="text-base font-bold text-slate-800 tracking-tight capitalize group-hover:text-slate-900 transition-colors min-w-0 truncate">
                                {p.name}
                              </h3>
                            </div>
                          </td>
                          <td className="py-4 px-6 text-center">
                            <span className="text-sm font-semibold text-slate-600" dir="ltr">
                              {p.phone || "---"}
                            </span>
                          </td>
                          <td className="py-4 px-6">
                            <div className="flex items-center justify-center gap-1.5 text-sm font-medium text-slate-500">
                              {p.address ? (
                                <>
                                  <MapPin size={16} className="text-slate-400" />
                                  <span className="truncate max-w-[200px] xl:max-w-[300px]">{p.address}</span>
                                </>
                              ) : (
                                <span className="text-slate-300 italic">--</span>
                              )}
                            </div>
                          </td>
                          <td className="py-4 px-6 text-end">
                            <div className="inline-flex w-9 h-9 rounded-full bg-slate-50 items-center justify-center border border-slate-200 group-hover:bg-slate-900 group-hover:border-slate-800 group-hover:shadow-md transition-all duration-300">
                              <ChevronRight size={18} strokeWidth={2.5} className={`text-slate-400 group-hover:text-white ${isRTL ? "rotate-180" : ""}`} />
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* MOBILE LIST */}
              {/* Same data-tour as the desktop rows above. The tutorial overlay walks every match
                  and takes the first with a real rect, so the display:none half is skipped. */}
              {/* Compact rows, about 64px each: twice as many patients per screen as the old cards.
                  The name wraps to two lines instead of cutting off, the number sits under it,
                  and the phone icon is a real call button — a sibling of the row's link, since a
                  link cannot hold another link. Balance and next visit are not shown: the list
                  reads only the patient documents, and the `balance` field on them is a stale
                  leftover (see bookingService), not a figure to show. */}
              <div className="md:hidden flex flex-col divide-y divide-slate-100 rounded-[1.25rem] border border-slate-200 bg-white shadow-sm overflow-hidden">
                {patients.map((p) => {
                  // Folded first: numbers typed on an Arabic keyboard are stored as ٠١٢…, and
                  // stripping non-digits straight away would leave an empty tel: link.
                  const dial = foldArabicDigits(String(p.phone || "")).replace(/[^\d+]/g, "");
                  return (
                  <div key={p.id} className="flex items-center gap-2 pe-2 min-h-16">
                    <Link
                       href={`/patients/${p.id}`} data-tour="patient-row"
                       className="flex flex-1 min-w-0 items-center gap-3 ps-3 py-2.5 outline-none active:bg-slate-50 transition-colors"
                    >
                        <div className="relative shrink-0">
                            <div className={`w-10 h-10 rounded-full ${getAvatarStyle(p.name)} flex items-center justify-center font-black text-base`}>
                                {p.name.charAt(0).toUpperCase()}
                            </div>
                            {renderSourceBadge(p.referral || p.source)}
                        </div>
                        <div className="flex flex-col min-w-0">
                            <h3 className="text-[15px] font-black text-slate-800 tracking-tight leading-snug line-clamp-2 break-words capitalize">
                                {p.name}
                            </h3>
                            {p.phone && (
                              <span className="self-start max-w-full text-xs font-semibold text-slate-500 truncate" dir="ltr">
                                {p.phone}
                              </span>
                            )}
                        </div>
                    </Link>
                    {/\d/.test(dial) && (
                      <a
                        href={`tel:${dial}`}
                        aria-label={`${t.call} ${p.name}`}
                        className="size-10 shrink-0 rounded-full bg-slate-50 flex items-center justify-center border border-slate-200 text-slate-500 active:bg-slate-100"
                      >
                        <Phone size={16} />
                      </a>
                    )}
                  </div>
                  );
                })}
              </div>

              {!loading && hasMore && (
                  <div className="flex justify-center pt-6 pb-10">
                      <button 
                          onClick={() => fetchPatients(true, lastVisible)} 
                          disabled={loadingMore}
                          className="bg-surface border border-line text-ink-body hover:text-ink hover:shadow-md px-8 py-3 rounded-full font-bold text-xs uppercase tracking-widest transition-all flex items-center gap-2 disabled:opacity-50 active:scale-95"
                      >
                          {loadingMore ? <><Loader2 size={14} className="animate-spin text-accent-soft" /> Loading...</> : t.loadMore}
                      </button>
                  </div>
              )}
            </>
          ) : (
              <div className="flex flex-col items-center justify-center py-24 bg-surface rounded-[2rem] border border-slate-200/60 shadow-sm border-dashed">
                  <div className="w-16 h-16 bg-surface-subtle rounded-full flex items-center justify-center mb-4">
                      <UserX size={24} className="text-slate-400" />
                  </div>
                  <p className="text-base font-black text-ink">{t.noPatients}</p>
                  <p className="text-ink-muted text-sm mt-1 font-medium">{language === "ar" ? "جرّب تدوّر بكلمة تانية أو بالرقم." : "Try another word, or the phone number."}</p>
              </div>
          )}
          
          <NewPatientModal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} onSuccess={() => { setLastVisible(null); fetchPatients(false, null); }} />
        </div>
      </div>
    </PermissionGuard>
  );
}