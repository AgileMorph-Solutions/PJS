/**
 * A BKT's two CCA fiches (user, 23 Dec 2026): its source / reference fiche and its new transfer fiche. Uploaded at either end of
 * the truck — the Unit warehouse at dispatch, the Central warehouse on a reception of it — and kept once, on the BKT. Each is
 * checked and read exactly like a truck's fiche (services/ficheDocuments.ts); its number is
 * recorded on the BKT, where it can also be typed when the fiche can't be scanned (24 Dec 2026). That number is compared with every other fiche number (services/ficheNumbers.ts): a duplicate is refused, and the source fiche's own
 * supplier truck is only pointed out.
 */
import { Prisma } from "@prisma/client";
import type { FicheReading } from "@anagroci/contract/domain/fiche";
import { TRANSFER_DOCUMENT_KINDS, invalidFicheMessage, type TransferDocumentKind, type TransferDocumentView, type TransferDocumentsView } from "@anagroci/contract/domain/transferDocuments";
import { prisma } from "../db.js";
import { assertFicheFile, readFicheFile, type FicheActor, type FicheUpload } from "./ficheDocuments.js";
import { readFicheWithClaude, type FicheReader } from "./ficheReader.js";
import { FICHE_COLUMN, ficheUsesForTransferDocument, readFicheNumber, setTransferFicheNumbers } from "./ficheNumbers.js";
import { ValidationError } from "../domain/validation.js";

const META = {
  kind: true, fileName: true, mimeType: true, sizeBytes: true, uploadedAt: true, reading: true, readAt: true, readError: true,
  uploadedBy: { select: { displayName: true } },
} as const;

type MetaRow = Awaited<ReturnType<typeof prisma.transferDocument.findFirstOrThrow<{ select: typeof META }>>>;

async function toView(transferId: string, kind: TransferDocumentKind, row: MetaRow | undefined, ficheNumber: string): Promise<TransferDocumentView> {
  return {
    kind,
    document: row ? {
      fileName: row.fileName, mimeType: row.mimeType, sizeBytes: row.sizeBytes, uploadedAt: row.uploadedAt.toISOString(),
      uploadedBy: row.uploadedBy?.displayName ?? null, reading: (row.reading ?? null) as FicheReading | null, readAt: row.readAt?.toISOString() ?? null, readError: row.readError,
    } : null,
    ficheNumber,
    duplicates: ficheNumber ? await ficheUsesForTransferDocument(transferId, kind, ficheNumber) : [],
  };
}

export async function getTransferDocuments(transferId: string): Promise<TransferDocumentsView> {
  const [rows, t] = await Promise.all([
    prisma.transferDocument.findMany({ where: { transferId }, select: META }),
    prisma.transferRequest.findUniqueOrThrow({ where: { id: transferId }, select: { sourceFicheNo: true, transferFicheNo: true } }),
  ]);
  return {
    transferId,
    documents: await Promise.all(TRANSFER_DOCUMENT_KINDS.map((kind) => toView(transferId, kind, rows.find((r) => r.kind === kind), t[FICHE_COLUMN[kind]] ?? ""))),
  };
}

/** The file itself, for the browser to show. */
export function getTransferDocumentFile(transferId: string, kind: TransferDocumentKind) {
  return prisma.transferDocument.findUnique({ where: { transferId_kind: { transferId, kind } }, select: { fileName: true, mimeType: true, data: true } });
}

async function duplicateRefusal(transferId: string, kind: TransferDocumentKind, reading: unknown): Promise<string | null> {
  const number = readFicheNumber(reading);
  return number ? invalidFicheMessage(kind, number, await ficheUsesForTransferDocument(transferId, kind, number)) : null;
}

/** Keeps the fiche on the BKT (replacing an earlier one of the same kind, unless it is a duplicate) and reads it. Answers with both of the BKT's fiches. */
export async function uploadTransferDocument(
  transferId: string, kind: TransferDocumentKind, file: FicheUpload, actor: FicheActor, reader: FicheReader = readFicheWithClaude,
): Promise<TransferDocumentsView> {
  assertFicheFile(file);
  const result = await readFicheFile(reader, file.data, file.mimeType);
  const refusal = await duplicateRefusal(transferId, kind, result.reading);
  if (refusal) throw new ValidationError(refusal);
  // A new file replaces the old one whole: one that couldn't be read must not keep the previous file's reading.
  const data = {
    fileName: file.fileName.slice(0, 200) || "fiche", mimeType: file.mimeType, sizeBytes: file.data.length, data: new Uint8Array(file.data),
    uploadedAt: new Date(), uploadedById: actor.id,
    reading: result.reading ?? Prisma.DbNull, readModel: result.readModel, readError: result.readError, readAt: result.readAt,
  };
  const where = { transferId_kind: { transferId, kind } };
  await prisma.$transaction(async (tx) => {
    const before = await tx.transferDocument.findUnique({ where, select: { reading: true } });
    const { [FICHE_COLUMN[kind]]: recorded } = await tx.transferRequest.findUniqueOrThrow({ where: { id: transferId }, select: { sourceFicheNo: true, transferFicheNo: true } });
    await tx.transferDocument.upsert({ where, create: { transferId, kind, ...data }, update: data });
    // The number follows the fiche. One that couldn't be read leaves a typed number alone, but not one that came off the file it replaces.
    const read = readFicheNumber(result.reading);
    if (read) await setTransferFicheNumbers(tx, transferId, { [kind]: read });
    else if (recorded && recorded === readFicheNumber(before?.reading)) await setTransferFicheNumbers(tx, transferId, { [kind]: null });
  });
  return getTransferDocuments(transferId);
}

/** Reads the kept file again, after a failed read. Null when none of this kind is kept. */
export async function rereadTransferDocument(
  transferId: string, kind: TransferDocumentKind, reader: FicheReader = readFicheWithClaude,
): Promise<TransferDocumentsView | null> {
  const where = { transferId_kind: { transferId, kind } };
  const file = await prisma.transferDocument.findUnique({ where, select: { data: true, mimeType: true } });
  if (!file) return null;
  let result = await readFicheFile(reader, Buffer.from(file.data), file.mimeType);
  const refusal = await duplicateRefusal(transferId, kind, result.reading);
  if (refusal) result = { reading: undefined, readModel: null, readError: refusal, readAt: null };
  // A failed read keeps what an earlier read found and only says why this one failed.
  await prisma.$transaction(async (tx) => {
    await tx.transferDocument.update({
      where,
      data: result.reading
        ? { reading: result.reading, readModel: result.readModel, readError: null, readAt: result.readAt }
        : { readError: result.readError },
    });
    const read = readFicheNumber(result.reading);
    if (read) await setTransferFicheNumbers(tx, transferId, { [kind]: read });
  });
  return getTransferDocuments(transferId);
}

/** One fiche's number as typed, at either end of the truck: refused when it is a duplicate, blank clears it. */
export async function saveTransferFicheNumber(transferId: string, kind: TransferDocumentKind, number: string): Promise<TransferDocumentsView> {
  await prisma.$transaction((tx) => setTransferFicheNumbers(tx, transferId, { [kind]: number }));
  return getTransferDocuments(transferId);
}
