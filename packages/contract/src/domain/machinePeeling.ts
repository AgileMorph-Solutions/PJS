/**
 * Phase 7, machine peeling and grading, as the "11. High Care Process" tab of the client's Daily production report records it
 * (11 Dec 2026, user: "make the ... peeling and grading flows exactly as excels"): one column a day, 28 Jul to 10 Aug 2026.
 *   - PEELING REPORT: the kg into the peeler, and what came out (wholes, FS/LWP, SWP, BB, husk).
 *   - COLOURSORTER REPORT: the peeled kernels graded, in six groups. What isn't graded the same day stays as WIP and is added
 *     to the next day's input. The M_PEELING group goes on to the manual peelers (the TW of their own workbook).
 * Every total, HUSK %, INPUT and WIP is the sheet's own formula, worked out here and never typed.
 */

import { EARLY_RANGES as E, USUAL_RANGES as U, type UsualRange } from "../data/fieldRanges.js";
import { numberProblem } from "./fieldRules.js";

/** PEELING REPORT's kernel rows; HUSK is the fifth. */
export const PEELED_KERNELS = ["WHOLES", "FS/LWP", "SWP", "BB"] as const;
export const PEELED_PARTS = [...PEELED_KERNELS, "HUSK"] as const;
export type PeeledPart = (typeof PEELED_PARTS)[number];

/**
 * COLOURSORTER REPORT's rows, in the sheet's order and groups. `used` are the ones a day has filled: the form shows those, and
 * keeps the rest of the sheet's grades one click away.
 */
export const GRADING_GROUPS = [
  { id: "EXP-WH", label: "Export wholes (EXP-WH)", grades: ["W180", "W210", "W240", "W320", "W450", "SW240", "SW320", "SW450", "DW", "SSW"], used: ["SW240", "SW320", "SW450"] },
  { id: "EXP-BRO", label: "Export brokens (EXP-BRO)", grades: ["FB", "FS", "SS", "LWP", "LP", "SB", "SWP", "SWP-S"], used: ["SS", "LP", "SB"] },
  { id: "DOM-WH", label: "Domestic wholes (DOM-WH)", grades: ["SK1", "SK2"], used: [] },
  { id: "DOM-BRO", label: "Domestic brokens (DOM-BRO)", grades: ["OP", "SSP", "SSP-A", "SSP-B", "BB"], used: ["OP", "SSP", "SSP-A", "SSP-B"] },
  { id: "REJECTION", label: "Rejection", grades: ["SK3/SK4", "OW/OW2", "Wholes rejection", "Pieces rejection", "CP", "BB2", "WSP-R"], used: ["Wholes rejection", "Pieces rejection", "CP", "BB2", "WSP-R"] },
  { id: "M_PEELING", label: "To manual peeling (M_PEELING)", grades: ["TW", "UPW", "TS/TP"], used: ["TW", "UPW"] },
  { id: "SHELL", label: "Shell", grades: ["SHELL"], used: [] },
] as const satisfies readonly { id: string; label: string; grades: readonly string[]; used: readonly string[] }[];
export type GradingGroupId = (typeof GRADING_GROUPS)[number]["id"];
export const GRADING_GRADES: readonly string[] = GRADING_GROUPS.flatMap((g) => g.grades as readonly string[]);

type Kg = Record<string, string | undefined>;

export interface MachinePeelingInput {
  batchCode?: string;
  date?: string;
  /** Peeling Input: the kg put into the peeler. */
  inputKg?: string;
  /** Kg per PEELED_PARTS, as typed; blank ones left out. */
  peeled?: Kg;
  /** Kg per GRADING_GRADES, as typed; blank ones left out. */
  graded?: Kg;
}

export interface MachinePeelingFigures {
  inputKg: number;
  /** The sheet's first TOTAL: everything out of the peeler, husk included. */
  peeledKg: number;
  huskKg: number;
  /** HUSK %: of the Peeling Input. */
  huskPct: number | null;
  /** WIP left by the day before. */
  wipBeforeKg: number;
  /** INPUT to grading: the day's peeled kernels (no husk) and the WIP before. */
  gradingInputKg: number;
  groups: Record<GradingGroupId, number>;
  /** The sheet's second TOTAL: everything graded. */
  gradedKg: number;
  /** WIP: what is peeled and not graded yet. */
  wipKg: number;
}

export interface MachinePeelingDayView {
  id: number;
  batchCode: string;
  date: string;
  inputKg: string;
  peeled: Record<string, string>;
  graded: Record<string, string>;
  figures: MachinePeelingFigures;
  notes: string[];
  createdBy: string | null;
}

const num = (v: string | undefined): number | null => {
  const t = (v ?? "").trim();
  return t ? (Number.isFinite(Number(t)) ? Number(t) : NaN) : null;
};
const r2 = (n: number) => Math.round(n * 100) / 100;
const sum = (kg: Kg | undefined, keys: readonly string[]) => r2(keys.reduce((n, k) => n + (num(kg?.[k]) || 0), 0));

export function machinePeelingFigures(d: MachinePeelingInput, wipBeforeKg = 0): MachinePeelingFigures {
  const inputKg = num(d.inputKg) || 0;
  const huskKg = num(d.peeled?.HUSK) || 0;
  const gradingInputKg = r2(sum(d.peeled, PEELED_KERNELS) + wipBeforeKg);
  const groups = Object.fromEntries(GRADING_GROUPS.map((g) => [g.id, sum(d.graded, g.grades)])) as Record<GradingGroupId, number>;
  const gradedKg = r2(Object.values(groups).reduce((a, b) => a + b, 0));
  return {
    inputKg, peeledKg: sum(d.peeled, PEELED_PARTS), huskKg, huskPct: inputKg > 0 ? (huskKg / inputKg) * 100 : null,
    wipBeforeKg: r2(wipBeforeKg), gradingInputKg, groups, gradedKg, wipKg: r2(gradingInputKg - gradedKg),
  };
}

/** What can't be saved, by field: "date", "inputKg", "peeled:<part>", "graded:<grade>" or "day": what isn't a number, and a date after `today` (the caller's day). */
export function machinePeelingProblems(d: MachinePeelingInput, today?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!(d.date ?? "").trim()) out.date = "A date is required.";
  else if (today && d.date!.trim() > today) out.date = "The date can't be in the future.";
  const check = (key: string, label: string, v: string | undefined) => {
    const n = num(v);
    if (n !== null && (Number.isNaN(n) || n < 0)) out[key] = `${label} must be a number, 0 or more.`;
  };
  check("inputKg", "Peeling input", d.inputKg);
  for (const p of PEELED_PARTS) check(`peeled:${p}`, p, d.peeled?.[p]);
  for (const g of GRADING_GRADES) check(`graded:${g}`, g, d.graded?.[g]);
  const f = machinePeelingFigures(d);
  if (!Object.keys(out).some((k) => k !== "date") && f.inputKg + f.peeledKg + f.gradedKg <= 0) out.day = "Enter the kg peeled or graded that day.";
  return out;
}
export const machinePeelingError = (d: MachinePeelingInput, today?: string): string | null => Object.values(machinePeelingProblems(d, today))[0] ?? null;

/** A number outside its usual range, by the same keys as the problems: a warning under its box, and it still saves. */
export function machinePeelingFieldNotes(d: MachinePeelingInput): Record<string, string> {
  const out: Record<string, string> = {};
  const check = (key: string, name: string, v: string | undefined, usual: UsualRange) => {
    const p = numberProblem({ usual, unit: usual.unit }, v, name);
    if (p?.soft) out[key] = p.message;
  };
  check("inputKg", "Peeling input", d.inputKg, E.machinePeelingInputKg);
  for (const p of PEELED_PARTS) check(`peeled:${p}`, p, d.peeled?.[p], E.machinePeeledPartKg);
  for (const g of GRADING_GRADES) check(`graded:${g}`, g, d.graded?.[g], U.gradedKg);
  return out;
}

/**
 * Soft alerts, never refusals: the sheet's own days break them (10/08: 3,936 kg in, 2,084.4 kg out). The sheet's first eight full
 * days come out within 0.2 % of their input, so 2 % is already worth a look.
 */
export function machinePeelingNotes(f: MachinePeelingFigures): string[] {
  const out: string[] = [];
  const off = r2(f.peeledKg - f.inputKg);
  if (f.inputKg > 0 && f.peeledKg > 0 && Math.abs(off) > f.inputKg * 0.02) out.push(`${f.inputKg} kg went into the peeler and ${f.peeledKg} kg came out, husk included. Check the kg.`);
  const husk = E.machineHuskPct;
  if (f.huskKg > 0 && f.huskPct !== null && (f.huskPct < husk.min || f.huskPct > husk.max)) out.push(`HUSK % is ${f.huskPct.toFixed(1)} %: it is usually ${husk.min}–${husk.max} %. Check the peeling input and the husk.`);
  if (f.wipKg < 0) out.push(`${f.gradedKg} kg is graded, more than the ${f.gradingInputKg} kg there was to grade. Check the kg.`);
  return out;
}

type StoredDay = { date: string; inputKg: string; peeled: Record<string, string>; graded: Record<string, string> };

/** Each day with its figures, in date order: a day's WIP is the next one's. */
export function chainMachinePeeling<T extends StoredDay & { id: number }>(days: T[]): (T & { figures: MachinePeelingFigures; notes: string[] })[] {
  let wip = 0;
  return [...days].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id).map((d) => {
    const figures = machinePeelingFigures(d, wip);
    const notes = [...machinePeelingNotes(figures), ...Object.values(machinePeelingFieldNotes(d))];
    wip = figures.wipKg;
    return { ...d, figures, notes };
  });
}

/**
 * What the manual peelers were given: the M_PEELING kg of the grading days. Until a day is graded it falls back on
 * what the Borma sent to peeling, the only figure there is.
 */
export const sentToManualPeelingKg = (days: { figures: MachinePeelingFigures }[], bormaToPeelingKg: number): number =>
  days.some((d) => d.figures.gradedKg > 0) ? r2(days.reduce((n, d) => n + d.figures.groups.M_PEELING, 0)) : bormaToPeelingKg;
