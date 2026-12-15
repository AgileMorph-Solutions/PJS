/**
 * The closing balance of RCN (client, 14 Dec 2026: "an option of viewing the Closing Balance Of RCN after every transfer to
 * Production. Presently Dashboard serving the purpose of all types of Inward but not the Closing Stock Status"). Worked out,
 * never stored, from the Bins' stock and history (productionBatch.ts warehouseBinStock): what a warehouse holds now, Bin by
 * Bin, and what it held right after each load issued to production. A load leaves its Bin the day its BTM is issued
 * (client, same day: "It considered once the BTM issued").
 */
import type { BinHistoryEntry, WarehouseBinStock } from "./productionBatch.js";

/** One warehouse's Bins as the stock gives them. */
export interface SiteBins {
  warehouse: string;
  bins: readonly Pick<WarehouseBinStock, "binCode" | "kg" | "history">[];
}

export interface ClosingBin {
  warehouse: string;
  binCode: string;
  kg: number;
}

/** One load issued to production, and the stock left right after it. */
export interface IssueBalance {
  warehouse: string;
  binCode: string;
  /** ISO date the BTM was issued; "" when the load had none. */
  date: string;
  /** The production load (RR-…). */
  loadId: string;
  /** What left, in kg: positive. */
  issuedKg: number;
  /** Every Bin of the warehouses shown, right after this load left. */
  balanceAfterKg: number;
}

export interface RcnClosingStock {
  totalKg: number;
  /** Bins holding something (or gone below zero, shown as it is), by warehouse then Bin. */
  bins: ClosingBin[];
  /** Newest first. */
  issues: IssueBalance[];
}

const round = (n: number) => Math.round(n * 100) / 100;

type Dated = BinHistoryEntry & { warehouse: string; binCode: string; kg: number };

/**
 * The order things happened in, as far as the records tell: an undated entry first (it can't be placed, so it counts as
 * already there); then by day; on one day, what came in or moved before the loads issued that day (a day's issues are what
 * the closing balance is asked after), and the loads in their own order (their numbers are issued in order).
 */
function happenedBefore(a: Dated, b: Dated): number {
  if (a.date !== b.date) return !a.date ? -1 : !b.date ? 1 : a.date.localeCompare(b.date);
  const pa = a.kind === "production" ? 1 : 0;
  const pb = b.kind === "production" ? 1 : 0;
  if (pa !== pb) return pa - pb;
  return (a.ref ?? "").localeCompare(b.ref ?? "");
}

/**
 * The closing stock now, and after each load issued. The balance after a load is worked back from today's stock: today's
 * total less everything that happened after it, so the newest line always equals the total shown above it. An entry with no
 * weight recorded (a Lot weighed with other lots) moves no kg here either, as it moves none in the Bin's own stock.
 */
export function rcnClosingStock(sites: readonly SiteBins[]): RcnClosingStock {
  const totalKg = round(sites.reduce((a, s) => a + s.bins.reduce((b, bin) => b + bin.kg, 0), 0));
  const bins = sites
    .flatMap((s) => s.bins.filter((b) => round(b.kg) !== 0).map((b) => ({ warehouse: s.warehouse, binCode: b.binCode, kg: round(b.kg) })))
    .sort((a, b) => a.warehouse.localeCompare(b.warehouse) || a.binCode.localeCompare(b.binCode, undefined, { numeric: true }));
  const entries: Dated[] = sites
    .flatMap((s) => s.bins.flatMap((b) => b.history.filter((h) => h.kg !== undefined).map((h) => ({ ...h, kg: h.kg!, warehouse: s.warehouse, binCode: b.binCode }))))
    .sort(happenedBefore);
  // What happened after each entry, summed from the end.
  const after: number[] = new Array(entries.length).fill(0);
  for (let i = entries.length - 2; i >= 0; i--) after[i] = after[i + 1]! + entries[i + 1]!.kg;
  const issues = entries
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e.kind === "production")
    .map(({ e, i }) => ({
      warehouse: e.warehouse, binCode: e.binCode, date: e.date, loadId: e.ref ?? "", issuedKg: round(-e.kg), balanceAfterKg: round(totalKg - after[i]!),
    }))
    .reverse();
  return { totalKg, bins, issues };
}

/** What the Dashboard reads (GET /api/rcn-closing-stock): each load also named by its BTM and production run. */
export interface IssueBalanceView extends IssueBalance {
  btmNo: string | null;
  runCode: string | null;
}

export interface RcnClosingStockView extends Omit<RcnClosingStock, "issues"> {
  /** The warehouses counted. */
  warehouses: string[];
  issues: IssueBalanceView[];
}
