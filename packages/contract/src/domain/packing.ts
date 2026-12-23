/**
 * Production stage 7, Packing & dispatch (21 Dec 2026), from the client's "FG Stock vs Aging Report vs Pending Sales 171226.xlsx"
 * and the "Input Packing" sheet of his Traceability Document 2026. The two hold the same pouches (bin by bin and grade by grade),
 * so the app records them once: a line of pouches packed, then what leaves it.
 *
 * What leaves is its own record, not a column as in the sheet: there a line sold on two contracts is typed twice. The sheet's
 * REPACK lines leave the stock too, opened and not sold. Kg, closing stock and age are its own formulas, worked out here.
 *
 * Grouped as his file is, by production bin; the Lot only when the pouches are of one (41 % of his lines have none, 35 % a range
 * like "H21-I20").
 */
import { PACKING_PRODUCTS, type PackingProduct } from "../data/packingProducts.js";

/** The packing sheet's "From". Repacking is its "Packing": pouches opened and packed again. */
export const PACKING_SOURCES = ["Borma", "Colour sorter", "Peeling", "Dicing", "Repacking"] as const;
export type PackingSource = (typeof PACKING_SOURCES)[number];

export type PackedOutKind = "dispatch" | "repack" | "peeling";
export const PACKED_OUT_KINDS: readonly PackedOutKind[] = ["dispatch", "repack", "peeling"];
/** "dispatch" has a contract; the other two are the sheet's Status REPACK and SEND TO MP: back into the process, not sold. */
export const PACKED_OUT_LABELS: Record<PackedOutKind, string> = { dispatch: "Dispatched", repack: "Opened to repack", peeling: "Sent to manual peeling" };

export interface PackingInput {
  /** The production run it is recorded in (stage 7 of the run). */
  batchCode?: string;
  date?: string;
  productCode?: string;
  source?: string;
  factoryBin?: string;
  /** Blank when the pouches mix several Lots of the bin. */
  lotCode?: string;
  pouches?: string;
}

export interface PackedOutInput {
  kind?: string;
  /** Only for a dispatch. */
  contractNo?: string;
  lines?: { packedId: number; pouches: string }[];
}

export interface PackedOut {
  id: number;
  kind: PackedOutKind;
  contractNo: string | null;
  pouches: number;
  createdBy: string;
  /** When it was recorded: the sheet has no dispatch date. */
  createdAt: string;
}

export interface PackedLine {
  id: number;
  batchCode: string;
  date: string;
  productCode: string;
  source: PackingSource;
  factoryBin: string;
  lotCode: string | null;
  pouches: number;
  outs: PackedOut[];
  createdBy: string;
}

/** Every run's lines: a contract can take pouches of several runs, and the client's stock report is the whole factory's. */
export interface PackingData { lines: PackedLine[] }

const r2 = (n: number) => Math.round(n * 100) / 100;
const BY_CODE = new Map(PACKING_PRODUCTS.map((p) => [p.code, p]));

export const packingProduct = (code: string): PackingProduct | undefined => BY_CODE.get(code);
export const productLabel = (code: string): string => BY_CODE.get(code)?.label ?? code;
export const pouchesKg = (code: string, pouches: number): number => r2(pouches * (BY_CODE.get(code)?.unitKg ?? 0));
/** The sheet has " 007/KER/…" and "007/KER/…" as two contracts: spaces never make another one. */
export const contractKey = (v: string | undefined): string => (v ?? "").trim().replace(/\s+/g, " ");

/** Whole pouches above 0, or null. */
export function pouchCount(v: string | undefined): number | null {
  const t = (v ?? "").trim();
  const n = Number(t);
  return t && Number.isInteger(n) && n > 0 && n <= 1_000_000 ? n : null;
}

export type PackingField = "date" | "productCode" | "source" | "factoryBin" | "pouches";

export function packingProblems(d: PackingInput, today?: string): Partial<Record<PackingField, string>> {
  const out: Partial<Record<PackingField, string>> = {};
  const date = (d.date ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) out.date = "A date is required.";
  else if (today && date > today) out.date = "The date can't be in the future.";
  if (!BY_CODE.has((d.productCode ?? "").trim())) out.productCode = "Choose the grade and pouch.";
  if (!(PACKING_SOURCES as readonly string[]).includes(d.source ?? "")) out.source = "Choose where the kernels came from.";
  if (!(d.factoryBin ?? "").trim()) out.factoryBin = "Choose the production bin.";
  if (pouchCount(d.pouches) === null) out.pouches = "Pouches must be a whole number above 0.";
  return out;
}
export const packingError = (d: PackingInput, today?: string): string | null => Object.values(packingProblems(d, today))[0] ?? null;

export function packedOutError(d: PackedOutInput): string | null {
  if (!(PACKED_OUT_KINDS as readonly string[]).includes(d.kind ?? "")) return "Choose where the pouches go.";
  if (d.kind === "dispatch" && !contractKey(d.contractNo)) return "Enter the contract number.";
  const lines = d.lines ?? [];
  if (lines.length === 0) return "Choose the pouches that leave.";
  if (new Set(lines.map((l) => l.packedId)).size !== lines.length) return "The same packed line is there twice.";
  if (lines.some((l) => pouchCount(l.pouches) === null)) return "Pouches must be a whole number above 0.";
  return null;
}

export interface LineFigures { packedKg: number; dispatched: number; dispatchedKg: number; opened: number; openedKg: number; left: number; leftKg: number }

/** A line's pouches and kg. `left` can go below 0 when more is sent out than was packed: shown, never hidden. */
export function lineFigures(l: PackedLine): LineFigures {
  const sum = (hit: (o: PackedOut) => boolean) => l.outs.filter(hit).reduce((n, o) => n + o.pouches, 0);
  const dispatched = sum((o) => o.kind === "dispatch");
  const opened = sum((o) => o.kind !== "dispatch");
  const left = l.pouches - dispatched - opened;
  const kg = (n: number) => pouchesKg(l.productCode, n);
  return { packedKg: kg(l.pouches), dispatched, dispatchedKg: kg(dispatched), opened, openedKg: kg(opened), left, leftKg: kg(left) };
}

const DAY_MS = 86_400_000;
export const ageDays = (date: string, today: string): number => Math.max(0, Math.round((Date.parse(today) - Date.parse(date)) / DAY_MS));

/** The Aging report's columns, in days since packing. */
export const AGE_BUCKETS = [
  { key: "d30", label: "Under 30 days", from: 0 }, { key: "d90", label: "30 to 90 days", from: 30 }, { key: "d180", label: "90 to 180 days", from: 90 },
  { key: "d365", label: "180 to 365 days", from: 180 }, { key: "over", label: "Over 365 days", from: 365 },
] as const;
export type AgeBucket = (typeof AGE_BUCKETS)[number]["key"];
export const ageBucket = (days: number): AgeBucket => [...AGE_BUCKETS].reverse().find((b) => days >= b.from)!.key;

export interface StockRow {
  product: PackingProduct;
  packed: number;
  dispatched: number;
  opened: number;
  left: number;
  leftKg: number;
  /** Pouches left, by age. */
  ages: Record<AgeBucket, number>;
  oldestDays: number | null;
}

/** The finished goods stock, a line per product in the client's order; only products ever packed. */
export function fgStock(lines: readonly PackedLine[], today: string): StockRow[] {
  return PACKING_PRODUCTS.flatMap((product) => {
    const mine = lines.filter((l) => l.productCode === product.code);
    if (mine.length === 0) return [];
    const row: StockRow = { product, packed: 0, dispatched: 0, opened: 0, left: 0, leftKg: 0, ages: { d30: 0, d90: 0, d180: 0, d365: 0, over: 0 }, oldestDays: null };
    for (const l of mine) {
      const f = lineFigures(l);
      const days = ageDays(l.date, today);
      row.packed += l.pouches; row.dispatched += f.dispatched; row.opened += f.opened; row.left += f.left;
      row.ages[ageBucket(days)] += f.left;
      if (f.left > 0) row.oldestDays = Math.max(row.oldestDays ?? 0, days);
    }
    row.leftKg = pouchesKg(product.code, row.left);
    return [row];
  });
}

export interface PackingTotals { packedKg: number; dispatchedKg: number; openedKg: number; leftKg: number; leftPouches: number; ageKg: Record<AgeBucket, number>; oldestDays: number | null }

export function packingTotals(lines: readonly PackedLine[], today: string): PackingTotals {
  const t: PackingTotals = { packedKg: 0, dispatchedKg: 0, openedKg: 0, leftKg: 0, leftPouches: 0, ageKg: { d30: 0, d90: 0, d180: 0, d365: 0, over: 0 }, oldestDays: null };
  for (const l of lines) {
    const f = lineFigures(l);
    const days = ageDays(l.date, today);
    t.packedKg = r2(t.packedKg + f.packedKg); t.dispatchedKg = r2(t.dispatchedKg + f.dispatchedKg); t.openedKg = r2(t.openedKg + f.openedKg);
    t.leftKg = r2(t.leftKg + f.leftKg); t.leftPouches += f.left;
    const b = ageBucket(days);
    t.ageKg[b] = r2(t.ageKg[b] + f.leftKg);
    if (f.left > 0) t.oldestDays = Math.max(t.oldestDays ?? 0, days);
  }
  return t;
}

/** One packed line's part of what left. */
export interface DispatchPart { out: PackedOut; line: PackedLine; kg: number }
export interface ContractRow { contractNo: string; pouches: number; kg: number; parts: DispatchPart[]; lastAt: string }

/** What each contract took, the last one recorded first. */
export function contractRows(lines: readonly PackedLine[]): ContractRow[] {
  const by = new Map<string, ContractRow>();
  for (const line of lines) for (const out of line.outs) {
    if (out.kind !== "dispatch") continue;
    const contractNo = contractKey(out.contractNo ?? "");
    const row = by.get(contractNo) ?? { contractNo, pouches: 0, kg: 0, parts: [], lastAt: "" };
    const kg = pouchesKg(line.productCode, out.pouches);
    row.pouches += out.pouches; row.kg = r2(row.kg + kg); row.parts.push({ out, line, kg });
    if (out.createdAt > row.lastAt) row.lastAt = out.createdAt;
    by.set(contractNo, row);
  }
  return [...by.values()].sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}
