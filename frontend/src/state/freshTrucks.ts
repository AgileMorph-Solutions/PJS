/**
 * Putting a freshly read truck list on screen in place of the one there (24 Dec 2026). A truck this person is typing in, or has
 * saved since the read began, keeps its copy on screen: the read is older than it. A truck that didn't change keeps its own
 * object, so nothing on screen is redrawn for it; `changed` names the ones that did.
 */
import type { ReceiptRecord } from "../types/receipt";

export function mergeFreshTrucks(shown: ReceiptRecord[], fresh: ReceiptRecord[], keepShown: (id: string) => boolean): { trucks: ReceiptRecord[]; changed: string[] } {
  const before = new Map(shown.map((r) => [r.id, r]));
  const changed: string[] = [];
  const trucks = fresh.map((r) => {
    const mine = before.get(r.id);
    before.delete(r.id);
    if (mine && (mine === r || keepShown(r.id) || JSON.stringify(mine) === JSON.stringify(r))) return mine;
    changed.push(r.id);
    return r;
  });
  // On screen but not in the read: recorded here since it began (kept), or gone from the server (dropped).
  for (const r of before.values()) {
    if (keepShown(r.id)) trucks.push(r);
    else changed.push(r.id);
  }
  const sameOrder = trucks.length === shown.length && trucks.every((r, i) => r === shown[i]);
  return { trucks: sameOrder ? shown : trucks, changed };
}
