/**
 * Where else a fiche number is recorded (user, 23 Dec 2026): on a truck's FICHE (Verify documents), or as one of a BKT's two
 * fiches (TransferRequest's sourceFicheNo / transferFicheNo). Every fiche number is checked against every other, at every warehouse; a duplicate isn't saved
 * (user, 24 Dec 2026), except where two records share one paper by design (contract blockingFicheUses), which only warns.
 */
import { ficheKey, ficheNumberProblem, invalidFicheMessage, numberOnFiche, sameFicheNumber, TRANSFER_DOCUMENT_TEXT, type FicheNumberUse, type TransferDocumentKind } from "@anagroci/contract/domain/transferDocuments";
import { normalizeFicheNumber, type FicheReading } from "@anagroci/contract/domain/fiche";
import type { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { ValidationError } from "../domain/validation.js";

type Db = Prisma.TransactionClient | typeof prisma;

/** Where each of a BKT's two fiche numbers is recorded on it. */
export const FICHE_COLUMN = { source: "sourceFicheNo", transfer: "transferFicheNo" } as const satisfies Record<TransferDocumentKind, string>;
type FicheColumn = (typeof FICHE_COLUMN)[TransferDocumentKind];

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
  const [trucks, transfers] = await Promise.all([
    // Stored as typed: "00076601" and "76601" are the same fiche, so the match is narrowed in the database and decided here.
    db.stageVerifyDocs.findMany({
      where: { fiche: { contains: key, mode: "insensitive" }, ...(ex.receiptId ? { receiptId: { not: ex.receiptId } } : {}) },
      select: { receiptId: true, fiche: true, receipt: { select: { warehouse: true, transferLine: { select: { transferId: true } } } } },
    }),
    // Always stored without leading zeros (setTransferFicheNumbers), which is what the key is.
    db.transferRequest.findMany({ where: { OR: [{ sourceFicheNo: key }, { transferFicheNo: key }] }, select: { id: true, sourceFicheNo: true, transferFicheNo: true } }),
  ]);
  const uses: FicheNumberUse[] = [];
  for (const t of trucks) {
    if (ficheKey(t.fiche) !== key) continue;
    if (ex.transferId && ex.skipReceptions !== false && t.receipt.transferLine?.transferId === ex.transferId) continue;
    uses.push({ on: "truck", receiptId: t.receiptId, warehouse: t.receipt.warehouse });
  }
  for (const t of transfers) {
    for (const [kind, column] of Object.entries(FICHE_COLUMN) as [TransferDocumentKind, FicheColumn][]) {
      if (t[column] !== key || (t.id === ex.transferId && (ex.transferKinds ?? []).includes(kind))) continue;
      uses.push({ on: "transfer", transferId: t.id, kind });
    }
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

/** The number a stored reading (JSON) gives; "" when there is none. */
export const readFicheNumber = (reading: unknown): string => numberOnFiche((reading ?? null) as FicheReading | null);

/** Where else one of a BKT's two fiches is. Its own receptions carry its transfer fiche, so they aren't a repeat of that one. */
export const ficheUsesForTransferDocument = (transferId: string, kind: TransferDocumentKind, number: string, db: Db = prisma) =>
  ficheNumberUses(number, { transferId, transferKinds: [kind], skipReceptions: kind === "transfer" }, db);

/**
 * Records the numbers of a BKT's fiches (a kind left out stays as it is, blank clears it), refusing one that isn't a number or is a
 * duplicate. Written first and checked after, so two numbers corrected together are checked against each other as they will be;
 * the caller's transaction undoes both on a refusal.
 */
export async function setTransferFicheNumbers(tx: Prisma.TransactionClient, transferId: string, numbers: Partial<Record<TransferDocumentKind, string | null>>): Promise<void> {
  const given = (Object.entries(numbers) as [TransferDocumentKind, string | null | undefined][]).filter(([, raw]) => raw !== undefined);
  if (!given.length) return;
  for (const [kind, raw] of given) {
    const problem = ficheNumberProblem(raw);
    if (problem) throw new ValidationError(`${TRANSFER_DOCUMENT_TEXT[kind].title} "${raw}": ${problem}`);
  }
  await tx.transferRequest.update({ where: { id: transferId }, data: Object.fromEntries(given.map(([kind, raw]) => [FICHE_COLUMN[kind], normalizeFicheNumber(raw) || null])) });
  for (const [kind, raw] of given) {
    const number = normalizeFicheNumber(raw);
    const refusal = number && invalidFicheMessage(kind, number, await ficheUsesForTransferDocument(transferId, kind, number, tx));
    if (refusal) throw new ValidationError(refusal);
  }
}
