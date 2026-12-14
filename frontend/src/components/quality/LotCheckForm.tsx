import { useEffect, useState } from "react";
import { EntryForm } from "../production/LotEntries";
import { api, ApiError } from "../../repository/api";
import type { EntryKind } from "@anagroci/contract/domain/lotEntries";
import type { LotView } from "@anagroci/contract/types/lots";

/**
 * A Lot's check (QC-4 to QC-8) filled on the Quality checks page (user, 10 Dec 2026): the QFS Officer doesn't open production runs,
 * so the Lot's own form comes to them here, the same form and rules as on the Cooking page. A QFS Officer's waits for the
 * Production Incharge; an Admin's counts as saved.
 */
export function LotCheckForm({ runCode, lotCode, kind, startValues, direct, onSent, onCancel }: {
  runCode: string; lotCode: string; kind: EntryKind; startValues?: Record<string, string>; direct: boolean; onSent: () => void; onCancel: () => void;
}) {
  const [lot, setLot] = useState<LotView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api.getBatchLots(runCode)
      .then((b) => {
        if (!live) return;
        const found = b.lots.find((l) => l.code === lotCode);
        if (found) setLot(found);
        else setError(`Lot ${lotCode} isn't in production run ${runCode} any more.`);
      })
      .catch((e) => live && setError(e instanceof ApiError ? e.message : String(e)));
    return () => { live = false; };
  }, [runCode, lotCode]);

  if (error) return <p role="alert" className="text-[12px] text-danger-700">{error}</p>;
  if (!lot) return <p className="text-[13px] text-warmstone-500">Loading…</p>;
  return <EntryForm key={kind} kind={kind} lot={lot} direct={direct} startValues={startValues} onSaved={onSent} onClose={onCancel} />;
}
