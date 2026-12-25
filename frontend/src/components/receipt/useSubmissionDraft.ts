import { useCallback, useMemo, useState } from "react";
import type { ReceiptRecord } from "../../types/receipt";
import { formForRole, submitAgainBlocker, whoChangesRecorded, type Role } from "../../data/roles";
import { computeDerivedFields, derivedRuleFor } from "../../domain/receiptMath";
import { api } from "../../repository/api";
import { useSubmissions } from "../../state/userManagement";
import { isSupplierLinkedField } from "@anagroci/contract/domain/supplierCode";

/**
 * A QFS Officer's form, filled in on the same stage cards everyone else uses (team, 23 Nov 2026: "the form
 * should be the same for everyone"). Their fields are typed into a draft here, never saved field by field; the whole draft is
 * submitted for the Warehouse Incharge to approve. Shared by every stage card of the page, since one form spans several stages
 * (the QFS Officer's: Quality analysis and Unloading).
 *
 * A value already recorded on the truck stays locked (22 Nov 2026): only the Incharge or an Admin changes it, and the server
 * refuses the same (contract changesToRecorded). A calculated field (KOR) follows what is typed and is never sent itself.
 */
export function useSubmissionDraft(receipt: ReceiptRecord | undefined, role: Role, enabled: boolean) {
  const form = enabled ? formForRole(role) : undefined;
  const { rows, refetch } = useSubmissions({ receiptId: receipt?.id ?? "" }, { enabled: Boolean(form && receipt) });
  // Every time this form was sent for this truck, newest first. After an approval it may be sent again for what is still
  // empty (contract submitAgainBlocker); one waiting for approval, or a rejection, holds it — `existing` is that one.
  const sentBefore = useMemo(
    () => (form ? rows.filter((s) => s.formId === form.id).sort((a, b) => b.submittedAt.localeCompare(a.submittedAt)) : []),
    [rows, form],
  );
  const latest = sentBefore[0];
  const blocker = submitAgainBlocker(sentBefore);
  const existing = blocker ? sentBefore.find((s) => s.status !== "approved") : undefined;
  const [draft, setDraft] = useState<Record<string, Record<string, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stageData = useMemo(() => receipt?.stageData ?? {}, [receipt?.stageData]);
  /** The truck as it stands with this person's values on it: what they typed, or once submitted, what they sent. */
  const values = useMemo(() => {
    const merged: Record<string, Record<string, string>> = {};
    for (const [stageId, fields] of Object.entries(stageData)) merged[stageId] = { ...fields };
    for (const [stageId, fields] of Object.entries(existing ? existing.values : draft)) merged[stageId] = { ...merged[stageId], ...fields };
    return merged;
  }, [stageData, draft, existing]);
  const derived = useMemo(() => computeDerivedFields(values), [values]);

  const labelsOn = (stageId: string) => form?.stages.find((s) => s.stageId === stageId)?.labels ?? [];
  const recorded = (stageId: string, label: string) => (stageData[stageId]?.[label] ?? "").trim() !== "";
  const calculated = (stageId: string, label: string) => {
    // The LBA code follows the supplier (the server sets it on approval), like a calculation: nobody types it.
    if (isSupplierLinkedField(stageId, label)) return true;
    const rule = derivedRuleFor(stageId, label);
    return Boolean(rule && !rule.editable && (!rule.fallbackToTyped || rule.calculatedOnlyInApp || derived[stageId]?.[label] !== undefined));
  };
  /** The fields of this stage this person may still type: on their form, not recorded, not calculated, not yet submitted. */
  const editableIn = (stageId: string) => (existing ? [] : labelsOn(stageId).filter((l) => !recorded(stageId, l) && !calculated(stageId, l)));
  const open = (form?.stages ?? []).flatMap((s) => editableIn(s.stageId).map((label) => ({ stageId: s.stageId, label })));
  const typed = open.filter((o) => (draft[o.stageId]?.[o.label] ?? "").trim() !== "");

  const setField = useCallback((stageId: string, label: string, value: string) => {
    setError(null);
    setDraft((d) => ({ ...d, [stageId]: { ...d[stageId], [label]: value } }));
  }, []);

  async function submit(afterSubmit: () => Promise<void>) {
    if (!receipt) return;
    setBusy(true);
    setError(null);
    try {
      const out: Record<string, Record<string, string>> = {};
      for (const o of typed) (out[o.stageId] ??= {})[o.label] = draft[o.stageId]![o.label]!.trim();
      await api.submitForm(receipt.id, out);
      setDraft({});
      await refetch();
      await afterSubmit();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  return {
    form, existing, latest, blocker, values, derived, busy, error, open, typed, setField, submit,
    /** A field of their form already recorded on the truck (not a calculation): theirs no more, the Incharge's or an Admin's. */
    lockedForMe: (stageId: string, label: string) => labelsOn(stageId).includes(label) && recorded(stageId, label) && !calculated(stageId, label),
    /** Whether this stage is part of this person's form. */
    covers: (stageId: string) => labelsOn(stageId).length > 0,
    editableIn,
    /** How a field this person sent stands: the newest submission that carried it (waiting, approved or rejected). */
    sentStatus: (stageId: string, label: string) => sentBefore.find((s) => s.values[stageId]?.[label] !== undefined)?.status,
  };
}

export type SubmissionDraft = ReturnType<typeof useSubmissionDraft>;

/**
 * What a stage card needs from whichever draft someone types into instead of saving field by field: the QFS Officer's form
 * (useSubmissionDraft) or Price Approval's correction (useCorrectionDraft).
 */
export interface StageDraft {
  /** Whether this stage is typed into the draft rather than shown as recorded. */
  covers: (stageId: string) => boolean;
  /** The truck with the draft's values on it, and what is calculated from them. */
  values: Record<string, Record<string, string>>;
  derived: Record<string, Record<string, string>>;
  setField: (stageId: string, label: string, value: string) => void;
  /** The fields of a stage open to typing. */
  editableIn: (stageId: string) => string[];
  /** The note under each field, by label. */
  notesFor: (stageId: string, labels: readonly string[]) => Record<string, string>;
}

/** The QFS Officer's form as a stage card reads it. */
export const formStageDraft = (draft: SubmissionDraft): StageDraft => ({
  covers: draft.covers, values: draft.values, derived: draft.derived, setField: draft.setField, editableIn: draft.editableIn,
  notesFor: (stageId, labels) => submissionNotes(draft, stageId, labels),
});

const SUBMISSION_STATUS: Record<string, string> = { submitted: "waiting for approval", approved: "approved", rejected: "rejected" };

/**
 * The notes under a person's own form fields: what each value they sent is waiting for, and on a value already recorded, who
 * may change it. The same on the truck's page and on the Quality checks page (14 Dec 2026, user: the two forms must match).
 */
export function submissionNotes(draft: SubmissionDraft, stageId: string, labels: readonly string[]): Record<string, string> {
  return Object.fromEntries(labels.flatMap((label) => {
    const st = draft.sentStatus(stageId, label);
    const sent = st ? `Sent by you · ${SUBMISSION_STATUS[st] ?? st}.` : "";
    if (draft.lockedForMe(stageId, label)) return [[label, `${sent || "Recorded."} Only ${whoChangesRecorded(stageId, label)} can change it: ask them if it needs correcting.`]];
    return sent ? [[label, sent]] : [];
  }));
}
