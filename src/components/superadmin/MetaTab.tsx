"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Facebook, Link2, Loader2, Plug, PlugZap, RefreshCw, Unplug } from "lucide-react";
import { auth } from "@/lib/firebase";
import { useSuperAdminText } from "@/components/superadmin/i18n";

/**
 * Facebook page ↔ clinic connections — the two-dropdowns-and-a-button screen.
 *
 * Pages appear here automatically once a customer partner-shares their page and it is
 * assigned to the platform's system user; connecting one takes over from there (page token,
 * webhook subscription, clinic mapping) with no consoles and no scripts.
 */

interface MetaPage {
  id: string;
  name: string;
}
interface MetaConnection {
  pageId: string;
  pageName: string;
  clinicId: string;
  enabled: boolean;
  lastLeadAt: number | null;
  lastEventAt: number | null;
  leadsReceived: number;
  lastError: string | null;
  lastErrorAt: number | null;
}

/** "3h ago" / "2d ago" — enough precision to judge whether a page went quiet. */
function ago(ms: number | null): string {
  if (!ms) return "never";
  const mins = Math.round((Date.now() - ms) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

/**
 * A connection's traffic light. Red beats amber beats green: a live error is the thing
 * worth acting on, "no leads yet" is normal for a page whose first campaign hasn't run.
 */
function health(c: MetaConnection, pending: number) {
  if (!c.enabled) return { dot: "bg-slate-300", text: "Paused — leads are not being delivered", tone: "text-ink-muted" };
  if (c.lastError && (!c.lastLeadAt || (c.lastErrorAt || 0) > c.lastLeadAt)) {
    return {
      dot: "bg-rose-500",
      text: `Problem ${ago(c.lastErrorAt)}: ${c.lastError.slice(0, 120)}`,
      tone: "text-rose-600",
    };
  }
  if (pending > 0) {
    return {
      dot: "bg-amber-500",
      text: `${pending} lead${pending === 1 ? "" : "s"} waiting on Facebook — retrying every 15 min`,
      tone: "text-amber-600",
    };
  }
  if (!c.lastLeadAt) return { dot: "bg-slate-300", text: "Connected — no leads yet", tone: "text-ink-muted" };
  return {
    dot: "bg-emerald-500",
    text: `Healthy — last lead ${ago(c.lastLeadAt)} · ${c.leadsReceived} total`,
    tone: "text-emerald-600",
  };
}
interface ClinicOption {
  id: string;
  name: string;
}

interface AdAccountOption {
  id: string;
  name: string;
  currency: string;
  status: number | null;
}
interface ConnectedAdAccount {
  actId: string;
  clinicId: string;
  name: string;
  currency: string;
  enabled: boolean;
}

/** Ad accounts ↔ clinics: read-only spend for the marketing analysis. Same two-dropdowns-and-a-button shape as pages. */
function AdAccountsCard() {
  const { isAr } = useSuperAdminText();
  const tr = (en: string, ar: string) => (isAr ? ar : en);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tokenMissingAds, setTokenMissingAds] = useState(false);
  const [accounts, setAccounts] = useState<AdAccountOption[]>([]);
  const [connected, setConnected] = useState<ConnectedAdAccount[]>([]);
  const [clinics, setClinics] = useState<ClinicOption[]>([]);
  const [selAccount, setSelAccount] = useState("");
  const [selClinic, setSelClinic] = useState("");
  const [busy, setBusy] = useState(false);

  const authedFetch = useCallback(async (init?: RequestInit) => {
    const token = await auth.currentUser?.getIdToken();
    return fetch("/api/admin/meta-ad-accounts", {
      ...init,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...(init?.headers || {}) },
    });
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await authedFetch();
      const body = await res.json();
      if (!body.ok) throw new Error(body.error || "Failed to load");
      setAccounts(body.accounts || []);
      setConnected(body.connected || []);
      setClinics(body.clinics || []);
      setTokenMissingAds(Boolean(body.graphError));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [authedFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const send = async (method: "POST" | "DELETE", payload: Record<string, string>, done: string) => {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const res = await authedFetch({ method, body: JSON.stringify(payload) });
      const body = await res.json();
      if (!body.ok) throw new Error(body.error || "Failed");
      setNotice(done);
      setSelAccount("");
      setSelClinic("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const clinicName = (id: string) => clinics.find((c) => c.id === id)?.name || id;
  const free = accounts.filter((a) => !connected.some((c) => c.actId === a.id && c.enabled));
  const active = connected.filter((c) => c.enabled);

  return (
    <div className="space-y-4" dir={isAr ? "rtl" : "ltr"}>
      <div className="bg-surface p-5 rounded-2xl border border-slate-200/60 shadow-sm">
        <div className="flex items-center gap-2 mb-1">
          <PlugZap size={18} className="text-indigo-600" />
          <h4 className="font-bold text-ink">{tr("Ad accounts", "الحسابات الإعلانية")}</h4>
        </div>
        <p className="text-xs text-ink-muted mb-4">
          {tr(
            "Connect a clinic's ad account so its daily ad spend feeds the marketing analysis. Read-only — nothing is ever changed on Facebook.",
            "اربط الحساب الإعلاني للعيادة عشان مصروف الإعلانات اليومي يدخل في تحليل التسويق. قراءة فقط — مفيش أي تغيير بيحصل على فيسبوك."
          )}
        </p>
        {tokenMissingAds && (
          <div className="bg-amber-50 border border-amber-200 text-amber-800 text-sm font-bold rounded-xl p-3 mb-3">
            {tr("The token needs the ads_read permission", "التوكن محتاج صلاحية ads_read")}
          </div>
        )}
        {error && <div className="bg-rose-50 border border-rose-200 text-rose-700 text-sm font-bold rounded-xl p-3 mb-3">{error}</div>}
        {notice && <div className="bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm font-bold rounded-xl p-3 mb-3">{notice}</div>}
        <div className="flex flex-col md:flex-row gap-3">
          <select
            value={selAccount}
            onChange={(e) => setSelAccount(e.target.value)}
            className="flex-1 px-4 py-3 bg-surface-subtle border border-line rounded-xl text-sm font-bold text-slate-800 outline-none focus:border-indigo-500"
          >
            <option value="">
              {free.length === 0 ? tr("No ad accounts to connect", "مفيش حسابات إعلانية للربط") : tr("Choose an ad account…", "اختار الحساب الإعلاني…")}
            </option>
            {free.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.currency || "?"}
              </option>
            ))}
          </select>
          <select
            value={selClinic}
            onChange={(e) => setSelClinic(e.target.value)}
            className="flex-1 px-4 py-3 bg-surface-subtle border border-line rounded-xl text-sm font-bold text-slate-800 outline-none focus:border-indigo-500"
          >
            <option value="">{tr("Choose a clinic…", "اختار العيادة…")}</option>
            {clinics.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button
            onClick={() =>
              void send("POST", { actId: selAccount, clinicId: selClinic }, tr("Ad account connected.", "اتربط الحساب الإعلاني."))
            }
            disabled={busy || !selAccount || !selClinic}
            className="px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-black uppercase tracking-wide transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
          >
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Plug size={15} />} {tr("Connect", "اربط")}
          </button>
        </div>
      </div>

      <div className="bg-surface rounded-2xl border border-slate-200/60 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2">
          <Link2 size={16} className="text-ink-muted" />
          <h4 className="font-bold text-ink">{tr("Connected ad accounts", "الحسابات الإعلانية المربوطة")}</h4>
        </div>
        {loading ? (
          <div className="flex justify-center py-8">
            <Loader2 className="w-6 h-6 text-slate-500 animate-spin" />
          </div>
        ) : active.length === 0 ? (
          <p className="text-sm text-slate-500 font-bold text-center py-8">{tr("No ad accounts connected yet.", "لسه مفيش حسابات إعلانية مربوطة.")}</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {active.map((c) => (
              <div key={c.actId} className="flex items-center gap-3 px-5 py-4 flex-wrap">
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-sm text-slate-800 truncate">{c.name || c.actId}</p>
                  <p className="text-xs text-ink-muted font-semibold">
                    → {clinicName(c.clinicId)}
                    <span className="text-slate-500"> · </span>
                    <span dir="ltr">
                      {c.actId}
                      {c.currency ? ` · ${c.currency}` : ""}
                    </span>
                  </p>
                </div>
                <button
                  onClick={() => void send("DELETE", { actId: c.actId }, tr("Ad account disconnected.", "اتفصل الحساب الإعلاني."))}
                  disabled={busy}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-rose-600 hover:bg-rose-50 transition-colors disabled:opacity-50"
                >
                  <Unplug size={13} /> {tr("Disconnect", "افصل")}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

export function MetaTab() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [pages, setPages] = useState<MetaPage[]>([]);
  const [connections, setConnections] = useState<MetaConnection[]>([]);
  const [clinics, setClinics] = useState<ClinicOption[]>([]);
  const [pendingByPage, setPendingByPage] = useState<Record<string, number>>({});

  const [selPage, setSelPage] = useState("");
  const [selClinic, setSelClinic] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  const authedFetch = useCallback(async (init?: RequestInit) => {
    const token = await auth.currentUser?.getIdToken();
    return fetch("/api/admin/meta-connections", {
      ...init,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, ...(init?.headers || {}) },
    });
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await authedFetch();
      const body = await res.json();
      if (!body.ok) throw new Error(body.error || "Failed to load");
      setPages(body.pages);
      setConnections(body.connections);
      setClinics(body.clinics);
      setPendingByPage(body.pendingByPage || {});
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [authedFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (payload: Record<string, string>) => {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const res = await authedFetch({ method: "POST", body: JSON.stringify(payload) });
      const body = await res.json();
      if (!body.ok) throw new Error(body.error || "Failed");
      setNotice(payload.action === "disconnect" ? "Connection paused." : `Connected "${body.pageName}" — leads now flow to the selected clinic.`);
      setSelPage("");
      setSelClinic("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed");
    } finally {
      setBusy(false);
    }
  };

  const clinicName = (id: string) => clinics.find((c) => c.id === id)?.name || id;
  const unconnectedPages = pages.filter((p) => !connections.some((c) => c.pageId === p.id && c.enabled));

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row justify-between items-center gap-4 bg-surface p-4 rounded-2xl border border-slate-200/60 shadow-sm">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-blue-50 text-blue-600 flex items-center justify-center rounded-xl">
            <Facebook size={20} />
          </div>
          <div>
            <h3 className="font-bold text-ink">Facebook Lead Connections</h3>
            <p className="text-xs text-ink-muted">
              Pages shared with your business appear here. Connect one to a clinic and its form leads flow into that clinic&apos;s
              Leads inbox.
            </p>
          </div>
        </div>
        <button
          onClick={() => void load()}
          disabled={loading}
          className="flex items-center gap-2 px-4 py-2 rounded-xl bg-surface-muted hover:bg-slate-200 text-slate-700 text-sm font-bold transition-colors disabled:opacity-50"
        >
          {loading ? <Loader2 size={15} className="animate-spin" /> : <RefreshCw size={15} />} Refresh
        </button>
      </div>

      {error && <div className="bg-rose-50 border border-rose-200 text-rose-700 text-sm font-bold rounded-2xl p-4">{error}</div>}
      {notice && <div className="bg-emerald-50 border border-emerald-200 text-emerald-700 text-sm font-bold rounded-2xl p-4">{notice}</div>}

      {/* Connect box */}
      <div className="bg-surface p-5 rounded-2xl border border-slate-200/60 shadow-sm">
        <div className="flex items-center gap-2 mb-4">
          <PlugZap size={18} className="text-indigo-600" />
          <h4 className="font-bold text-ink">Connect a page to a clinic</h4>
        </div>
        <div className="flex flex-col md:flex-row gap-3">
          <select
            value={selPage}
            onChange={(e) => setSelPage(e.target.value)}
            className="flex-1 px-4 py-3 bg-surface-subtle border border-line rounded-xl text-sm font-bold text-slate-800 outline-none focus:border-indigo-500"
          >
            <option value="">{unconnectedPages.length === 0 ? "No unconnected pages — share one with your business first" : "Choose a Facebook page…"}</option>
            {unconnectedPages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <select
            value={selClinic}
            onChange={(e) => setSelClinic(e.target.value)}
            className="flex-1 px-4 py-3 bg-surface-subtle border border-line rounded-xl text-sm font-bold text-slate-800 outline-none focus:border-indigo-500"
          >
            <option value="">Choose a clinic…</option>
            {clinics.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button
            onClick={() => void act({ action: "connect", pageId: selPage, clinicId: selClinic })}
            disabled={busy || !selPage || !selClinic}
            className="px-6 py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-black uppercase tracking-wide transition-colors disabled:opacity-40 flex items-center justify-center gap-2"
          >
            {busy ? <Loader2 size={15} className="animate-spin" /> : <Plug size={15} />} Connect
          </button>
        </div>
        <p className="text-[11px] text-slate-500 font-semibold mt-3">
          New customer? Send them your partner link, then assign their page to the system user in Business settings — it will
          appear here on the next refresh. New forms on a connected page need nothing: every form&apos;s leads arrive automatically.
        </p>
      </div>

      {/* Existing connections */}
      <div className="bg-surface rounded-2xl border border-slate-200/60 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-2">
          <Link2 size={16} className="text-ink-muted" />
          <h4 className="font-bold text-ink">Active connections</h4>
        </div>
        {loading ? (
          <div className="flex justify-center py-10">
            <Loader2 className="w-6 h-6 text-slate-500 animate-spin" />
          </div>
        ) : connections.length === 0 ? (
          <p className="text-sm text-slate-500 font-bold text-center py-10">No pages connected yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {connections.map((c) => {
              const h = health(c, pendingByPage[c.pageId] || 0);
              return (
              <div key={c.pageId} className="flex items-center gap-3 px-5 py-4 flex-wrap">
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-sm text-slate-800 truncate">{c.pageName || c.pageId}</p>
                  <p className="text-xs text-ink-muted font-semibold">
                    → {clinicName(c.clinicId)}
                    <span className="text-slate-500"> · </span>
                    <span dir="ltr">{c.pageId}</span>
                  </p>
                  <p className={`text-[11px] font-bold mt-1 flex items-center gap-1.5 ${h.tone}`}>
                    <span className={`w-2 h-2 rounded-full shrink-0 ${h.dot}`} />
                    {h.text}
                  </p>
                </div>
                <span
                  className={`text-[10px] font-black px-2.5 py-1 rounded-full ${
                    c.enabled ? "bg-emerald-100 text-emerald-700" : "bg-surface-muted text-ink-muted"
                  }`}
                >
                  {c.enabled ? "ACTIVE" : "PAUSED"}
                </span>
                {c.enabled ? (
                  <button
                    onClick={() => void act({ action: "disconnect", pageId: c.pageId })}
                    disabled={busy}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-rose-600 hover:bg-rose-50 transition-colors disabled:opacity-50"
                  >
                    <Unplug size={13} /> Pause
                  </button>
                ) : (
                  <button
                    onClick={() => void act({ action: "connect", pageId: c.pageId, clinicId: c.clinicId })}
                    disabled={busy}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-emerald-600 hover:bg-emerald-50 transition-colors disabled:opacity-50"
                  >
                    <Plug size={13} /> Resume
                  </button>
                )}
              </div>
              );
            })}
          </div>
        )}
      </div>

      <AdAccountsCard />
    </div>
  );
}
