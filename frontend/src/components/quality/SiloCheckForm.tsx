import { useEffect, useState } from "react";
import { SizingForm } from "../production/SizingChecks";
import { Button } from "../ui/Button";
import { api, ApiError } from "../../repository/api";
import type { SiloSize } from "@anagroci/contract/domain/calibration";
import type { BatchDetail } from "@anagroci/contract/types/productionBatch";

/**
 * QC-2, a silo sample, filled on the Quality checks page (user, 10 Dec 2026): the QFS Officer doesn't open production runs,
 * so the run's silo check form comes to them here, the same form and rules as on the run's Calibration step.
 */
export function SiloCheckForm({ runCode, size, direct, onSent, onCancel }: {
  runCode: string; size?: string; direct: boolean; onSent: () => void; onCancel: () => void;
}) {
  const [batch, setBatch] = useState<BatchDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api.getBatch(runCode).then((b) => live && setBatch(b)).catch((e) => live && setError(e instanceof ApiError ? e.message : String(e)));
    return () => { live = false; };
  }, [runCode]);

  if (error) return <p role="alert" className="text-[12px] text-danger-700">{error}</p>;
  if (!batch) return <p className="text-[13px] text-warmstone-500">Loading…</p>;
  return (
    <div className="space-y-3">
      <SizingForm batch={batch} point={(size ?? "") as SiloSize | ""} direct={direct} onSaved={onSent} />
      <div className="flex justify-end"><Button variant="secondary" onClick={onCancel}>Close</Button></div>
    </div>
  );
}
