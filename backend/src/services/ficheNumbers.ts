/**
 * Where else a fiche number is recorded (user, 23 Dec 2026): on a truck's FICHE (Verify documents), or as one of a BKT's two
 * fiches (TransferDocument). Every fiche number is checked against every other, at every warehouse; a duplicate isn't saved
 * (user, 24 Dec 2026), except where two records share one paper by design (contract blockingFicheUses), which only warns.
 */
import { ficheKey, invalidFicheMessage, isTransferDocumentKind, sameFicheNumber, type FicheNumberUse, type TransferDocumentKind } from "@anagroci/contract/domain/transferDocuments";
import { normalizeFicheNumber, type FicheReading } from "@anagroci/contract/domain/fiche";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { ValidationError } from "../domain/validation.js";

type Db = Prisma.TransactionClient | typeof prisma;

/**
 * What isn't a repeat: the record being checked itself, and the receptions of the same truck, which carry its transfer fiche
 * by design (one reception per lot on the truck, the same paper on each).
 */
export interface FicheUseExclusions {
  receiptId?: string;
  /** This BKT's receptions don't count, nor its documents of these kinds. */
  transferId?: string;
  transferKinds?: readonly TransferDocumentKind[];
  /** Whether this BKT's receptions count. False for its source fiche: a reception holding that number is worth a warning. */
  skipReceptions?: boolean;
}

export async function ficheNumberUses(raw: string | null | undefined, ex: FicheUseExclusions = {}, db: Db = prisma): Promise<FicheNumberUse[]> {
  const key = ficheKey(raw);
  if (!key) return [];
  const [trucks, documents] = await Promise.all([
    // Stored as typed: "00076601" and "76601" are the same fiche, so the match is narrowed in the database and decided here.
    db.stageVerifyDocs.findMany({
      where: { fiche: { contains: key, mode: "insensitive" }, ...(ex.receiptId ? { receiptId: { not: ex.receiptId } } : {}) },
      select: { receiptId: true, fiche: true, receipt: { select: { warehouse: true, transferLine: { select: { transferId: true } } } } },
    }),
    // A handful per BKT, and the number lives in the reading's JSON: read them all and compare here.
    db.transferDocument.findMany({ select: { transferId: true, kind: true, reading: true } }),
  ]);
  const uses: FicheNumberUse[] = [];
  for (const t of trucks) {
    if (ficheKey(t.fiche) !== key) continue;
    if (ex.transferId && ex.skipReceptions !== false && t.receipt.transferLine?.transferId === ex.transferId) continue;
    uses.push({ on: "truck", receiptId: t.receiptId, warehouse: t.receipt.warehouse });
  }
  for (const d of documents) {
    if (!isTransferDocumentKind(d.kind)) continue;
    const reading = d.reading as FicheReading | null;
    if (!reading?.isCcaTransferFiche || ficheKey(reading.ficheNumber) !== key) continue;
    if (d.transferId === ex.transferId && (ex.transferKinds ?? []).includes(d.kind)) continue;
    uses.push({ on: "transfer", transferId: d.transferId, kind: d.kind });
  }
  return uses;
}

/** For a truck's FICHE: a reception from the Unit warehouse shares its truck's transfer fiche, which isn't a repeat. */
export async function ficheUsesForReceipt(receiptId: string, number: string, db: Db = prisma): Promise<FicheNumberUse[]> {
  const r = await db.receipt.findUnique({ where: { id: receiptId }, select: { transferLine: { select: { transferId: true } } } });
  const transferId = r?.transferLine?.transferId;
  return ficheNumberUses(number, transferId ? { receiptId, transferId, transferKinds: ["transfer"] } : { receiptId }, db);
}

/**
 * Refuses a truck's FICHE that is already used elsewhere. `stored` is what the truck holds now: a record that already carries a
 * duplicate from before the rule can still be saved again as it is.
 */
export async function assertFicheNotDuplicate(db: Db, receiptId: string, number: string | undefined, stored?: string): Promise<void> {
  if (!number?.trim() || sameFicheNumber(number, stored)) return;
  const message = invalidFicheMessage("truck", number, await ficheUsesForReceipt(receiptId, number, db));
  if (message) throw new ValidationError(message);
}

/** The number a reading gives, "" when the file isn't a fiche or its number couldn't be read. */
export const readFicheNumber = (reading: unknown): string => {
  const r = (reading ?? null) as FicheReading | null;
  return r?.isCcaTransferFiche ? normalizeFicheNumber(r.ficheNumber) : "";
};

/** Where else one of a BKT's two fiches is. Its own receptions carry its transfer fiche, so they aren't a repeat of that one. */
export const ficheUsesForTransferDocument = (transferId: string, kind: TransferDocumentKind, number: string) =>
  ficheNumberUses(number, { transferId, transferKinds: [kind], skipReceptions: kind === "transfer" });
