"use client";

import { useState } from "react";
import { Check, Copy, KeyRound, Loader2, RefreshCw } from "lucide-react";
import { freeRefusalText } from "@/lib/freePlan";
import { auth } from "@/lib/firebase";

/**
 * Link the clinic's WhatsApp with an 8-letter code instead of a QR.
 *
 * A clinic that signs up on its phone cannot point that same phone's camera at its own screen,
 * so the QR was a dead end there. WhatsApp's other way in: Linked devices → Link a device →
 * "Link with phone number instead", which asks for a code. This asks the gateway for that code
 * (`/api/admin/wapilot-config/gateway`, action `pair`) and shows it big, with the taps to get there.
 *
 * Used only once the clinic's line is on the gateway and waiting to be linked (`state: "qr"`).
 * A code lives as long as the gateway's waiting socket — a couple of minutes — so when the parent's
 * poll stops reporting it, this offers a new one. `onData` hands the route's answer back to the
 * parent so the card it sits in moves on the moment the phone links.
 */
export default function LinkByCode({
  clinicId,
  pairingCode,
  ar,
  onData,
}: {
  clinicId: string | null | undefined;
  /** The code the gateway is holding right now, from the parent's poll; null once it expired. */
  pairingCode: string | null | undefined;
  ar: boolean;
  onData: (data: Record<string, unknown>) => void;
}) {
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [asked, setAsked] = useState(false);
  const [copied, setCopied] = useState(false);

  const t = {
    phoneLabel: ar ? "رقم واتساب العيادة" : "The clinic's WhatsApp number",
    phonePlaceholder: "01001234567",
    getCode: ar ? "هات الكود" : "Get the code",
    newCode: ar ? "كود جديد" : "New code",
    yourCode: ar ? "الكود بتاعك" : "Your code",
    copy: ar ? "انسخ" : "Copy",
    copied: ar ? "اتنسخ" : "Copied",
    expired: ar ? "الكود انتهى. اطلب كود جديد." : "The code expired. Get a new one.",
    steps: ar
      ? [
          "هيوصلك إشعار من واتساب على الموبايل — اضغط عليه.",
          "لو الإشعار موصلش: افتح واتساب ← الأجهزة المرتبطة ← ربط جهاز ← «الربط برقم الهاتف بدلاً من ذلك».",
          "اكتب الكود ده.",
        ]
      : [
          "WhatsApp will send a notification to the phone — tap it.",
          "No notification? Open WhatsApp → Linked devices → Link a device → \"Link with phone number instead\".",
          "Type this code.",
        ],
    hint: ar
      ? "الكود بيفضل شغال دقيقتين تقريباً."
      : "The code works for about two minutes.",
    failed: ar ? "حصلت مشكلة. جرّب تاني." : "Something went wrong. Try again.",
    badPhone: ar ? "اكتب رقم الواتساب صح، زي 01001234567" : "Enter the WhatsApp number, e.g. 01001234567",
  };

  const getCode = async () => {
    const u = auth.currentUser;
    if (!u) return;
    if (phone.replace(/\D/g, "").length < 10) {
      setError(t.badPhone);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const idToken = await u.getIdToken();
      const res = await fetch("/api/admin/wapilot-config/gateway", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ clinicId, action: "pair", phone }),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || !data.ok) {
        throw new Error(data.code === "bad_phone" ? t.badPhone : freeRefusalText(data.code, ar) ? freeRefusalText(data.code, ar) : typeof data.error === "string" ? data.error : t.failed);
      }
      setAsked(true);
      onData(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : t.failed);
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    if (!pairingCode) return;
    try {
      await navigator.clipboard.writeText(pairingCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* the code is on screen anyway */
    }
  };

  // WhatsApp shows it as two groups of four.
  const shown = pairingCode && pairingCode.length === 8 ? `${pairingCode.slice(0, 4)}-${pairingCode.slice(4)}` : pairingCode;

  if (pairingCode) {
    return (
      <div className="space-y-4">
        <div className="text-center">
          <p className="text-xs font-bold text-ink-muted mb-2">{t.yourCode}</p>
          <p dir="ltr" className="font-figure text-4xl font-black tracking-[0.2em] text-ink select-all">
            {shown}
          </p>
          <button
            type="button"
            onClick={() => void copy()}
            className="mt-3 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-line text-xs font-bold text-ink-body hover:border-line-strong"
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? t.copied : t.copy}
          </button>
        </div>
        <ol className="text-sm text-ink-body leading-relaxed list-decimal ps-5 space-y-1.5">
          {t.steps.map((s) => (
            <li key={s}>{s}</li>
          ))}
        </ol>
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-xs font-medium text-ink-muted">{t.hint}</p>
          <button
            type="button"
            onClick={() => void getCode()}
            disabled={busy}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-ink-muted hover:text-ink disabled:opacity-50"
          >
            {busy ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />} {t.newCode}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {asked && !busy && <p className="text-sm font-bold text-warn">{t.expired}</p>}
      <label className="block text-sm font-bold text-ink">{t.phoneLabel}</label>
      <div className="flex flex-col sm:flex-row gap-2">
        <input
          type="tel"
          inputMode="tel"
          dir="ltr"
          autoComplete="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && !busy && void getCode()}
          placeholder={t.phonePlaceholder}
          disabled={busy}
          className="flex-1 min-w-0 px-4 py-3 bg-surface border border-line rounded-xl font-semibold text-ink outline-none focus:border-line-strong disabled:opacity-60"
        />
        <button
          type="button"
          onClick={() => void getCode()}
          disabled={busy}
          className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-ink-slab text-white text-sm font-black hover:bg-ink disabled:opacity-50 transition-all"
        >
          {busy ? <Loader2 size={16} className="animate-spin" /> : <KeyRound size={16} />}
          {asked ? t.newCode : t.getCode}
        </button>
      </div>
      {error && <p className="text-sm font-bold text-danger">{error}</p>}
    </div>
  );
}
