import { useState } from "react";
import type { RunCheck } from "@anagroci/contract/domain/qualityChecks";
import { ENTRY_DEFS } from "@anagroci/contract/domain/lotEntries";
import { api } from "../../repository/api";
import { useLoaded } from "../../state/useLoaded";
import { SizingForm } from "../production/SizingChecks";
import { EntryForm } from "../production/LotEntries";
import { Button } from "../ui/Button";
import type { SiloSize } from "@anagroci/contract/domain/calibration";

/**
 * A production check filled in on the Quality checks page (14 Dec 2026, user: the QFS Officer opens no production page): the
 * same form the run's page shows (a QC-2 silo sample, a Lot's QC-4 to QC-8 line), sent for the Production Incharge's approval.
 * `direct`: an Admin's (or the Production Incharge's) own applies at once, as on the run's page.
 * `onSaved`: for a check taken again and again through the shift (shelling's samples), each save reads the list again and
 * leaves the form open for the next sample, instead of `onSent`, which closes it.
 */
export function ProductionCheckForm({ runCode, check, direct, onSent, onSaved, onCancel }: {
  runCode: string; check: RunCheck; direct: boolean; onSent: () => void; onSaved?: () => void; onCancel: () => void;
}) {
  const batch = useLoaded(async () => [await api.getBatch(runCode)], [runCode], { enabled: check.kind === "silo" });
  const lots = useLoaded(async () => [await api.getBatchLots(runCode)], [runCode], { enabled: check.kind === "entry" });
  const kinds = check.kind === "entry" ? check.entryKinds : [];
  // Which of the check's samples is open: shelling has four to choose from.
  const [picked, setPicked] = useState(kinds[0]);
  const kind = picked && kinds.includes(picked) ? picked : kinds[0];
  const failed = batch.error ?? lots.error;

  let body;
  if (check.kind === "silo") {
    const b = batch.rows[0];
    body = b ? <SizingForm batch={b} point={check.size as SiloSize | ""} direct={direct} onSaved={onSent} /> : null;
  } else {
    const lot = lots.rows[0]?.lots.find((l) => l.code === check.lotCode);
    // QC-7 starts from the sample taken before the sorter, as on the run's page; the stream it is for comes with the check.
    const before = kind === "qc7_after" ? lot?.entries.filter((e) => e.kind === "qc7_before").at(-1)?.values : undefined;
    const start = before || check.startValues ? { ...before, ...check.startValues } : undefined;
    const repeated = kinds.length > 1 && onSaved;
    body = lot ? (
      <>
        {kinds.length > 1 && (
          <div className="flex flex-wrap gap-2 mb-4" role="group" aria-label="Which sample">
            {kinds.map((k) => (
              <Button key={k} variant={kind === k ? "primary" : "secondary"} onClick={() => setPicked(k)}>{ENTRY_DEFS[k].title}</Button>
            ))}
          </div>
        )}
        <EntryForm key={kind} kind={kind} lot={lot} direct={direct} startValues={start} onSaved={repeated ? onSaved : onSent} onClose={onCancel} />
      </>
    ) : lots.rows[0] ? <p className="text-[13px] text-warmstone-800">Lot {check.lotCode} is no longer in this run.</p> : null;
  }

  return (
    <div className="rounded-xl border border-brand-200 bg-brand-50/40 p-4">
      {body ?? <p className="text-[13px] text-warmstone-500">{failed ?? "Opening the form…"}</p>}
    </div>
  );
}
