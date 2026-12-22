/**
 * The desk's Stock page data. The whole cupboard comes in one answer from the website's `/api/stock`
 * ("snapshot"), and every save answers with the cupboard as it now is — so nothing here listens to
 * the clinic's data, and the page costs one read of the cupboard per visit, not a live subscription.
 *
 * A count that was typed but not saved is kept on the phone until the end of the day (the website
 * keeps its own in the browser): a locked phone or a wrong tab does not lose it.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import type { StockSnapshot } from "@/lib/stock/types";
import { draftKey, readDraft, type CountDraft } from "@/lib/stock/input";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { ApiResult } from "~/logic/api";
import { mapsOf, stockBody, type StockMaps } from "~/logic/desk/stock";

import { callApi } from "./api";
import { useSession } from "./SessionProvider";

/** A cupboard read this long ago is read again when the page is opened. */
const STALE_MS = 5 * 60_000;

export type StockStore = {
  snap: StockSnapshot | null;
  maps: StockMaps | null;
  /** The first load did not go through; `reload` tries again. */
  failed: ApiResult<unknown> | null;
  loading: boolean;
  reload: () => void;
  /** Read again only when what is on screen is old (the page was opened again). */
  refreshIfStale: () => void;
  /** One stock action. An answer that carries the cupboard replaces what is on screen. */
  call: <T = Record<string, unknown>>(action: string, body?: Record<string, unknown>) => Promise<ApiResult<T>>;
};

export function useStock(on: boolean): StockStore {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const [held, setHeld] = useState<{ clinicId: string; snap: StockSnapshot } | null>(null);
  const [failed, setFailed] = useState<ApiResult<unknown> | null>(null);
  const [loading, setLoading] = useState(false);
  const readAt = useRef(0);
  const asking = useRef(false);

  const call = useCallback(
    async <T,>(action: string, body: Record<string, unknown> = {}): Promise<ApiResult<T>> => {
      const res = await callApi<T>("/api/stock", stockBody(clinicId, action, body));
      const fresh = res.ok ? (res.data as { snapshot?: StockSnapshot }).snapshot : undefined;
      if (fresh && Array.isArray(fresh.drawers)) {
        readAt.current = Date.now();
        setHeld({ clinicId, snap: fresh });
      }
      return res;
    },
    [clinicId]
  );

  const reload = useCallback(() => {
    if (!clinicId || !on || asking.current) return;
    asking.current = true;
    setLoading(true);
    call("snapshot")
      .then((res) => setFailed(res.ok ? null : res))
      .finally(() => {
        asking.current = false;
        setLoading(false);
      });
  }, [clinicId, on, call]);

  const refreshIfStale = useCallback(() => {
    if (Date.now() - readAt.current > STALE_MS) reload();
  }, [reload]);

  // Another clinic's cupboard is never shown while this one's is on its way.
  const snap = held && held.clinicId === clinicId ? held.snap : null;
  const maps = useMemo(() => (snap ? mapsOf(snap) : null), [snap]);
  return { snap, maps, failed: snap ? null : failed, loading, reload, refreshIfStale, call };
}

// --- a count typed but not saved yet -----------------------------------------------------------

export type KeptCount = {
  values: Record<string, number>;
  step: number;
  /** The numbers on screen came back from the phone's storage (typed earlier today). */
  restored: boolean;
  /** The phone's storage has answered; until then nothing typed earlier can be shown. */
  ready: boolean;
  set: (next: CountDraft) => void;
  clear: () => void;
};

/** `scope` is "walk" for the whole-cupboard count, or "drawer:<id>" for one drawer's own sheet. */
export function useCountDraft(scope: string, today: string, validIds: string[]): KeptCount {
  const { session } = useSession();
  const clinicId = session.phase === "in" ? session.clinicId : "";
  const key = draftKey(clinicId, scope);
  const [state, setState] = useState<{ key: string; draft: CountDraft; restored: boolean } | null>(null);
  const ids = useRef(validIds);
  ids.current = validIds;

  useEffect(() => {
    let alive = true;
    AsyncStorage.getItem(key)
      .catch(() => null)
      .then((raw) => {
        if (!alive) return;
        // The website's own reader: a draft from another day, or for rows that are gone, is dropped.
        const saved = readDraft({ getItem: () => raw, setItem: () => undefined, removeItem: () => void AsyncStorage.removeItem(key).catch(() => undefined), keys: () => [] }, key, today, new Set(ids.current));
        setState({ key, draft: saved ?? { values: {}, step: 0 }, restored: !!saved });
      });
    return () => {
      alive = false;
    };
  }, [key, today]);

  const ready = state?.key === key;
  const draft = ready ? state!.draft : { values: {}, step: 0 };
  const set = useCallback(
    (next: CountDraft) => {
      setState((was) => ({ key, draft: next, restored: was?.key === key ? was.restored : false }));
      if (!Object.keys(next.values).length && !next.step) AsyncStorage.removeItem(key).catch(() => undefined);
      else AsyncStorage.setItem(key, JSON.stringify({ date: today, values: next.values, step: next.step })).catch(() => undefined);
    },
    [key, today]
  );
  const clear = useCallback(() => {
    setState({ key, draft: { values: {}, step: 0 }, restored: false });
    AsyncStorage.removeItem(key).catch(() => undefined);
  }, [key]);
  return { values: draft.values, step: draft.step, restored: ready ? state!.restored : false, ready, set, clear };
}
