/**
 * Phase 7, machine peeling and grading: one record a day per production run (contract domain/machinePeeling.ts). A day is often
 * peeled first and graded later, so it can be changed. Every figure is worked out on read: correcting a day moves the WIP of
 * the days after it.
 */
import type { MachinePeelingDay } from "@prisma/client";
import { GRADING_GRADES, PEELED_PARTS, chainMachinePeeling, machinePeelingError, type MachinePeelingDayView, type MachinePeelingInput } from "@anagroci/contract/domain/machinePeeling";
import { formatDate, todayIso } from "@anagroci/contract/domain/dateFormat";
import { rcnFutureLimit } from "@anagroci/contract/domain/rcnReceipt";
import { prisma } from "../../db.js";
import { ValidationError } from "../../domain/validation.js";
import { runWhere } from "./batches.js";
import type { Actor } from "./rcnReceipts.js";

export async function listMachinePeelingDays(batchCode: string): Promise<MachinePeelingDayView[]> {
  const rows = await prisma.machinePeelingDay.findMany({ where: { batchCode }, include: { createdBy: { select: { displayName: true } } } });
  return chainMachinePeeling(rows.map((d) => ({
    id: d.id, batchCode: d.batchCode, date: d.date, inputKg: d.inputKg, peeled: d.peeled as Record<string, string>, graded: d.graded as Record<string, string>,
    createdBy: d.createdBy.displayName,
  })));
}

/** Only the sheet's own rows, and only those with kg. */
const filled = (kg: Record<string, string | undefined> | undefined, keys: readonly string[]): Record<string, string> =>
  Object.fromEntries(keys.map((k) => [k, (kg?.[k] ?? "").trim()]).filter(([, v]) => v));

/** The day as it is stored, once nothing stops it: one record a day, as the sheet has one column a day. */
async function checked(batchCode: string, input: MachinePeelingInput, id?: number) {
  const problem = machinePeelingError(input, rcnFutureLimit(todayIso()));
  if (problem) throw new ValidationError(problem);
  const date = input.date!.trim();
  const same = await prisma.machinePeelingDay.findUnique({ where: { batchCode_date: { batchCode, date } }, select: { id: true } });
  if (same && same.id !== id) throw new ValidationError(`${formatDate(date)} is already recorded for this production run. Open that day and change it.`);
  return { date, inputKg: (input.inputKg ?? "").trim(), peeled: filled(input.peeled, PEELED_PARTS), graded: filled(input.graded, GRADING_GRADES) };
}

export async function addMachinePeelingDay(site: string, actor: Actor, input: MachinePeelingInput): Promise<void> {
  const batch = await prisma.productionBatch.findFirst({ where: runWhere(site, input.batchCode ?? ""), select: { code: true } });
  if (!batch) throw new ValidationError(`Production run ${input.batchCode ?? ""} doesn't exist at ${site}.`);
  await prisma.machinePeelingDay.create({ data: { batchCode: batch.code, ...(await checked(batch.code, input)), createdById: actor.id } });
}

async function dayAt(site: string, id: number): Promise<MachinePeelingDay> {
  const d = await prisma.machinePeelingDay.findFirst({ where: { id, batch: { warehouse: site } } });
  if (!d) throw new ValidationError(`Machine peeling day ${id} doesn't exist at ${site}.`);
  return d;
}

export async function updateMachinePeelingDay(site: string, id: number, input: MachinePeelingInput): Promise<void> {
  const d = await dayAt(site, id);
  await prisma.machinePeelingDay.update({ where: { id: d.id }, data: await checked(d.batchCode, input, d.id) });
}

export async function deleteMachinePeelingDay(site: string, id: number): Promise<void> {
  const d = await dayAt(site, id);
  await prisma.machinePeelingDay.delete({ where: { id: d.id } });
}
