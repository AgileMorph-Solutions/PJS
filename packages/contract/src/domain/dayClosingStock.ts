/**
 * The stock step's "Closing stock (kg)": what the warehouse held apart from this truck (14 Dec 2026, user: "trucks unloaded RCN
 * net weight in warehouse till date") — the NET WT KGS of every other truck unloaded into that warehouse up to and including
 * the day this truck was unloaded, added up. By the unloading day, not the arrival: in the workbooks about half of Yakro's
 * trucks and a quarter of Bouaké's were unloaded a day or more after they arrived, and RCN is in the warehouse only once off
 * the truck. A truck with no unloading date falls back to its arrival day. Trucks from a supplier
 * and from the Unit warehouse (a BKT's lots) are both receptions there, so both count. "Total warehouse stock after this
 * truck" = closing + added (receiptMath.ts), so each truck is in the total once.
 *
 * Only trucks are added: RCN sent on to production or out on a BKT is not taken off (user's choice, the same day). What a
 * Bin holds now, with everything that left it, is warehouseBinStock's. From 3 to 14 Dec 2026 this was one day's trucks only,
 * this one included.
 *
 * Worked out by itself, but the warehouse may change it (3 Dec 2026, user). A figure a person typed is stored and wins;
 * a blank one is worked out on every read (the backend's services/dayStock.ts), never stored, so it moves as soon as
 * another truck is unloaded. Clearing the field, or typing the very figure worked out, hands it back to the calculation.
 */
import type { ReceiptRecord } from "../types/receipt.js";
import { computeDerivedFields, parseQty, formatQty } from "./receiptMath.js";

export const DAY_CLOSING_STOCK_STAGE = "n-stock";
export const DAY_CLOSING_STOCK_LABEL = "Closing stock (kg)";
export const DAY_CLOSING_STOCK_FORMULA = "Net weight of all other trucks unloaded here up to the day this truck was unloaded";
const NET: readonly [string, string] = ["n-netwt", "NET WT KGS"];
const UNLOADED: readonly [string, string] = ["n-unload", "DATE OF OFFLOADING"];

export const isDayClosingStock = (stageId: string, label: string): boolean =>
  stageId === DAY_CLOSING_STOCK_STAGE && label === DAY_CLOSING_STOCK_LABEL;

export type DayTruck = Pick<ReceiptRecord, "id" | "warehouse" | "arrivalDate" | "stageData" | "branches">;

/**
 * Net weight this truck put into its warehouse, or undefined if it put none in. The net weight is
 * only there once the truck has been unloaded (it needs the bag count), so a truck still at the gate adds nothing.
 * A truck rejected at quality is never put into the warehouse, so it adds nothing either.
 */
function offloadedNet(t: DayTruck): number | undefined {
  if (t.branches["n-qfs"] === "fail") return undefined;
  return parseQty(t.stageData[NET[0]]?.[NET[1]]);
}

/** The day a truck's RCN went into the warehouse: its unloading date (ISO), else its arrival day. */
export function stockDay(t: Pick<DayTruck, "arrivalDate" | "stageData">): string {
  const unloaded = (t.stageData[UNLOADED[0]]?.[UNLOADED[1]] ?? "").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(unloaded) ? unloaded : t.arrivalDate;
}

/** All trucks unloaded into a warehouse up to and including a day. Dates are ISO, so they compare as text. */
function storedUpTo(trucks: readonly DayTruck[], warehouse: string, day: string): number {
  return trucks.reduce((n, t) => (t.warehouse === warehouse && stockDay(t) <= day ? n + (offloadedNet(t) ?? 0) : n), 0);
}

/** The closing stock one truck's stock step shows: every other truck given, at its warehouse, up to the day it was unloaded. */
export function dayClosingStock(trucks: readonly DayTruck[], truck: Pick<DayTruck, "id" | "warehouse" | "arrivalDate" | "stageData">): string {
  return formatQty(storedUpTo(trucks.filter((t) => t.id !== truck.id), truck.warehouse, stockDay(truck)));
}

/**
 * Each record with its closing stock in the stock step where nobody typed one, and the total recalculated from it. Only a
 * truck whose stock step has been started gets one: adding the step to the others would move their status to "In stock"
 * (deriveStatus reads the step's presence). `trucks` must hold every truck of each record's warehouse up to its day, the
 * record itself included (by unloading day), or the figure comes out short.
 */
export function withDayClosingStock<T extends DayTruck>(records: readonly T[], trucks: readonly DayTruck[] = records): T[] {
  // Added up once per warehouse and day, then each record takes itself off: a whole list doesn't re-add every truck per row.
  const cache = new Map<string, number>();
  return records.map((r) => {
    const stock = r.stageData[DAY_CLOSING_STOCK_STAGE];
    if (!stock || (stock[DAY_CLOSING_STOCK_LABEL] ?? "").trim() !== "") return r; // not started, or the warehouse's own figure
    const day = stockDay(r);
    const key = `${r.warehouse}\u0000${day}`;
    let all = cache.get(key);
    if (all === undefined) cache.set(key, (all = storedUpTo(trucks, r.warehouse, day)));
    const value = formatQty(all - (offloadedNet(r) ?? 0));
    const stageData = { ...r.stageData, [DAY_CLOSING_STOCK_STAGE]: { ...stock, [DAY_CLOSING_STOCK_LABEL]: value } };
    // The stored total was worked out without this figure; the one served follows it.
    const total = computeDerivedFields(stageData)[DAY_CLOSING_STOCK_STAGE];
    if (total) stageData[DAY_CLOSING_STOCK_STAGE] = { ...stageData[DAY_CLOSING_STOCK_STAGE]!, ...total };
    return { ...r, stageData };
  });
}
