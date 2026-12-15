/**
 * Fills each served truck's blank "Closing stock (kg)": the net weight of every other truck unloaded into its warehouse up to
 * the day it was unloaded (contract domain/dayClosingStock.ts). Worked out on every read and never stored, so it moves as soon as another
 * truck is unloaded. A figure the warehouse typed is stored and served as it is.
 */
import { dayClosingStock, stockDay, withDayClosingStock, DAY_CLOSING_STOCK_LABEL, DAY_CLOSING_STOCK_STAGE, type DayTruck } from "@anagroci/contract/domain/dayClosingStock";
import { prisma } from "../db.js";

/**
 * Every truck of a warehouse that may have been unloaded by a day, with only what the sum reads: this runs on each read of a
 * truck in stock. A truck is unloaded on or after it arrives, so one arriving later can't count; the contract then keeps those
 * unloaded by the day.
 */
async function trucksUpTo(warehouse: string, day: string): Promise<DayTruck[]> {
  const rows = await prisma.receipt.findMany({
    where: { warehouse, arrivalDate: { lte: day }, netwt: { isNot: null } },
    select: {
      id: true, warehouse: true, arrivalDate: true, netwt: { select: { netWtKgs: true } }, unload: { select: { dateOfOffloading: true } },
      branches: { where: { stageId: "n-qfs" }, select: { branchId: true } },
    },
  });
  return rows.map((r) => ({
    id: r.id, warehouse: r.warehouse, arrivalDate: r.arrivalDate,
    stageData: { "n-netwt": { "NET WT KGS": r.netwt?.netWtKgs ?? "" }, "n-unload": { "DATE OF OFFLOADING": r.unload?.dateOfOffloading ?? "" } },
    branches: Object.fromEntries(r.branches.map((b) => ["n-qfs", b.branchId])),
  }));
}

/** `record` with its closing stock, when its stock step has been started and nobody typed one. */
export async function withDayStockOne<T extends DayTruck>(record: T): Promise<T> {
  const stock = record.stageData[DAY_CLOSING_STOCK_STAGE];
  if (!stock || (stock[DAY_CLOSING_STOCK_LABEL] ?? "").trim()) return record;
  return withDayClosingStock([record], await trucksUpTo(record.warehouse, stockDay(record)))[0]!;
}

/** The closing stock as it is worked out right now for one truck, for comparing with a figure being saved. */
export async function dayClosingStockAt(id: string): Promise<string | null> {
  const row = await prisma.receipt.findUnique({ where: { id }, select: { warehouse: true, arrivalDate: true, unload: { select: { dateOfOffloading: true } } } });
  if (!row) return null;
  const truck = { id, warehouse: row.warehouse, arrivalDate: row.arrivalDate, stageData: { "n-unload": { "DATE OF OFFLOADING": row.unload?.dateOfOffloading ?? "" } } };
  return dayClosingStock(await trucksUpTo(truck.warehouse, stockDay(truck)), truck);
}
