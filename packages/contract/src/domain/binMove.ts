/**
 * RCN moved from one Bin of a warehouse to another (14 Dec 2026, user: "transfer RCN from one bin to another in warehouse
 * activities"). Once RCN is in a Bin its Lots can't be told apart, so a move is kg of the Bin, never a Lot: the Lots stay
 * listed where reception put them, and both Bins' histories name the move. A Bin of another warehouse is a truck (BKT), not a
 * move. A saved move can't be undone (14 Dec 2026, user): RCN put in the wrong Bin is moved again, as on the floor. Not to be confused with the Transfers page, which is that truck.
 */
import type { BinMovement } from "./productionBatch.js";
import { isIsoDate } from "./dateFormat.js";
import { parseQty } from "./receiptMath.js";

export interface BinMove {
  id: number;
  fromBin: string;
  toBin: string;
  kg: number;
  /** Bags moved; null when they weren't counted. */
  bags: number | null;
  /** ISO date the RCN was moved. */
  date: string;
  movedBy: string | null;
}

/** What the form sends: typed text, checked here by the screen and by the server alike. */
export interface BinMoveDraft { toBin?: string; kg?: string | number; bags?: string | number; date?: string }

const fmt = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })} kg`;

/**
 * What stops a move, by field; empty when it can be saved. The kg can't pass what the Bin holds: its stock is worked out, and
 * the same rule holds for drying and production (binDryingStockProblem, productionLoadStockProblem).
 */
export function binMoveProblems(fromBin: string, heldKg: number, d: BinMoveDraft, latestDate: string): Partial<Record<keyof BinMoveDraft, string>> {
  const out: Partial<Record<keyof BinMoveDraft, string>> = {};
  const to = (d.toBin ?? "").trim().toUpperCase();
  if (!to) out.toBin = "Choose the Bin it goes into.";
  else if (to === fromBin.trim().toUpperCase()) out.toBin = "Choose another Bin: the RCN is already in this one.";
  const text = String(d.kg ?? "").trim();
  const kg = parseQty(text);
  if (!text) out.kg = "Type the kg moved.";
  else if (kg === undefined || !Number.isFinite(kg)) out.kg = `"${text}" isn't a number.`;
  else if (kg <= 0) out.kg = "Must be more than 0.";
  else if (kg > heldKg) out.kg = heldKg > 0 ? `Bin ${fromBin} holds ${fmt(heldKg)}: you can't move ${fmt(kg)} out of it.` : `Bin ${fromBin} holds no RCN right now, so there is nothing to move.`;
  // Optional, as at drying: a Bin's stock is in kg, so bags are a count kept beside it.
  const bagsText = String(d.bags ?? "").trim();
  const bags = parseQty(bagsText);
  if (bagsText && (bags === undefined || !Number.isInteger(bags) || bags <= 0)) out.bags = "Type a whole number of bags.";
  const date = (d.date ?? "").trim();
  if (!isIsoDate(date)) out.date = "Choose the day it was moved.";
  else if (date > latestDate) out.date = "The day can't be in the future.";
  return out;
}

/** A move as the two Bins see it: out of one, into the other, the same day and the same kg. */
export function binMoveMovements(moves: readonly Pick<BinMove, "id" | "fromBin" | "toBin" | "kg" | "date">[]): BinMovement[] {
  return moves.flatMap((m) => [
    { binCode: m.fromBin, kg: -m.kg, kind: "bin_out" as const, ref: `Move #${m.id} to ${m.toBin}`, date: m.date },
    { binCode: m.toBin, kg: m.kg, kind: "bin_in" as const, ref: `Move #${m.id} from ${m.fromBin}`, date: m.date },
  ]);
}
