/**
 * The transfers summary (14 Dec 2026, client: "how many sent, how many received, total transfers", in detail). Added up from
 * the BKTs themselves (their variance and state, domain/transfers.ts), so it can't disagree with the Transfers table. Nothing
 * here is stored.
 *
 * One rule (agreed with the user): a truck still on the road counts as sent but not yet as received, and is never a shortage.
 * The difference compares only trucks that have arrived, each with what that same truck was sent with.
 */
import type { TransferRequest } from "../types/receipt.js";

export interface TransferTotals {
  /** Every BKT, whatever its step. */
  bkts: number;
  /** Made, not dispatched yet. */
  waiting: number;
  /** Dispatched: on the road or arrived. */
  sent: number;
  received: number;
  onRoad: number;
  /** Arrived with bags or kg not matching what was sent (state "discrepancy"). */
  withDifference: number;
  /** Bags and net kg on the trucks sent. */
  bagsSent: number;
  kgSent: number;
  /** Counted and weighed at arrival. */
  bagsReceived: number;
  damagedBags: number;
  kgReceived: number;
  /** received − sent, over arrived trucks that recorded both: negative is a shortage. */
  bagVariance: number;
  kgVariance: number;
  /** Trucks sent or arrived whose bags or kg weren't recorded, so they aren't in the figures above. */
  missingFigures: number;
}

export interface TransferGroupRow extends TransferTotals {
  key: string;
}

/** One source Bin (or the Bins a lot was made from, together) and what it sent. */
export interface TransferBinRow {
  bins: string;
  /** Distinct BKTs that carried it. */
  bkts: number;
  /** The lots and Lots it went as. */
  lots: string[];
  bags: number;
  /** Net kg by its lines; null when no line had one. */
  kg: number | null;
}

export interface TransferOnRoad {
  transfer: TransferRequest;
  /** Whole days since it left; null when the dispatch has no date. */
  days: number | null;
}

export interface TransferSummary {
  totals: TransferTotals;
  byRoute: TransferGroupRow[];
  /** Newest month first; key "YYYY-MM", "" for a BKT with no date. */
  byMonth: TransferGroupRow[];
  /** Arrived with a difference, the biggest kg shortage first. */
  differences: TransferRequest[];
  /** Oldest on the road first. */
  onRoad: TransferOnRoad[];
  bySourceBin: TransferBinRow[];
}

const round = (n: number) => Math.round(n * 100) / 100;
const isSent = (t: TransferRequest) => t.status !== "requested";

export function transferTotals(transfers: readonly TransferRequest[]): TransferTotals {
  const t: TransferTotals = {
    bkts: transfers.length, waiting: 0, sent: 0, received: 0, onRoad: 0, withDifference: 0,
    bagsSent: 0, kgSent: 0, bagsReceived: 0, damagedBags: 0, kgReceived: 0, bagVariance: 0, kgVariance: 0, missingFigures: 0,
  };
  for (const x of transfers) {
    if (!isSent(x)) { t.waiting += 1; continue; }
    t.sent += 1;
    const v = x.variance;
    let missing = v.bagsDispatched === null || v.netDispatchedKg === null;
    t.bagsSent += v.bagsDispatched ?? 0;
    t.kgSent += v.netDispatchedKg ?? 0;
    if (x.status === "received") {
      t.received += 1;
      if (x.state === "discrepancy") t.withDifference += 1;
      t.bagsReceived += v.bagsReceived ?? 0;
      t.damagedBags += x.damagedBags ?? 0;
      t.kgReceived += v.netAtArrivalKg ?? 0;
      t.bagVariance += v.bagVariance ?? 0;
      t.kgVariance += v.weightVarianceKg ?? 0;
      missing ||= v.bagVariance === null || v.weightVarianceKg === null;
    } else t.onRoad += 1;
    if (missing) t.missingFigures += 1;
  }
  return { ...t, kgSent: round(t.kgSent), kgReceived: round(t.kgReceived), kgVariance: round(t.kgVariance) };
}

function groupBy(transfers: readonly TransferRequest[], key: (t: TransferRequest) => string): TransferGroupRow[] {
  const groups = new Map<string, TransferRequest[]>();
  for (const t of transfers) groups.set(key(t), [...(groups.get(key(t)) ?? []), t]);
  return [...groups].map(([k, ts]) => ({ key: k, ...transferTotals(ts) }));
}

const dayNumber = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 86_400_000;

/** `today`: ISO date, for the days on the road. */
export function transferSummary(transfers: readonly TransferRequest[], today: string): TransferSummary {
  const differences = transfers
    .filter((t) => t.status === "received" && t.state === "discrepancy")
    .sort((a, b) => (a.variance.weightVarianceKg ?? 0) - (b.variance.weightVarianceKg ?? 0) || (a.variance.bagVariance ?? 0) - (b.variance.bagVariance ?? 0));

  const onRoad = transfers
    .filter((t) => t.status === "dispatched")
    .map((transfer): TransferOnRoad => {
      const left = (transfer.dispatchedAt ?? "").slice(0, 10) || transfer.transferDate;
      return { transfer, days: left ? Math.max(0, Math.round(dayNumber(today) - dayNumber(left))) : null };
    })
    .sort((a, b) => (b.days ?? -1) - (a.days ?? -1));

  const bins = new Map<string, { bkts: Set<string>; lots: Set<string>; bags: number; kg: number | null }>();
  for (const t of transfers.filter(isSent)) {
    for (const l of t.lines) {
      const from = (l.transferLotId ? l.transferLotBins : [l.binCode ?? ""]).map((b) => b.trim()).filter(Boolean);
      const key = from.length ? [...new Set(from)].sort().join(" + ") : "";
      const row = bins.get(key) ?? { bkts: new Set<string>(), lots: new Set<string>(), bags: 0, kg: null };
      row.bkts.add(t.id);
      const lot = l.transferLotNo ?? l.lotNumber;
      if (lot) row.lots.add(lot);
      row.bags += l.bags ?? 0;
      if (l.netWeightKg !== null) row.kg = (row.kg ?? 0) + l.netWeightKg;
      bins.set(key, row);
    }
  }
  const bySourceBin = [...bins].map(([key, r]): TransferBinRow => ({
    bins: key, bkts: r.bkts.size, lots: [...r.lots].sort(), bags: r.bags, kg: r.kg === null ? null : round(r.kg),
  })).sort((a, b) => (b.kg ?? 0) - (a.kg ?? 0) || b.bags - a.bags || a.bins.localeCompare(b.bins));

  return {
    totals: transferTotals(transfers),
    byRoute: groupBy(transfers, (t) => `${t.fromWarehouse} → ${t.toWarehouse}`).sort((a, b) => b.bkts - a.bkts || a.key.localeCompare(b.key)),
    byMonth: groupBy(transfers, (t) => t.transferDate.slice(0, 7)).sort((a, b) => b.key.localeCompare(a.key)),
    differences,
    onRoad,
    bySourceBin,
  };
}
