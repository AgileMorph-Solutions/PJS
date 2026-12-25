/**
 * Converts a Receipt row (with every stage relation included) into the exact wire shape the
 * frontend's ReceiptRecord expects, so TrackingApi doesn't have to change.
 *
 * `status` is attached, never stored. deriveStatus() is the single source of truth and runs from
 * the same @anagroci/contract module the frontend uses, so the two cannot disagree.
 */
import { deriveStatus } from "@anagroci/contract/domain/receiptStatus";
import type { ReceiptRecord, ReceiptStatus } from "@anagroci/contract/types/receipt";
import { assembleStageData, assembleBranches } from "./stageStore.js";
import { transferOrigin } from "./services/transferOrigin.js";

type AnyRow = Record<string, any>;

export function toReceiptRecord(row: AnyRow): ReceiptRecord & { status: ReceiptStatus } {
  const stageData = assembleStageData(row);
  const branches = assembleBranches(row);

  // lotNo / binNo are projections of the n-lot / n-bin stage rows, not columns on Receipt.
  // Keeping a second copy on the receipt is what used to force a sync block on every stage write.
  const lotNo = row.lot?.lotNumber ?? undefined;
  const binNo = row.bin?.binNumber ?? undefined;

  const record: ReceiptRecord = {
    id: row.id,
    source: row.source as "imported" | "entered",
    arrivalDate: row.arrivalDate,
    supplierName: row.supplierName,
    lbaCode: row.lbaCode,
    vehicleNo: row.vehicleNo,
    warehouse: row.warehouse,
    // What the person typed on the documents step; the receipt's own column was not filled by the app before 25 Dec 2026.
    origin: row.verify?.origin?.trim() || row.origin || undefined,
    lotNo: lotNo || undefined,
    binNo: binNo || undefined,
    ...(row.legacyId ? { legacyId: row.legacyId as string } : {}),
    ...(row.deliveryPlanId ? { deliveryPlanId: row.deliveryPlanId as string } : {}),
    ...(row.lockedAt ? { lockedAt: (row.lockedAt as Date).toISOString(), ...(row.locker?.displayName ? { lockedBy: row.locker.displayName as string } : {}) } : {}),
    ...(row.createdAt instanceof Date ? { createdAt: row.createdAt.toISOString() } : {}),
    stageData,
    branches,
    // Only a truck from the Unit warehouse has one, so every other record serializes exactly as before.
    ...(row.transferLine ? { transfer: transferOrigin(row.transferLine) } : {}),
    timeline: (row.timeline ?? [])
      .slice()
      .sort((a: AnyRow, b: AnyRow) => a.id - b.id)
      .map((t: AnyRow) => ({
        status: t.status as ReceiptStatus, at: t.at, note: t.note,
        // Only present when a user caused the entry, so pre-existing records serialize exactly as before.
        ...(t.actor?.displayName ? { actor: t.actor.displayName as string } : {}),
      })),
  };

  return { ...record, status: deriveStatus(record) };
}
