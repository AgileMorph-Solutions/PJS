import type { RunCheck } from "@anagroci/contract/domain/qualityChecks";
import { api } from "../../repository/api";
import { useLoaded } from "../../state/useLoaded";
import { SizingForm } from "../production/SizingChecks";
import { EntryForm } from "../production/LotEntries";
import type { SiloSize } from "@anagroci/contract/domain/calibration";

/**
 * A production check filled in on the Quality checks page (14 Dec 2026, user: the QFS Officer opens no production page): the
 * same form the run's page shows (a QC-2 silo sample, a Lot's QC-4 or QC-7 line), sent for the Production Incharge's approval.
 * `direct`: an Admin's own applies at once, as on the run's page.
 */
export function ProductionCheckForm({ runCode, check, direct, onSent, onCancel }: { runCode: string; check: RunCheck; direct: boolean; onSent: () => void; onCancel: () => void }) {
  const batch = useLoaded(async () => [await api.getBatch(runCode)], [runCode], { enabled: check.kind === "silo" });
  const lots = useLoaded(async () => [await api.getBatchLots(runCode)], [runCode], { enabled: check.kind === "entry" });
  const failed = batch.error ?? lots.error;

  let body;
  if (check.kind === "silo") {
    const b = batch.rows[0];
    body = b ? <SizingForm batch={b} point={check.size as SiloSize} direct={direct} onSaved={onSent} /> : null;
  } else {
    const lot = lots.rows[0]?.lots.find((l) => l.code === check.lotCode);
    // QC-7 starts from the sample taken before the sorter, as on the run's page.
    const before = check.entryKind === "qc7_after" ? lot?.entries.filter((e) => e.kind === "qc7_before").at(-1)?.values : undefined;
    body = lot ? <EntryForm kind={check.entryKind} lot={lot} direct={direct} startValues={before} onSaved={onSent} onClose={onCancel} />
      : lots.rows[0] ? <p className="text-[13px] text-warmstone-800">Lot {check.lotCode} is no longer in this run.</p> : null;
  }

  return (
    <div className="rounded-xl border border-brand-200 bg-brand-50/40 p-4">
      {body ?? <p className="text-[13px] text-warmstone-500">{failed ?? "Opening the form…"}</p>}
    </div>
  );
}
