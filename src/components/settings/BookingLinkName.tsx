"use client";

import { useState } from "react";
import { Loader2, Pencil } from "lucide-react";
import { auth } from "@/lib/firebase";
import { useClinic } from "@/context/ClinicContext";
import { useLanguage } from "@/context/LanguageContext";
import { useUI } from "@/context/UIContext";
import { BOOKING_SLUG_MAX, bookingSlugProblem, normalizeBookingSlug, suggestBookingSlug } from "@/lib/bookingLink";

/**
 * "Change the link's name": turns /book/<random id> into /book/<a name the clinic picks>.
 * Shown under the booking link in Settings → Online booking and in the setup wizard. The old
 * link keeps working after a rename, so nothing already shared breaks. Admins only (the route
 * checks); the clinic document updates live through ClinicContext.
 */
export default function BookingLinkName({ className = "", dark = false }: { className?: string; dark?: boolean }) {
  const { clinicId, clinic, isAdmin } = useClinic();
  const { language } = useLanguage();
  const { showToast } = useUI();
  const ar = language === "ar";
  const current = clinic?.bookingSlug || "";
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);

  if (!isAdmin || !clinicId) return null;

  const problems: Record<string, string> = {
    short: ar ? "الاسم لازم ٣ حروف على الأقل." : "Use at least 3 letters.",
    long: ar ? `الاسم أطول من ${BOOKING_SLUG_MAX} حرف.` : `Keep it under ${BOOKING_SLUG_MAX} letters.`,
    reserved: ar ? "الاسم ده محجوز. جرّب اسم تاني." : "That name is reserved. Try another.",
    looks_like_id: ar ? "حط شرطة (-) في الاسم." : "Add a dash (-) to the name.",
    taken: ar ? "عيادة تانية واخدة الاسم ده. جرّب اسم تاني." : "Another clinic has that name. Try another.",
    failed: ar ? "مقدرناش نحفظ. جرّب تاني." : "Couldn't save. Try again.",
  };

  const start = () => {
    setValue(current || suggestBookingSlug(clinic?.name || ""));
    setOpen(true);
  };

  const save = async () => {
    const slug = normalizeBookingSlug(value);
    const problem = slug ? bookingSlugProblem(slug) : null;
    if (problem) return showToast(problems[problem], "error");
    setSaving(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch("/api/clinic/booking-link", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ clinicId, slug }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.ok) {
        showToast(problems[data?.code] || problems.failed, "error");
        return;
      }
      showToast(ar ? "اسم الرابط اتغيّر" : "Link name saved", "success");
      setOpen(false);
    } catch {
      showToast(problems.failed, "error");
    } finally {
      setSaving(false);
    }
  };

  const muted = dark ? "text-white/70 hover:text-white" : "text-ink-muted hover:text-ink";

  if (!open) {
    return (
      <button type="button" onClick={start} className={`inline-flex items-center gap-1.5 text-[13px] font-bold ${muted} ${className}`}>
        <Pencil size={13} />
        {current ? (ar ? "غيّر اسم الرابط" : "Change the link's name") : ar ? "خلّي الرابط باسم عيادتك" : "Give the link your clinic's name"}
      </button>
    );
  }

  return (
    <div className={`space-y-2 ${className}`}>
      <div className="flex items-stretch gap-2" dir="ltr">
        <span className={`self-center text-[13px] font-bold ${dark ? "text-white/60" : "text-ink-muted"}`}>/book/</span>
        <input
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value.toLowerCase())}
          placeholder="my-clinic"
          maxLength={BOOKING_SLUG_MAX}
          className="min-w-0 flex-1 rounded-xl border border-line bg-surface px-3 py-2 text-sm font-bold text-ink outline-none focus:border-accent"
        />
      </div>
      <p className={`text-[12px] font-medium ${dark ? "text-white/60" : "text-ink-faint"}`}>
        {ar
          ? "حروف إنجليزي وأرقام وشرطة بس. الرابط القديم هيفضل شغال."
          : "English letters, numbers and dashes only. The old link keeps working."}
      </p>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-xl bg-accent px-4 py-2 text-sm font-black text-ink hover:bg-accent-strong disabled:opacity-50"
        >
          {saving && <Loader2 size={14} className="animate-spin" />}
          {ar ? "حفظ" : "Save"}
        </button>
        <button type="button" onClick={() => setOpen(false)} disabled={saving} className={`text-sm font-bold ${muted}`}>
          {ar ? "إلغاء" : "Cancel"}
        </button>
      </div>
    </div>
  );
}
