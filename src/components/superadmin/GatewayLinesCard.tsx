"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2, RefreshCw, Smartphone } from "lucide-react";
import { auth } from "@/lib/firebase";
import type { GatewayRow } from "@/lib/gatewayLines";

type Answer = { available: boolean; alertAt: number; rows: GatewayRow[] };

const day = (ms: number | null) =>
  ms ? new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—";

function endText(row: GatewayRow): string {
  if (!row.endsAt) return "No end date";
  const days = Math.ceil((row.endsAt - Date.now()) / 86_400_000);
  if (days <= 0) return "Within the hour";
  return `${day(row.endsAt)} · ${days} ${days === 1 ? "day" : "days"}`;
}

/** Which numbers are linked to our own WhatsApp server, since when, and when each is disconnected. */
export function GatewayLinesCard() {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const token = await auth.currentUser?.getIdToken();
      const res = await fetch("/api/admin/gateway-lines", { headers: { Authorization: `Bearer ${token || ""}` } });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.ok === false) throw new Error(json.error || `HTTP ${res.status}`);
      setAnswer(json as Answer);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not read the WhatsApp server");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const rows = answer?.rows ?? [];
  const full = answer ? rows.length >= answer.alertAt : false;

  return (
    <div className="bg-surface rounded-[2rem] border border-slate-200/60 shadow-sm p-6 md:p-8" data-gateway-lines>
      <div className="flex items-start gap-3 mb-5">
        <span className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
          <Smartphone size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-black text-ink tracking-tight">
            WhatsApp server
            {answer?.available && <span className={`ms-2 ${full ? "text-danger" : "text-ink-muted"}`}>{rows.length} connected</span>}
          </h2>
          <p className="text-xs font-semibold text-ink-muted mt-0.5 leading-relaxed">
            You get a message at {answer?.alertAt ?? 10} numbers. A number is disconnected by itself when the plan ends.
          </p>
        </div>
        <button onClick={() => void load()} disabled={loading} aria-label="Refresh" className="p-2 rounded-xl text-ink-muted hover:bg-surface-muted shrink-0">
          {loading ? <Loader2 size={16} className="animate-spin" /> : <RefreshCw size={16} />}
        </button>
      </div>

      {error && <p className="text-sm font-bold text-danger">{error}</p>}
      {answer && !answer.available && <p className="text-sm font-semibold text-ink-muted">The WhatsApp server is not set up here.</p>}
      {answer?.available && rows.length === 0 && !error && <p className="text-sm font-semibold text-ink-muted">No numbers connected.</p>}

      {rows.length > 0 && (
        <ul className="divide-y divide-line border-t border-line">
          <li className="hidden md:grid grid-cols-[2fr_1fr_1fr_1.4fr] gap-4 py-2 text-[11px] font-black uppercase tracking-wide text-ink-muted">
            <span>Clinic</span>
            <span>Plan</span>
            <span>Connected since</span>
            <span>Disconnects</span>
          </li>
          {rows.map((row) => (
            <li key={row.id} className="grid grid-cols-2 md:grid-cols-[2fr_1fr_1fr_1.4fr] gap-x-4 gap-y-1 py-3 text-sm">
              <span className="col-span-2 md:col-span-1 min-w-0">
                <span className="block truncate font-black text-ink">{row.name}</span>
                <span className="block text-xs font-semibold text-ink-muted" dir="ltr">
                  {row.phone ? `+${row.phone}` : "—"}
                  {!row.connected && <b className="text-danger"> · not connected now</b>}
                </span>
              </span>
              <span className="font-semibold text-ink-body">
                <span className="md:hidden text-xs text-ink-muted">Plan: </span>
                {row.plan || "—"}
              </span>
              <span className="font-semibold text-ink-body">
                <span className="md:hidden text-xs text-ink-muted">Since: </span>
                {day(row.since)}
              </span>
              <span className="col-span-2 md:col-span-1 font-bold text-ink">
                <span className="md:hidden text-xs font-semibold text-ink-muted">Disconnects: </span>
                {endText(row)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
