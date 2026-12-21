"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, MessagesSquare } from "lucide-react";
import { auth } from "@/lib/firebase";
import { getGlobalClinicId } from "@/lib/db-utils";
import { useLanguage } from "@/context/LanguageContext";

/**
 * One switch: should the bot also answer the clinic's Facebook page and Instagram messages?
 *
 * The page itself is linked once by us (the same link the ads leads use). Until then the card
 * says so in a line and shows no switch, so nobody flips something that cannot work yet.
 */

interface Status {
  linked: boolean;
  pageName?: string;
  igUsername?: string;
  instagram?: boolean;
  enabled?: boolean;
}

export default function SocialMessagingCard() {
  const { language } = useLanguage();
  const isAr = language === "ar";
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const call = useCallback(async (init?: RequestInit) => {
    const token = await auth.currentUser?.getIdToken();
    const clinicId = getGlobalClinicId() || "";
    const url = init ? "/api/admin/meta-social-config" : `/api/admin/meta-social-config?clinicId=${encodeURIComponent(clinicId)}`;
    const res = await fetch(url, {
      ...init,
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.ok === false) throw new Error(String(data?.error || "Failed"));
    return data;
  }, []);

  useEffect(() => {
    call()
      .then((d) => setStatus(d as Status))
      .catch((e) => setError(e instanceof Error ? e.message : "Failed"));
  }, [call]);

  const toggle = async () => {
    if (!status?.linked || busy) return;
    setBusy(true);
    setError("");
    try {
      const d = await call({ method: "POST", body: JSON.stringify({ clinicId: getGlobalClinicId() || "", enabled: !status.enabled }) });
      setStatus((s) => ({ ...(s || { linked: true }), enabled: d.enabled === true, igUsername: d.igUsername ?? s?.igUsername, instagram: d.instagram ?? s?.instagram }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const on = status?.enabled === true;

  return (
    <section className="mt-6 rounded-2xl xl:rounded-3xl bg-surface border border-line shadow-sm ring-1 ring-line p-5 xl:p-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-2.5 min-w-0">
          <MessagesSquare size={18} className="mt-0.5 shrink-0" style={{ color: "#0866ff" }} />
          <div className="min-w-0">
            <h3 className="text-sm font-black text-ink">{isAr ? "رسايل فيسبوك وإنستجرام" : "Facebook & Instagram messages"}</h3>
            <p className="text-xs text-ink-muted font-medium mt-1 leading-relaxed max-w-xl">
              {!status
                ? isAr ? "بنشوف الصفحة…" : "Checking the page…"
                : !status.linked
                  ? isAr
                    ? "صفحة فيسبوك العيادة لسه مش مربوطة. كلمنا وهنربطها."
                    : "The clinic's Facebook page is not linked yet. Contact us to link it."
                  : on
                    ? isAr
                      ? "شغال: البوت بيرد على رسايل الصفحة وإنستجرام بنفس قواعد واتساب. الرسايل بتظهر في المحادثات بعلامة FB أو IG."
                      : "On: the bot answers the page and Instagram with the same rules as WhatsApp. Chats show an FB or IG mark."
                    : isAr
                      ? "مقفول: الرسايل بتوصل وبتظهر في المحادثات، بس البوت مش بيرد عليها."
                      : "Off: messages still arrive in Chats, but the bot does not answer them."}
            </p>
            {status?.linked && (
              <p className="text-xs font-bold text-ink mt-2" dir="auto">
                {status.pageName || (isAr ? "صفحة فيسبوك" : "Facebook page")}
                {status.igUsername ? ` · @${status.igUsername}` : status.enabled && !status.instagram ? (isAr ? " · مفيش إنستجرام مربوط بالصفحة" : " · no Instagram on this page") : ""}
              </p>
            )}
            {error && <p className="text-xs font-bold text-danger mt-2">{error}</p>}
          </div>
        </div>
        {status?.linked ? (
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-label={isAr ? "رد البوت على فيسبوك وإنستجرام" : "Bot answers Facebook and Instagram"}
            onClick={() => void toggle()}
            disabled={busy}
            className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${on ? "bg-accent" : "bg-surface-muted"}`}
          >
            {busy ? (
              <Loader2 size={14} className="absolute inset-0 m-auto animate-spin text-ink" />
            ) : (
              <span className={`absolute top-1 h-6 w-6 rounded-full bg-surface shadow-sm transition-all ${on ? "start-7" : "start-1"}`} />
            )}
          </button>
        ) : !status && !error ? (
          <Loader2 size={18} className="animate-spin text-ink-muted" />
        ) : null}
      </div>
    </section>
  );
}
