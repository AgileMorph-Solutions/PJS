import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { BASE } from "../repository/api";

/**
 * Live updates (27 Nov 2026, user: the QFS Officer had to reload to see the check the Incharge just asked for). One
 * Server-Sent Events stream per tab (backend routes/events.ts) says "something changed at your warehouse"; `version`
 * counts those, and a page passes it as `reloadOn` to read its own records again. The stream carries no data, so a page
 * never shows anything but what its own reads return.
 *
 * It also says which truck, or that any may have changed: `onTrucks` gets those ids, or null for "read them all again"
 * (24 Dec 2026, user: a truck sent by the Unit warehouse only showed at Central after a refresh).
 *
 * A burst of changes (a form saving several things) is one re-read: the count moves once the burst settles. The browser
 * reconnects by itself after a drop; reconnecting counts as a change, since anything may have happened meanwhile.
 */
const Ctx = createContext(0);
const SETTLE_MS = 400;

export function LiveUpdatesProvider({ onTrucks, children }: { onTrucks: (ids: string[] | null) => void; children: ReactNode }) {
  const [version, setVersion] = useState(0);
  const tellTrucks = useRef(onTrucks);
  useEffect(() => { tellTrucks.current = onTrucks; }, [onTrucks]);
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const source = new EventSource(`${BASE}/events`, { withCredentials: true });
    let timer: ReturnType<typeof setTimeout> | undefined;
    let opened = false;
    let ids = new Set<string>();
    let all = false;
    const bump = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        setVersion((v) => v + 1);
        if (all || ids.size) tellTrucks.current(all ? null : [...ids]);
        ids = new Set();
        all = false;
      }, SETTLE_MS);
    };
    source.addEventListener("change", (e) => {
      const { trucks } = JSON.parse((e as MessageEvent<string>).data) as { trucks: "all" | "none" | { id: string } };
      if (trucks === "all") all = true;
      else if (trucks !== "none") ids.add(trucks.id);
      bump();
    });
    source.onopen = () => { if (opened) { all = true; bump(); } opened = true; };
    return () => { clearTimeout(timer); source.close(); };
  }, []);
  return <Ctx.Provider value={version}>{children}</Ctx.Provider>;
}

/** Moves each time something was saved at this person's warehouse, by anyone. */
export const useLiveVersion = () => useContext(Ctx);

/** Reads a page's own list again after each of those, quietly: the rows on screen stay until the new ones are here. */
export function useRefetchOnLive(refetch: () => unknown) {
  const version = useLiveVersion();
  const seen = useRef(version);
  useEffect(() => {
    if (seen.current === version) return;
    seen.current = version;
    void refetch();
  }, [version, refetch]);
}
