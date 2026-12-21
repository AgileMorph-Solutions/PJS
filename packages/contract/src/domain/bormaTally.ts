/**
 * Shelling's output held against the Borma's input, per Lot (client, meeting told 21 Dec 2026: the two are tallied). His own
 * files agree: file 7's Wholes, Pieces, Rejection and Oil are file 8's "before" figures on 177 of 177 Lots, and file 18's
 * trolleys add up to them on 105 of 119. The rest are trolleys missed or written under another Lot (ANG26H04 is 11,434 kg
 * short, ANG26H05 as much over), which is what this shows.
 *
 * Both sides stay typed: Shelling's day record and the trolleys are taken as two weighings until the client says otherwise.
 * Nothing here is stored and nothing is refused; a difference is only pointed out.
 */
import { bormaRejectionKg, type MaterialKg } from "./borma.js";

/**
 * Rejection and Oil are one line: file 18 splits them by trolley, but file 7 has typed them together since July 2026. Black
 * rejection, shell and shell dust never go into the Borma.
 */
const LINES = [
  { key: "wholes", label: "Wholes", shelled: ["wholesKg"], into: (m: MaterialKg) => m.Wholes },
  { key: "pieces", label: "Pieces", shelled: ["piecesKg"], into: (m: MaterialKg) => m.Pieces },
  { key: "rejection", label: "Rejection and oil", shelled: ["rejectionKg", "oilKg"], into: bormaRejectionKg },
] as const;

/** Kg a line may be off and still tally: scales read to 0.5 kg, and the client's matching Lots differ by up to that a line. */
export const TALLY_TOLERANCE_KG = 1;

/** `left`: still to go in. `short`: the same gap once the Lot is dried, when nothing more is coming. */
export type TallyState = "tallied" | "left" | "short" | "over";

export interface TallyLine {
  key: "wholes" | "pieces" | "rejection" | "total";
  label: string;
  shelledKg: number;
  intoKg: number;
  /** Into the Borma − out of Shelling: below 0 is kernels not in yet, or missing. */
  differenceKg: number;
  state: TallyState;
}

/** The Lot as a whole. `material`: the total agrees but its materials don't, so a trolley has the wrong material. */
export type LotTallyState = TallyState | "not_started" | "material";

export interface BormaTally {
  lines: TallyLine[];
  total: TallyLine;
  state: LotTallyState;
}

export const TALLY_LABELS: Record<LotTallyState, string> = {
  not_started: "Not started", tallied: "Tallied", left: "Left to go in", short: "Short", over: "Over", material: "Check the material",
};

const r2 = (n: number) => Math.round(n * 100) / 100;

/** `before`: the trolleys' net before the oven, those still in it included. `finished`: the Lot is dried. */
export function bormaTally(v: { shellingDays: readonly { kg: Readonly<Record<string, string | undefined>> }[]; before: MaterialKg; finished: boolean }): BormaTally {
  const line = (key: TallyLine["key"], label: string, shelledKg: number, intoKg: number): TallyLine => {
    const differenceKg = r2(intoKg - shelledKg);
    const state = Math.abs(differenceKg) <= TALLY_TOLERANCE_KG ? "tallied" : differenceKg > 0 ? "over" : v.finished ? "short" : "left";
    return { key, label, shelledKg, intoKg, differenceKg, state };
  };
  const lines = LINES.map((l) =>
    line(l.key, l.label, r2(v.shellingDays.reduce((n, d) => n + l.shelled.reduce((m, k) => m + (Number(d.kg[k]) || 0), 0), 0)), r2(l.into(v.before))));
  const sum = (k: "shelledKg" | "intoKg") => r2(lines.reduce((n, l) => n + l[k], 0));
  const total = line("total", "Total", sum("shelledKg"), sum("intoKg"));
  const state: LotTallyState = lines.every((l) => l.state === "tallied") ? (total.intoKg > 0 ? "tallied" : "not_started")
    : total.intoKg === 0 ? "not_started"
    : total.state === "tallied" ? "material"
    : total.state;
  return { lines, total, state };
}

const kg = (n: number) => `${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: 2 })} kg`;

/** A line's difference in words: "3,850 kg left to go in". */
export function tallyDifference(l: TallyLine): string {
  if (l.state === "tallied") return l.differenceKg === 0 ? "None" : kg(l.differenceKg);
  return `${kg(l.differenceKg)} ${{ left: "left to go in", short: "short", over: "over" }[l.state]}`;
}

/** What to check, or null when nothing is wrong. Kernels still to go in are not a problem, unless another material is over. */
export function tallyNote(t: BormaTally): string | null {
  const over = t.lines.filter((l) => l.state === "over");
  if (t.state === "material") return "The total agrees but the materials don't. Check the material on the trolleys.";
  if (t.state === "over") return `${kg(t.total.differenceKg)} more went into the Borma than came out of Shelling. Check that every trolley belongs to this Lot, and the Shelling day record.`;
  if (t.state === "short") return `${kg(t.total.differenceKg)} came out of Shelling but never went into the Borma. Check for a trolley missed or recorded under another Lot.`;
  if (over.length > 0) return `More ${over.map((l) => l.label.toLowerCase()).join(" and ")} went into the Borma than came out of Shelling. Check the material on the trolleys.`;
  return null;
}
