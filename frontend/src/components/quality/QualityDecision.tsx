import { useState } from "react";
import { api } from "../../repository/api";
import { usePendingApprovals } from "../../state/PendingApprovals";
import { Button } from "../ui/Button";
import { DecidedNote } from "../ui/DecidedNote";
import { Field, Input } from "../ui/Input";

/**
 * Approve or reject a QFS Officer's quality check (drying, transfer lot): the Approvals card and the lot's own Weight & quality
 * window both decide with it (14 Dec 2026, user: the Incharge needn't go to Approvals). A rejection needs its reason. The
 * decision shows at once and is taken back if the server refuses; the approvals count and `onDecided` follow the server's answer.
 */
export function QualityDecision({ id, approveBody, approveLabel = "Approve the check", onPress, onDecided }: {
  id: number;
  /** What the approval carries besides the check, read when Approve is pressed (a drying's new Bin). */
  approveBody?: () => { destinationBin?: string };
  approveLabel?: string;
  /** Approve or Reject was pressed: the answer is on its way. */
  onPress?: () => void;
  /** After the server's answer, before the approvals list is read again: the caller's own rows are fresh first, so nothing
   * reads as it was before the decision in between. */
  onDecided?: (decision: "approved" | "rejected") => void | Promise<unknown>;
}) {
  const { refresh } = usePendingApprovals();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [decided, setDecided] = useState<"approved" | "rejected" | null>(null);

  async function act(fn: () => Promise<unknown>, decision: "approved" | "rejected") {
    setBusy(true); setError(null); setDecided(decision); onPress?.();
    try { await fn(); await onDecided?.(decision); refresh(); } catch (e) { setDecided(null); setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(false); }
  }

  return (
    <>
      {decided ? <DecidedNote decision={decided} /> : (
        <div className="flex items-end gap-3 flex-wrap justify-end">
          {!rejecting ? (
            <>
              <Button variant="secondary" disabled={busy} onClick={() => setRejecting(true)}>Reject</Button>
              <Button disabled={busy} icon="check" onClick={() => void act(() => api.approveQualityCheck(id, approveBody?.() ?? {}), "approved")}>{approveLabel}</Button>
            </>
          ) : (
            <>
              <div className="flex-1 min-w-[14rem]"><Field label="Reason"><Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why it is rejected (required)" /></Field></div>
              <Button variant="secondary" onClick={() => setRejecting(false)}>Cancel</Button>
              <Button variant="danger" disabled={busy || !reason.trim()} onClick={() => void act(() => api.rejectQualityCheck(id, reason.trim()), "rejected")}>Reject the check</Button>
            </>
          )}
        </div>
      )}
      {error && <p role="alert" className="text-[12px] text-danger-700 bg-danger-100 rounded-lg px-3 py-2">{error}</p>}
    </>
  );
}
