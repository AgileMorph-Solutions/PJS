/**
 * Price Approval's corrections to a truck's reception details (25 Dec 2026; the rules are contract domain/receptionCorrection.ts).
 *
 * Sending one stores the corrected values, the reason and what was recorded at that moment, and touches nothing on the truck.
 * The Warehouse Incharge of the truck's warehouse decides it on their Approvals page, in the same queue as the QFS Officer's
 * forms (services/submissions.ts routes the approval here; a rejection is the same as any submission's). Approving writes the
 * values through applyStageFields, in one transaction with the status change, so the change log records each field with the
 * Incharge as approver and Price Approval as the person who entered it, and the timeline keeps the reason.
 */
import type { FormSubmission, User } from "@prisma/client";
import type { Role } from "@anagroci/contract/data/roles";
import {
  CORRECTION_FORM_ID, CORRECTION_STAGES, canRequestCorrection, correctionBlocker, correctionChanges, correctionStale,
  correctionOnEmpty, correctionStops, isCorrectableField, recordedBefore, type StageValues,
} from "@anagroci/contract/domain/receptionCorrection";
import { fieldApplies } from "@anagroci/contract/domain/transferReception";
import { derivedRuleInForce } from "@anagroci/contract/domain/receiptMath";
import { deriveStatus } from "@anagroci/contract/domain/receiptStatus";
import type { ReceiptRecord } from "@anagroci/contract/types/receipt";
import { prisma } from "../db.js";
import { ForbiddenError, ValidationError } from "../domain/validation.js";
import { assembleStageData } from "../stageStore.js";
import { toReceiptRecord } from "../serialize.js";
import { applyStageFields, loadReceiptRow } from "./receipts.js";
import { assertFicheNotDuplicate } from "./ficheNumbers.js";

/** The correctable fields only, trimmed; a blank is refused rather than read as "clear it", which the Incharge does directly. */
function cleanCorrection(raw: unknown): StageValues {
  if (!raw || typeof raw !== "object") throw new ValidationError("values is required.");
  const out: StageValues = {};
  for (const [stageId, fields] of Object.entries(raw as StageValues)) {
    for (const [label, value] of Object.entries(fields ?? {})) {
      if (!isCorrectableField(stageId, label)) throw new ValidationError(`"${label}" can't be corrected here. Corrections cover the reception record from arrival to the GRN, without the price.`);
      const v = String(value ?? "").trim();
      if (!v) throw new ValidationError(`${label}: type the corrected value. To clear a value, ask the Warehouse Incharge.`);
      (out[stageId] ??= {})[label] = v;
    }
  }
  return out;
}

export async function requestCorrection(user: User & { role: Role }, receiptId: string, raw: unknown, rawMessage: unknown) {
  if (!canRequestCorrection(user.role)) throw new ForbiddenError("Only Price Approval sends corrections. The Warehouse Incharge or an Admin changes a value directly.");
  const message = String(rawMessage ?? "").trim();
  if (!message) throw new ValidationError("Say why the correction is needed: the Warehouse Incharge reads it before approving.");
  const values = cleanCorrection(raw);

  const row = await loadReceiptRow(receiptId);
  if (!row) throw Object.assign(new Error("Receipt not found"), { code: "P2025" });
  const current = assembleStageData(row as Record<string, unknown>);

  const changes = correctionChanges(current, values);
  if (!changes.length) throw new ValidationError("Nothing to correct: every value sent is already recorded on the truck.");
  // Only a recorded value is corrected; an empty field is the Incharge's to fill in.
  const empty = correctionOnEmpty(changes);
  if (empty.length) throw new ValidationError(empty.join(" "));
  // A value that can't be right under the reception's field rules is refused here, before it waits for approval.
  const stops = correctionStops(changes);
  if (stops.length) throw new ValidationError(stops.join(" "));
  const changed: StageValues = {};
  for (const c of changes) (changed[c.stageId] ??= {})[c.label] = c.to;

  // The checks the write itself makes at approval, made now, where Price Approval can still fix them.
  const fromTransfer = Boolean(row.transferLineId);
  const after = { ...current, ...Object.fromEntries(Object.entries(changed).map(([s, f]) => [s, { ...current[s], ...f }])) };
  for (const c of changes) {
    if (!fieldApplies({ transfer: fromTransfer || undefined }, c.stageId, c.label)) throw new ValidationError(`${c.label} isn't recorded for this truck.`);
    const rule = derivedRuleInForce(after, c.stageId, c.label);
    if (rule) throw new ValidationError(`${c.label} is calculated (${rule.formula}): correct the values it is calculated from instead.`);
  }

  await assertFicheNotDuplicate(prisma, receiptId, changed["n-verify"]?.["FICHE"], current["n-verify"]?.["FICHE"]);

  const earlier = await prisma.formSubmission.findMany({ where: { receiptId }, select: { formId: true, status: true } });
  const blocked = correctionBlocker(earlier);
  if (blocked) throw new ValidationError(blocked);

  return prisma.formSubmission.create({
    data: { receiptId, formId: CORRECTION_FORM_ID, values: changed, previousValues: recordedBefore(current, changed), message, submittedById: user.id },
  });
}

/** Called by approveSubmission for a correction it has loaded and found still waiting. */
export async function approveCorrection(reviewer: User, sub: FormSubmission) {
  const values = sub.values as StageValues;
  const previous = (sub.previousValues ?? {}) as StageValues;

  await prisma.$transaction(async (tx) => {
    const current = assembleStageData((await loadReceiptRow(sub.receiptId, tx)) as Record<string, unknown>);
    // Someone changed a value it would replace after Price Approval looked: approving would overwrite it unseen.
    const stale = correctionStale(previous, current);
    if (stale.length) {
      const what = stale.map((c) => `${c.label} (was ${c.from || "empty"}, now ${c.to || "empty"})`).join(", ");
      throw new ValidationError(`Since this correction was sent, ${what} changed on the truck. Reject it with a reason; Price Approval can send a new one.`);
    }
    // In the reception record's own order, so a weight is written before what is calculated from it.
    for (const stageId of CORRECTION_STAGES) {
      if (!values[stageId]) continue;
      await applyStageFields(tx, sub.receiptId, stageId, values[stageId]!, {
        actor: { id: reviewer.id, via: "approval", submissionId: sub.id }, correction: true,
      });
    }

    const fresh = await loadReceiptRow(sub.receiptId, tx);
    await tx.timelineEntry.create({
      data: {
        receiptId: sub.receiptId, status: deriveStatus(toReceiptRecord(fresh!) as ReceiptRecord), at: new Date().toISOString(),
        actorId: reviewer.id, note: `Correction approved (Price Approval): ${sub.message ?? ""}`.trim(),
      },
    });

    const flipped = await tx.formSubmission.updateMany({
      where: { id: sub.id, status: "submitted" },
      data: { status: "approved", reviewedById: reviewer.id, reviewedAt: new Date() },
    });
    if (flipped.count !== 1) throw new ValidationError("This correction was already reviewed.");
  });
}
