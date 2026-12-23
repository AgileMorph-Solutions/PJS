/**
 * Traceability (21 Dec 2026, user, from the client's "Traceability Document 2026.xlsx"): how much RCN went into production, what
 * it became at each step and where the rest went, for the factory, a run, a production bin or one Lot. The client's "Grading
 * Output" sheet has it per BIN, his "Cooking - Borma" sheet per Lot.
 *
 * Read only, and nothing here is stored: every kg is one a step has already recorded. Two steps that disagree are never made
 * to agree; the difference is listed (traceIssues). It ends at the pouches dispatched. Peeling and grading are recorded per run, and
 * most pouches per production bin, so neither is shared out between Lots.
 */
import { TALLY_TOLERANCE_KG, type LotTallyState } from "./bormaTally.js";
import type { CoolingCheckState, LotCoolingSilo, LotStatus } from "./cooking.js";
import type { GradingGroupId } from "./machinePeeling.js";

/** The kg of one load weighed by production into one production bin (a load can fill more than one). */
export interface TraceRaw {
  runCode: string;
  /** Null on a pallet with no production bin given. */
  factoryBin: string | null;
  date: string;
  loadId: string;
  btmNo: string;
  /** The warehouse bin it was issued from. */
  warehouseBin: string;
  /** Net of bags and empty pallets, with its dust and voids still in it: the client's "RCN Consumed". */
  netKg: number;
  dustKg: number;
  voidsKg: number;
  /** False until its day-end weights are saved: the empty pallets, dust and voids are still in netKg. */
  netKnown: boolean;
}

export interface TraceDay { date: string; kg: number }

export interface TraceShelling {
  wholesKg: number;
  piecesKg: number;
  rejectionKg: number;
  oilKg: number;
  blackRejectionKg: number;
  shellDustKg: number;
  shellKg: number;
}

export interface TraceBorma {
  trolleys: number;
  intoKg: number;
  /** Net before of the trolleys not weighed after yet. */
  inOvenKg: number;
  afterKg: number;
  lossKg: number;
  toPackingKg: number;
  toPeelingKg: number;
}

export interface TraceLot {
  code: string;
  runCode: string;
  factoryBin: string | null;
  status: LotStatus;
  /** Its first cooking day. */
  date: string;
  cookedKg: number;
  shelledKg: number;
  sizes: { size: string; kg: number }[];
  coolingSilos: LotCoolingSilo[];
  /** "Cooking finished". */
  coolingAt: string | null;
  coolingCheck: CoolingCheckState;
  bormaCheck: CoolingCheckState;
  shelling: TraceShelling;
  borma: TraceBorma;
  tally: LotTallyState;
  tallyNote: string | null;
  cookDays: TraceDay[];
  shellDays: TraceDay[];
  /** Kg after the Borma, by the day the trolley went in. */
  driedDays: TraceDay[];
}

/** Peeling and grading, added up for one run: neither is recorded per Lot or per production bin. */
export interface TracePeeling {
  runCode: string;
  days: number;
  machineInputKg: number;
  huskKg: number;
  groups: Record<GradingGroupId, number>;
  gradedKg: number;
  /** Graded as rejection that is sold loose, never packed: wholes and pieces rejection, CP, BB2, WSP-R. */
  rejectionKg: number;
  /** Peeled and not graded yet, after the run's last day. */
  wipKg: number;
  manualKg: number;
}

/** One packed line (domain/packing.ts), in kg. */
export interface TracePacked {
  runCode: string;
  factoryBin: string;
  /** Null when the pouches mix several Lots. */
  lotCode: string | null;
  date: string;
  /** The grade and its pouch. */
  product: string;
  pouches: number;
  packedKg: number;
  dispatchedKg: number;
  /** Opened again: back in the process, so not packed any more. */
  openedKg: number;
  /** Still in stock; below 0 when more was sent out than packed. */
  leftKg: number;
  contracts: string[];
}

export interface TraceabilityData {
  runs: { code: string; name: string | null }[];
  raw: TraceRaw[];
  lots: TraceLot[];
  peeling: TracePeeling[];
  packed: TracePacked[];
}

const r2 = (n: number) => Math.round(n * 100) / 100;
const total = <T>(rows: readonly T[], kg: (r: T) => number): number => r2(rows.reduce((n, r) => n + kg(r), 0));
const over0 = (n: number) => (n > TALLY_TOLERANCE_KG ? r2(n) : 0);

/** What comes out of Shelling for the Borma: black rejection, shell and shell dust don't go in. */
export const kernelsKg = (s: TraceShelling): number => r2(s.wholesKg + s.piecesKg + s.rejectionKg + s.oilKg);

/** `lost`: out of the process for good. `waiting`: not at the next step yet. `out`: where the finished kernels went. `missing`: recorded nowhere. */
export type FlowKind = "lost" | "waiting" | "out" | "missing";
export interface FlowBranch { key: string; label: string; kg: number; kind: FlowKind }
export type FlowStageKey = "raw" | "cooked" | "shelled" | "into_borma" | "dried" | "packed" | "dispatched";
export interface FlowStage {
  key: FlowStageKey;
  label: string;
  kg: number;
  /** What left, or stayed behind, between the stage before and this one; only those with kg. */
  branches: FlowBranch[];
}
export interface TraceFlow {
  /** In order. "raw" is left out when no weighing is recorded, as for Lots of an uploaded workbook, and for a single Lot. */
  stages: FlowStage[];
  /** After the last stage, until something is packed: where the Borma sent the kernels. */
  out: FlowBranch[];
}

/** Husk and loose rejection: what peeling and grading took out for good. */
type PeelingOut = Pick<TracePeeling, "huskKg" | "rejectionKg">;

/** `peeling` only where all of it belongs to what is shown (the factory or a run), never for a bin or a Lot. */
export function traceFlow(raw: readonly TraceRaw[], lots: readonly TraceLot[], packed: readonly TracePacked[] = [], peeling: PeelingOut | null = null): TraceFlow {
  const rawKg = total(raw, (r) => r.netKg);
  const dust = total(raw, (r) => r.dustKg);
  const voids = total(raw, (r) => r.voidsKg);
  const cooked = total(lots, (l) => l.cookedKg);
  const branch = (key: string, label: string, kg: number, kind: FlowKind): FlowBranch => ({ key, label, kg, kind });
  const some = (...b: FlowBranch[]) => b.filter((x) => x.kg > 0);
  // Per Lot, so one Lot's surplus can't hide another's kernels still waiting.
  const gap = (l: TraceLot) => over0(kernelsKg(l.shelling) - l.borma.intoKg);
  const isMissing = (l: TraceLot) => l.status === "dried";
  const after = total(lots, (l) => l.borma.afterKg);
  const toPacking = total(lots, (l) => l.borma.toPackingKg);
  const toPeeling = total(lots, (l) => l.borma.toPeelingKg);
  const stages: FlowStage[] = [
    { key: "raw", label: "Raw cashew in", kg: rawKg, branches: [] },
    {
      key: "cooked", label: "Cooked", kg: cooked,
      branches: rawKg > 0 ? some(
        branch("dust", "Dust", dust, "lost"), branch("voids", "Voids", voids, "lost"),
        branch("before_cooking", "Not cooked yet", over0(rawKg - dust - voids - cooked), "waiting"),
      ) : [],
    },
    { key: "shelled", label: "Shelled", kg: total(lots, (l) => l.shelledKg), branches: some(branch("before_shelling", "Not shelled yet", total(lots, (l) => over0(l.cookedKg - l.shelledKg)), "waiting")) },
    {
      key: "into_borma", label: "Into the Borma", kg: total(lots, (l) => l.borma.intoKg),
      branches: some(
        branch("shell", "Shell", total(lots, (l) => l.shelling.shellKg), "lost"),
        branch("shell_dust", "Shell dust", total(lots, (l) => l.shelling.shellDustKg), "lost"),
        branch("black_rejection", "Black rejection", total(lots, (l) => l.shelling.blackRejectionKg), "lost"),
        branch("before_borma", "Not in the Borma yet", total(lots, (l) => (isMissing(l) ? 0 : gap(l))), "waiting"),
        branch("missing", "Not accounted for", total(lots, (l) => (isMissing(l) ? gap(l) : 0)), "missing"),
      ),
    },
    {
      key: "dried", label: "After the Borma", kg: after,
      branches: some(branch("moisture", "Moisture dried off", total(lots, (l) => l.borma.lossKg), "lost"), branch("in_oven", "In the Borma now", total(lots, (l) => l.borma.inOvenKg), "waiting")),
    },
  ];
  if (packed.length > 0) {
    const inPouches = total(packed, (p) => p.packedKg - p.openedKg);
    const husk = peeling?.huskKg ?? 0;
    const rejection = peeling?.rejectionKg ?? 0;
    stages.push(
      {
        key: "packed", label: "Packed", kg: inPouches,
        branches: some(
          branch("husk", "Husk", husk, "lost"), branch("rejection", "Rejection sold loose", rejection, "lost"),
          // The client's "WIP @ Color Sorter": his formula too, dried less what is accounted for.
          branch("before_packing", "Not packed yet", over0(after - inPouches - husk - rejection), "waiting"),
        ),
      },
      { key: "dispatched", label: "Dispatched", kg: total(packed, (p) => p.dispatchedKg), branches: some(branch("in_stock", "In stock", total(packed, (p) => Math.max(p.leftKg, 0)), "waiting")) },
    );
  }
  return {
    stages: rawKg > 0 ? stages : stages.slice(1),
    out: packed.length > 0 ? [] : some(branch("packing", "To packing", toPacking, "out"), branch("peeling", "To peeling", toPeeling, "out"), branch("no_destination", "No destination given", over0(after - toPacking - toPeeling), "missing")),
  };
}

/** The three ratios the client reads (files 7 and 8); null when there is nothing to divide by. */
export interface TraceRates {
  /** Wholes + pieces ÷ shelled: "Good Kernels Yield %". */
  kernelYieldPct: number | null;
  /** Wholes ÷ (wholes + pieces): "Wholes%". */
  wholesPct: number | null;
  /** Loss ÷ what went in, only of the trolleys weighed after: "Dry Loss %". */
  dryLossPct: number | null;
}

export function traceRates(lots: readonly TraceLot[]): TraceRates {
  const good = total(lots, (l) => l.shelling.wholesKg + l.shelling.piecesKg);
  const pct = (a: number, b: number) => (b > 0 ? (a / b) * 100 : null);
  return {
    // A Lot shelled with no kernels typed yet would pull the yield down.
    kernelYieldPct: good > 0 ? pct(good, total(lots, (l) => l.shelledKg)) : null,
    wholesPct: pct(total(lots, (l) => l.shelling.wholesKg), good),
    dryLossPct: pct(total(lots, (l) => l.borma.lossKg), total(lots, (l) => l.borma.intoKg - l.borma.inOvenKg)),
  };
}

export interface TraceBinRow {
  factoryBin: string | null;
  rawKg: number;
  dustVoidsKg: number;
  lots: TraceLot[];
  cookedKg: number;
  shelledKg: number;
  kernelsKg: number;
  intoBormaKg: number;
  driedKg: number;
  /** Pouches, less those opened again. */
  packedKg: number;
  dispatchedKg: number;
  rates: TraceRates;
}

/** The client's "Grading Output", a line per production bin, in the order they were first used. */
export function traceBins(raw: readonly TraceRaw[], lots: readonly TraceLot[], packed: readonly TracePacked[] = []): TraceBinRow[] {
  const first = new Map<string | null, string>();
  for (const r of [...raw, ...lots, ...packed]) {
    const seen = first.get(r.factoryBin);
    if (seen === undefined || r.date < seen) first.set(r.factoryBin, r.date);
  }
  return [...first].sort((a, b) => a[1].localeCompare(b[1]) || (a[0] ?? "").localeCompare(b[0] ?? "")).map(([factoryBin]) => {
    const inBin = raw.filter((r) => r.factoryBin === factoryBin);
    const mine = lots.filter((l) => l.factoryBin === factoryBin);
    const pouches = packed.filter((p) => p.factoryBin === factoryBin);
    return {
      factoryBin, lots: mine, rawKg: total(inBin, (r) => r.netKg), dustVoidsKg: total(inBin, (r) => r.dustKg + r.voidsKg),
      cookedKg: total(mine, (l) => l.cookedKg), shelledKg: total(mine, (l) => l.shelledKg), kernelsKg: total(mine, (l) => kernelsKg(l.shelling)),
      intoBormaKg: total(mine, (l) => l.borma.intoKg), driedKg: total(mine, (l) => l.borma.afterKg),
      packedKg: total(pouches, (p) => p.packedKg - p.openedKg), dispatchedKg: total(pouches, (p) => p.dispatchedKg), rates: traceRates(mine),
    };
  });
}

const kg = (n: number) => `${n.toLocaleString("en-US", { maximumFractionDigits: 2 })} kg`;
const named = (codes: string[]) => (codes.length > 5 ? `${codes.slice(0, 5).join(", ")} and ${codes.length - 5} more` : codes.join(", "));

/** Where two steps disagree, in words. Shown, never corrected. */
export function traceIssues(raw: readonly TraceRaw[], lots: readonly TraceLot[], packed: readonly TracePacked[] = []): { title: string; detail: string }[] {
  const out: { title: string; detail: string }[] = [];
  const cooked = total(lots, (l) => l.cookedKg);
  const ready = r2(total(raw, (r) => r.netKg - r.dustKg - r.voidsKg));
  if (raw.length === 0 && cooked > 0) out.push({ title: "No raw cashew weighed", detail: `${kg(cooked)} was cooked, but no load is recorded coming in.` });
  else if (cooked - ready > TALLY_TOLERANCE_KG) out.push({ title: "Cooked more than came in", detail: `${kg(cooked)} was cooked from ${kg(ready)} weighed in. Check for loads not recorded.` });
  const pending = raw.filter((r) => !r.netKnown);
  if (pending.length > 0) out.push({ title: "Day-end weights missing", detail: `${kg(total(pending, (r) => r.netKg))} of raw cashew still includes its empty pallets, dust and voids.` });
  const list = (title: string, detail: string, hit: (l: TraceLot) => boolean) => {
    const codes = lots.filter(hit).map((l) => l.code);
    if (codes.length > 0) out.push({ title, detail: `${detail}: ${named(codes)}.` });
  };
  list("Shelled more than was cooked", "Check the cooker log and the Shelling day record of Lot", (l) => l.shelledKg - l.cookedKg > TALLY_TOLERANCE_KG);
  list("Shelling and Borma don't tally", "Check the trolleys of Lot", (l) => l.tally === "short" || l.tally === "over" || l.tally === "material");
  list("Heavier after the Borma than before", "Kernels lose weight in the Borma. Check the trolley weights of Lot", (l) => l.borma.lossKg < 0);
  // By production bin, as the client's sheet checks it: one bin's surplus must not hide behind another's kernels still waiting.
  const overPacked = traceBins([], lots, packed).filter((b) => b.packedKg - b.driedKg > TALLY_TOLERANCE_KG).map((b) => b.factoryBin ?? "no bin");
  if (overPacked.length > 0) out.push({ title: "Packed more than was dried", detail: `Check the pouches and the trolley weights of production bin: ${named(overPacked)}.` });
  const oversent = packed.filter((p) => p.leftKg < 0);
  if (oversent.length > 0) out.push({ title: "More sent out than was packed", detail: `Check the pouches of: ${named([...new Set(oversent.map((p) => `${p.product} in ${p.factoryBin}`))])}.` });
  return out;
}

export interface TracePeriod { start: string; cookedKg: number; shelledKg: number; driedKg: number }

const DAY_MS = 86_400_000;
const isoOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const mondayOf = (date: string) => {
  const ms = Date.parse(`${date}T00:00:00Z`);
  return isoOf(ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY_MS);
};
/** The longest stretch still drawn a column a day; longer is a column a week, starting Monday. */
export const TRACE_MAX_DAYS = 45;

/** Kg cooked, shelled and dried over time. A day or week with nothing is kept, so a stop in production shows as a gap. */
export function traceTimeline(lots: readonly TraceLot[]): { by: "day" | "week"; periods: TracePeriod[] } {
  const all = lots.flatMap((l) => [
    ...l.cookDays.map((d) => ({ ...d, k: "cookedKg" as const })), ...l.shellDays.map((d) => ({ ...d, k: "shelledKg" as const })), ...l.driedDays.map((d) => ({ ...d, k: "driedKg" as const })),
  ]).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.date));
  if (all.length === 0) return { by: "day", periods: [] };
  const dates = all.map((d) => d.date).sort();
  const [from, to] = [dates[0]!, dates.at(-1)!];
  const by = (Date.parse(to) - Date.parse(from)) / DAY_MS < TRACE_MAX_DAYS ? "day" : "week";
  const keyOf = by === "day" ? (d: string) => d : mondayOf;
  const periods = new Map<string, TracePeriod>();
  for (let t = Date.parse(keyOf(from)); t <= Date.parse(to); t += by === "day" ? DAY_MS : 7 * DAY_MS) periods.set(isoOf(t), { start: isoOf(t), cookedKg: 0, shelledKg: 0, driedKg: 0 });
  for (const d of all) { const p = periods.get(keyOf(d.date))!; p[d.k] = r2(p[d.k] + d.kg); }
  return { by, periods: [...periods.values()] };
}

/** Several runs' peeling and grading as one; null when none is recorded. */
export function tracePeelingTotal(rows: readonly TracePeeling[]): Omit<TracePeeling, "runCode"> | null {
  if (rows.length === 0) return null;
  const ids = Object.keys(rows[0]!.groups) as GradingGroupId[];
  return {
    days: rows.reduce((n, r) => n + r.days, 0), machineInputKg: total(rows, (r) => r.machineInputKg), huskKg: total(rows, (r) => r.huskKg), gradedKg: total(rows, (r) => r.gradedKg), rejectionKg: total(rows, (r) => r.rejectionKg),
    wipKg: total(rows, (r) => r.wipKg), manualKg: total(rows, (r) => r.manualKg), groups: Object.fromEntries(ids.map((id) => [id, total(rows, (r) => r.groups[id])])) as Record<GradingGroupId, number>,
  };
}
