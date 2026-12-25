import { useState } from "react";
import { api } from "../../repository/api";
import type { ReceiptRecord } from "../../types/receipt";
import { valueProblem } from "@anagroci/contract/domain/fieldRules";

/**
 * Price Approval types the truck's price straight into the GRN form's PRICE box (25 Dec 2026, user: "the price approval will
 * fill this fields of price"). It is saved through its own endpoint, with no approval step, when the box is left, the way the
 * Warehouse Incharge's fields are; the amount follows on the server (price × paid weight). They may correct it until the GRN
 * is complete, which locks the record and the price with it; after that the Warehouse Incharge or an Admin reopens it.
 */
export function usePriceField(receipt: ReceiptRecord, active: boolean, waiting: string | undefined, refresh: () => Promise<unknown> | void) {
  const stored = receipt.stageData["n-grn"]?.PRICE ?? "";
  // What is being typed, until it is saved; null shows what is recorded.
  const [typed, setTyped] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locked = Boolean(receipt.lockedAt);
  const editable = active && !locked && !waiting;

  const commit = async () => {
    if (typed === null || typed.trim() === stored.trim()) return setTyped(null);
    if (!typed.trim()) return setError("Type a price. A recorded price can be changed, not emptied.");
    // A price that can't be right (not a number, 0 or less) isn't saved; one outside the usual range is, with its warning.
    const problem = valueProblem("n-grn", "PRICE", typed);
    if (problem && !problem.soft) return setError(problem.message);
    setBusy(true); setError(null);
    try {
      await api.setPrice(receipt.id, typed);
      await refresh();
      setTyped(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const note = !active ? undefined
    : locked ? "Locked: the GRN is complete. The Warehouse Incharge or an Admin can reopen the record."
    : waiting ?? (busy ? "Saving…" : "Saved when you leave the box. It applies at once, with no approval. The Warehouse Incharge does not see prices or amounts.");

  return {
    active,
    editable,
    value: typed ?? stored,
    change: (v: string) => { setTyped(v); setError(null); },
    commit,
    note,
    error,
  };
}
