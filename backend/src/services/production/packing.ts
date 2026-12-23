/** Stage 7, Packing & dispatch: the pouches packed and what leaves them (contract domain/packing.ts). Figures are worked out on read. */
import type { Prisma } from "@prisma/client";
import { contractKey, packedOutError, packingError, pouchCount, type PackedLine, type PackedOutInput, type PackedOutKind, type PackingData, type PackingInput, type PackingSource } from "@anagroci/contract/domain/packing";
import { todayIso } from "@anagroci/contract/domain/dateFormat";
import { rcnFutureLimit } from "@anagroci/contract/domain/rcnReceipt";
import { prisma } from "../../db.js";
import { ValidationError } from "../../domain/validation.js";
import { listFactoryBins } from "./factoryBins.js";
import type { Actor } from "./rcnReceipts.js";
import { runWhere } from "./batches.js";

const name = { select: { displayName: true } };
const INCLUDE = { createdBy: name, lot: { select: { factoryBin: true } }, outs: { include: { createdBy: name }, orderBy: { id: "asc" } } } satisfies Prisma.PackedLineInclude;

/** The factory's packed lines, oldest first. */
export async function listPackedLines(site: string): Promise<PackedLine[]> {
  const rows = await prisma.packedLine.findMany({ where: { batch: { warehouse: site } }, include: INCLUDE, orderBy: [{ date: "asc" }, { id: "asc" }] });
  return rows.map((l) => ({
    id: l.id, batchCode: l.batchCode, date: l.date, productCode: l.productCode, source: l.source as PackingSource,
    // The Lot's own bin, so correcting the Lot moves its pouches with it.
    factoryBin: l.lot?.factoryBin || l.factoryBin, lotCode: l.lotCode, pouches: l.pouches, createdBy: l.createdBy.displayName,
    outs: l.outs.map((o) => ({ id: o.id, kind: o.kind as PackedOutKind, contractNo: o.contractNo, pouches: o.pouches, createdBy: o.createdBy.displayName, createdAt: o.createdAt.toISOString() })),
  }));
}

export async function packingData(site: string): Promise<PackingData> {
  return { lines: await listPackedLines(site) };
}

export async function addPackedLine(site: string, actor: Actor, input: PackingInput): Promise<void> {
  const batch = await prisma.productionBatch.findFirst({ where: runWhere(site, input.batchCode ?? ""), select: { code: true } });
  if (!batch) throw new ValidationError(`Production run ${input.batchCode ?? ""} doesn't exist at ${site}.`);
  const lotCode = (input.lotCode ?? "").trim() || null;
  const lot = lotCode ? await prisma.factoryLot.findFirst({ where: { code: lotCode, batchCode: batch.code }, select: { factoryBin: true } }) : null;
  if (lotCode && !lot) throw new ValidationError(`Lot ${lotCode} is not in production run ${batch.code}.`);
  // A Lot is from one production bin: its own, whatever was sent.
  const factoryBin = (lot?.factoryBin || (input.factoryBin ?? "")).trim().toUpperCase();
  const problem = packingError({ ...input, factoryBin }, rcnFutureLimit(todayIso()));
  if (problem) throw new ValidationError(problem);
  if (!lot?.factoryBin && !(await listFactoryBins(site)).some((b) => b.toUpperCase() === factoryBin)) throw new ValidationError(`Production bin ${factoryBin} is not in the factory's list.`);
  await prisma.packedLine.create({
    data: { batchCode: batch.code, date: input.date!.trim(), productCode: input.productCode!.trim(), source: input.source!, factoryBin, lotCode, pouches: pouchCount(input.pouches)!, createdById: actor.id },
  });
}

export async function deletePackedLine(site: string, id: number): Promise<void> {
  const line = await prisma.packedLine.findFirst({ where: { id, batch: { warehouse: site } }, select: { id: true, _count: { select: { outs: true } } } });
  if (!line) throw new ValidationError(`Packed line ${id} doesn't exist at ${site}.`);
  if (line._count.outs > 0) throw new ValidationError("Pouches of this line have already left. Remove what was sent out first.");
  await prisma.packedLine.delete({ where: { id } });
}

/** Pouches leaving one or more packed lines, all or none. More than is left still saves: the stock then shows below 0. */
export async function sendOut(site: string, actor: Actor, input: PackedOutInput): Promise<void> {
  const problem = packedOutError(input);
  if (problem) throw new ValidationError(problem);
  const lines = input.lines!.map((l) => ({ packedId: Number(l.packedId), pouches: pouchCount(l.pouches)! }));
  const known = await prisma.packedLine.count({ where: { batch: { warehouse: site }, id: { in: lines.map((l) => l.packedId) } } });
  if (known !== lines.length) throw new ValidationError("A packed line is no longer there. Open the form again.");
  const contractNo = input.kind === "dispatch" ? contractKey(input.contractNo) : null;
  await prisma.$transaction(async (tx) => {
    for (const l of lines) await tx.packedOut.create({ data: { ...l, kind: input.kind!, contractNo, createdById: actor.id } });
  });
}

export async function deletePackedOut(site: string, id: number): Promise<void> {
  const out = await prisma.packedOut.findFirst({ where: { id, packed: { batch: { warehouse: site } } }, select: { id: true } });
  if (!out) throw new ValidationError("That line is already removed.");
  await prisma.packedOut.delete({ where: { id } });
}
