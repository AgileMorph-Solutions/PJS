/**
 * Phase 6, the Borma ovens, as the client's own files record it (8 Dec 2026, user: "complete the borma ... flow as
 * Excel; if not needed don't add fields"). Three files, all per Lot:
 *   - 18. Borma Loss Tally Sheet: one line per trolley, weighed before and after the oven (6,940 lines).
 *   - 20. Borma Machine Monitoring report: one line per oven run, its start, stop, pressure and four heat cycles (1,101).
 *   - 14. Final Borma Output Analysis Report: the 1,000 g sample "After Borma", QC-8 on the Flow Chart (818), analysed twice:
 *     before peeling and after peeling (11 Dec 2026: the updated file has both blocks).
 * The fourth, "8. Borma Process Report", is a summary of file 18 per Lot, so it is worked out here, never typed.
 * Their Week, Month, SL.NO and the BIN No column are not asked for: the date and the Lot give them. The summaries those files
 * keep beside their rows (18's Final Report and per-Borma averages, 20's hours per Borma, 14's averages per Lot) are worked out here.
 */
import { isTime } from "./cooking.js";
import { USUAL_RANGES as U, type UsualRange } from "../data/fieldRanges.js";

/** The Borma ovens: Borma No 1 to 14 in both file 18 and file 20. */
export const BORMA_OVENS = 14;

/** File 18's Material, all four as written (Wholes 6,622 lines, Oil 143, Pieces 100, Reject 75). */
export const BORMA_MATERIALS = ["Wholes", "Pieces", "Reject", "Oil"] as const;
export type BormaMaterial = (typeof BORMA_MATERIALS)[number];

/** File 18's To: where the trolley goes after the oven (Packing 6,242, Peeling 698). */
export const BORMA_DESTINATIONS = ["Packing", "Peeling"] as const;
export type BormaDestination = (typeof BORMA_DESTINATIONS)[number];

/**
 * A trolley's usual dry loss, from file 18 as every other range is (tools/derive-field-ranges.py, 11 Dec 2026). Outside this
 * a line is only warned about: most likely a weight typed wrong.
 */
export const BORMA_LOSS_USUAL: readonly [min: number, max: number] = [U.bormaLossPct.min, U.bormaLossPct.max];

/**
 * The oven settings of file 20: Set Pressure 3 bar on half the runs (1.5 to 5 on the rest). The cycles were 77/77/77/72 °C in
 * July and August; since September most runs are 77 °C 4 h, 76 °C 3 h, 75 °C 2 h and 72 °C 0 h (1,166 of 1,750), so the first run
 * starts with these and each next one with the run before it. Every value can be changed, or left blank as 55 runs of December are.
 */
export const BORMA_PRESSURE_BAR = 3;
export const BORMA_CYCLES = [
  { temp: 77, hours: 4 },
  { temp: 76, hours: 3 },
  { temp: 75, hours: 2 },
  { temp: 72, hours: 0 },
] as const;

type Values = Record<string, string | undefined>;
const num = (v: string | undefined): number | null => {
  const t = (v ?? "").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};
const r2 = (n: number) => Math.round(n * 100) / 100;

export interface TrolleyFigures {
  /** Gross before − the empty trolley: the sheet's "Before Borma Net Weight of Kernels". */
  netBeforeKg: number | null;
  /** Gross after − the trolley after; null until the trolley is weighed after the oven. */
  netAfterKg: number | null;
  lossKg: number | null;
  lossPct: number | null;
}

/** File 18's formulas, from what is weighed. The trolley after is the one before unless typed (equal on 99.6 % of lines). */
export function trolleyFigures(v: Values): TrolleyFigures {
  const trolley = num(v.trolleyKg);
  const before = num(v.grossKg);
  const after = num(v.afterGrossKg);
  const trolleyAfter = num(v.afterTrolleyKg) ?? trolley;
  const netBeforeKg = trolley !== null && before !== null ? r2(before - trolley) : null;
  const netAfterKg = trolleyAfter !== null && after !== null ? r2(after - trolleyAfter) : null;
  const lossKg = netBeforeKg !== null && netAfterKg !== null ? r2(netBeforeKg - netAfterKg) : null;
  const lossPct = lossKg !== null && netBeforeKg ? (lossKg / netBeforeKg) * 100 : null;
  return { netBeforeKg, netAfterKg, lossKg, lossPct };
}

/** A trolley still to be weighed after the oven. */
export const trolleyInOven = (v: Values): boolean => num(v.grossKg) !== null && !(v.afterGrossKg ?? "").trim();

/** Soft warnings on a trolley line. */
export function trolleyNotes(v: Values): string[] {
  const f = trolleyFigures(v);
  const out: string[] = [];
  if (f.netBeforeKg !== null && f.netBeforeKg <= 0) out.push("The before gross weight is not more than the before trolley weight: check both.");
  if (f.lossKg !== null && f.lossKg < 0) out.push("The kernels weigh more after the Borma than before: they can't gain weight in the oven. Check the weights.");
  else if (f.lossPct !== null && (f.lossPct < BORMA_LOSS_USUAL[0] || f.lossPct > BORMA_LOSS_USUAL[1])) {
    out.push(`Loss ${f.lossPct.toFixed(1)} %: a trolley usually loses ${BORMA_LOSS_USUAL[0]}–${BORMA_LOSS_USUAL[1]} % in the Borma. Check the weights.`);
  }
  return out;
}

/** Hours from Start to Stop, past midnight when Stop is earlier: file 20's Running Hours. */
export function ovenHours(v: Values): number | null {
  if (!isTime(v.start) || !isTime(v.stop)) return null;
  const mins = (t: string) => Number(t.trim().slice(0, 2)) * 60 + Number(t.trim().slice(3, 5));
  const d = mins(v.stop!) - mins(v.start!);
  return r2((d < 0 ? d + 1440 : d) / 60);
}

/** The four cycles' hours added up: what the run was set for. */
export const cycleHours = (v: Values): number => r2([1, 2, 3, 4].reduce((n, i) => n + (num(v[`cycle${i}Hours`]) ?? 0), 0));

/**
 * A run that stopped well before or after its cycles add up to: a time typed wrong, or a cycle left as it was. When they agree,
 * or no cycle is typed, the hours are still held against file 20's usual ones.
 */
export function ovenNotes(v: Values): string[] {
  const h = ovenHours(v);
  const set = cycleHours(v);
  if (h === null) return [];
  if (set > 0 && Math.abs(h - set) > 0.5) return [`The oven ran ${h} h but its cycles add up to ${set} h. Check Start, Stop and the cycle hours.`];
  const r = U.bormaRunHours;
  return h < r.min || h > r.max ? [`The oven ran ${h} h: a run usually takes ${r.min}–${r.max} h. Check Start and Stop.`] : [];
}

/** File 18's trolley already in an oven, on any Lot of the run: it can't go in twice. */
export function trolleyBusyNote(trolleyNo: string | undefined, lines: readonly { lotCode: string; values: Values }[]): string | null {
  const no = (trolleyNo ?? "").trim();
  const inIt = no ? lines.find((l) => (l.values.trolleyNo ?? "").trim() === no && trolleyInOven(l.values)) : undefined;
  return inIt ? `Trolley ${no} is still in Borma ${inIt.values.bormaNo ?? "?"} (Lot ${inIt.lotCode}): weigh it after first, or check the number.` : null;
}

/**
 * QC-8's first analysis, file 14's "Before Peeling" columns: the same 1,000 g, kernels still in their skin. Filled on all 818
 * rows; they add up to the sample on 811.
 */
export const QC8_BEFORE_PARTS = [
  ["bWholesG", "Wholes before (g)", "Wholes"],
  ["bBrokenG", "Broken before (g)", "Broken"],
  ["bButtsG", "Butts before (g)", "Butts"],
  ["bSpottedG", "Spotted before (g)", "Spotted"],
  ["bBackcutG", "Backcut before (g)", "Backcut"],
  ["bEdgecutG", "Edgecut before (g)", "Edgecut"],
  ["bRejectionG", "Rejection before (g)", "Rejection"],
  ["bOilG", "Oil / adhering matter before (g)", "Oil/Adhering Matter"],
  ["bShellG", "Shell before (g)", "Shell"],
  ["bInfestationG", "Infestation before (g)", "Infestation"],
] as const;

/**
 * QC-8's second analysis, file 14's "After Peeling" columns in its order. They add up to the sample on every row. Edge cut
 * was added in October 2026.
 */
export const QC8_PARTS = [
  ["goodKernelsG", "Good kernels (g)"],
  ["piecesG", "Pieces (g)"],
  ["buttsG", "Butts (g)"],
  ["edgeCutG", "Edge cut (g)"],
  ["spottedG", "Spotted (g)"],
  ["scorchedG", "Scorched (g)"],
  ["puk3G", "PUK3 (g)"],
  ["shrivelledG", "Shrivelled (g)"],
  ["blemishG", "Blemish (g)"],
  ["dessertG", "Dessert / NW (g)"],
  ["oilG", "Oil (g)"],
  ["dirtyG", "Dirty (g)"],
  ["mechanicalDamageG", "Mechanical damage (g)"],
  ["rejectionG", "Rejection (g)"],
  ["huskG", "Husk (g)"],
] as const;

/**
 * File 14's percentages: pieces count their butts, spotted its PUK3, shrivelled its blemish, oil its dirt.
 * Open question for the client: the updated file swapped the two gram headings (Spotted is now where Scorched was) but not the
 * formulas, so its "Scorched %" now divides the column headed Spotted. Here each % is of the part it is named after.
 */
export function qc8Figures(v: Values) {
  const sample = num(v.sampleG) ?? 0;
  const g = (k: string) => num(v[k]) ?? 0;
  const of = (n: number) => (sample > 0 ? (n / sample) * 100 : 0);
  return {
    goodKernelsPct: of(g("goodKernelsG")),
    piecesPct: of(g("piecesG") + g("buttsG")),
    scorchedPct: of(g("scorchedG")),
    spottedPct: of(g("spottedG") + g("puk3G")),
    shrivelledPct: of(g("shrivelledG") + g("blemishG")),
    dessertPct: of(g("dessertG")),
    dirtOilPct: of(g("oilG") + g("dirtyG")),
    rejectionPct: of(g("rejectionG")),
    huskPct: of(g("huskG")),
    /** The sample less its parts: 0 on every row of file 14. */
    errorG: r2(sample - QC8_PARTS.reduce((n, [k]) => n + g(k), 0)),
  };
}

export function qc8Notes(v: Values): string[] {
  const sample = num(v.sampleG) ?? 0;
  if (sample <= 0) return [];
  const out: string[] = [];
  const sum = (parts: readonly (readonly [string, ...string[]])[]) => r2(parts.reduce((n, [k]) => n + (num(v[k]) ?? 0), 0));
  const before = sum(QC8_BEFORE_PARTS);
  if (before > 0 && before !== sample) out.push(`Before peeling, the parts add up to ${before} g, not the ${sample} g sample.`);
  const after = sum(QC8_PARTS);
  if (after > 0 && after !== sample) out.push(`After peeling, the parts add up to ${after} g, not the ${sample} g sample.`);
  return out;
}

/** Each part's usual grams in file 14's 818 samples, before and after peeling. */
export const QC8_USUAL: Record<(typeof QC8_BEFORE_PARTS)[number][0] | (typeof QC8_PARTS)[number][0], UsualRange> = {
  bWholesG: U.qc8BeforeWholesG, bBrokenG: U.qc8BeforeBrokenG, bButtsG: U.qc8BeforeButtsG, bSpottedG: U.qc8BeforeSpottedG, bBackcutG: U.qc8BeforeBackcutG,
  bEdgecutG: U.qc8BeforeEdgecutG, bRejectionG: U.qc8BeforeRejectionG, bOilG: U.qc8BeforeOilG, bShellG: U.qc8BeforeShellG, bInfestationG: U.qc8BeforeInfestationG,
  goodKernelsG: U.qc8GoodKernelsG, piecesG: U.qc8PiecesG, buttsG: U.qc8ButtsG, edgeCutG: U.qc8EdgeCutG, spottedG: U.qc8SpottedG, scorchedG: U.qc8ScorchedG,
  puk3G: U.qc8Puk3G, shrivelledG: U.qc8ShrivelledG, blemishG: U.qc8BlemishG, dessertG: U.qc8DessertG, oilG: U.qc8OilG, dirtyG: U.qc8DirtyG,
  mechanicalDamageG: U.qc8MechanicalDamageG, rejectionG: U.qc8RejectionG, huskG: U.qc8HuskG,
};

export type MaterialKg = Record<BormaMaterial, number>;
const zero = (): MaterialKg => ({ Wholes: 0, Pieces: 0, Reject: 0, Oil: 0 });

/** File 18's "Borma to Packing", "Borma to Peeling" and "Final Report" blocks: one Lot's trolleys weighed after, by where they went. */
export interface BormaBlock {
  trolleys: number;
  grossBeforeKg: number;
  netBeforeKg: number;
  before: MaterialKg;
  grossAfterKg: number;
  netAfterKg: number;
  after: MaterialKg;
  lossKg: number;
  lossPct: number | null;
}

/**
 * The three blocks for one Lot. The client's sheet takes a trolley still in the oven as lost whole (its Final Report reads 100 %
 * until it is weighed); here it waits outside until its weight after is in.
 */
export function bormaBlocks(trolleys: { values: Values }[]): { packing: BormaBlock; peeling: BormaBlock; final: BormaBlock } {
  const block = (lines: { values: Values }[]): BormaBlock => {
    const b: BormaBlock = { trolleys: 0, grossBeforeKg: 0, netBeforeKg: 0, before: zero(), grossAfterKg: 0, netAfterKg: 0, after: zero(), lossKg: 0, lossPct: null };
    for (const { values: v } of lines) {
      const f = trolleyFigures(v);
      const m = v.material as BormaMaterial;
      if (f.netBeforeKg === null || f.netAfterKg === null || !BORMA_MATERIALS.includes(m)) continue;
      b.trolleys += 1;
      b.grossBeforeKg = r2(b.grossBeforeKg + (num(v.grossKg) ?? 0));
      b.netBeforeKg = r2(b.netBeforeKg + f.netBeforeKg);
      b.before[m] = r2(b.before[m] + f.netBeforeKg);
      b.grossAfterKg = r2(b.grossAfterKg + (num(v.afterGrossKg) ?? 0));
      b.netAfterKg = r2(b.netAfterKg + f.netAfterKg);
      b.after[m] = r2(b.after[m] + f.netAfterKg);
    }
    b.lossKg = r2(b.netBeforeKg - b.netAfterKg);
    b.lossPct = b.netBeforeKg > 0 ? (b.lossKg / b.netBeforeKg) * 100 : null;
    return b;
  };
  const to = (d: BormaDestination) => trolleys.filter((t) => t.values.to === d);
  return { packing: block(to("Packing")), peeling: block(to("Peeling")), final: block(trolleys) };
}

/** One Borma oven on a Lot: file 18's Sheet1 (trolleys, average of Loss %) with file 20's (running hours, running cycles). */
export interface BormaOvenRow {
  bormaNo: string;
  trolleys: number;
  /** The plain average of its trolleys' Loss %, as the sheet's pivot takes it. */
  avgLossPct: number | null;
  runs: number;
  hours: number;
}

export function bormaOvens(trolleys: { values: Values }[], runs: { values: Values }[]): BormaOvenRow[] {
  const nos = new Set([...trolleys, ...runs].map((e) => (e.values.bormaNo ?? "").trim()).filter(Boolean));
  return [...nos].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b)).map((no) => {
    const mine = trolleys.filter((t) => (t.values.bormaNo ?? "").trim() === no);
    const losses = mine.map((t) => trolleyFigures(t.values).lossPct).filter((n): n is number => n !== null);
    const ran = runs.filter((r) => (r.values.bormaNo ?? "").trim() === no);
    return {
      bormaNo: no, trolleys: mine.length, avgLossPct: losses.length ? losses.reduce((a, b) => a + b, 0) / losses.length : null,
      runs: ran.length, hours: r2(ran.reduce((n, r) => n + (ovenHours(r.values) ?? 0), 0)),
    };
  });
}

/** File 14's Sheet2: a Lot's samples averaged, %. Null with no sample. */
export function qc8Averages(samples: { values: Values }[]) {
  if (!samples.length) return null;
  const all = samples.map((s) => qc8Figures(s.values));
  const avg = (k: "scorchedPct" | "spottedPct" | "shrivelledPct" | "rejectionPct" | "dessertPct" | "goodKernelsPct") => all.reduce((n, f) => n + f[k], 0) / all.length;
  return { samples: all.length, goodKernelsPct: avg("goodKernelsPct"), scorchedPct: avg("scorchedPct"), spottedPct: avg("spottedPct"), shrivelledPct: avg("shrivelledPct"), rejectionPct: avg("rejectionPct"), dessertPct: avg("dessertPct") };
}

/** File 8's Rejection column: file 18's Reject and Oil trolleys together (its own Oil column has been blank since July 2026). */
export const bormaRejectionKg = (m: MaterialKg): number => r2(m.Reject + m.Oil);

/**
 * "8. Borma Process Report" for one Lot, from its trolley lines: each material's kg before the Borma and after (BK_Wholes …),
 * the loss and the dry loss %. The report shows Reject and Oil as one Rejection column (bormaRejectionKg). Only trolleys weighed after count
 * after; one still in the oven is listed apart, so the loss is never worked out on half the Lot.
 */
export interface BormaProcess {
  before: MaterialKg;
  after: MaterialKg;
  beforeKg: number;
  afterKg: number;
  lossKg: number;
  lossPct: number | null;
  /** Kg after the oven, by where it went (file 18's To). */
  toPacking: number;
  toPeeling: number;
  trolleys: number;
  inOven: number;
}

export function bormaProcess(trolleys: { values: Values }[]): BormaProcess {
  const before = zero();
  const after = zero();
  let beforeDone = 0;
  let toPacking = 0;
  let toPeeling = 0;
  let inOven = 0;
  for (const t of trolleys) {
    const m = (BORMA_MATERIALS as readonly string[]).includes(t.values.material ?? "") ? (t.values.material as BormaMaterial) : null;
    const f = trolleyFigures(t.values);
    if (!m || f.netBeforeKg === null) continue;
    before[m] = r2(before[m] + f.netBeforeKg);
    if (f.netAfterKg === null) { inOven += 1; continue; }
    after[m] = r2(after[m] + f.netAfterKg);
    beforeDone += f.netBeforeKg;
    if (t.values.to === "Peeling") toPeeling += f.netAfterKg;
    else if (t.values.to === "Packing") toPacking += f.netAfterKg;
  }
  const beforeKg = r2(Object.values(before).reduce((a, b) => a + b, 0));
  const afterKg = r2(Object.values(after).reduce((a, b) => a + b, 0));
  const lossKg = r2(beforeDone - afterKg);
  return {
    before, after, beforeKg, afterKg, lossKg, lossPct: beforeDone > 0 ? (lossKg / beforeDone) * 100 : null,
    toPacking: r2(toPacking), toPeeling: r2(toPeeling), trolleys: trolleys.length, inOven,
  };
}
