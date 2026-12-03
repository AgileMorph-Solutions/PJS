/**
 * The stock step's "Closing stock (kg)": the warehouse's closing stock for the day the truck arrived (team decision,
 * 3 Dec 2026): the NET WT KGS of every truck offloaded at that warehouse on that arrival date, added up. Trucks from a
 * supplier and trucks from the Unit warehouse (a BKT's lots) are both receptions there, so both count.
 *
 * Worked out by itself, but the warehouse may change it (3 Dec 2026, user). A figure a person typed is stored and wins;
 * a blank one is worked out on every read (the backend's services/dayStock.ts), never stored, so it moves as soon as
 * another truck that day is offloaded. Clearing the field, or typing the very figure worked out, hands it back to the
 * calculation. "Total warehouse stock after this truck" = closing + added follows whichever it is (receiptMath.ts).
 */
import type { ReceiptRecord } from "../types/receipt.js";
import { computeDerivedFields, parseQty, formatQty } from "./receiptMath.js";

export const DAY_CLOSING_STOCK_STAGE = "n-stock";
export const DAY_CLOSING_STOCK_LABEL = "Closing stock (kg)";
export const DAY_CLOSING_STOCK_FORMULA = "Total net weight of trucks unloaded here that day";
const NET: readonly [string, string] = ["n-netwt", "NET WT KGS"];

export const isDayClosingStock = (stageId: string, label: string): boolean =>
  stageId === DAY_CLOSING_STOCK_STAGE && label === DAY_CLOSING_STOCK_LABEL;

export type DayTruck = Pick<ReceiptRecord, "warehouse" | "arrivalDate" | "stageData" | "branches">;

/**
 * Net weight this truck put into its warehouse on its arrival day, or undefined if it put none in. The net weight is
 * only there once the truck has been unloaded (it needs the bag count), so a truck still at the gate adds nothing.
 * A truck rejected at quality is never put into the warehouse, so it adds nothing either.
 */
function offloadedNet(t: DayTruck): number | undefined {
  if (t.branches["n-qfs"] === "fail") return undefined;
  return parseQty(t.stageData[NET[0]]?.[NET[1]]);
}

/** The day's closing stock at one warehouse, from every truck given (only those on that warehouse and day count). */
export function dayClosingStock(trucks: readonly DayTruck[], warehouse: string, arrivalDate: string): string {
  let total = 0;
  for (const t of trucks) {
    if (t.warehouse !== warehouse || t.arrivalDate !== arrivalDate) continue;
    total += offloadedNet(t) ?? 0;
  }
  return formatQty(total);
}

/**
 * Each record with its day's closing stock in the stock step where nobody typed one, and the total recalculated from it.
 * Only a truck whose stock step has been started gets one: adding the step to the others would move their status to
 * "In stock" (deriveStatus reads the step's presence). `trucks` must hold every truck of each record's warehouse and day,
 * or the figure comes out short.
 */
export function withDayClosingStock<T extends DayTruck>(records: readonly T[], trucks: readonly DayTruck[] = records): T[] {
  const cache = new Map<string, string>();
  return records.map((r) => {
    const stock = r.stageData[DAY_CLOSING_STOCK_STAGE];
    if (!stock || (stock[DAY_CLOSING_STOCK_LABEL] ?? "").trim() !== "") return r; // not started, or the warehouse's own figure
    const key = `${r.warehouse}\u0000${r.arrivalDate}`;
    let value = cache.get(key);
    if (value === undefined) cache.set(key, (value = dayClosingStock(trucks, r.warehouse, r.arrivalDate)));
    const stageData = { ...r.stageData, [DAY_CLOSING_STOCK_STAGE]: { ...stock, [DAY_CLOSING_STOCK_LABEL]: value } };
    // The stored total was worked out without this figure; the one served follows it.
    const total = computeDerivedFields(stageData)[DAY_CLOSING_STOCK_STAGE];
    if (total) stageData[DAY_CLOSING_STOCK_STAGE] = { ...stageData[DAY_CLOSING_STOCK_STAGE]!, ...total };
    return { ...r, stageData };
  });
}
