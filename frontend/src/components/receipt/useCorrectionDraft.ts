import { useCallback, useMemo, useState } from "react";
import type { ReceiptRecord } from "../../types/receipt";
import { computeDerivedFields, derivedRuleInForce } from "../../domain/receiptMath";
import { api } from "../../repository/api";
import { useSubmissions } from "../../state/userManagement";
import { stageById } from "../../data/stages";
import { fieldApplies } from "@anagroci/contract/domain/transferReception";
import {
  CORRECTION_STAGES, correctionBlocker, correctionChanges, correctionIssues, correctionStops, isCorrectableField, isCorrection, isRecorded,
  type StageValues,
} from "@anagroci/contract/domain/receptionCorrection";
import type { StageDraft } from "./useSubmissionDraft";
import { todayIso } from "@anagroci/contract/domain/dateFormat";

/**
 * Price Approval's correction to a truck's reception details (25 Dec 2026), typed in the same stage cards everyone uses: they
 * start a correction, the correctable fields open with the recorded values in them, and what they change is held here until
 * they send it, with a reason, for the Warehouse Incharge to approve. Nothing is saved field by field. One correction waits per
 * truck at a time (contract correctionBlocker); while it waits, the cards show the truck as recorded.
 */
export function useCorrectionDraft(receipt: ReceiptRecord | undefined, enabled: boolean) {
  const { rows, refetch } = useSubmissions({ receiptId: receipt?.id ?? "" }, { enabled: enabled && Boolean(receipt) });
  // Newest first; the server lists only this person's own (GET /api/submissions for a submitter).
  const sent = useMemo(() => rows.filter((s) => isCorrection(s.formId)).sort((a, b) => b.submittedAt.localeCompare(a.submittedAt)), [rows]);
  const waiting = sent.find((s) => s.status === "submitted");
  const blocker = correctionBlocker(sent);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<StageValues>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stageData = useMemo(() => receipt?.stageData ?? {}, [receipt?.stageData]);
  const active = enabled && editing && !blocker;
  /** The truck as it stands with the correction typed so far on it. */
  const values = useMemo(() => {
    const merged: StageValues = {};
    for (const [stageId, fields] of Object.entries(stageData)) merged[stageId] = { ...fields };
    if (active) for (const [stageId, fields] of Object.entries(draft)) merged[stageId] = { ...merged[stageId], ...fields };
    return merged;
  }, [stageData, draft, active]);
  const derived = useMemo(() => computeDerivedFields(values), [values]);
  const changes = useMemo(() => (active ? correctionChanges(stageData, draft) : []), [active, stageData, draft]);
  // The reception's own field rules on what is typed: warnings as at reception, and the values that can't be right, which
  // can't be sent (contract correctionStops; the server refuses them too).
  const issues = useMemo(
    () => correctionIssues(stageData, changes, { arrivalDate: receipt?.arrivalDate, today: todayIso() }),
    [stageData, changes, receipt?.arrivalDate],
  );
  const stops = useMemo(() => correctionStops(changes), [changes]);

  /** The fields of a stage open to the correction: correctable, recorded on the truck, used on it, and not a calculation in force. */
  const editableIn = (stageId: string) => (active && receipt
    ? (stageById[stageId]?.fields ?? []).map((f) => f.n).filter((label) =>
      isCorrectableField(stageId, label) && isRecorded(stageData, stageId, label) && fieldApplies(receipt, stageId, label)
      && !derivedRuleInForce(values, stageId, label))
    : []);

  const setField = useCallback((stageId: string, label: string, value: string) => {
    setError(null);
    setDraft((d) => ({ ...d, [stageId]: { ...d[stageId], [label]: value } }));
  }, []);

  const cancel = useCallback(() => { setDraft({}); setEditing(false); setError(null); }, []);

  /** Sends what changed with the reason; true when the server took it. */
  async function send(message: string): Promise<boolean> {
    if (!receipt || !changes.length || stops.length) return false;
    setBusy(true);
    setError(null);
    try {
      const out: StageValues = {};
      for (const c of changes) (out[c.stageId] ??= {})[c.label] = c.to;
      await api.requestCorrection(receipt.id, out, message.trim());
      cancel();
      await refetch();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  const stageDraft: StageDraft = {
    covers: (stageId) => active && CORRECTION_STAGES.includes(stageId),
    values, derived, setField, editableIn,
    // Beside each changed field, what is recorded now, so the change is visible before it is sent.
    notesFor: (stageId, labels) => Object.fromEntries(changes
      .filter((c) => c.stageId === stageId && labels.includes(c.label))
      .map((c) => [c.label, `Recorded: ${c.from || "empty"}. Changed in your correction.`])),
  };

  return {
    enabled, editing: active, start: () => setEditing(true), cancel, send, changes, issues, stops, sent, latest: sent[0], waiting, blocker, busy, error,
    /** Who approves it: the Incharge of the truck's own warehouse, or an Admin (both have the Approvals page). */
    approver: `the ${receipt?.warehouse ?? "warehouse's"} Warehouse Incharge or an Admin`,
    warehouse: receipt?.warehouse ?? "",
    stageDraft,
  };
}

export type CorrectionDraft = ReturnType<typeof useCorrectionDraft>;
