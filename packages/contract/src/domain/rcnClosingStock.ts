/**
 * The closing balance of RCN (client, 14 Dec 2026: "an option of viewing the Closing Balance Of RCN after every transfer to
 * Production. Presently Dashboard serving the purpose of all types of Inward but not the Closing Stock Status"). Worked out,
 * never stored, from the Bins' stock and history (productionBatch.ts warehouseBinStock): what a warehouse holds now, Bin by
 * Bin, and what it held right after each load issued to production. A load leaves its Bin the day its BTM is issued
 * (client, same day: "It considered once the BTM issued").
 *
 * A Unit warehouse issues nothing to production: its RCN goes to the factory on BKTs (15 Dec 2026, user: "how much goes to
 * factory, we need to track that in unit warehouse"). The same rule holds there: RCN leaves the warehouse when its truck
 * leaves (user's choice, the same day), so a transfer lot weighed out of its Bins but not on a dispatched truck yet is still
 * the warehouse's stock — the Bin pages show it gone from the Bin, this counts it until the BKT is dispatched.
 */
import type { BinHistoryEntry, WarehouseBinStock } from "./productionBatch.js";
import type { TransferStatus } from "../types/receipt.js";

/** A transfer lot as the closing stock reads it: what it weighed, and where its bags went since. */
export interface SiteLot {
  id: number;
  lotNo: string;
  bags: number;
  /** Net of its weighing; null until weighed (until then its bags are still counted in their Bins). */
  netKg: number | null;
  pieces: readonly { transferId: string; bags: number; netKg: number | null; status: TransferStatus }[];
  /** Bags put back in a Bin, and the day (a put-back from before the day was kept may have none). */
  returns: readonly { bags: number; netKg: number | null; date?: string | null }[];
}

/** One warehouse's Bins as the stock gives them. */
export interface SiteBins {
  warehouse: string;
  bins: readonly Pick<WarehouseBinStock, "binCode" | "kg" | "history">[];
  /**
   * Its transfer lots, and the day each of its BKTs left. Given: a lot's weighing no longer takes its kg out of the warehouse
   * (only out of its Bins), its pieces do, the day their truck is dispatched. Left out: the Bins' history is read as it is.
   */
  lots?: readonly SiteLot[];
  trucks?: readonly { id: string; dispatchedAt: string | null; transferDate: string }[];
}

export interface ClosingBin {
  warehouse: string;
  binCode: string;
  kg: number;
}

/** A lot weighed out of its Bins and not on a truck that left yet: still in the warehouse. */
export interface WaitingLot {
  warehouse: string;
  lotId: number;
  lotNo: string;
  /** Its bags neither on a dispatched truck nor put back. */
  bags: number;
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

/** One BKT that left a warehouse for the factory, and the stock left right after it. */
export interface TruckSendBalance {
  warehouse: string;
  /** The BKT. */
  transferId: string;
  /** ISO day it was dispatched. */
  date: string;
  /** What left on it, in kg (its lines' net): positive. */
  sentKg: number;
  /**
   * The weighing difference of lots whose last bags left on it (LotDifference), already in the balance: the balance before it,
   * less sentKg, plus this, is balanceAfterKg. 0 almost always.
   */
  differenceKg: number;
  /** The warehouses shown, right after this truck left. */
  balanceAfterKg: number;
}

/**
 * A lot all gone whose parts, each weighed as it left or was put back, don't add up to the lot as weighed whole: the
 * difference between the scales. It changes the stock the day the lot's last bags went, and is never RCN sent anywhere.
 */
export interface LotDifference {
  warehouse: string;
  lotId: number;
  lotNo: string;
  /** ISO day its last bags went; "" when that can't be told. */
  date: string;
  /** The lot as weighed whole. */
  weighedKg: number;
  /** Its pieces on trucks that left. */
  onTrucksKg: number;
  /** Its bags put back in Bins. */
  putBackKg: number;
  /** onTrucksKg + putBackKg − weighedKg: below zero, the parts weighed less than the whole and the stock drops by that much. */
  differenceKg: number;
  /** The BKT its last bags left on; null when they were put back. */
  transferId: string | null;
}

export interface RcnClosingStock {
  /** The Bins, and the lots waiting for a truck. */
  totalKg: number;
  /** Bins holding something (or gone below zero, shown as it is), by warehouse then Bin. */
  bins: ClosingBin[];
  waiting: WaitingLot[];
  /** Newest first. */
  issues: IssueBalance[];
  /** Newest first. */
  sends: TruckSendBalance[];
  /** Newest first. */
  differences: LotDifference[];
}

const round = (n: number) => Math.round(n * 100) / 100;

/** What leaves the warehouse on a BKT: a Bin line, a Lot line, a transfer lot's piece. */
const TRUCK_OUT = new Set(["transfer_out", "lot_sent", "lot_loaded"]);
/** A weighed lot's kg moving between its Bins and the lot, inside the warehouse. */
const BIN_TO_LOT = new Set(["lot_out", "lot_back"]);
/** A closed lot's weighing difference, when its last bags left on a truck: it sorts with that truck. */
const DIFFERENCE_ON_TRUCK = "lot_difference_on_truck";
const leaves = (kind: string) => kind === "production" || kind === DIFFERENCE_ON_TRUCK || TRUCK_OUT.has(kind);

/** `first`: placed just before whatever else shares its day, kind and number (a closed lot's difference, before its truck). */
interface Event { warehouse: string; binCode: string; kind: string; date: string; kg: number; ref?: string; first?: boolean }

/**
 * The order things happened in, as far as the records tell: an undated entry first (it can't be placed, so it counts as
 * already there); then by day; on one day, what came in or moved before what left that day (a day's issues and trucks are
 * what the closing balance is asked after), and those in their own order (their numbers are issued in order).
 */
function happenedBefore(a: Pick<Event, "kind" | "date" | "ref" | "first">, b: Pick<Event, "kind" | "date" | "ref" | "first">): number {
  if (a.date !== b.date) return !a.date ? -1 : !b.date ? 1 : a.date.localeCompare(b.date);
  const pa = leaves(a.kind) ? 1 : 0;
  const pb = leaves(b.kind) ? 1 : 0;
  if (pa !== pb) return pa - pb;
  return (a.ref ?? "").localeCompare(b.ref ?? "") || (a.first ? 0 : 1) - (b.first ? 0 : 1);
}

const isLeft = (status: TransferStatus) => status !== "requested";

/**
 * What of each weighed lot is still in the warehouse: its net less what left on trucks and what was put back, each as weighed.
 * Once every bag is gone, what the weighings don't account for (a put-back weighed at 12,250 kg where its share was 12,300) is
 * no stock: it is the difference between the scales, and it leaves the total when the lot's last bags went — just before that
 * truck, or with that put-back — so the balance after every earlier truck still reads as it was.
 */
function lotRemainders(s: SiteBins, truckDay: Map<string, string>): { waiting: WaitingLot[]; differences: Event[]; lots: LotDifference[] } {
  const waiting: WaitingLot[] = [];
  const differences: Event[] = [];
  const lots: LotDifference[] = [];
  for (const l of s.lots ?? []) {
    if (l.netKg === null) continue;
    const sent = l.pieces.filter((p) => isLeft(p.status));
    const gone = [...sent, ...l.returns];
    const bags = l.bags - gone.reduce((a, p) => a + p.bags, 0);
    const kg = round(l.netKg - gone.reduce((a, p) => a + (p.netKg ?? 0), 0));
    if (bags > 0) waiting.push({ warehouse: s.warehouse, lotId: l.id, lotNo: l.lotNo, bags, kg });
    else if (kg !== 0) {
      // What ended the lot: the latest of its trucks and put-backs (on one day, a truck: what leaves a day comes last).
      const ends = [
        ...sent.map((p) => ({ kind: DIFFERENCE_ON_TRUCK, date: truckDay.get(p.transferId) ?? "", ref: p.transferId })),
        ...l.returns.map((r) => ({ kind: "lot_difference", date: (r.date ?? "").slice(0, 10), ref: l.lotNo })),
      ];
      const last = ends.some((e) => !e.date) ? { kind: "lot_difference", date: "", ref: l.lotNo } : ends.sort(happenedBefore).pop()!;
      differences.push({ warehouse: s.warehouse, binCode: "", ...last, kg: -kg, first: true });
      const sum = (xs: readonly { netKg: number | null }[]) => round(xs.reduce((a, p) => a + (p.netKg ?? 0), 0));
      lots.push({
        warehouse: s.warehouse, lotId: l.id, lotNo: l.lotNo, date: last.date, weighedKg: l.netKg, onTrucksKg: sum(sent), putBackKg: sum(l.returns),
        differenceKg: -kg, transferId: last.kind === DIFFERENCE_ON_TRUCK ? last.ref : null,
      });
    }
  }
  return { waiting, differences, lots };
}

const truckDays = (s: SiteBins) => new Map((s.trucks ?? []).map((t) => [t.id, (t.dispatchedAt ?? t.transferDate ?? "").slice(0, 10)]));

/** Each piece of a lot on a dispatched truck, leaving the day the truck did. */
function loadedPieces(s: SiteBins, day: Map<string, string>): Event[] {
  return (s.lots ?? []).flatMap((l) => l.pieces
    .filter((p) => isLeft(p.status) && p.netKg !== null)
    .map((p) => ({ warehouse: s.warehouse, binCode: "", kind: "lot_loaded", date: day.get(p.transferId) ?? "", kg: -p.netKg!, ref: p.transferId })));
}

/**
 * The closing stock now, and after each load issued and each truck sent. The balance after one is worked back from today's
 * stock: today's total less everything that happened after it, so the newest line always equals the total shown above it.
 * An entry with no weight recorded (a Lot weighed with other lots) moves no kg here either, as it moves none in the Bin's own
 * stock.
 */
export function rcnClosingStock(sites: readonly SiteBins[]): RcnClosingStock {
  const read = sites.map((s) => ({ s, day: truckDays(s) }));
  const lots = read.map(({ s, day }) => lotRemainders(s, day));
  const waiting = lots.flatMap((l) => l.waiting);
  const totalKg = round(sites.reduce((a, s) => a + s.bins.reduce((b, bin) => b + bin.kg, 0), 0) + waiting.reduce((a, w) => a + w.kg, 0));
  const bins = sites
    .flatMap((s) => s.bins.filter((b) => round(b.kg) !== 0).map((b) => ({ warehouse: s.warehouse, binCode: b.binCode, kg: round(b.kg) })))
    .sort((a, b) => a.warehouse.localeCompare(b.warehouse) || a.binCode.localeCompare(b.binCode, undefined, { numeric: true }));
  const entries: Event[] = [
    ...read.flatMap(({ s, day }) => [
      ...s.bins.flatMap((b) => b.history
        .filter((h: BinHistoryEntry) => h.kg !== undefined && !(s.lots && BIN_TO_LOT.has(h.kind)))
        .map((h) => ({ warehouse: s.warehouse, binCode: b.binCode, kind: h.kind as string, date: h.date, kg: h.kg!, ref: h.ref }))),
      ...loadedPieces(s, day),
    ]),
    ...lots.flatMap((l) => l.differences),
  ].sort(happenedBefore);
  // What happened after each entry, summed from the end.
  const after: number[] = new Array(entries.length).fill(0);
  for (let i = entries.length - 2; i >= 0; i--) after[i] = after[i + 1]! + entries[i + 1]!.kg;
  const balanceAfter = (i: number) => round(totalKg - after[i]!);

  const issues = entries
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e.kind === "production")
    .map(({ e, i }) => ({ warehouse: e.warehouse, binCode: e.binCode, date: e.date, loadId: e.ref ?? "", issuedKg: round(-e.kg), balanceAfterKg: balanceAfter(i) }))
    .reverse();

  // A truck is one line here however many Bins and lots were on it: its entries share its number and day, so they sit together.
  // A lot's difference booked with its last truck sits just before it, so it is that truck's line too (never its kg sent).
  const trucks = new Map<string, { warehouse: string; transferId: string; date: string; kg: number; difference: number; last: number }>();
  entries.forEach((e, i) => {
    const onTruck = e.kind === DIFFERENCE_ON_TRUCK;
    if (!(TRUCK_OUT.has(e.kind) || onTruck) || !e.ref) return;
    const key = `${e.warehouse}\u0000${e.ref}`;
    const t = trucks.get(key) ?? { warehouse: e.warehouse, transferId: e.ref, date: e.date, kg: 0, difference: 0, last: i };
    if (onTruck) t.difference += e.kg;
    else t.kg -= e.kg;
    t.last = Math.max(t.last, i);
    trucks.set(key, t);
  });
  const sends = [...trucks.values()]
    .sort((a, b) => b.last - a.last)
    .map((t) => ({ warehouse: t.warehouse, transferId: t.transferId, date: t.date, sentKg: round(t.kg), differenceKg: round(t.difference), balanceAfterKg: balanceAfter(t.last) }));
  const differences = lots.flatMap((l) => l.lots).sort((a, b) => b.date.localeCompare(a.date) || b.lotNo.localeCompare(a.lotNo));

  return { totalKg, bins, waiting, issues, sends, differences };
}

/** What the Dashboard reads (GET /api/rcn-closing-stock): each load also named by its BTM and production run. */
export interface IssueBalanceView extends IssueBalance {
  btmNo: string | null;
  runCode: string | null;
}

/** …and each truck by what it is: its number plate, where it went, its bags and the lots on it. */
export interface TruckSendBalanceView extends TruckSendBalance {
  truckNo: string | null;
  toWarehouse: string;
  bags: number | null;
  /** The transfer lots, Lots or Bins it carried. */
  loaded: string[];
}

export interface RcnClosingStockView extends Omit<RcnClosingStock, "issues" | "sends"> {
  /** The warehouses counted. */
  warehouses: string[];
  issues: IssueBalanceView[];
  sends: TruckSendBalanceView[];
}
