import { useState } from "react";
import { api } from "../../repository/api";
import type { ReceiptRecord } from "../../types/receipt";
import { CURRENCY, formatMoney } from "@anagroci/contract/domain/currency";
import { MoneyInput } from "../MoneyInput";
import { Button } from "../ui/Button";

/**
 * The truck's price, set by Price Approval directly with no approval step (24 Dec 2026; the Branch Manager's before that). The
 * amount follows by itself: price × paid weight. They may correct it until the GRN is complete, which locks the record and the
 * price with it; after that the Warehouse Incharge or an Admin reopens the record.
 */
export function PricePanel({ receipt, waiting, onSaved }: {
  receipt: ReceiptRecord;
  /** Why the GRN step isn't open yet, when it isn't: the server refuses a price until then. */
  waiting?: string;
  onSaved: () => void;
}) {
  const stored = receipt.stageData["n-grn"]?.PRICE ?? "";
  const amount = receipt.stageData["n-grn"]?.AMOUNT ?? "";
  const [price, setPrice] = useState(stored);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const locked = Boolean(receipt.lockedAt);
  const editable = !locked && !waiting;

  return (
    <div className="mt-4 rounded-xl border border-brand-200 bg-brand-50/40 p-4">
      <h4 className="text-[13px] font-bold text-warmstone-900 mb-1">Price</h4>
      <p className="text-[12px] text-warmstone-500 mb-3">Saved straight onto the truck, without approval. The Warehouse Incharge does not see prices or amounts.</p>
      <form
        className="flex flex-wrap items-end gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          setBusy(true); setError(null);
          api.setPrice(receipt.id, price).then(onSaved).catch((err) => setError(err instanceof Error ? err.message : String(err))).finally(() => setBusy(false));
        }}
      >
        <label className="block">
          <span className="block text-[12px] font-semibold text-warmstone-700 mb-1.5">Price ({CURRENCY} per kg)</span>
          <span className="block w-44">
            <MoneyInput value={price} disabled={!editable} onChange={setPrice} />
          </span>
        </label>
        {editable && (
          <Button type="submit" disabled={busy || !price.trim() || price.trim() === stored.trim()}>
            {busy ? "Saving…" : stored.trim() ? "Change price" : "Save price"}
          </Button>
        )}
        {amount && <span className="text-[13px] text-warmstone-700">Amount: <b className="tabular-nums">{formatMoney(amount)}</b> <span className="text-warmstone-500">(price × paid weight)</span></span>}
      </form>
      {locked ? <p className="mt-2 text-[12px] text-warmstone-500">The record is locked: its GRN is complete. The Warehouse Incharge or an Admin can reopen it.</p>
        : waiting && <p className="mt-2 text-[12px] text-warmstone-500">{waiting}</p>}
      {error && <p role="alert" className="mt-2 text-[13px] text-danger-700">{error}</p>}
    </div>
  );
}
