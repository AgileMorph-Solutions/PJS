import { useCallback, useEffect, useRef, useState } from "react";

export interface Loaded<T> { rows: T[]; loading: boolean; error: string | null; refetch: () => Promise<void> }

export interface LoadOptions {
  /** false skips the request entirely and holds an empty, settled list — for a caller whose role the endpoint would refuse. */
  enabled?: boolean;
  /** Re-read whenever this changes (a route, a save counter), without going back to `loading` — the rows on screen are
   * swapped in place rather than blanked behind a skeleton. */
  reloadOn?: unknown;
  /**
   * Keep the last rows read under this key for the session (14 Dec 2026, user: coming back to Quality checks loaded it all
   * again). A page opened again shows them at once, not "Loading…", and reads them again behind them. Name what the rows
   * depend on in the key (the warehouse, and the user: what one person may see isn't another's), as in `deps`. Signing out
   * reloads the browser (state/AuthContext.tsx), which empties it.
   */
  cacheKey?: string;
}

const cache = new Map<string, unknown[]>();

/**
 * Fetch-and-hold for a list: no shared cache, each caller gets its own copy and calls `refetch` after its own writes.
 * A failed read keeps the last rows and reports `error`, rather than emptying the list. When `deps` change (another
 * record), the old rows are dropped first so a page never shows one record's rows under another's heading.
 */
export function useLoaded<T>(fetcher: () => Promise<T[]>, deps: unknown[], { enabled = true, reloadOn, cacheKey }: LoadOptions = {}): Loaded<T> {
  const cached = (): T[] | undefined => (cacheKey !== undefined ? (cache.get(cacheKey) as T[] | undefined) : undefined);
  const [rows, setRows] = useState<T[]>(() => cached() ?? []);
  const [loading, setLoading] = useState(() => cached() === undefined);
  const [error, setError] = useState<string | null>(null);

  // Only the newest request may write: an older one answering late (the previous record's, or a reload overtaken by
  // the next save) would otherwise put stale rows on screen — another truck's change log under this one's heading.
  const latest = useRef(0);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const refetch = useCallback(async () => {
    const call = ++latest.current;
    if (!enabled) { setRows([]); setLoading(false); return; }
    try {
      const next = await fetcher();
      if (call !== latest.current) return;
      if (cacheKey !== undefined) cache.set(cacheKey, next);
      setRows(next);
      setError(null);
    } catch (e) {
      if (call !== latest.current) return;
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (call === latest.current) setLoading(false);
    }
  }, [...deps, enabled, cacheKey]);

  useEffect(() => {
    const kept = cached();
    setRows(kept ?? []);
    setLoading(kept === undefined);
    void refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refetch]);

  // The effect above already read on mount (and on every deps change), so this only acts on a later reloadOn change.
  const lastReloadOn = useRef(reloadOn);
  useEffect(() => {
    if (Object.is(lastReloadOn.current, reloadOn)) return;
    lastReloadOn.current = reloadOn;
    void refetch();
  }, [reloadOn, refetch]);

  return { rows, loading, error, refetch };
}
