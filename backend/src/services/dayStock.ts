/**
 * Fills each served truck's blank "Closing stock (kg)" with its warehouse's closing stock for its arrival day (contract
 * domain/dayClosingStock.ts). Worked out on every read and never stored, so it moves as soon as another truck that day
 * is offloaded. A figure the warehouse typed is stored and served as it is.
 */
import { dayClosingStock, withDayClosingStock, DAY_CLOSING_STOCK_STAGE, type DayTruck } from "@anagroci/contract/domain/dayClosingStock";
import { prisma } from "../db.js";
import { RECEIPT_INCLUDE } from "../stageStore.js";
import { toReceiptRecord } from "../serialize.js";

/** The trucks of the given warehouse/day pairs, each as the wire record the sum reads. */
async function trucksOn(days: { warehouse: string; arrivalDate: string }[]): Promise<DayTruck[]> {
  if (!days.length) return [];
  const rows = await prisma.receipt.findMany({ where: { OR: days }, include: RECEIPT_INCLUDE });
  return rows.map(toReceiptRecord);
}

/** `records` with the day's closing stock in each started stock step. Fetches the rest of each day's trucks itself. */
export async function withDayStock<T extends DayTruck>(records: T[]): Promise<T[]> {
  const days = new Map<string, { warehouse: string; arrivalDate: string }>();
  for (const r of records) {
    if (r.stageData[DAY_CLOSING_STOCK_STAGE]) days.set(`${r.warehouse}\u0000${r.arrivalDate}`, { warehouse: r.warehouse, arrivalDate: r.arrivalDate });
  }
  return withDayClosingStock(records, await trucksOn([...days.values()]));
}

export async function withDayStockOne<T extends DayTruck>(record: T): Promise<T> {
  return (await withDayStock([record]))[0]!;
}

/** The day's closing stock as it is worked out right now, for comparing with a figure being saved. */
export async function dayClosingStockAt(warehouse: string, arrivalDate: string): Promise<string> {
  return dayClosingStock(await trucksOn([{ warehouse, arrivalDate }]), warehouse, arrivalDate);
}
