/**
 * RCN moved from one Bin to another of the same warehouse (14 Dec 2026, user), from the Bin's Warehouse activities page. The
 * rules are contract domain/binMove.ts; both Bins' stock follows through services/binStock.ts, nothing is stored on a Bin.
 */
import { binMoveProblems, type BinMove, type BinMoveDraft } from "@anagroci/contract/domain/binMove";
import { addDays } from "@anagroci/contract/domain/productionBatch";
import { parseQty } from "@anagroci/contract/domain/receiptMath";
import { Prisma } from "@prisma/client";
import { prisma } from "../db.js";
import { ValidationError } from "../domain/validation.js";
import { siteOf } from "./ids.js";
import { binMovesAt, binSiteProblem, siteBinStock } from "./binStock.js";

/** The moves in or out of one Bin, most recent first. */
export async function movesOfBin(names: readonly string[], binCode: string): Promise<BinMove[]> {
  return (await binMovesAt(names)).filter((m) => m.fromBin === binCode || m.toBin === binCode)
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
}

/** Held until the save ends, so two moves at the same moment can't both take the Bin's last kg. */
const lockBins = (tx: Prisma.TransactionClient, codes: string[]) =>
  tx.$queryRaw`SELECT code FROM "Bin" WHERE code IN (${Prisma.join([...codes].sort())}) ORDER BY code FOR UPDATE`;

export async function moveBetweenBins(names: readonly string[], binCode: string, input: BinMoveDraft, actor: { id: string }) {
  const from = binCode.trim().toUpperCase();
  const to = String(input.toBin ?? "").trim().toUpperCase();
  for (const code of to ? [from, to] : [from]) {
    const notHere = await binSiteProblem(names, code);
    if (notHere) throw new ValidationError(notHere);
  }
  await prisma.$transaction(async (tx) => {
    await lockBins(tx, to ? [from, to] : [from]);
    const held = (await siteBinStock(names)).get(from)?.kg ?? 0;
    // The server's clock is UTC: a day ahead of it may already be today where the person is. The form holds to their own day.
    const latest = addDays(new Date().toISOString().slice(0, 10), 1)!;
    const problem = Object.values(binMoveProblems(from, held, input, latest))[0];
    if (problem) throw new ValidationError(problem);
    const bin = await tx.bin.findUniqueOrThrow({ where: { code: from }, select: { warehouseName: true } });
    await tx.binMove.create({
      data: {
        warehouse: (await siteOf(tx, bin.warehouseName!)) ?? bin.warehouseName!, fromBin: from, toBin: to,
        kg: new Prisma.Decimal(parseQty(String(input.kg))!),
        bags: parseQty(String(input.bags ?? "")) ?? null, date: new Date(`${input.date!.trim()}T00:00:00Z`), createdById: actor.id,
      },
    });
  });
}
