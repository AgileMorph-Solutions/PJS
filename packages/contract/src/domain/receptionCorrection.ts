/**
 * Price Approval corrects reception details (user, 25 Dec 2026): while pricing a truck they may find a value on its
 * reception record wrong (the supplier, a weight, a bag count). They don't change it themselves: they send the corrected
 * values with a message saying why, and the Warehouse Incharge of that truck's warehouse approves or rejects it on their
 * Approvals page. Approving applies the values through the same stage write every edit uses, so the change log names who
 * asked, who approved, and why. Nothing on the truck changes before that.
 *
 * A correction is stored as a FormSubmission (formId CORRECTION_FORM_ID) with the message and the values as they stood when
 * it was sent, so the Incharge sees "was → corrected to" and an approval can refuse to overwrite a value changed since.
 */
import { PRICE_FIELDS, type Role } from "../data/roles.js";
import { stageById } from "../data/stages.js";
import { derivedRuleFor } from "./receiptMath.js";
import { isSupplierLinkedField } from "./supplierCode.js";

export const CORRECTION_FORM_ID = "reception-correction";
export const CORRECTION_TITLE = "Price Approval — reception correction";

/**
 * The reception record from the gate to the GRN, as a person types it: arrival, documents, weighing, unloading, net weight,
 * GRN. Not the quality analysis (the QFS Officer's measurements and the Pass/Fail decision), nor the Lot (the system issues
 * it) or the Bin (the warehouse's own placing, finalised separately).
 */
export const CORRECTION_STAGES: readonly string[] = ["n-gate", "n-verify", "n-gross", "n-unload", "n-netwt", "n-grn"];

export const isCorrection = (formId: string): boolean => formId === CORRECTION_FORM_ID;

/** Only Price Approval asks: the Warehouse Incharge and an Admin change a recorded value themselves. */
export const canRequestCorrection = (role: Role): boolean => role === "price_approver";

/**
 * A field a correction may carry. The price and amount are Price Approval's own, set directly (canSetPrice); the LBA code
 * follows the supplier; a calculated value nobody types (gross weight, amount) follows its inputs, so those are corrected.
 */
export function isCorrectableField(stageId: string, label: string): boolean {
  if (!CORRECTION_STAGES.includes(stageId)) return false;
  if (!stageById[stageId]?.fields.some((f) => f.n === label)) return false;
  if (PRICE_FIELDS.some(([s, l]) => s === stageId && l === label)) return false;
  if (isSupplierLinkedField(stageId, label)) return false;
  const rule = derivedRuleFor(stageId, label);
  return !(rule && !rule.editable);
}

export type StageValues = Record<string, Record<string, string>>;

export interface CorrectionChange { stageId: string; label: string; from: string; to: string }

const read = (values: Partial<StageValues> | undefined, stageId: string, label: string) => (values?.[stageId]?.[label] ?? "").trim();

/** What the correction would change on the truck as it stands: one row per value that differs. */
export function correctionChanges(current: Partial<StageValues>, corrected: StageValues): CorrectionChange[] {
  return Object.entries(corrected).flatMap(([stageId, fields]) =>
    Object.entries(fields).flatMap(([label, value]) => {
      const from = read(current, stageId, label);
      const to = String(value ?? "").trim();
      return from === to ? [] : [{ stageId, label, from, to }];
    }));
}

/**
 * The values recorded when the correction was sent, for the fields it changes. Kept beside it, so the Incharge reads what
 * Price Approval saw, and an approval can tell when someone changed the value in between (correctionStale).
 */
export function recordedBefore(current: Partial<StageValues>, corrected: StageValues): StageValues {
  const out: StageValues = {};
  for (const [stageId, fields] of Object.entries(corrected)) {
    for (const label of Object.keys(fields)) (out[stageId] ??= {})[label] = read(current, stageId, label);
  }
  return out;
}

/** The fields recorded differently now than when the correction was sent: approving would overwrite a newer value unseen. */
export function correctionStale(previous: StageValues, current: Partial<StageValues>): CorrectionChange[] {
  return Object.entries(previous).flatMap(([stageId, fields]) =>
    Object.entries(fields).flatMap(([label, was]) => {
      const now = read(current, stageId, label);
      return now === (was ?? "").trim() ? [] : [{ stageId, label, from: was ?? "", to: now }];
    }));
}

/** Why another correction can't be sent for this truck yet, or undefined when it can: one waits for the Incharge at a time. */
export function correctionBlocker(earlier: readonly { formId: string; status: string }[]): string | undefined {
  return earlier.some((s) => isCorrection(s.formId) && s.status === "submitted")
    ? "A correction for this truck is already waiting for the Warehouse Incharge. Once it is decided you can send another."
    : undefined;
}
