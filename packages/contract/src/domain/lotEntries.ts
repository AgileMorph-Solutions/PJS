/**
 * The small records a Lot collects in Phases 3 and 4: one definition each, one form and one table to show them all,
 * so a new record is a data change here rather than a new component. Fields and rules are the "Production module"
 * document's; column words and the formulas it leaves out come from the client's own sheets, measured on every row:
 * "23. Shelling Line wise Processing Data", "21.Shelling Frequency Machine Report", "13. Shelling Machine Quality
 * Reports" (9,173 sampled rows) and "11. Shell Waste Sample Report" (1,449 sampled rows).
 *
 * `who: "qfs"` is a quality check: a QFS Officer's waits for the Incharge, an Incharge's or Admin's is approved as it
 * is saved. `who: "floor"` is the floor's own record: the Production Incharge's or Admin's.
 */
import { COOLING_HOURS, COOLING_SILOS, coolingSiloNote, hoursBetween, isTime, usualCoolingSilo } from "./cooking.js";
import { clockTime } from "./dateFormat.js";
import { BORMA_CYCLES, BORMA_DESTINATIONS, BORMA_MATERIALS, BORMA_OVENS, BORMA_PRESSURE_BAR, QC8_BEFORE_PARTS, QC8_PARTS, QC8_USUAL, BORMA_LOSS_USUAL, cycleHours, ovenHours, ovenNotes, qc8Figures, qc8Notes, trolleyBusyNote, trolleyFigures, trolleyInOven, trolleyNotes } from "./borma.js";
import { numberProblem } from "./fieldRules.js";
import { USUAL_RANGES as U, type UsualRange } from "../data/fieldRanges.js";
import { SILO_SIZES, siloFromWord, siloLabel, type SiloSize } from "./calibration.js";
import { SORTER_SIZE_GROUPS, SORTER_STREAMS, sorterFigures } from "./colourSort.js";

export const ENTRY_KINDS = ["cooker_log", "qc4", "line_run", "qc5_frequency", "qc5_capacity", "qc6", "qc7_before", "qc7_after", "borma_trolley", "borma_run", "qc8"] as const;
export type EntryKind = (typeof ENTRY_KINDS)[number];

/** The 14 cutting lines, as the sheets name them; the doc: "14 cutting lines open the shells". */
export const SHELLING_LINES = ["A++", "A+", "A1", "A2", "AB", "B1", "B2", "B3", "BC", "C1", "C2", "C3", "D", "DE"];

/**
 * The sizes each line cuts, most often first, from the client's file 23 (1,309 lines): a size on 10 % or more of a line's
 * rows. Eight lines cut one size (95 % or more of their rows); six switch between two, so only those eight are filled in
 * when the line is picked (10 Dec 2026, user). The name is not the size: line C3 cuts BC, line A+ mostly A.
 */
export const LINE_SIZES: Record<string, SiloSize[]> = {
  "A++": ["App", "Ap"], // 64 % / 35 %
  "A+": ["A", "Ap"],    // 64 % / 34 %
  A1: ["AB", "A"],      // 53 % / 46 %
  A2: ["AB"],           // 98 %
  AB: ["AB", "B"],      // 55 % / 44 %
  B1: ["B"],            // 95 %
  B2: ["B"],            // 100 %
  B3: ["BC", "B"],      // 58 % / 40 %
  BC: ["BC"],           // 98 %
  C1: ["C"],            // 97 %
  C2: ["C", "BC"],      // 80 % / 18 %
  C3: ["BC"],           // 95 %
  D: ["D"],             // 98 %
  DE: ["E"],            // 97 % (the sheet's DE is size E)
};
/** The size a line is filled in with: only a line that cuts one size has one. */
export const lineSize = (line: string | undefined): SiloSize | undefined => {
  const s = LINE_SIZES[(line ?? "").trim()];
  return s?.length === 1 ? s[0] : undefined;
};
/** The machines on each shelling line (file 25: 1 to 4). */
export const QC5_MACHINES = ["1", "2", "3", "4"];
/** The next machine of the same line after "Save and add another": 1, 2, 3, 4, as the sheets are filled in. */
function nextQc5Machine({ last }: { last?: Values }): Record<string, string> {
  const i = QC5_MACHINES.indexOf((last?.machine ?? "").trim());
  return i >= 0 && i < QC5_MACHINES.length - 1 ? { machine: QC5_MACHINES[i + 1] } : {};
}

/**
 * A line that cuts one size fills in the size box (`key`); a size the person picked stays, and one filled in for the line
 * before goes with it.
 */
function lineFillsSize(key: string): NonNullable<EntryDef["follows"]> {
  return (changed, value, prev) => {
    if (changed !== "line") return {};
    const was = (prev[key] ?? "").trim();
    if (was && was !== lineSize(prev.line)) return {};
    return { [key]: lineSize(value) ?? "" };
  };
}

/** "Line D usually cuts D (19 mm)." when a line is given a size file 23 never has it on often. */
export function lineSizeNote(line: string | undefined, size: string | undefined): string | undefined {
  const usual = LINE_SIZES[(line ?? "").trim()];
  const s = (size ?? "").trim();
  if (!usual || !s || usual.includes(s as SiloSize)) return undefined;
  return `Line ${line!.trim()} usually cuts ${usual.map((u) => siloLabel(u)).join(" or ")}. Please check.`;
}
/**
 * The shelling floor's shifts. The sheet's Shift column has A, B and G; the team works A, B and C (user, 8 Dec 2026).
 * An uploaded row keeps its G as typed: only the form offers these.
 */
export const SHIFTS = ["A", "B", "C"];
/** All values of the shell sample sheet's Sampling Point column. */
export const SHELL_SAMPLE_POINTS = ["Line 1", "Line 2", "Direct Line", "Before Conveyor", "After Conveyor"];
/** A cooling silo's gates: the cooker log names the one a run goes in by. */
export const COOLING_GATES = ["1", "2", "3"];

/** The doc's targets: "Wholes % (target 95 %)", "Alert if kernel left in shell > 0.5 %". */
export const WHOLES_TARGET_PCT = 95;
export const KERNEL_IN_SHELL_ALERT_PCT = 0.5;

/** "time" is a time of day (7:38 PM); "duration" is how long something lasted (1 h 54 min), both stored "HH:MM" as the sheets write them. */
export type EntryFieldType = "number" | "text" | "time" | "duration" | "size" | "line" | "select";

/** A duration as stored, "HH:MM": file 23's Breakdown Time (mins) holds 00:15 and 01:54, lengths of time, not clock times. */
const DURATION_RE = /^\d{2}:[0-5]\d$/;
export const isDuration = (v: string | undefined | null): boolean => DURATION_RE.test((v ?? "").trim());
/** "01:54" → 114. Null for anything that isn't a duration. */
export const durationMinutes = (v: string | undefined | null): number | null => {
  if (!isDuration(v)) return null;
  const [h, m] = v!.trim().split(":").map(Number);
  return h! * 60 + m!;
};

export interface EntryField {
  key: string;
  label: string;
  type: EntryFieldType;
  required?: boolean;
  options?: string[];
  hint?: string;
  /** Kept when "Save and add another" clears the rest: what stays the same from one sample to the next. */
  keep?: boolean;
  /** The block of the sheet it belongs to ("Before peeling"): the form shows it under that heading, a line's details too. */
  section?: string;
  /** Shown in a line's details, not on the table's row, which keeps to the main things (user, 5 Dec 2026). */
  detail?: boolean;
  /** A number's usual range in the client's sheets (data/fieldRanges.ts): outside it, a warning shows under its box and it still saves. */
  usual?: UsualRange;
  /** One of the factory's numbered machines: picked from a searchable list ("Borma 1" to "Borma 14"), never typed (11 Dec 2026, user). */
  machines?: { count: number; word: string };
}

export interface EntryFigure {
  label: string;
  value: string;
  /** Out of the doc's target: shown in red. */
  alert?: boolean;
}

type Values = Record<string, string | undefined>;

export interface EntryDef {
  kind: EntryKind;
  /**
   * The tab of the production workbook: the client's own file it comes from ("17. Cooking Cycles Monitoring", cut to
   * Excel's 31 characters), or "New · …" for a record no client file has.
   */
  sheet: string;
  title: string;
  /** "QC-3" and so on, for what the doc numbers. */
  check?: string;
  who: "qfs" | "floor";
  /** How it asks for the decision; absent where the doc only raises an alert. */
  decision?: { ok: string; okHint: string; no: string; noHint: string; noValue: "no" | "wait" };
  /** One line above the form, in plain words. */
  help: string;
  fields: EntryField[];
  figures?: (v: Values) => EntryFigure[];
  /**
   * What a new line starts with, every value still editable: `last` is the line before it (the Lot's newest, or the one
   * just saved with "Save and add another"), `now` the person's own clock.
   */
  starts?: (ctx: { now: Date; last?: Values; busy?: string[]; machine?: string }) => Record<string, string>;
  /** Soft alerts, never refusals: the sheets break them on real rows. */
  notes?: (v: Values, ctx: EntryContext) => string[];
  /** Soft alerts about one field, shown under its box; saved with the line's other notes. */
  fieldNotes?: (v: Values) => Record<string, string>;
  /**
   * What else a change fills in: `prev` is the form before `key` became `value`. Only a value the person hasn't chosen
   * themselves is replaced, so a typed one stays.
   */
  follows?: (key: string, value: string, prev: Values, ctx: { busy?: string[] }) => Record<string, string>;
  /**
   * A line saved before it is over and finished later (8 Dec 2026): a load goes into one of 14 cookers and is stopped when
   * it comes out; a trolley goes into the Borma and is weighed after. `keys` are what finishing fills in, `required` the
   * ones it must; `machine` is what a line occupies while open, so the next line goes to a free one.
   */
  open?: {
    isOpen: (v: Values) => boolean;
    keys: string[];
    required: string[];
    /** The list's title, e.g. "In the cookers now". */
    title: string;
    /** The button that finishes a line, e.g. "Stop". */
    action: string;
    /** What finishing starts with: the time now, the trolley weighed before. */
    starts?: (v: Values, now: Date) => Record<string, string>;
    /** `label` says what a machine is for, shown beside its number (a cooker's sizes). `oneAtATime`: a machine with a
     * line still open can't be picked for another, and the form won't save one in it (see cookerBusy). */
    machine?: { key: string; count: number; word: string; label?: (n: string) => string; oneAtATime?: boolean };
  };
}

export interface EntryContext {
  date?: string;
  /** The machines with a line still open (isOpenEntry): a cooker with a load in it, a Borma oven running. */
  busy?: string[];
  /** "YYYY-MM-DDTHH:MM" the Lot went into its cooling silo. */
  coolingAt?: string | null;
  /** Every other cooker load of the run (every Lot's): a load is checked against them for a cooker already in use. */
  loads?: readonly CookerLoadAt[];
}

const BORMA_MACHINES = { count: BORMA_OVENS, word: "Borma" };
/** A Borma that isn't one of the factory's, under its box (a row uploaded with one). */
const bormaNoNote = (v: Values): Record<string, string> => {
  const n = (v.bormaNo ?? "").trim();
  return n && (!/^\d+$/.test(n) || Number(n) < 1 || Number(n) > BORMA_OVENS) ? { bormaNo: `Borma no ${n}: the factory has ${BORMA_OVENS} Borma ovens, 1 to ${BORMA_OVENS}.` } : {};
};

const num = (v: string | undefined | null): number | null => {
  const t = (v ?? "").trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
};
const n0 = (v: string | undefined | null) => num(v) || 0;
const sum = (v: Values, keys: string[]) => keys.reduce((n, k) => n + n0(v[k]), 0);
const pct = (n: number, digits = 1) => `${n.toFixed(digits)} %`;
const fmt = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

/** Hours from one "HH:MM" to another on the same shift; past midnight when the end is earlier. */
export function durationHours(start: string | undefined, end: string | undefined): number | null {
  if (!isTime(start) || !isTime(end)) return null;
  const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const d = mins(end!.trim()) - mins(start!.trim());
  return (d < 0 ? d + 1440 : d) / 60;
}
const hrs = (h: number | null) => (h === null ? "-" : `${h.toFixed(2)} h`);

/**
 * How long one cooker load takes, measured on the client's "17. Cooking Cycles Monitoring report" (Online sheet, 7,539
 * loads): 16 to 49 minutes, median 30, 99 % under 40. 385 of them run past midnight (Stop earlier than Start on the
 * clock), so that alone is no slip. Outside this a load is only warned about (never-block rule): it is most likely
 * AM/PM picked wrong or a digit off, as 18:20 → 20:20.
 */
export const COOK_MINUTES_USUAL: readonly [min: number, max: number] = [16, 49];

/** A duration as people say it: "30 min", "2 h 5 min". */
const minutesText = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`);

/**
 * The working day a cutting line's Gap Time is counted against: the client's "23. Shelling Line wise Processing Data"
 * writes Gap Time = 16 − Cutting Hrs − Breakdown on all 350 rows. Why 16 h (two 8-hour shifts?) is to confirm with the client.
 */
export const LINE_DAY_HOURS = 16;

/** File 23's Input Moisture on its 915 typed lines: 1st percentile 7, median 10.2, 99th 13.3 % (one 80.2, a slip). */
export const LINE_MOISTURE_USUAL_PCT = { min: 7, max: 13.5 } as const;

/**
 * A cutting line's run and its uncut pass, measured on file 23 (1,305 lines with times, 17 Dec 2026): a run (End − Start)
 * is 3 to 13 h on 98 % of lines (median 9.5, longest 15) and never goes past midnight; an uncut pass is up to 7.75 h on
 * 99 % (median 3.3). Outside these is only warned about (never-block rule): most likely AM/PM or a digit picked wrong.
 */
export const LINE_RUN_HOURS_USUAL: readonly [min: number, max: number] = [3, 13];
export const LINE_UNCUT_HOURS_MAX = 8;

/** The run's and the uncut pass's times, warned about under their boxes. Uncut start is End on 1,293 of 1,305 lines of file 23. */
function lineTimeNotes(v: Values): Record<string, string> {
  const out: Record<string, string> = {};
  const check = "Check the times, and AM/PM.";
  const run = durationHours(v.start, v.end);
  if (run !== null) {
    const [lo, hi] = LINE_RUN_HOURS_USUAL;
    const past = v.end!.trim() < v.start!.trim() ? ", past midnight" : "";
    if (run === 0) out.end = `End is the same as Start. ${check}`;
    else if (past || run < lo || run > hi) out.end = `Ran for ${minutesText(Math.round(run * 60))}${past}? A line usually runs ${lo}–${hi} h. ${check}`;
  }
  if (isTime(v.end) && isTime(v.uncutStart) && isTime(v.start) && v.uncutStart!.trim() < v.end!.trim() && v.uncutStart!.trim() >= v.start!.trim()) {
    out.uncutStart = `Uncut start is before End (${v.end!.trim()}): the uncut pass starts when the run ends. ${check}`;
  }
  const uncut = durationHours(v.uncutStart, v.uncutEnd);
  if (uncut !== null) {
    const past = v.uncutEnd!.trim() < v.uncutStart!.trim() ? ", past midnight" : "";
    if (past || uncut > LINE_UNCUT_HOURS_MAX) out.uncutEnd = `Uncut pass of ${minutesText(Math.round(uncut * 60))}${past}? It usually takes up to ${LINE_UNCUT_HOURS_MAX} h. ${check}`;
  }
  return out;
}

/** End fills in Uncut start, as the sheet has it, unless the person chose another Uncut start. */
function endFillsUncutStart(key: string, value: string, prev: Values): Record<string, string> {
  if (key !== "end") return {};
  const was = (prev.uncutStart ?? "").trim();
  return !was || was === (prev.end ?? "").trim() ? { uncutStart: value } : {};
}

export interface LineRunFigures {
  /** End − Start, past midnight when End is earlier: the sheet's =MOD(H−G,1)×24. */
  durationH: number | null;
  uncutDurationH: number | null;
  uncutPct: number | null;
  /** Duration + Uncut Duration: the sheet's Cutting Hrs. */
  cuttingH: number | null;
  /**
   * 16 − Cutting Hrs − Breakdown: the sheet's Gap Time, the part of the day the line wasn't cutting. The sheet takes a
   * breakdown typed as a clock time (1:54) off as if it were hours, so 1:54 removes 0.08 h there (2 of 350 rows); here it
   * is 1.9 h, as meant.
   */
  gapH: number | null;
}

export function lineRunFigures(v: Values): LineRunFigures {
  const durationH = durationHours(v.start, v.end);
  const uncutDurationH = durationHours(v.uncutStart, v.uncutEnd);
  const input = n0(v.inputKg);
  const cuttingH = durationH === null ? null : durationH + (uncutDurationH ?? 0);
  const breakdownH = (durationMinutes(v.breakdown) ?? 0) / 60;
  return {
    durationH, uncutDurationH, uncutPct: input > 0 ? (n0(v.uncutKg) / input) * 100 : null,
    cuttingH, gapH: cuttingH === null ? null : LINE_DAY_HOURS - cuttingH - breakdownH,
  };
}

/** A cooker load's running time in minutes, or null until both times are given. */
const cookMinutes = (v: Values): number | null => {
  const h = durationHours(v.start, v.stop);
  return h === null ? null : Math.round(h * 60);
};
const cookOutOfRange = (m: number | null) => m !== null && m > 0 && (m < COOK_MINUTES_USUAL[0] || m > COOK_MINUTES_USUAL[1]);

/**
 * A cooker load's settings, measured on file 17's Online sheet (8,113 loads): Set Pressure is 3 bar on all but 7 (those
 * are blank); Set temperature is 108, 110 or 112 °C, 110 on most sizes and 112 on most of C, D and DE; Quantity is 800 to
 * 900 kg on 98 % of loads (133 to 1,016 in all: a size's last load is often part of one). Outside these is only warned.
 */
export const COOKER_PRESSURE_BAR = 3;
export const COOKER_TEMP_USUAL: readonly [min: number, max: number] = [108, 112];
export const COOKER_KG_MAX_SEEN = 1016;
/**
 * What a cooker load's Quantity starts at (8 Dec 2026, user: "make quantity 800 kg auto fill"). File 17's 8,114 loads are
 * nearly all 800–805 kg (802 × 2,246, 801 × 1,862, 803 × 1,483, 800 × 265): the scale's figure is typed over it.
 */
export const COOKER_KG_USUAL = 800;
/** The temperature a size is usually cooked at in file 17. */
export const usualCookerTempC = (size: string | undefined): number => (size === "C" || size === "D" || size === "E" ? 112 : 110);

/**
 * The client's 14 cookers (8 Dec 2026, user). They run side by side: file 17 has about 188 loads a day of 20–36 min,
 * loads of a size starting in pairs a few minutes apart. Its Dec 2026 copy names a Cooker No (1–14) on all 20,697 lines.
 */
export const COOKERS = 14;

/**
 * The sizes each cooker cooks (10 Dec 2026, measured on file 17's Online sheet, 20,697 lines): cooker 1 takes A++ and
 * A+, every other one size, two cookers to a size except DE (cooker 14). Only 6 lines differ, all on 21 Nov (cookers 12
 * and 13 took BC, 11 one D), so a load in another cooker is warned about, never refused.
 */
export const COOKER_SIZES: Readonly<Record<string, readonly SiloSize[]>> = {
  "1": ["App", "Ap"], "2": ["A"], "3": ["A"], "4": ["AB"], "5": ["AB"], "6": ["B"], "7": ["B"],
  "8": ["BC"], "9": ["BC"], "10": ["C"], "11": ["C"], "12": ["D"], "13": ["D"], "14": ["E"],
};

const sizeCode = (s: string) => SILO_SIZES.find((x) => x.key === s)?.code ?? s;

/** The cookers a size goes into, in order: ["2", "3"] for A. None for a size that isn't one. */
export const cookersFor = (size: string | undefined): string[] =>
  Object.keys(COOKER_SIZES).filter((n) => COOKER_SIZES[n]!.includes((size ?? "").trim() as SiloSize));

/** What a cooker cooks, in words: "A++ and A+", "B". "" for a cooker the factory doesn't have. */
export const cookerSizesText = (cookerNo: string | undefined): string => (COOKER_SIZES[(cookerNo ?? "").trim()] ?? []).map(sizeCode).join(" and ");

/**
 * The cooker a load of this size goes into: on from the last one of its cookers, past the busy ones (all busy: the first
 * after the last, to be warned about). Any free cooker, as nextCooker, when no size is chosen yet.
 */
export function nextCookerFor(size: string | undefined, last: string | undefined, busyNow: readonly string[] = []): string {
  const mine = cookersFor(size);
  if (!mine.length) return nextCooker(last, busyNow);
  const busy = new Set(busyNow.map((c) => c.trim()));
  const from = mine.indexOf((last ?? "").trim());
  for (let k = 1; k <= mine.length; k++) {
    const n = mine[(from + k) % mine.length]!;
    if (!busy.has(n)) return n;
  }
  return mine[(from + 1) % mine.length]!;
}

/** A cooker load anywhere in the run, as the cooker board and the clash check read it. */
export interface CookerLoadAt {
  id?: number;
  lotCode: string;
  date: string;
  values: Values;
}

const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/**
 * When a load is in its cooker, in minutes on one clock: from its Start on its date to its Stop (the next day when the
 * Stop is earlier, as past midnight), or with no end while it still cooks. Null without a date and Start.
 */
function loadSpan(date: string, v: Values): [number, number] | null {
  const d = (date ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d) || !isTime(v.start)) return null;
  const day = Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1, Number(d.slice(8, 10))) / 60_000;
  const from = day + minutesOf(v.start!.trim());
  if (!isTime(v.stop)) return [from, Infinity];
  let to = day + minutesOf(v.stop!.trim());
  if (to <= from) to += 24 * 60;
  return [from, to];
}

/**
 * Checks of which a Lot has one reading at a time (user, 10 Dec 2026): while a QFS Officer's waits for approval, nobody adds
 * another, or approving it would leave two results. Approve or reject the waiting one first.
 */
export const ONE_AT_A_TIME: readonly EntryKind[] = ["qc4"];

/** When the Lot's last stopped load came out of its cooker: Cooking finished, and the start of its 24 hours. */
export interface LastLoadStop {
  /** "YYYY-MM-DDTHH:MM", on the next day for a load stopped past midnight. */
  at: string;
  cookerNo: string;
}

/**
 * Cooking finished is read from the cooker log, never typed (user, 10 Dec 2026): file 17's last End Time of the Lot is
 * when its last load went into its cooling silo, and no Excel records a finish time of its own. Loads still cooking (no
 * Stop) and rejected lines don't count. Null while no load has a Stop.
 */
export function lastLoadStop(loads: readonly { date: string; status?: string; values: Values }[]): LastLoadStop | null {
  let best: { end: number; cookerNo: string } | null = null;
  for (const l of loads) {
    if (l.status === "rejected" || !isTime(l.values.stop)) continue;
    const span = loadSpan(l.date, l.values);
    const d = (l.date ?? "").trim();
    // A load with a Stop but no Start (a sheet slip) still ends on its own date.
    const end = span ? span[1] : /^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(`${d}T${l.values.stop!.trim()}:00Z`) / 60_000 : NaN;
    if (Number.isFinite(end) && (!best || end > best.end)) best = { end, cookerNo: (l.values.cookerNo ?? "").trim() };
  }
  return best && { at: new Date(best.end * 60_000).toISOString().slice(0, 16), cookerNo: best.cookerNo };
}

/**
 * The other loads in the same cooker at the same time as this one: still cooking when it went in, or with Start–Stop
 * overlapping it. Only a warning (user, 9 Dec 2026, "if cooker is busy user can't"): the client's own file 17 has one
 * cooker holding two or more loads at once in 116 of its 118 Lots (3,343 of 19,098 back-to-back loads, most starting
 * 0–5 min apart), so either a cooker takes two loads or the sheet's numbers slip; which, is the client's to say.
 */
export function cookerClashes(date: string, v: Values, others: readonly CookerLoadAt[]): CookerLoadAt[] {
  // The same cooker AND the same size in the same time (user, 10 Dec 2026): that is a load typed twice.
  return inSameCooker(date, v, others).filter((o) => (o.values.size ?? "").trim() === (v.size ?? "").trim());
}

/**
 * The loads of another size in the same cooker at the same time (user, 15 Dec 2026): a cooker busy with one size can't
 * cook another one with it. Only a warning, never a refusal: file 17 has it on 237 of its 20,697 lines, nearly all cooker
 * 1 with A++ and A+ a few minutes apart, so either the sheet's times slip or cooker 1 takes both; the client's to say.
 */
export function cookerSizeClashes(date: string, v: Values, others: readonly CookerLoadAt[]): CookerLoadAt[] {
  return inSameCooker(date, v, others).filter((o) => (o.values.size ?? "").trim() !== (v.size ?? "").trim());
}

/**
 * Why a load typed in the form can't be saved in its cooker, or null: another load, of any size, is in that cooker at
 * the same time (user, 16 Dec 2026: "if cooker is busy user can't able to save"). The form refuses it, as it does a Stop
 * ahead of the clock. An uploaded file 17 line is never refused: the client's sheet has cookers holding two loads at
 * once on thousands of lines, so there cookerClashes / cookerSizeClashes stay warnings.
 */
export function cookerBusy(kind: EntryKind, date: string, v: Values, others: readonly CookerLoadAt[]): string | null {
  if (!ENTRY_DEFS[kind].open?.machine?.oneAtATime) return null;
  const inIt = inSameCooker(date, v, others);
  if (!inIt.length) return null;
  return `Cooker ${(v.cookerNo ?? "").trim()} is busy at this time. Choose a free cooker, or stop its load first.`;
}

/** Every other load in this load's cooker while it is in it. A load already cooked before this one went in is not. */
function inSameCooker(date: string, v: Values, others: readonly CookerLoadAt[]): CookerLoadAt[] {
  const cooker = (v.cookerNo ?? "").trim();
  const size = (v.size ?? "").trim();
  const span = loadSpan(date, v);
  if (!cooker || !size || !span) return [];
  return others.filter((o) => {
    if ((o.values.cookerNo ?? "").trim() !== cooker || !(o.values.size ?? "").trim()) return false;
    const s = loadSpan(o.date, o.values);
    return s !== null && s[0] < span[1] && span[0] < s[1];
  });
}

/** One clash as a line of the warning: "• Lot ANG26L02 · A+ (25 mm) · in since 20:01, still cooking". */
const clashText = (o: CookerLoadAt) => {
  const stop = (o.values.stop ?? "").trim();
  const when = stop ? `${o.values.start ?? "?"} to ${stop}` : `from ${o.values.start ?? "?"}, still cooking`;
  return `• Lot ${o.lotCode}, ${when}`;
};

/** A line still open (EntryDef.open): a load in its cooker, a trolley in the Borma, an oven running. A rejected one never is. */
export const isOpenEntry = (e: { kind: string; status?: string; values: Values }): boolean =>
  e.status !== "rejected" && (ENTRY_DEFS[e.kind as EntryKind]?.open?.isOpen(e.values) ?? false);

/** Started and not stopped: a cooker load or an oven run still going. */
const running = (v: Values): boolean => isTime(v.start) && !(v.stop ?? "").trim();

/**
 * The machine the next line goes into: on from the last one, the highest back to 1, past the ones still busy. A number
 * that isn't one is kept as typed. Cookers by default; the Borma ovens pass their own count.
 */
export function nextCooker(last: string | undefined, busyNow: readonly string[] = [], count = COOKERS): string {
  const t = (last ?? "").trim();
  if (t && !/^\d+$/.test(t)) return t;
  const busy = new Set(busyNow.map((c) => c.trim()));
  const from = t ? Number(t) : 0;
  for (let i = 1; i <= count; i++) {
    const n = String(((from + i - 1) % count) + 1);
    if (!busy.has(n)) return n;
  }
  return String((from % count) + 1);
}

/** The sheet's own factor for Kernel lbs: 176.36, to the last decimal on its rows. */
const LBS_PER_BAG = 176.36;

/**
 * QC-5's numbers, as the sheet's formulas on all 9,173 rows. Knife-marked kernels are already among the wholes, so they
 * count in Total Kernels but not towards what the sample must add up to (the sheet's Error column).
 */
export function machineSampleFigures(v: Values) {
  const sample = n0(v.sampleG);
  const totalKernels = sum(v, ["wholesG", "piecesG", "edgeCutG", "buttsG", "knifeMarkG"]);
  const ofKernels = (g: number) => (totalKernels > 0 ? (g / totalKernels) * 100 : 0);
  return {
    totalKernels,
    wholesPct: ofKernels(n0(v.wholesG)),
    piecesPct: ofKernels(n0(v.piecesG) + n0(v.buttsG)),
    knifeMarkPct: ofKernels(n0(v.knifeMarkG)),
    edgeCutPct: ofKernels(n0(v.edgeCutG)),
    uncutPct: sample > 0 ? (n0(v.uncutG) / sample) * 100 : 0,
    unscoopPct: sample > 0 ? ((n0(v.unscoopWholesG) + n0(v.unscoopPiecesG)) / sample) * 100 : 0,
    errorG: sample - sum(v, ["wholesG", "piecesG", "edgeCutG", "buttsG", "uncutG", "unscoopWholesG", "unscoopPiecesG", "shellG"]),
  };
}

/**
 * QC-6's kernel left in the shell, as the sheet's Kernel % on all 1,449 sampled rows: an unscooped nut still holds 0.4 of
 * its weight in kernel and an uncut one 0.28; the Rejection column is weighed but never counted. Real check (row of
 * 1000 g, 5 g whole, 8 g brokens, 5 g unscoop, 12 g uncut): 1.836 %.
 */
export function shellSampleFigures(v: Values) {
  const sample = n0(v.sampleG);
  const kernelPct = sample > 0 ? ((n0(v.wholeG) + n0(v.brokensG) + 0.4 * n0(v.unscoopG) + 0.28 * n0(v.uncutG)) / sample) * 100 : 0;
  return { kernelPct, kernelLbs: (kernelPct / 100) * LBS_PER_BAG, errorG: sample - sum(v, ["wholeG", "brokensG", "rejectionG", "unscoopG", "uncutG", "shellG"]) };
}

/** QC-7's sample, the same on both sides of the sorter: the sheet's columns, with the doc's stream and size group. */
// The client's file 12 "Shelled Kernels" sheet, before and after the sorter alike (10 Dec 2026, user: "same as the Excel"):
// every column below is filled on 99.7–100 % of its 6,211 samples, so each is asked for; 0 is an answer (uncut and
// unscoop are 0 on most). Shift takes the floor's shifts (the sheet writes A, B and G). Nut count is 0 on Pieces samples.
const SORTER_FIELDS: EntryField[] = [
  { key: "stream", label: "Stream", type: "select", options: [...SORTER_STREAMS], required: true, keep: true },
  { key: "sizes", label: "Sizes", type: "select", options: SORTER_SIZE_GROUPS, required: true, keep: true },
  { key: "shift", label: "Shift", type: "select", options: SHIFTS, required: true, keep: true },
  { key: "sampleG", label: "Sample (g)", type: "number", required: true, keep: true },
  { key: "nutCount", label: "Nut count", type: "number", required: true },
  { key: "moisture", label: "Moisture (%)", type: "number", required: true },
  { key: "wholesG", label: "Wholes (g)", type: "number", required: true },
  { key: "brokensG", label: "Brokens (g)", type: "number", required: true },
  { key: "buttsG", label: "Butts (g)", type: "number", required: true },
  { key: "knifeMarkG", label: "Backcut / knife mark (g)", type: "number", required: true },
  { key: "rejectionG", label: "Rejection (g)", type: "number", required: true },
  { key: "oilDirtG", label: "Adhering matter / oil (g)", type: "number", required: true },
  { key: "edgeCutG", label: "Edge cut (g)", type: "number", required: true },
  { key: "uncutG", label: "Uncut (g)", type: "number", required: true },
  { key: "unscoopG", label: "Unscoop (g)", type: "number", required: true },
  { key: "shellG", label: "Shell (g)", type: "number", required: true },
];

const sorterFigureList = (v: Values): EntryFigure[] => {
  const f = sorterFigures(v);
  return [
    { label: "Wholes %", value: pct(f.wholesPct) },
    { label: "Brokens %", value: pct(f.brokensPct) },
    { label: "Rejection %", value: pct(f.rejectionPct) },
    { label: "Knife mark %", value: pct(f.knifeMarkPct) },
    { label: "Shell %", value: pct(f.shellPct) },
  ];
};

/** "Parts must add up to the sample": a note, as the sheet has a real row off by grams. */
const sorterNotes = (v: Values): string[] => {
  const f = sorterFigures(v);
  return n0(v.sampleG) > 0 && Math.abs(f.errorG) > 0.0001 ? [`The parts add up to ${fmt(n0(v.sampleG) - f.errorG)} g, not the ${fmt(n0(v.sampleG))} g sample.`] : [];
};

export const ENTRY_DEFS: Record<EntryKind, EntryDef> = {
  cooker_log: {
    kind: "cooker_log", sheet: "17. Cooking Cycles Monitoring", title: "Cooker log", who: "floor",
    help: "One line for each run of a cooker: which size, how many kg, and the cooling silo and gate it went to. A Lot's cooling silos are read from these lines. A re-cook is a new line, so both runs stay on record.",
    // The client's "17. Cooking Cycles Monitoring report" (its Online sheet). Cooker no, size, the target silo and its
    // gate (1–3) are asked for (Nov 2026: to follow each run through its 24 h of cooling). The production bin too (Dec
    // 2026: all 8,113 lines of the sheet name one; the screen fills it in from the Lot). Quantity
    // is required (Dec 2026): the Lot's kg per size are these loads added up, as the floor does (all 8,113 lines of the
    // sheet have one).
    fields: [
      { key: "cookerNo", label: "Cooker no", type: "text", required: true, hint: "Filled in with the next free cooker for the size. Change it if needed." },
      { key: "size", label: "Size", type: "size", required: true, keep: true },
      { key: "start", label: "Start", type: "time", required: true, hint: "Filled in with the time now." },
      { key: "stop", label: "Stop", type: "time", hint: "Leave it blank while the load cooks: press Stop on it when it comes out." },
      { key: "tempC", label: "Temperature (°C)", type: "number", required: true, detail: true },
      { key: "pressureBar", label: "Pressure (bar)", type: "number", required: true, detail: true, hint: `Every load in the cooker log is set at ${COOKER_PRESSURE_BAR} bar.` },
      { key: "binNo", label: "Production bin", type: "text", required: true, hint: "Filled in from the Lot's production bin. Change it only if this load came from another." },
      { key: "siloName", label: "Cooling silo", type: "select", options: COOLING_SILOS, required: true, keep: true, detail: true, hint: "Filled in from the size. Change it if this load went into another silo." },
      // Asked when the load is stopped, not when it goes in (user, 15 Dec 2026): file 17 writes Gate No after End Time and
      // the Silo, the gate the load came out through into its silo. Required once the line has a Stop (entryFieldProblems).
      { key: "gateNo", label: "Gate", type: "select", options: COOLING_GATES, detail: true, hint: "Fill it in when you press Stop: the gate the load went into the silo by." },
      { key: "kg", label: "Quantity (kg)", type: "number", required: true, hint: `Filled in with ${COOKER_KG_USUAL} kg. Type the scale's figure: loads are usually 800–805 kg.` },
    ],
    figures: (v) => {
      const m = cookMinutes(v);
      return [{ label: "Total cooking time", value: m === null ? (isTime(v.start) && !(v.stop ?? "").trim() ? "Still cooking" : "-") : minutesText(m), alert: cookOutOfRange(m) }];
    },
    // User, 8 Dec 2026: the form fills in what is nearly always the same, and every value can still be changed.
    // Each cooker cooks set sizes (COOKER_SIZES): the next load goes into the next free cooker of the last size; a cooker
    // picked on the board starts with its own size, the last one kept when that cooker cooks it.
    starts: ({ now, last, busy, machine }) => {
      const picked = (machine ?? "").trim();
      const own = COOKER_SIZES[picked];
      const size = own && !own.includes(last?.size as SiloSize) ? own[0] : last?.size;
      const sameSize = size === last?.size;
      const out: Record<string, string> = {
        cookerNo: picked || nextCookerFor(size, last?.cookerNo, busy),
        start: clockTime(now),
        pressureBar: String(COOKER_PRESSURE_BAR),
        kg: String(COOKER_KG_USUAL),
        tempC: (sameSize && last?.tempC) || String(usualCookerTempC(size)),
      };
      if (size) out.size = size;
      const silo = (sameSize && last?.siloName) || usualCoolingSilo(size);
      if (silo) out.siloName = silo;
      return out;
    },
    // Choosing a size fills in its cooling silo (8 Dec 2026, user: "if user selects size A++ then cooling silo should be
    // auto filled"), unless the person picked another silo for this load; and a free cooker of that size, when the one in
    // the box doesn't cook it. Choosing a cooker fills in its size while none is chosen.
    follows: (key, value, prev, { busy }): Record<string, string> => {
      const out: Record<string, string> = {};
      if (key === "size") {
        if (usualCoolingSilo(value) && (!prev.siloName || prev.siloName === usualCoolingSilo(prev.size))) out.siloName = usualCoolingSilo(value);
        // A cooker still cooking (another size, 15 Dec 2026) gives way to a free one of the size, when there is one.
        const mine = cookersFor(value);
        const cooker = (prev.cookerNo ?? "").trim();
        const giveWay = busy?.includes(cooker) && mine.some((n) => !busy.includes(n));
        if (mine.length && (!mine.includes(cooker) || giveWay)) out.cookerNo = nextCookerFor(value, prev.cookerNo, busy);
      }
      if (key === "cookerNo" && !(prev.size ?? "").trim()) {
        const size = COOKER_SIZES[value.trim()]?.[0];
        if (size) {
          out.size = size;
          if (!prev.siloName && usualCoolingSilo(size)) out.siloName = usualCoolingSilo(size);
        }
      }
      return out;
    },
    fieldNotes: (v): Record<string, string> => {
      const out: Record<string, string> = {};
      const silo = coolingSiloNote(v.size, v.siloName);
      if (silo) out.siloName = silo;
      // A cooker given a size it doesn't usually cook is not warned about (user, 16 Dec 2026: "we don't want it").
      return out;
    },
    open: {
      isOpen: running, keys: ["stop", "gateNo"], required: ["stop", "gateNo"], title: "In the cookers now", action: "Stop",
      starts: (_v, now) => ({ stop: clockTime(now) }),
      machine: { key: "cookerNo", count: COOKERS, word: "cooker", label: cookerSizesText, oneAtATime: true },
    },
    notes: (v, ctx) => {
      const out: string[] = [];
      const m = cookMinutes(v);
      if (cookOutOfRange(m)) {
        const past = isTime(v.start) && isTime(v.stop) && v.stop!.trim() < v.start!.trim() ? ", past midnight" : "";
        out.push(`Cooked for ${minutesText(m!)}${past}? A load usually cooks ${COOK_MINUTES_USUAL[0]}–${COOK_MINUTES_USUAL[1]} min.\nCheck the Start and Stop times, and AM/PM.`);
      }
      const cooker = (v.cookerNo ?? "").trim();
      if (cooker && !/^\d+$/.test(cooker)) out.push(`Cooker no "${cooker}" is not a number.`);
      else if (cooker && (Number(cooker) < 1 || Number(cooker) > COOKERS)) out.push(`Cooker no ${cooker}: the factory has ${COOKERS} cookers, 1 to ${COOKERS}.`);
      const clashes = ctx.loads ? cookerClashes(ctx.date ?? "", v, ctx.loads) : [];
      // One line per load already in the cooker (user, 10 Dec 2026: the run-on sentence was too hard to read).
      // A title, the loads, then what to do: the form shows it as a box with a list (user, 10 Dec 2026).
      if (clashes.length) {
        const one = clashes.length === 1;
        out.push([
          `Entered twice? Cooker ${cooker} already has ${one ? "a load" : `${clashes.length} loads`} of size ${siloLabel(v.size as SiloSize)} at this time:`,
          ...clashes.map(clashText),
          `If this is ${one ? "the same load" : "one of them"}, don't save it. If it is another load, check the cooker no and the times.`,
        ].join("\n"));
      }
      const otherSize = ctx.loads ? cookerSizeClashes(ctx.date ?? "", v, ctx.loads) : [];
      if (otherSize.length) {
        const sizes = [...new Set(otherSize.map((o) => siloLabel((o.values.size ?? "").trim() as SiloSize)))].join(" and ");
        out.push([
          `Cooker ${cooker} is busy with size ${sizes} at this time:`,
          ...otherSize.map(clashText),
          `A cooker cooks one size at a time. Choose a free cooker, or stop that load first.`,
        ].join("\n"));
      }
      if (!ctx.loads && cooker && ctx.busy?.includes(cooker)) out.push(`Cooker ${cooker} still has a load cooking in it: stop that load first, or check the number.`);
      const temp = num(v.tempC);
      if (temp !== null && !Number.isNaN(temp) && (temp < COOKER_TEMP_USUAL[0] || temp > COOKER_TEMP_USUAL[1])) {
        out.push(`Temperature ${fmt(temp)} °C: the cooker is usually set at ${COOKER_TEMP_USUAL[0]}–${COOKER_TEMP_USUAL[1]} °C.`);
      }
      const bar = num(v.pressureBar);
      if (bar !== null && !Number.isNaN(bar) && bar !== COOKER_PRESSURE_BAR) out.push(`Pressure ${fmt(bar)} bar: the cooker is always set at ${COOKER_PRESSURE_BAR} bar.`);
      const kg = num(v.kg);
      if (kg === 0) out.push("Quantity is 0 kg: a cooker load has kg in it.");
      if (kg !== null && kg > COOKER_KG_MAX_SEEN) out.push(`Quantity ${fmt(kg)} kg is more than any load in the cooker log (up to ${fmt(COOKER_KG_MAX_SEEN)} kg; usually about ${COOKER_KG_USUAL}).`);
      return out;
    },
  },
  qc4: {
    kind: "qc4", sheet: "New · Cooling Checks (QC-4)", title: "Moisture and temperature check", check: "QC-4", who: "qfs",
    decision: { ok: "OK", okHint: "The Lot can go to shelling.", no: "Wait", noHint: "The Lot stays in the cooling silos and is checked again.", noValue: "wait" },
    help: "After 24 hours in the cooling silos. Shelling can't start until this says OK.",
    fields: [
      { key: "time", label: "Time of the check", type: "time", required: true, hint: "Filled in with the time now." },
      { key: "moisture", label: "Moisture (%)", type: "number", required: true },
      { key: "tempC", label: "Temperature (°C)", type: "number", required: true },
    ],
    // The check is recorded as it is done (8 Dec 2026, user: "autofill current device time"); still editable.
    starts: ({ now }) => ({ time: clockTime(now) }),
    notes: (v, ctx) => {
      if (!ctx.coolingAt || !ctx.date || !isTime(v.time)) return [];
      const h = hoursBetween(ctx.coolingAt, `${ctx.date}T${v.time!.trim()}`);
      return h < COOLING_HOURS ? [`Only ${Math.max(0, h).toFixed(1)} hours in the cooling silos; ${COOLING_HOURS} hours are expected.`] : [];
    },
  },
  line_run: {
    kind: "line_run", sheet: "23. Line wise Processing Data", title: "Line run", who: "floor",
    help: "One line for each cutting line that ran this Lot.",
    // The client's "23. Shelling Line wise Processing Data": the uncut re-run's own times and the breakdown are its columns.
    fields: [
      { key: "line", label: "Line", type: "line", required: true },
      { key: "size", label: "Size", type: "size", required: true },
      { key: "inputKg", label: "Input (kg)", type: "number", required: true },
      // Filled on 949 of the sheet's 1,309 lines, so asked but not required.
      { key: "moisture", label: "Input moisture (%)", type: "number" },
      { key: "start", label: "Start", type: "time", required: true },
      { key: "end", label: "End", type: "time", required: true },
      // The second pass of what didn't crack: filled on 1,302–1,307 of 1,309 lines (10 Dec 2026, user: required).
      { key: "uncutKg", label: "Uncut (kg)", type: "number", required: true },
      { key: "uncutStart", label: "Uncut start", type: "time", required: true },
      { key: "uncutEnd", label: "Uncut end", type: "time", required: true },
      // Only when the line broke down: 63 of 1,309 lines.
      { key: "breakdown", label: "Breakdown time", type: "duration", hint: "How long the line was stopped, in hours and minutes." },
    ],
    fieldNotes: (v): Record<string, string> => {
      const out: Record<string, string> = {};
      const size = lineSizeNote(v.line, v.size);
      if (size) out.size = size;
      const m = Number(v.moisture);
      const r = LINE_MOISTURE_USUAL_PCT;
      if ((v.moisture ?? "").trim() && Number.isFinite(m) && (m < r.min || m > r.max)) out.moisture = `${m} % is outside the usual ${r.min}–${r.max} %. Please check.`;
      return { ...out, ...lineTimeNotes(v) };
    },
    follows: (key, value, prev, ctx) => ({ ...lineFillsSize("size")(key, value, prev, ctx), ...endFillsUncutStart(key, value, prev) }),
    // A line is recorded as it starts (10 Dec 2026, user: "make start timer current device time"); still editable.
    starts: ({ now }) => ({ start: clockTime(now) }),
    figures: (v) => {
      const f = lineRunFigures(v);
      return [
        { label: "Duration", value: hrs(f.durationH) },
        { label: "Uncut %", value: f.uncutPct === null ? "-" : pct(f.uncutPct) },
        ...(f.uncutDurationH !== null ? [{ label: "Uncut duration", value: hrs(f.uncutDurationH) }] : []),
        { label: "Cutting hrs", value: hrs(f.cuttingH) },
        // Below 0: the line ran longer than the day it is counted against; worth a look.
        { label: "Gap time", value: hrs(f.gapH), alert: f.gapH !== null && f.gapH < 0 },
      ];
    },
  },
  qc5_frequency: {
    kind: "qc5_frequency", sheet: "25. Shelling Frequency Machine Report", title: "Machine frequency", check: "QC-5", who: "qfs",
    help: "How fast each machine runs. Count the grams it cuts in one minute.",
    // The client's file 25 "Online" sheet (598 rows, 10 Dec 2026, user): Material is filled on every row, and each line has
    // machines 1 to 4 (149–150 rows each), measured one after the other.
    fields: [
      { key: "line", label: "Line", type: "line", required: true, keep: true },
      // The sheet's "Material": the size the line is cutting. Any of the 9: every Lot in the sheet has all of them.
      { key: "material", label: "Material (size)", type: "size", required: true, keep: true },
      { key: "machine", label: "Machine no", type: "select", options: QC5_MACHINES, required: true },
      { key: "gramsPerMin", label: "Grams per minute", type: "number", required: true },
    ],
    starts: nextQc5Machine,
    follows: lineFillsSize("material"),
    fieldNotes: (v): Record<string, string> => {
      const note = lineSizeNote(v.line, v.material);
      return note ? { material: note } : {};
    },
    figures: (v) => [{ label: "Kg per hour", value: fmt(n0(v.gramsPerMin) * 0.06) }],
  },
  qc5_capacity: {
    // Named after the client's own report (10 Dec 2026, user: "capacity" misled): it weighs how well a machine cuts, not
    // how much. How much is the machine frequency's kg per hour. The key stays qc5_capacity, as stored.
    kind: "qc5_capacity", sheet: "13. Shelling Machine Quality Reports", title: "Machine cut quality", check: "QC-5", who: "qfs",
    help: "A 1,000 g sample from one machine, weighed into its parts. The percentages tell you if the machine needs adjusting.",
    starts: nextQc5Machine,
    fields: [
      { key: "shift", label: "Shift", type: "select", options: SHIFTS, required: true, keep: true },
      { key: "line", label: "Line", type: "line", required: true, keep: true },
      // Machines 1 to 4, as in file 25: file 13's 16,369 rows have each about 4,090 times.
      { key: "machine", label: "Machine no", type: "select", options: QC5_MACHINES, required: true },
      { key: "sampleG", label: "Sample (g)", type: "number", required: true, keep: true },
      // The parts are filled on 16,361–16,366 of file 13's 16,369 rows (0 when there are none), so each is asked for
      // (10 Dec 2026, user). Edge cut alone is left blank on a fifth of them (12,847 filled): it stays optional.
      { key: "wholesG", label: "Wholes (g)", type: "number", required: true },
      { key: "piecesG", label: "Pieces (g)", type: "number", required: true },
      { key: "edgeCutG", label: "Edge cut (g)", type: "number" },
      { key: "buttsG", label: "Butts (g)", type: "number", required: true },
      { key: "knifeMarkG", label: "Knife mark (g)", type: "number", required: true, hint: "Already among the wholes." },
      { key: "uncutG", label: "Uncut (g)", type: "number", required: true },
      { key: "unscoopWholesG", label: "Unscoop wholes (g)", type: "number", required: true },
      { key: "unscoopPiecesG", label: "Unscoop pieces (g)", type: "number", required: true },
      { key: "shellG", label: "Shell (g)", type: "number", required: true },
    ],
    figures: (v) => {
      const f = machineSampleFigures(v);
      return [
        { label: "Wholes %", value: pct(f.wholesPct), alert: f.totalKernels > 0 && f.wholesPct < WHOLES_TARGET_PCT },
        { label: "Uncut %", value: pct(f.uncutPct) },
        { label: "Unscoop %", value: pct(f.unscoopPct) },
        { label: "Knife mark %", value: pct(f.knifeMarkPct) },
      ];
    },
    notes: (v) => {
      const f = machineSampleFigures(v);
      const out: string[] = [];
      if (f.totalKernels > 0 && f.wholesPct < WHOLES_TARGET_PCT) out.push(`Wholes ${pct(f.wholesPct)} is below the ${WHOLES_TARGET_PCT} % target: check the machine.`);
      if (Math.abs(f.errorG) > 0.0001) out.push(`The parts add up to ${fmt(n0(v.sampleG) - f.errorG)} g, not the ${fmt(n0(v.sampleG))} g sample.`);
      return out;
    },
  },
  qc6: {
    kind: "qc6", sheet: "11. Shell Waste Sample Report", title: "Kernel left in the shell", check: "QC-6", who: "qfs",
    help: "A sample of the shell before it goes to the silo. Too much kernel means a line must be checked; the shell still moves on.",
    fields: [
      { key: "point", label: "Sampling point", type: "select", options: SHELL_SAMPLE_POINTS, required: true, keep: true },
      { key: "sampleG", label: "Sample (g)", type: "number", required: true, keep: true },
      // Each part is filled on 98.8–100 % of file 11's 2,659 samples, mostly 0 (10 Dec 2026, user: required; 0 is an answer).
      { key: "wholeG", label: "Whole (g)", type: "number", required: true },
      { key: "brokensG", label: "Brokens (g)", type: "number", required: true },
      { key: "rejectionG", label: "Rejection (g)", type: "number", required: true },
      { key: "unscoopG", label: "Unscoop (g)", type: "number", required: true },
      { key: "uncutG", label: "Uncut (g)", type: "number", required: true },
      { key: "shellG", label: "Shell (g)", type: "number", required: true },
    ],
    figures: (v) => {
      const f = shellSampleFigures(v);
      return [
        { label: "Kernel left in shell", value: pct(f.kernelPct, 2), alert: f.kernelPct > KERNEL_IN_SHELL_ALERT_PCT },
        { label: "Kernel lbs per bag", value: f.kernelLbs.toFixed(2) },
      ];
    },
    notes: (v) => {
      const f = shellSampleFigures(v);
      const out: string[] = [];
      if (f.kernelPct > KERNEL_IN_SHELL_ALERT_PCT) out.push(`${pct(f.kernelPct, 2)} kernel left in the shell, above ${KERNEL_IN_SHELL_ALERT_PCT} %: check the line.`);
      if (Math.abs(f.errorG) > 0.0001) out.push(`The parts add up to ${fmt(n0(v.sampleG) - f.errorG)} g, not the ${fmt(n0(v.sampleG))} g sample.`);
      return out;
    },
  },
  qc7_before: {
    kind: "qc7_before", sheet: "12. Shelled Kernels Quality", title: "Sample before the sorter", check: "QC-7", who: "qfs",
    help: "A 1,000 g sample of the shelled kernels going into the colour sorter, weighed into its parts.",
    fields: SORTER_FIELDS, figures: sorterFigureList, notes: sorterNotes,
  },
  qc7_after: {
    kind: "qc7_after", sheet: "12. Shelled Kernels Quality", title: "Sample after the sorter", check: "QC-7", who: "qfs",
    decision: { ok: "OK", okHint: "The stream goes on to the Borma ovens.", no: "No · sort again", noHint: "The stream goes through the sorter again before Borma.", noValue: "no" },
    help: "A 1,000 g sample of one stream coming out of the sorter. One check for each stream: wholes, pieces, and rejection + oil.",
    fields: SORTER_FIELDS, figures: sorterFigureList, notes: sorterNotes,
  },
  // Phase 6 · Borma. File 18's trolley line, saved when the trolley goes in and weighed after (8 Dec 2026). Its Week,
  // Month, SL.NO and BIN No are not asked for: the date and the Lot give them; its nets and loss are worked out.
  borma_trolley: {
    kind: "borma_trolley", sheet: "18. Borma Loss Tally Sheet", title: "Borma trolley", who: "floor",
    help: "Weigh the trolley empty and full before the Borma. When it comes out, press Weigh after.",
    fields: [
      { key: "bormaNo", label: "Borma no", type: "text", required: true, keep: true, machines: BORMA_MACHINES },
      { key: "trolleyNo", label: "Trolley no", type: "number", required: true, usual: U.bormaTrolleyNo },
      { key: "material", label: "Material", type: "select", options: [...BORMA_MATERIALS], required: true, keep: true },
      // In the order the trolley is weighed, under a heading each (17 Dec 2026, user: "present neatly"): before the Borma
      // empty then full, after it full then where it goes. The labels keep file 18's words, as tables and uploads use them.
      // No hints (user, 17 Dec 2026: "so much text below inputs"): the headings and labels say it, and the trolley weight
      // after is filled in from before (the same on 18,483 of file 18's 18,663 lines).
      { key: "trolleyKg", label: "Before trolley weight (kg)", type: "number", required: true, section: "Before the Borma", usual: U.bormaTrolleyKg },
      { key: "grossKg", label: "Before gross weight (kg)", type: "number", required: true, section: "Before the Borma", usual: U.bormaGrossKg },
      { key: "afterTrolleyKg", label: "After trolley weight (kg)", type: "number", section: "After the Borma", detail: true, usual: U.bormaTrolleyKg },
      { key: "afterGrossKg", label: "After gross weight (kg)", type: "number", section: "After the Borma", usual: U.bormaAfterGrossKg },
      { key: "to", label: "To", type: "select", section: "After the Borma", options: [...BORMA_DESTINATIONS] },
    ],
    follows: (key, value, prev): Record<string, string> => (key === "trolleyKg" && (!(prev.afterTrolleyKg ?? "").trim() || prev.afterTrolleyKg === prev.trolleyKg) ? { afterTrolleyKg: value } : {}),
    figures: (v) => {
      const f = trolleyFigures(v);
      const kg = (n: number | null) => (n === null ? "-" : `${fmt(n)} kg`);
      return [
        { label: "Net weight before Borma", value: kg(f.netBeforeKg) },
        { label: "Net weight after Borma", value: f.netAfterKg === null && trolleyInOven(v) ? "In the Borma" : kg(f.netAfterKg) },
        { label: "Loss", value: kg(f.lossKg) },
        { label: "Loss %", value: f.lossPct === null ? "-" : pct(f.lossPct), alert: f.lossPct !== null && (f.lossPct < 0 || f.lossPct > BORMA_LOSS_USUAL[1]) },
      ];
    },
    fieldNotes: bormaNoNote,
    notes: (v, ctx) => {
      const busy = trolleyBusyNote(v.trolleyNo, ctx.loads ?? []);
      return [...trolleyNotes(v), ...(busy ? [busy] : [])];
    },
    open: {
      isOpen: trolleyInOven, keys: ["afterTrolleyKg", "afterGrossKg", "to"], required: ["afterGrossKg", "to"], title: "Trolleys in the Borma", action: "Weigh after",
      // File 18: wholes go to packing (6,118 of 6,622), pieces, reject and oil mostly to peeling.
      starts: (v) => ({ afterTrolleyKg: v.trolleyKg ?? "", to: v.material === "Wholes" ? "Packing" : "Peeling" }),
    },
  },
  // File 20's oven run: started when the oven is loaded, stopped when it is done. Its Source BIN and Bin No come from
  // the Lot; Running Hours is worked out.
  borma_run: {
    kind: "borma_run", sheet: "20. Borma Machine Monitoring", title: "Borma oven run", who: "floor",
    help: "One line for each Borma oven run: its pressure and its four heat cycles. Start it when the oven is loaded and press Stop when it is done.",
    fields: [
      { key: "bormaNo", label: "Borma no", type: "text", required: true, machines: BORMA_MACHINES, hint: "The next free one. Change it if needed." },
      { key: "start", label: "Borma start time", type: "time", required: true, hint: "Filled in with the time now." },
      { key: "stop", label: "Borma stop time", type: "time", hint: "Leave it blank while the oven runs: press Stop on it when it is done." },
      { key: "pressureBar", label: "Set pressure (bar)", type: "number", required: true, keep: true, usual: U.bormaPressureBar },
      ...[1, 2, 3, 4].flatMap((i): EntryField[] => [
        { key: `cycle${i}Temp`, label: `Cycle ${i} temperature (°C)`, type: "number", keep: true, detail: true, usual: U.bormaCycleTemp },
        { key: `cycle${i}Hours`, label: `Cycle ${i} time (h)`, type: "number", keep: true, detail: true, usual: U.bormaCycleHours },
      ]),
    ],
    figures: (v) => {
      const h = ovenHours(v);
      return [
        { label: "Running hours", value: h === null ? (running(v) ? "Running" : "-") : `${fmt(h)} h` },
        { label: "Cycles add up to", value: `${fmt(cycleHours(v))} h` },
      ];
    },
    starts: ({ now, last, busy }) => ({
      bormaNo: nextCooker(last?.bormaNo, busy, BORMA_OVENS),
      start: clockTime(now),
      pressureBar: last?.pressureBar || String(BORMA_PRESSURE_BAR),
      ...Object.fromEntries(BORMA_CYCLES.flatMap((c, i) => [[`cycle${i + 1}Temp`, last?.[`cycle${i + 1}Temp`] || String(c.temp)], [`cycle${i + 1}Hours`, last?.[`cycle${i + 1}Hours`] || String(c.hours)]])),
    }),
    fieldNotes: bormaNoNote,
    notes: (v, ctx) => {
      const out = ovenNotes(v);
      const n = (v.bormaNo ?? "").trim();
      if (n && ctx.busy?.includes(n)) out.push(`Borma ${n} is still running: stop that run first, or check the number.`);
      return out;
    },
    open: {
      isOpen: running, keys: ["stop"], required: ["stop"], title: "Borma ovens running", action: "Stop",
      starts: (_v, now) => ({ stop: clockTime(now) }),
      machine: { key: "bormaNo", ...BORMA_MACHINES },
    },
  },
  // QC-8 on the client's Flow Chart, recorded in "14. Final Borma Output Analysis Report" (Sampling Point "After Borma" on all
  // 818 rows, so it isn't asked). The same 1,000 g is analysed before and after peeling it. Shift is filled since August 2026.
  // The chart's "No" sends the trolleys back into the Borma.
  qc8: {
    kind: "qc8", sheet: "14. Final Output Analysis", title: "Quality after Borma", check: "QC-8", who: "qfs",
    decision: { ok: "OK", okHint: "The Lot's trolleys go on to packing or peeling.", no: "No · back to Borma", noHint: "The trolleys go into the Borma again and are sampled again.", noValue: "no" },
    help: "A 1,000 g sample of the kernels after the Borma: weighed into its parts as it is, then again once peeled.",
    fields: [
      { key: "shift", label: "Shift", type: "select", options: SHIFTS, keep: true },
      { key: "sampleG", label: "Sample (g)", type: "number", required: true, keep: true },
      { key: "nutCount", label: "Nut count", type: "number", usual: U.qc8NutCount },
      { key: "moisture", label: "Moisture (%)", type: "number", required: true, usual: U.qc8Moisture },
      ...QC8_BEFORE_PARTS.map(([key, label]): EntryField => ({ key, label, type: "number", section: "Before peeling", detail: true, usual: QC8_USUAL[key] })),
      ...QC8_PARTS.map(([key, label]): EntryField => ({ key, label, type: "number", required: key === "goodKernelsG", section: "After peeling", detail: true, usual: QC8_USUAL[key] })),
    ],
    figures: (v) => {
      const f = qc8Figures(v);
      return [
        { label: "Good kernels %", value: pct(f.goodKernelsPct) },
        { label: "Pieces %", value: pct(f.piecesPct) },
        { label: "Scorched %", value: pct(f.scorchedPct) },
        { label: "Spotted %", value: pct(f.spottedPct) },
        { label: "Shrivelled / blemished %", value: pct(f.shrivelledPct) },
        { label: "Dessert %", value: pct(f.dessertPct) },
        { label: "Dirt / oil %", value: pct(f.dirtOilPct) },
        { label: "Rejection %", value: pct(f.rejectionPct) },
        { label: "Husk %", value: pct(f.huskPct) },
      ];
    },
    // All 818 samples of file 14 weigh 1,000 g.
    fieldNotes: (v): Record<string, string> => (num(v.sampleG) !== null && num(v.sampleG) !== 1000 ? { sampleG: "The sample is usually 1,000 g. Please check." } : {}),
    notes: qc8Notes,
  },
};

/** Recorded on a Lot only once it is shelled: the sorter and the Borma work on what shelling gave. */
export const AFTER_SHELLING: EntryKind[] = ["qc7_before", "qc7_after", "borma_trolley", "borma_run", "qc8"];

/** Recorded on a Lot only once QC-4 has passed it. */
export const AFTER_COOLING: EntryKind[] = ["line_run", "qc5_frequency", "qc5_capacity", "qc6"];

export const isEntryKind = (v: unknown): v is EntryKind => typeof v === "string" && (ENTRY_KINDS as readonly string[]).includes(v);

export const sizeWord = (size: string | undefined): string => SILO_SIZES.find((s) => s.key === size)?.sheet ?? (size ?? "");

/** A field's value as a person reads it. */
export function entryFieldText(field: EntryField, value: string | undefined): string {
  if (!value) return "-";
  const mins = field.type === "duration" ? durationMinutes(value) : null;
  if (mins !== null) return minutesText(mins);
  return field.type === "size" && SILO_SIZES.some((s) => s.key === value) ? siloLabel(value as SiloSize) : value;
}

/** A value from a form or a file → as stored: a size word read to its silo; everything else trimmed. */
export function normalizeEntryValues(kind: EntryKind, raw: Values): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of ENTRY_DEFS[kind].fields) {
    const t = (raw[f.key] ?? "").trim();
    if (!t) continue;
    out[f.key] = f.type === "size" ? (SILO_SIZES.some((s) => s.key === t) ? t : siloFromWord(t) ?? t) : t;
  }
  return out;
}

export interface EntryValues {
  date?: string;
  values?: Values;
  decision?: string;
}

/** What the form says is wrong, by field: its own key, or "date" / "decision". In the form's order. */
export type EntryProblems = Partial<Record<string, string>>;

/**
 * The form's checks, field by field, so each shows under its own box as it is typed (7 Dec 2026, user: "there is no
 * validation in this modal"). `sizes` limits a size field to the sizes this Lot actually cooked. Values are stored as typed;
 * a number is only checked to be one. A required value left blank is a problem too: the form keeps Save shut for it.
 */
export function entryFieldProblems(kind: EntryKind, v: EntryValues, sizes?: SiloSize[]): EntryProblems {
  const def = ENTRY_DEFS[kind];
  const out: EntryProblems = {};
  if (!(v.date ?? "").trim()) out.date = "A date is required.";
  const values = normalizeEntryValues(kind, v.values ?? {});
  for (const f of def.fields) {
    const t = values[f.key];
    const problem = ((): string | null => {
      if (!t) return f.required ? `Enter ${f.label.toLowerCase().replace(/ \(.*\)$/, "")}.` : null;
      if (f.type === "number") {
        const n = Number(t);
        if (!Number.isFinite(n) || n < 0) return `${f.label} must be a number, 0 or more.`;
      }
      if (f.type === "time" && !isTime(t)) return `${f.label} must be a time, as HH:MM.`;
      if (f.type === "duration" && !isDuration(t)) return `${f.label} must be hours and minutes, as HH:MM.`;
      if (f.type === "line" && !SHELLING_LINES.includes(t)) return `${t} is not one of the 14 lines.`;
      if (f.type === "select" && !f.options!.includes(t)) return `${f.label} must be one of ${f.options!.join(", ")}.`;
      if (f.type === "size") {
        if (!SILO_SIZES.some((s) => s.key === t)) return `${t} is not one of the 9 sizes.`;
        if (sizes && kind !== "line_run" && kind !== "qc5_frequency" && kind !== "cooker_log" && !sizes.includes(t as SiloSize)) return `This Lot cooked no size ${siloLabel(t as SiloSize)}.`;
      }
      return null;
    })();
    if (problem) out[f.key] = problem;
  }
  // A cook takes time: the same Start and Stop is a slip (15 of the sheet's 7,539 loads), not a reading.
  if (kind === "cooker_log" && !out.stop && isTime(values.start) && isTime(values.stop) && values.start!.trim() === values.stop!.trim()) out.stop = "Stop can't be the same time as Start.";
  // The gate is asked at Stop (15 Dec 2026): a load still cooking has none yet, a stopped one must say it.
  if (kind === "cooker_log" && !out.gateNo && (values.stop ?? "").trim() && !values.gateNo) out.gateNo = "Enter the gate the load went into the silo by.";
  if (kind === "qc4" && !out.moisture && Number(values.moisture) > 20) out.moisture = "Moisture must be a number between 0 and 20.";
  if (def.decision && v.decision !== "ok" && v.decision !== def.decision.noValue) out.decision = `Choose ${def.decision.ok} or ${def.decision.no}.`;
  return out;
}

/** The first problem that keeps the record from being saved, or null: what the server says. */
export function entryError(kind: EntryKind, v: EntryValues, sizes?: SiloSize[]): string | null {
  return Object.values(entryFieldProblems(kind, v, sizes))[0] ?? null;
}

/** What a new line of this kind starts with (see EntryDef.starts); nothing for a kind without defaults. */
/** `machine` is one the page already picked (a free cooker clicked on the board): the line starts in it. */
export const entryStarts = (kind: EntryKind, now: Date, last?: Values, busy?: string[], machine?: string): Record<string, string> => ENTRY_DEFS[kind].starts?.({ now, last, busy, machine }) ?? {};

/** What finishing an open line starts with (EntryDef.open.starts): the time now, the trolley weighed before. */
export const entryOpenStarts = (kind: EntryKind, values: Values, now: Date): Record<string, string> => ENTRY_DEFS[kind].open?.starts?.(values, now) ?? {};

/** The line as finishing leaves it: only the open keys change. */
export function finishedValues(kind: EntryKind, values: Values, finish: Values): Values {
  const keys = ENTRY_DEFS[kind].open?.keys ?? [];
  return { ...values, ...Object.fromEntries(keys.map((k) => [k, (finish[k] ?? "").trim()])) };
}

/** Why finishing an open line can't be saved, or null: the same checks as the form, on the keys it fills. */
export function entryFinishError(kind: EntryKind, date: string, values: Values, finish: Values): string | null {
  const open = ENTRY_DEFS[kind].open;
  if (!open) return "This line has nothing to finish.";
  const next = finishedValues(kind, values, finish);
  for (const k of open.required) {
    if (!(next[k] ?? "").trim()) return `Enter ${(ENTRY_DEFS[kind].fields.find((f) => f.key === k)?.label ?? k).toLowerCase().replace(/ \(.*\)$/, "")}.`;
  }
  const problems = entryFieldProblems(kind, { date, values: next });
  return open.keys.map((k) => problems[k]).find(Boolean) ?? null;
}

/** The machines (cooker nos, Borma nos) with a line of this kind still open: the next line goes to a free one. */
export function busyMachines(kind: EntryKind, entries: { kind: string; status?: string; values: Values }[]): string[] {
  const key = ENTRY_DEFS[kind].open?.machine?.key;
  if (!key) return [];
  return entries.filter((e) => e.kind === kind && isOpenEntry(e)).map((e) => (e.values[key] ?? "").trim()).filter(Boolean);
}

/** The soft alerts tied to one field, by field key: a number outside its usual range (EntryField.usual), and the kind's own (EntryDef.fieldNotes). */
export function entryFieldNotes(kind: EntryKind, values: Values): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of ENTRY_DEFS[kind].fields) {
    const p = f.usual && numberProblem({ usual: f.usual, unit: f.usual.unit }, values[f.key], f.label.replace(/ \(.*\)$/, ""));
    if (p?.soft) out[f.key] = p.message;
  }
  return { ...out, ...ENTRY_DEFS[kind].fieldNotes?.(values) };
}

/**
 * A Stop later than the person's clock (user, 15 Dec 2026): a Stop says the load is out, so one typed ahead frees the
 * cooker while it still cooks, and the next load goes into it. Checked on the person's own clock, in the form and the
 * Stop panel only: the server's clock may be another time zone's, and an uploaded file is the client's record.
 */
export function stopAhead(kind: EntryKind, date: string, v: Values, now: Date): string | null {
  if (!ENTRY_DEFS[kind].open?.keys.includes("stop") || !isTime(v.stop)) return null;
  const span = loadSpan(date, v);
  if (!span) return null;
  const nowMin = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes()) / 60_000;
  if (span[1] <= nowMin) return null;
  const next = v.stop!.trim() < (v.start ?? "").trim() ? " (the next day, as it is earlier than Start)" : "";
  return `Stop ${v.stop!.trim()}${next} is later than the time now, ${clockTime(now)}. Leave Stop blank while it is still in, and press Stop when it comes out.`;
}

/** Records that can't be dated ahead (11 Dec 2026, as a load's and a truck's): checked on what a person types, not on an uploaded row. */
const NOT_AHEAD: readonly EntryKind[] = ["borma_trolley", "borma_run", "qc8"];
/** `today` is the caller's day. */
export const entryDateAhead = (kind: EntryKind, date: string | undefined, today: string): string | null =>
  NOT_AHEAD.includes(kind) && (date ?? "").trim() > today ? "The date can't be in the future." : null;
/** What a change to `key` fills in besides (see EntryDef.follows). */
export const entryFollows = (kind: EntryKind, key: string, value: string, prev: Values, busy?: string[]): Record<string, string> => ENTRY_DEFS[kind].follows?.(key, value, prev, { busy }) ?? {};
/** Every soft alert on a line, its field ones included: what a saved line carries. */
export const entryNotes = (kind: EntryKind, values: Values, ctx: EntryContext): string[] => [...(ENTRY_DEFS[kind].notes?.(values, ctx) ?? []), ...Object.values(entryFieldNotes(kind, values))];
export const entryFigures = (kind: EntryKind, values: Values): EntryFigure[] => ENTRY_DEFS[kind].figures?.(values) ?? [];
