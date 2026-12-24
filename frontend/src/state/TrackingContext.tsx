import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from "react";
import type { ReceiptRecord } from "../types/receipt";
import { deriveStatus } from "../domain/receiptStatus";
import { api, ApiError } from "../repository/api";
import { markLastSeenInUse, readLastSeen, saveLastSeen, type LastSeen } from "../repository/lastSeen";
import { mergeFreshTrucks } from "./freshTrucks";
import { useRefetchOnLive } from "./LiveUpdates";
import { useLoaded } from "./useLoaded";
import { useMe } from "./AuthContext";
import { canReadWarehouseFeeds } from "@anagroci/contract/data/roles";
import { removeKey, LEGACY_STATE_KEY } from "../repository/storage";
import type { LedgerEntries, LedgerRow } from "../repository/juteRepo";
import type { Masters, Supplier } from "../repository/mastersRepo";

/**
 * The swap from localStorage to the API, kept to one layer.
 *
 * Shape: SYNCHRONOUS READS, ASYNC WRITES. The provider holds the whole dataset in state, so every
 * consumer keeps reading `receipts` / `masters` / `ledgerEntries` synchronously and none of the
 * pages had to change. Mutations apply optimistically and reconcile with the server's response —
 * which matters because the server owns the derived status and the timeline.
 *
 * The trucks, the jute ledgers and the masters each arrive on their own (24 Dec 2026: every page used to wait for all three).
 * A component that reads `receipts` / `getReceipt` / `ledgerEntries` before their first load has finished SUSPENDS there
 * (it throws the promise, which React's Suspense waits for), and App.tsx's LoadGate shows the loading page; one that doesn't read them opens at once. So no page can
 * show an unloaded list as an empty one, and none has to say what it waits for.
 *
 * A refresh first shows what this person last saw (repository/lastSeen.ts), marked `stale`, and swaps in the server's copy when
 * it lands. What others save arrives through `reloadTrucks` (state/LiveUpdates.tsx). Neither ever replaces a truck being typed
 * in or saved here (`isMine`).
 *
 * Only `createReceipt` had to become async: it returns a server-assigned id that both call sites
 * immediately navigate to, and a provisional client-side id would 404 on reload.
 *
 * Stage writes are COALESCED. FieldInput is a controlled input firing per keystroke; issuing one
 * request per character would mean N writes to one row and out-of-order responses overwriting
 * newer text. Dirty fields are buffered per (receipt, stage) and flushed on a short debounce, on
 * blur, and on unload.
 */
interface TrackingApi {
  receipts: ReceiptRecord[];
  /** Also resolves an old REC-2026-NNNN id to the renumbered receipt (its `legacyId`). */
  getReceipt: (id: string) => ReceiptRecord | undefined;
  /** `warehouse` scopes the new receipt to a site (e.g. "BOUAKE") — still genuinely about receipts,
   * so this stays on TrackingApi rather than becoming a separate hook (see frontend/CLAUDE.md's
   * "extend, don't reshape" rule: only receipts/ledgers/masters capabilities belong here).
   * `opts` is the arrival date (the year in the new Receipt ID) and the Delivery Plan, if any. */
  createReceipt: (warehouse?: string, opts?: { arrivalDate?: string; deliveryPlanId?: string }) => Promise<string>;
  updateReceiptField: (id: string, patch: Partial<ReceiptRecord>) => void;
  setStageField: (id: string, stageId: string, fieldName: string, value: string) => void;
  setBranch: (id: string, stageId: string, branchId: string, reason?: string) => void;

  ledgerEntries: LedgerEntries;
  /** Rejects when the server refuses the row: the form that called it shows why and keeps what was typed. */
  addLedgerEntry: (ledgerId: string, row: LedgerRow) => Promise<void>;

  masters: Masters;
  addSupplier: (s: Supplier) => void;
  /** `classification` is a new warehouse's `kind` (Village/Regional/Factory) and `type`, its category (UNIT/CENTRAL).
   * Stores under a warehouse aren't offered any more; the API refuses `site`. */
  addWarehouse: (name: string, classification?: { kind?: string; type?: string }) => void;
  /** Re-reads the masters alone (not the receipts), so a Bin or an origin someone else just added is offered. Called when a
   * dropdown opens and when the tab comes back into view; at most once every few seconds, and a failed read keeps the list. */
  refreshMasters: () => void;

  /** Flush any buffered edits for a stage immediately — call on blur / before navigating away. */
  /** Sends a step's unsaved edits now; resolves once the server has them (callers that don't need to wait ignore it). */
  flushStage: (id: string, stageId: string) => Promise<void>;
  loading: boolean;
  /** The masters' first load has finished: the warehouse sections, and so every address in the app, come from them. */
  mastersReady: boolean;
  /** Something in the first load didn't arrive and hasn't since: there is no page to show, only `error`. */
  firstLoadFailed: boolean;
  /** When the data on screen was saved, while it is still the last visit's and the server's hasn't arrived; null otherwise. */
  stale: string | null;
  /** Moves when the record on screen turned out to have changed since the last visit: its page starts again from the new one. */
  freshStart: number;
  /** Others changed these trucks (null: any of them). Read again quietly; nothing goes back to loading. */
  reloadTrucks: (ids: string[] | null) => void;
  error: string | null;
  /** Data-quality warnings from the most recent write, if any. */
  warnings: string[];
  /** Goes up after every write the server accepted (and every full reload) — something reading server-side history keys
   * on it to re-read, since a write can add change-log rows the receipt itself doesn't carry. */
  savedRevision: number;
  refresh: () => Promise<void>;
  resetAll: () => void;
}

/** Handed down as a function: React's dev tools read every field of an object they are given, and reading `receipts` before it
 * has loaded throws (see the header). */
const TrackingCtx = createContext<(() => TrackingApi) | null>(null);
const EMPTY_MASTERS: Masters = { suppliers: [], warehouses: [], bins: [], origins: [] };
const FLUSH_MS = 400;
/** The least time between two re-reads of every truck, however busy the warehouse is. */
const RELOAD_ALL_MS = 5000;
/** More trucks than this changed at once: one read of the list, not one each. */
const ONE_BY_ONE = 5;
/** How long the data must be still before it is remembered for the next visit. */
const REMEMBER_MS = 1500;

/** The page on screen is about one of these trucks (or a BKT, which shows its trucks' readings). */
const pageShows = (changed: string[]) => {
  const at = decodeURIComponent(window.location.pathname);
  return changed.some((id) => at.includes(id)) || (changed.length > 0 && /\/transfers\/BKT-/.test(at));
};

/** Settles once, when the first load of one part has finished, whether or not it worked (`error` says so). */
function firstLoad() {
  let settle!: () => void;
  const promise = new Promise<void>((resolve) => { settle = resolve; });
  return { promise, settle };
}

/** The least time between two masters re-reads: opening several dropdowns in a row costs one request, not one each. */
const MASTERS_FRESH_MS = 5000;

export function TrackingProvider({ children }: { children: ReactNode }) {
  const userId = useMe().id;
  const [receipts, setReceipts] = useState<ReceiptRecord[]>([]);
  const [ledgerEntries, setLedgerEntries] = useState<LedgerEntries>({});
  const [masters, setMasters] = useState<Masters>(EMPTY_MASTERS);
  const [loading, setLoading] = useState(true);
  const [mastersReady, setMastersReady] = useState(false);
  const [receiptsReady, setReceiptsReady] = useState(false);
  const [ledgersReady, setLedgersReady] = useState(false);
  const [firstLoadFailed, setFirstLoadFailed] = useState(false);
  const everLoaded = useRef(false);
  const [firstReceipts] = useState(firstLoad);
  const [firstLedgers] = useState(firstLoad);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [savedRevision, setSavedRevision] = useState(0);

  // Buffered stage edits, keyed "receiptId\u0000stageId".
  const dirty = useRef(new Map<string, Record<string, string>>());
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  // Monotonic per-key counter: a response older than the latest local edit is discarded, so a slow
  // reply can't clobber text the user has typed since.
  const seq = useRef(new Map<string, number>());
  // When the masters were last read, so dropdowns opening one after another share one re-read.
  const mastersReadAt = useRef(0);

  // The trucks as they stand, for work that runs outside a render.
  const shownTrucks = useRef<ReceiptRecord[]>([]);
  useEffect(() => { shownTrucks.current = receipts; }, [receipts]);
  // When each truck was last changed here, and which are being saved: a read that began before that is older than the screen.
  const touchedAt = useRef(new Map<string, number>());
  const saving = useRef(new Map<string, number>());
  const touch = useCallback((id: string) => { touchedAt.current.set(id, performance.now()); }, []);
  const whileSaving = useCallback(<T,>(id: string, save: Promise<T>): Promise<T> => {
    saving.current.set(id, (saving.current.get(id) ?? 0) + 1);
    return save.finally(() => { saving.current.set(id, (saving.current.get(id) ?? 1) - 1); });
  }, []);
  const isMine = useCallback((id: string, readBegan: number) =>
    (touchedAt.current.get(id) ?? -1) >= readBegan || (saving.current.get(id) ?? 0) > 0
    || [...dirty.current.keys()].some((k) => k.startsWith(`${id}\u0000`)), []);

  // The last visit's data, while it is what the screen shows.
  const [stale, setStale] = useState<string | null>(null);
  const [freshStart, setFreshStart] = useState(0);
  const remembered = useRef<LastSeen | null>(null);
  /** Trucks found to differ from the remembered ones, until the page has been told. */
  const changedSince = useRef<string[]>([]);
  const anythingFresh = useRef(false);
  // A read of the list that began earlier never replaces one that began later.
  const newestList = useRef(-1);

  /** Puts a read of every truck on screen; the ids that changed by it. */
  const takeTrucks = useCallback((fresh: ReceiptRecord[], readBegan: number): string[] => {
    if (readBegan < newestList.current) return [];
    newestList.current = readBegan;
    const { trucks, changed } = mergeFreshTrucks(shownTrucks.current, fresh, (id) => isMine(id, readBegan));
    // Again inside the update: something may have been typed between the two.
    setReceipts((prev) => (prev === shownTrucks.current ? trucks : mergeFreshTrucks(prev, fresh, (id) => isMine(id, readBegan)).trucks));
    if (changed.length) setSavedRevision((n) => n + 1);
    return changed;
  }, [isMine]);

  const mergeReceipt = useCallback((r: ReceiptRecord) => {
    touch(r.id);
    setReceipts((prev) => (prev.some((x) => x.id === r.id) ? prev.map((x) => (x.id === r.id ? r : x)) : [...prev, r]));
    setSavedRevision((n) => n + 1);
  }, [touch]);

  const fail = useCallback((e: unknown) => {
    const msg = e instanceof ApiError ? e.message : e instanceof Error ? e.message : String(e);
    setError(msg);
  }, []);

  const refresh = useCallback(async () => {
    setLoading(true);
    const began = performance.now();
    try {
      // Branch Managers, Price Approval and QFS Officers aren't allowed the jute ledgers (403). That's "no access", not
      // a failed load, so it must not blank the receipts they CAN see.
      const ledgersOrNone = api.listLedgers().catch((e) => {
        if (e instanceof ApiError && e.status === 403) return {} as LedgerEntries;
        throw e;
      });
      // The factory's roles (Production Incharge, Factory Manager) aren't allowed procurement's trucks either: same reason.
      const receiptsOrNone = api.listReceipts().catch((e) => {
        if (e instanceof ApiError && e.status === 403) return [];
        throw e;
      });
      // Each is shown as soon as it is here; the error is only cleared once all three are.
      await Promise.all([
        receiptsOrNone.then((rs) => { anythingFresh.current = true; changedSince.current.push(...takeTrucks(rs, began)); setSavedRevision((n) => n + 1); })
          .finally(() => { setReceiptsReady(true); firstReceipts.settle(); }),
        ledgersOrNone.then((ls) => { anythingFresh.current = true; setLedgerEntries(ls); })
          .finally(() => { setLedgersReady(true); firstLedgers.settle(); }),
        api.masters().then((ms) => { anythingFresh.current = true; setMasters(ms); setMastersReady(true); mastersReadAt.current = Date.now(); }),
      ]);
      everLoaded.current = true;
      if (remembered.current) {
        remembered.current = null;
        markLastSeenInUse(false);
        if (pageShows(changedSince.current)) setFreshStart((n) => n + 1);
        setStale(null);
      }
      changedSince.current = [];
      setFirstLoadFailed(false);
      setError(null);
    } catch (e) {
      if (!everLoaded.current && !remembered.current) setFirstLoadFailed(true);
      fail(e);
    } finally {
      setLoading(false);
    }
  }, [fail, firstReceipts, firstLedgers, takeTrucks]);

  /** The last visit's data, on screen until the server's: only if none of that has arrived first. */
  const showLastSeen = useCallback(async () => {
    const seen = await readLastSeen(userId);
    if (!seen || anythingFresh.current || remembered.current) return;
    remembered.current = seen;
    markLastSeenInUse(true);
    shownTrucks.current = seen.receipts;
    setReceipts(seen.receipts);
    setLedgerEntries(seen.ledgers);
    setMasters(seen.masters);
    setStale(seen.savedAt);
    setFirstLoadFailed(false);
    setReceiptsReady(true);
    setLedgersReady(true);
    setMastersReady(true);
    firstReceipts.settle();
    firstLedgers.settle();
  }, [userId, firstReceipts, firstLedgers]);

  // Remember what is on screen for the next visit, once it is the server's and has stopped moving.
  useEffect(() => {
    if (loading || stale || !everLoaded.current) return;
    const t = setTimeout(() => void saveLastSeen(userId, { receipts, ledgers: ledgerEntries, masters }), REMEMBER_MS);
    return () => clearTimeout(t);
  }, [loading, stale, userId, receipts, ledgerEntries, masters]);

  // Others' changes, read when this tab is in view and no more often than RELOAD_ALL_MS for the whole list.
  const waiting = useRef({ ids: new Set<string>(), all: false, lastAll: -Infinity, timer: undefined as ReturnType<typeof setTimeout> | undefined });
  const readWaiting = useCallback(async () => {
    const w = waiting.current;
    clearTimeout(w.timer);
    if (document.visibilityState !== "visible" || !everLoaded.current || (!w.all && !w.ids.size)) return;
    const began = performance.now();
    if (w.all || w.ids.size > ONE_BY_ONE) {
      const wait = w.lastAll + RELOAD_ALL_MS - began;
      if (wait > 0) { w.all = true; w.timer = setTimeout(() => void readWaiting(), wait); return; }
      Object.assign(w, { all: false, ids: new Set<string>(), lastAll: began });
      // Quiet on failure (no connection, or a role with no trucks): what is on screen stays, and the next change asks again.
      await api.listReceipts().then((rs) => takeTrucks(rs, began), () => {});
      return;
    }
    const ids = [...w.ids];
    w.ids = new Set();
    await Promise.all(ids.map((id) => api.getReceipt(id).then((r) => {
      if (isMine(r.id, began)) return;
      setReceipts((prev) => mergeFreshTrucks(prev, prev.some((x) => x.id === r.id) ? prev.map((x) => (x.id === r.id ? r : x)) : [...prev, r], () => false).trucks);
      setSavedRevision((n) => n + 1);
    }, () => {})));
  }, [takeTrucks, isMine]);
  const reloadTrucks = useCallback((ids: string[] | null) => {
    if (ids) ids.forEach((id) => waiting.current.ids.add(id));
    else waiting.current.all = true;
    void readWaiting();
  }, [readWaiting]);
  useEffect(() => {
    const w = waiting.current;
    const onVisible = () => void readWaiting();
    document.addEventListener("visibilitychange", onVisible);
    return () => { document.removeEventListener("visibilitychange", onVisible); clearTimeout(w.timer); };
  }, [readWaiting]);

  const refreshMasters = useCallback(() => {
    const now = Date.now();
    if (now - mastersReadAt.current < MASTERS_FRESH_MS) return;
    mastersReadAt.current = now;
    // Quiet on failure: the list on screen is still a good one, and the full refresh reports a real outage.
    api.masters().then(setMasters, () => { mastersReadAt.current = 0; });
  }, []);

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") refreshMasters(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refreshMasters]);

  useEffect(() => {
    // The pre-API blob held a full copy of the receipts; leaving it would let stale data shadow
    // the server on first load, silently.
    removeKey(LEGACY_STATE_KEY);
    void refresh();
    void showLastSeen();
  }, [refresh, showLastSeen]);

  const flushKey = useCallback(
    async (key: string) => {
      const pending = dirty.current.get(key);
      if (!pending || !Object.keys(pending).length) return;
      dirty.current.delete(key);
      const t = timers.current.get(key);
      if (t) { clearTimeout(t); timers.current.delete(key); }

      const [id, stageId] = key.split("\u0000");
      const at = seq.current.get(key) ?? 0;
      try {
        const { data, warnings: w } = await whileSaving(id, api.patchStage(id, stageId, pending));
        // Only accept the server's copy if nothing was typed while the request was in flight.
        if ((seq.current.get(key) ?? 0) === at) mergeReceipt(data);
        else setSavedRevision((n) => n + 1); // saved even though newer typing keeps the local copy
        setWarnings(w);
        setError(null);
      } catch (e) {
        fail(e);
        void refresh(); // the optimistic edit was rejected — resync rather than keep a lie on screen
      }
    },
    [mergeReceipt, fail, refresh, whileSaving]
  );

  const flushAll = useCallback(() => {
    for (const key of [...dirty.current.keys()]) void flushKey(key);
  }, [flushKey]);

  useEffect(() => {
    const onHide = () => flushAll();
    window.addEventListener("beforeunload", onHide);
    return () => {
      window.removeEventListener("beforeunload", onHide);
      flushAll();
    };
  }, [flushAll]);

  const api_: TrackingApi = useMemo(
    () => ({
      // Getters, so that only what reads them waits (see the header). Not React's `use`: it must run on every render once it
      // has run on one, and hot reload turns a getter that calls a hook into a plain function.
      get receipts() {
        if (!receiptsReady) throw firstReceipts.promise;
        return receipts;
      },
      getReceipt: (id) => {
        if (!receiptsReady) throw firstReceipts.promise;
        return receipts.find((r) => r.id === id) ?? receipts.find((r) => r.legacyId === id);
      },

      createReceipt: async (warehouse, opts) => {
        const created = await api.createReceipt(warehouse, opts);
        mergeReceipt(created);
        return created.id;
      },

      updateReceiptField: (id, patch) => {
        touch(id);
        setReceipts((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
        whileSaving(id, api.patchReceipt(id, patch))
          .then(({ data, warnings: w }) => { mergeReceipt(data); setWarnings(w); })
          .catch((e) => { fail(e); void refresh(); });
      },

      setStageField: (id, stageId, fieldName, value) => {
        touch(id);
        // Optimistic: the input stays responsive and the status pill updates immediately.
        setReceipts((prev) =>
          prev.map((r) =>
            r.id === id
              ? { ...r, stageData: { ...r.stageData, [stageId]: { ...r.stageData[stageId], [fieldName]: value } } }
              : r
          )
        );
        const key = `${id}\u0000${stageId}`;
        dirty.current.set(key, { ...(dirty.current.get(key) ?? {}), [fieldName]: value });
        seq.current.set(key, (seq.current.get(key) ?? 0) + 1);
        const existing = timers.current.get(key);
        if (existing) clearTimeout(existing);
        timers.current.set(key, setTimeout(() => void flushKey(key), FLUSH_MS));
      },

      setBranch: (id, stageId, branchId, reason) => {
        touch(id);
        // Optimistic status + timeline, mirroring what the server will do, so the UI doesn't lag.
        setReceipts((prev) =>
          prev.map((r) => {
            if (r.id !== id) return r;
            const branches = { ...r.branches, [stageId]: branchId };
            const updated = { ...r, branches };
            return { ...updated, timeline: [...r.timeline, { status: deriveStatus(updated), at: new Date().toISOString() }] };
          })
        );
        whileSaving(id, api.setBranch(id, stageId, branchId, reason))
          .then(({ data, warnings: w }) => { mergeReceipt(data); setWarnings(w); setError(null); })
          .catch((e) => { fail(e); void refresh(); });
      },

      get ledgerEntries() {
        if (!ledgersReady) throw firstLedgers.promise;
        return ledgerEntries;
      },
      addLedgerEntry: async (ledgerId, row) => {
        const { data, warnings: w } = await api.addLedgerEntry(ledgerId, row);
        // The server assigns the serial number and computes the running balance, so the row it
        // returns — not the submitted draft — is what goes into the table.
        setLedgerEntries((prev) => ({ ...prev, [ledgerId]: [...(prev[ledgerId] ?? []), data] }));
        setWarnings(w);
      },

      masters,
      addSupplier: (s) => {
        setMasters((prev) => ({ ...prev, suppliers: [...prev.suppliers, s] }));
        api.addSupplier(s).catch((e) => { fail(e); void refresh(); });
      },
      addWarehouse: (name, classification) => {
        const kind = classification?.kind ?? null;
        const type = classification?.type ?? null;
        setMasters((prev) => ({ ...prev, warehouses: [...prev.warehouses, { name, kind, type, site: null }] }));
        api.addWarehouse(name, classification).catch((e) => { fail(e); void refresh(); });
      },
      refreshMasters,

      flushStage: (id, stageId) => flushKey(`${id}\u0000${stageId}`),
      loading,
      mastersReady,
      firstLoadFailed,
      stale,
      freshStart,
      reloadTrucks,
      error,
      warnings,
      savedRevision,
      refresh,
      resetAll: () => void refresh(),
    }),
    [receipts, receiptsReady, firstReceipts, ledgerEntries, ledgersReady, firstLedgers, masters, mastersReady, firstLoadFailed, stale, freshStart, reloadTrucks, touch, whileSaving, loading, error, warnings, savedRevision, mergeReceipt, fail, refresh, refreshMasters, flushKey]
  );

  const read = useCallback(() => api_, [api_]);

  return <TrackingCtx.Provider value={read}>{children}</TrackingCtx.Provider>;
}

export function useTracking(): TrackingApi {
  const read = useContext(TrackingCtx);
  if (!read) throw new Error("useTracking must be used within a TrackingProvider");
  return read();
}

/**
 * Drying jobs come from the API but aren't part of TrackingApi — DryingJobsPage used to read the
 * seed JSON directly, and keeping it out of the context keeps that interface unchanged.
 *
 * `warehouse` (a real site name, e.g. "BOUAKE") scopes the read server-side via resolveSite() —
 * passed by the site-scoped Drying page (pages/warehouse/DryingJobsPage.tsx) so each section only
 * ever fetches its own site's jobs, not both plus a client-side filter.
 */
export function useDryingJobs(warehouse?: string) {
  const [jobs, setJobs] = useState<import("@anagroci/contract/types/receipt").DryingJob[]>([]);
  const [loading, setLoading] = useState(true);
  const refetch = useCallback(() => {
    return api.dryingJobs(warehouse)
      .then(setJobs)
      .catch(() => { /* page renders empty; the provider surfaces connection errors */ });
  }, [warehouse]);
  useEffect(() => {
    setLoading(true);
    void refetch().finally(() => setLoading(false));
  }, [refetch]);
  return { jobs, loading, refetch };
}

/**
 * Delivery Plans and Transfer Requests — their own hooks for the same reason as useDryingJobs: new
 * tables that are not receipts, ledgers or masters, so they never grow TrackingApi. Writes go
 * through `api` and then `refetch()`, because the server issues the ID and derives the plan's
 * status from the receipt that arrived — nothing here could predict either.
 */
export function useDeliveryPlans(warehouse?: string) {
  const [plans, setPlans] = useState<import("@anagroci/contract/types/receipt").DeliveryPlan[]>([]);
  const [loading, setLoading] = useState(true);
  // A role that may not read plans (QFS Officer) doesn't ask: the answer would only be a 403.
  const allowed = canReadWarehouseFeeds(useMe().role);
  const refetch = useCallback(() => (allowed ? api.listDeliveryPlans(warehouse).then(setPlans).catch(() => {}) : Promise.resolve()), [warehouse, allowed]);
  useRefetchOnLive(refetch);
  useEffect(() => {
    setLoading(true);
    void refetch().finally(() => setLoading(false));
  }, [refetch]);
  return { plans, loading, refetch };
}

export function useTransfers(warehouse?: string) {
  const [transfers, setTransfers] = useState<import("@anagroci/contract/types/receipt").TransferRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const refetch = useCallback(() => api.listTransfers(warehouse).then(setTransfers).catch(() => {}), [warehouse]);
  useRefetchOnLive(refetch);
  useEffect(() => {
    setLoading(true);
    void refetch().finally(() => setLoading(false));
  }, [refetch]);
  return { transfers, loading, refetch };
}

/** The lots a Unit warehouse has made out of its Bins to send (24 Nov 2026). Its own hook, like useTransfers. */
export function useTransferLots(warehouse?: string) {
  const [lots, setLots] = useState<import("@anagroci/contract/types/receipt").TransferLot[]>([]);
  const [loading, setLoading] = useState(true);
  const refetch = useCallback(() => api.listTransferLots(warehouse).then(setLots).catch(() => {}), [warehouse]);
  useRefetchOnLive(refetch);
  useEffect(() => {
    setLoading(true);
    void refetch().finally(() => setLoading(false));
  }, [refetch]);
  return { lots, loading, refetch };
}

/**
 * The dashboard's supplier-wise figures for a period and site. Its own hook, like the others, so TrackingApi stays as it
 * is. A response that arrives after the period or site has changed again is dropped, so a slow answer can never
 * overwrite the one the person is now looking at.
 */
export function useSupplierAnalytics(range: { from: string; to: string }, warehouse?: string) {
  const [data, setData] = useState<import("@anagroci/contract/types/receipt").SupplierAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    setLoading(true);
    api.getSupplierAnalytics(range, warehouse)
      .then((d) => { if (current) { setData(d); setError(null); } })
      .catch((e) => { if (current) setError(e instanceof Error ? e.message : String(e)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [range.from, range.to, warehouse]);
  return { data, loading, error };
}

/**
 * CHARGEMENT-derived unit dispatch lines — its own hook for the same reason as useDryingJobs: a
 * brand-new table, never part of TrackingApi. Currently unused by any page — dispatch status
 * shows via Reception's Downstream column instead (see DownstreamStatusChips) — kept as a working
 * hook rather than deleted, same precedent as useDryingJobs.
 */
export function useWarehouseDispatches(warehouse?: string) {
  const [lines, setLines] = useState<import("../repository/api").WarehouseDispatchLine[]>([]);
  const [loading, setLoading] = useState(true);
  const refetch = useCallback(() => {
    return api.listWarehouseDispatches(warehouse).then(setLines).catch(() => {});
  }, [warehouse]);
  useEffect(() => {
    setLoading(true);
    void refetch().finally(() => setLoading(false));
  }, [refetch]);
  return { lines, loading, refetch };
}

/** Drying Batch (consolidated, both sites) — the Drying page's primary source, replacing
 * DryingJob (see services/dryingBatches.ts's header comment for why). */
export function useDryingBatches(warehouse?: string) {
  const [batches, setBatches] = useState<import("../repository/api").DryingBatch[]>([]);
  const [loading, setLoading] = useState(true);
  const allowed = canReadWarehouseFeeds(useMe().role);
  const refetch = useCallback(() => {
    return allowed ? api.listDryingBatches(warehouse).then(setBatches).catch(() => {}) : Promise.resolve();
  }, [warehouse, allowed]);
  useEffect(() => {
    setLoading(true);
    void refetch().finally(() => setLoading(false));
  }, [refetch]);
  return { batches, loading, refetch };
}

/** Drying & Sorting Report (Bouaké detail) — the Drying page's secondary source. */
export function useDryingSortingReports(warehouse?: string) {
  const [reports, setReports] = useState<import("../repository/api").DryingSortingReport[]>([]);
  const [loading, setLoading] = useState(true);
  const refetch = useCallback(() => {
    return api.listDryingSortingReports(warehouse).then(setReports).catch(() => {});
  }, [warehouse]);
  useEffect(() => {
    setLoading(true);
    void refetch().finally(() => setLoading(false));
  }, [refetch]);
  return { reports, loading, refetch };
}

/** Issued to Production Section — no site scoping (see api.ts's own comment). */
export function useIssuedToProduction() {
  const [rows, setRows] = useState<import("../repository/api").IssuedToProductionRow[]>([]);
  const [loading, setLoading] = useState(true);
  const refetch = useCallback(() => api.listIssuedToProduction().then(setRows).catch(() => {}), []);
  useEffect(() => { setLoading(true); void refetch().finally(() => setLoading(false)); }, [refetch]);
  return { rows, loading, refetch };
}

/** Warehouse activity Ledger — no site scoping (see api.ts's own comment). */
export function useWarehouseActivityLedger() {
  const [rows, setRows] = useState<import("../repository/api").WarehouseActivityLedgerEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const refetch = useCallback(() => api.listWarehouseActivityLedger().then(setRows).catch(() => {}), []);
  useEffect(() => { setLoading(true); void refetch().finally(() => setLoading(false)); }, [refetch]);
  return { rows, loading, refetch };
}

export function useOpeningBalances(warehouse?: string) {
  const [rows, setRows] = useState<import("../repository/api").OpeningBalanceRow[]>([]);
  const [loading, setLoading] = useState(true);
  const refetch = useCallback(() => api.listOpeningBalances(warehouse).then(setRows).catch(() => {}), [warehouse]);
  useEffect(() => { setLoading(true); void refetch().finally(() => setLoading(false)); }, [refetch]);
  return { rows, loading, refetch };
}

export function useVendorReceipts(warehouse?: string) {
  const [rows, setRows] = useState<import("../repository/api").VendorReceiptRow[]>([]);
  const [loading, setLoading] = useState(true);
  const refetch = useCallback(() => api.listVendorReceipts(warehouse).then(setRows).catch(() => {}), [warehouse]);
  useEffect(() => { setLoading(true); void refetch().finally(() => setLoading(false)); }, [refetch]);
  return { rows, loading, refetch };
}

export function useEmptyBagReceipts(warehouse?: string) {
  const [rows, setRows] = useState<import("../repository/api").EmptyBagReceiptRow[]>([]);
  const [loading, setLoading] = useState(true);
  const refetch = useCallback(() => api.listEmptyBagReceipts(warehouse).then(setRows).catch(() => {}), [warehouse]);
  useEffect(() => { setLoading(true); void refetch().finally(() => setLoading(false)); }, [refetch]);
  return { rows, loading, refetch };
}

/** The warehouses empty bags can be received from (every warehouse, not just the viewer's own). */
export function useEmptyBagSources() {
  const [sources, setSources] = useState<string[]>([]);
  useEffect(() => { void api.listEmptyBagSources().then(setSources).catch(() => {}); }, []);
  return sources;
}

/** WarehouseDischarge — the raw rows DISCHARGEMENT/Warehouse Receiving actually store, shown on
 * Lots & Bins alongside the page's existing derived-from-Receipt.stageData view. */
export function useWarehouseDischarges(warehouse?: string) {
  const [rows, setRows] = useState<import("../repository/api").WarehouseDischargeRow[]>([]);
  const [loading, setLoading] = useState(true);
  const refetch = useCallback(() => {
    return api.listWarehouseDischarges(warehouse).then(setRows).catch(() => {});
  }, [warehouse]);
  useEffect(() => {
    setLoading(true);
    void refetch().finally(() => setLoading(false));
  }, [refetch]);
  return { rows, loading, refetch };
}

/**
 * Per-receipt dispatched/received/dried/issued flags for Reception's status column (backend's
 * services/receiptsDownstream.ts) — replaces Dispatch to Central / Receiving from Unit / Issue to
 * Production as separate sidebar pages. Returned as a Map for O(1) lookup per row in the list.
 */
export function useDownstreamStatus(warehouse?: string) {
  const [status, setStatus] = useState<Map<string, import("../repository/api").DownstreamStatus>>(new Map());
  const [loading, setLoading] = useState(true);
  const refetch = useCallback(() => {
    return api.listDownstreamStatus(warehouse)
      .then((rows) => setStatus(new Map(rows.map((r) => [r.receiptId, r]))))
      .catch(() => {});
  }, [warehouse]);
  useRefetchOnLive(refetch);
  useEffect(() => {
    setLoading(true);
    void refetch().finally(() => setLoading(false));
  }, [refetch]);
  return { status, loading, refetch };
}

/**
 * Reception Type / exception flags / approval per receipt (backend's services/receiptPlanInfo.ts).
 * Warehouse Incharge and admin only — the endpoint is closed to the narrower roles — so `enabled`
 * keeps everyone else from firing a request that can only be refused.
 */
export function useReceiptPlanInfo(warehouse: string | undefined, enabled: boolean) {
  const [info, setInfo] = useState<Map<string, import("@anagroci/contract/types/receipt").ReceiptPlanInfo>>(new Map());
  const refetch = useCallback(() => {
    if (!enabled) return Promise.resolve();
    return api.listReceiptPlanInfo(warehouse)
      .then((rows) => setInfo(new Map(rows.map((r) => [r.receiptId, r]))))
      .catch(() => {});
  }, [warehouse, enabled]);
  useRefetchOnLive(refetch);
  useEffect(() => { void refetch(); }, [refetch]);
  return { info, refetch };
}

/** The same plan info for one receipt — the receipt page's card. */
export function useOneReceiptPlanInfo(receiptId: string | undefined, enabled: boolean) {
  const [info, setInfo] = useState<import("@anagroci/contract/types/receipt").ReceiptPlanInfo | undefined>();
  const refetch = useCallback(() => {
    if (!enabled || !receiptId) return Promise.resolve();
    return api.getReceiptPlanInfo(receiptId).then(setInfo).catch(() => setInfo(undefined));
  }, [receiptId, enabled]);
  useEffect(() => { void refetch(); }, [refetch]);
  return { info, refetch };
}

/**
 * One ledger's rows, scoped to a site — deliberately NOT a replacement for TrackingApi's
 * `ledgerEntries` (the unfiltered, globally-loaded set stays the zero-latency "All sites" default);
 * this is only reached when a jute page's own site filter is active. Ledger 4 rows can match on
 * EITHER side of a transfer, which resolveSite() on the backend is what actually knows how to do —
 * see api.ts's listLedgerEntries comment for why this can't just filter the already-loaded rows.
 */
export function useJuteLedgerEntries(ledgerId: string, warehouse: string | undefined) {
  const [rows, setRows] = useState<LedgerRow[]>([]);
  const [loading, setLoading] = useState(true);
  const refetch = useCallback(() => {
    return api.listLedgerEntries(ledgerId, warehouse).then(setRows).catch(() => {});
  }, [ledgerId, warehouse]);
  useEffect(() => {
    setLoading(true);
    void refetch().finally(() => setLoading(false));
  }, [refetch]);
  return { rows, loading, refetch };
}

/**
 * A truck's saved field edits, newest first. Re-read quietly after every accepted write (`savedRevision`), so the
 * Stages tab shows an edit as soon as it lands. `enabled: false` skips the request — the narrow roles aren't allowed
 * the change log (backend auth/policy.ts).
 */
export function useFieldChanges(receiptId: string | undefined, enabled = true) {
  const { savedRevision } = useTracking();
  const { rows: changes, loading, error } = useLoaded(
    () => api.listFieldChanges(receiptId!), [receiptId], { enabled: enabled && Boolean(receiptId), reloadOn: savedRevision },
  );
  return { changes, loading, error };
}

/** The Logs page: a warehouse's field changes between two dates (ISO, inclusive; blank = no limit). Reloads after any save. */
export function useSiteFieldChanges(warehouse: string | undefined, from: string, to: string) {
  const { savedRevision } = useTracking();
  const { rows: changes, loading, error } = useLoaded(
    () => api.listSiteFieldChanges(warehouse, from || undefined, to || undefined), [warehouse, from, to], { reloadOn: savedRevision },
  );
  return { changes, loading, error };
}

/** The rest of the Logs page: every other saved change at the warehouse (transfers, masters, production…). */
export function useSiteChangeLog(warehouse: string | undefined, from: string, to: string) {
  const { savedRevision } = useTracking();
  const { rows: changes, loading, error } = useLoaded(
    () => api.listChangeLog(warehouse, from || undefined, to || undefined), [warehouse, from, to], { reloadOn: savedRevision },
  );
  return { changes, loading, error };
}

/**
 * A receipt's cross-references to drying jobs / transfer receipts about the same physical batch
 * (joined server-side on Lot Number — see backend/src/services/receiptLinks.ts for the accuracy
 * tradeoff this accepts). Same shape as useDryingJobs, but keyed on receiptId so navigating
 * between receipts refetches instead of showing the previous receipt's links.
 */

export function useReceiptLinks(receiptId: string | undefined) {
  const [links, setLinks] = useState<import("../repository/api").ReceiptLinks | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const allowed = canReadWarehouseFeeds(useMe().role);
  useEffect(() => {
    if (!receiptId || !allowed) { setLinks(null); setLoading(false); return; }
    let alive = true;
    setLoading(true);
    api.receiptLinks(receiptId)
      .then((l) => { if (alive) setLinks(l); })
      .catch(() => { if (alive) setLinks(null); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [receiptId, allowed, tick]);
  /** Reads the links again, for after a write that adds a linked row (a drying started from the receipt). */
  const refetch = useCallback(() => setTick((n) => n + 1), []);
  return { links, loading, refetch };
}

/**
 * Production — its own hooks, same reasoning as useDryingJobs: a new capability stays out of
 * TrackingApi so existing consumers never need to change. List hooks expose `refetch` for after a
 * write (no optimistic/coalesced-write machinery yet — production writes are infrequent,
 * per-record submissions, not per-keystroke stage edits, so a refetch-on-success is enough).
 */
export function useBtmIntakes() {
  const [rows, setRows] = useState<import("../repository/api").BtmIntake[]>([]);
  const [loading, setLoading] = useState(true);
  const refetch = useCallback(() => api.listBtmIntakes().then(setRows).catch(() => {}), []);
  useEffect(() => { setLoading(true); void refetch().finally(() => setLoading(false)); }, [refetch]);
  return { rows, loading, refetch };
}

export function useBtmIntake(btmNo: string | undefined) {
  const [row, setRow] = useState<import("../repository/api").BtmIntakeDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const refetch = useCallback(() => {
    if (!btmNo) { setRow(null); return Promise.resolve(); }
    return api.getBtmIntake(btmNo).then(setRow).catch(() => setRow(null));
  }, [btmNo]);
  useEffect(() => { setLoading(true); void refetch().finally(() => setLoading(false)); }, [refetch]);
  return { row, loading, refetch };
}

export function useProductionBins() {
  const [rows, setRows] = useState<import("../repository/api").ProductionBinSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const refetch = useCallback(() => api.listProductionBins().then(setRows).catch(() => {}), []);
  useEffect(() => { setLoading(true); void refetch().finally(() => setLoading(false)); }, [refetch]);
  return { rows, loading, refetch };
}

export function useProductionBin(binNo: string | undefined) {
  const [row, setRow] = useState<import("../repository/api").ProductionBinDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const refetch = useCallback(() => {
    if (!binNo) { setRow(null); return Promise.resolve(); }
    return api.getProductionBin(binNo).then(setRow).catch(() => setRow(null));
  }, [binNo]);
  useEffect(() => { setLoading(true); void refetch().finally(() => setLoading(false)); }, [refetch]);
  return { row, loading, refetch };
}

/** The Bin page's Phase 1-2 accordion data — separate from useProductionBin since it's a distinct
 * endpoint (aggregate fractions across a Bin's BTMs), not part of the plain Bin row. */
export function useBinPhaseProgress(binNo: string | undefined) {
  const [steps, setSteps] = useState<import("../repository/api").BinPhaseStep[]>([]);
  const [loading, setLoading] = useState(true);
  const refetch = useCallback(() => {
    if (!binNo) { setSteps([]); return Promise.resolve(); }
    return api.getBinPhaseProgress(binNo).then(setSteps).catch(() => setSteps([]));
  }, [binNo]);
  useEffect(() => { setLoading(true); void refetch().finally(() => setLoading(false)); }, [refetch]);
  return { steps, loading, refetch };
}

export function useProductionLots() {
  const [rows, setRows] = useState<import("../repository/api").ProductionLot[]>([]);
  const [loading, setLoading] = useState(true);
  const refetch = useCallback(() => api.listLots().then(setRows).catch(() => {}), []);
  useEffect(() => { setLoading(true); void refetch().finally(() => setLoading(false)); }, [refetch]);
  return { rows, loading, refetch };
}

export function useLot(lotNo: string | undefined) {
  const [row, setRow] = useState<import("../repository/api").LotDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const refetch = useCallback(() => {
    if (!lotNo) { setRow(null); return Promise.resolve(); }
    return api.getLot(lotNo).then(setRow).catch(() => setRow(null));
  }, [lotNo]);
  useEffect(() => { setLoading(true); void refetch().finally(() => setLoading(false)); }, [refetch]);
  return { row, loading, refetch };
}
