/**
 * The warehouse's own "Factory Warehouse RCN Transfer to Production Report" uploaded as it is (user, 10 Dec 2026): sheet
 * "Issued to Production Section", headers on row 5, one row per load sent from a warehouse bin. A row is what the
 * warehouse does on screen, through the same rule code: the bin sent to production (createBatchIn), the load recorded
 * (createRcnReceiptIn), its issue saved (saveRcnIssueIn).
 *
 * The bin is the one thing production can't do without (user, 10 Dec 2026), so it is never made from the file:
 * - a Source Bin not in Masters › Bins is refused, as in Reception's upload;
 * - a bin with no RCN in the app is refused (user: "refuse it"): production can't run on RCN the app never received;
 * - a bin with less RCN than the file sends only warns: drying loss and gross vs net make the two differ for real.
 * DRY BIN is production's own bin (files 1-4 call it "BIN No", e.g. ANA-01), not a master: it is kept as the issue's text,
 * as the issue form keeps it (user, 10 Dec 2026).
 *
 * A row with a problem is skipped and named; the other rows are saved (user, 10 Dec 2026: "do it by your idea"). Each row
 * runs in its own savepoint, so a refused row leaves nothing half-written.
 *
 * Measured on the client's file (126 rows, Apr-Sep 2026): 13 BTMs are on more than one row, mostly one slip covering
 * several bins on a day (BTM 122 from BIN-03B, BIN-016 and BIN-010), twice the same bin on the same day (BTM 1001 from
 * BIN-013). Each row is its own load, with a warning (user: "just a warning"). A file uploaded again finds its loads by
 * BTM and Source Bin, the n-th row of a pair the n-th load, as production's tally sheet finds them: never a second load.
 */
import type { Prisma } from "@prisma/client";
import type { WarehouseBinStock } from "@anagroci/contract/domain/productionBatch";
import { isIsoDate, parseDateInput } from "@anagroci/contract/domain/dateFormat";
import {
  ISSUE_BIN_STATUSES, RCN_ISSUE_FIELDS, RCN_ISSUE_LABELS, RCN_TYPES, rcnIssueProblems, rcnIssueWorkedOut, type RcnIssueValues,
} from "@anagroci/contract/domain/rcnIssue";
import { sameBtmAndBin } from "@anagroci/contract/domain/rcnReceipt";
import { ValidationError } from "../validation.js";
import { cellToPlain } from "../workbook/cells.js";
import { normalizeHeader } from "../workbook/fields.js";
import { HEADER_SCAN_ROWS } from "../workbook/read.js";
import type { Change, ParsedSheet, ParsedWorkbook, RowWarning } from "../workbook/types.js";
import { SAMPLE_LIMIT } from "../workbook/types.js";
import { createBatchIn } from "../../services/production/batches.js";
import { createRcnReceiptIn, type Actor } from "../../services/production/rcnReceipts.js";
import { saveRcnIssueIn } from "../../services/production/rcnIssue.js";
import type { TabResult } from "./apply.js";

type Tx = Prisma.TransactionClient;

export const TRANSFER_REPORT = "Factory Warehouse RCN Transfer to Production Report";

/** The report's columns this upload reads, in the file's words (spelling as the client's sheet has it). */
const COLUMNS = {
  date: ["Date"],
  rcnType: ["RCN"],
  binCode: ["Source Bin", "Source Bin No"],
  dryBin: ["DRY BIN"],
  binStatus: ["Bin Status"],
  btmNo: ["BTM", "BTM No"],
  bagsInStock: ["Bag inStock afetr Dry", "Bag in Stock after Dry"],
  bags: ["No of Bag(Issued to Production)", "No of Bag Issued to Production"],
  avgBagKg: ["Avg Bag Wt (Empty  Bag)", "Avg Bag Wt"],
  bagsKg: ["Bag Wt(Empty Bag)", "Bag Wt"],
  pallets: ["No of Pallet"],
  avgPalletKg: ["Avg Pallet Wt"],
  palletKg: ["Pallet Weight (Kg)", "Pallet Weight"],
  grossKg: ["Gross Wt (After Drying Wt with Jute Bag)"],
  netKg: ["Net Wt (Without Jute Bag)"],
  remarks: ["Remarks"],
} as const;
type Key = keyof typeof COLUMNS;

/** Columns read elsewhere in the app, said once so nobody thinks they were lost. */
const NOT_READ: { why: string; columns: string[] }[] = [
  { why: "QFS checks the quality in the app", columns: ["KOR-Issued", "Nut Count", "GK", "Moisture", "Immature", "Spottd", "Rejection", "OIL (Gram)", "Void (Gram)", "Shell (Gram)"] },
  { why: "production's own weighing gives these", columns: ["Date of Issue to Calibration", "Received By Production(Net Wt)", "Diff in Issue"] },
];

const norm = normalizeHeader;
const HEADING_OF = new Map<string, Key>(
  (Object.entries(COLUMNS) as [Key, readonly string[]][]).flatMap(([k, names]) => names.map((n) => [norm(n), k] as const)),
);
/** What makes a sheet this report: the bin a load came from, its slip and the bags issued. */
const MUST: Key[] = ["binCode", "btmNo", "bags"];

/** The header row of the report's sheet (1-based), or 0 for any other sheet (a pivot, notes). */
export function transferHeaderRow(_sheet: string, firstRows: string[][]): number {
  const i = firstRows.slice(0, HEADER_SCAN_ROWS).findIndex((cells) => {
    const keys = new Set(cells.map((c) => HEADING_OF.get(norm(c))).filter(Boolean));
    return MUST.every((k) => keys.has(k));
  });
  return i + 1;
}

/** The report's sheet in an uploaded workbook; refused, in plain words, when the file isn't it. */
export function transferSheetOf(wb: ParsedWorkbook): ParsedSheet {
  const sheet = [...wb.sheets.values()][0];
  if (!sheet) throw new ValidationError(`This isn't the ${TRANSFER_REPORT}: no sheet has the Source Bin, BTM and No of Bag (Issued to Production) columns.`);
  return sheet;
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** A cell as the rules read it: text, a number without float noise, a calendar date as ISO. */
function textOf(raw: unknown): string {
  const v = cellToPlain(raw);
  if (v === null || v === undefined) return "";
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  if (typeof v === "number") return String(round3(v));
  if (typeof v === "object") return "";
  return String(v).trim();
}

/** The file's word for a choice, as the issue form offers it ("Dry Rcn " → "Dry RCN"); anything else as written, for the rule to name. */
const choiceOf = (raw: string, choices: readonly string[]) => choices.find((c) => c.toLowerCase() === raw.trim().toLowerCase()) ?? raw.trim();

const numOf = (s: string) => (s.trim() === "" ? null : Number(s));
/** A figure the file wrote that the issue would work out anyway is not "typed over": kept blank, worked out. */
const typedOver = (file: string, worked: number | null) => {
  const n = numOf(file);
  if (n === null || !Number.isFinite(n)) return file;
  return worked !== null && Math.abs(n - worked) < 0.01 ? "" : file;
};

export interface TransferRow {
  rowNumber: number;
  date: string;
  binCode: string;
  btmNo: string;
  issue: RcnIssueValues;
  /** The net the row sends, as the issue works it out (for the bin's stock warning). */
  netKg: number | null;
}

/** A row of the report as the issue form would hold it; null for a row with neither a Source Bin nor a BTM (blank, a total). */
export function transferRowOf(row: ParsedSheet["rows"][number], headers: string[]): TransferRow | null {
  const cell = new Map<Key, string>();
  for (const h of headers) {
    const k = HEADING_OF.get(norm(h));
    if (k && !cell.has(k)) cell.set(k, textOf(row.cells[h]));
  }
  const get = (k: Key) => cell.get(k) ?? "";
  const binCode = get("binCode").toUpperCase();
  const btmNo = get("btmNo");
  if (!binCode && !btmNo) return null;
  const date = get("date");
  const base = {
    rcnType: choiceOf(get("rcnType"), RCN_TYPES), binStatus: choiceOf(get("binStatus"), ISSUE_BIN_STATUSES), dryBin: get("dryBin").toUpperCase(),
    bagsInStock: get("bagsInStock"), bags: get("bags"), avgBagKg: get("avgBagKg"), pallets: get("pallets"), avgPalletKg: get("avgPalletKg"),
    grossKg: get("grossKg"), remarks: get("remarks"), bagsKgTyped: "", palletKgTyped: "", netKgTyped: "",
  };
  // The sheet's Bag Wt, Pallet Weight and Net are its own formulas on most rows: kept only where they differ, as typed over.
  const plain = rcnIssueWorkedOut(base);
  const bagsKgTyped = typedOver(get("bagsKg"), plain.bagsKg);
  const withBags = rcnIssueWorkedOut({ ...base, bagsKgTyped });
  const issue = { ...base, bagsKgTyped, palletKgTyped: typedOver(get("palletKg"), plain.palletKg), netKgTyped: typedOver(get("netKg"), withBags.netKg) };
  const net = numOf(issue.netKgTyped) ?? withBags.netKg;
  return { rowNumber: row.rowNumber, date: parseDateInput(date) ?? date, binCode, btmNo, issue, netKg: net !== null && Number.isFinite(net) ? net : null };
}

export interface TransferCtx {
  tx: Tx;
  site: string;
  actor: Actor;
  /** The site's bin stock, as the "Send RCN to production" screen reads it. */
  stock: Map<string, WarehouseBinStock>;
}

export interface TransferResult {
  tab: TabResult;
  notices: string[];
  details: string[];
}

const kg = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 0 });
const list = (xs: string[], shown = 8) => (xs.length > shown ? `${xs.slice(0, shown).join(", ")} and ${xs.length - shown} more` : xs.join(", "));

/** The bin's production run here, started from this row when the bin hasn't been sent yet. */
async function runFor(ctx: TransferCtx, bin: string, date: string, started: string[]): Promise<void> {
  const inRun = await ctx.tx.productionBatchBin.findFirst({ where: { binCode: bin, batch: { warehouse: ctx.site } }, select: { batchCode: true } });
  if (inRun) return;
  // Said here in the warehouse's words; createBatchIn would refuse the same with its own.
  const master = await ctx.tx.bin.findUnique({ where: { code: bin }, select: { code: true } });
  if (!master) throw new ValidationError(`${bin} isn't in Masters › Bins. Add it there first, then upload again.`);
  const s = ctx.stock.get(bin);
  if (!s?.lots.length || !s.kg) throw new ValidationError(`${bin} has no RCN in the app at ${ctx.site}. Record the trucks received into it in Reception first.`);
  await createBatchIn(ctx.tx, ctx.site, ctx.actor.id, { startDate: date, bins: [bin] }, ctx.stock);
  started.push(bin);
}

/** The issue values a saved load has, as the file's are compared with them. */
const savedIssue = (i: Record<string, unknown> | null): Partial<RcnIssueValues> =>
  Object.fromEntries(RCN_ISSUE_FIELDS.map((f) => [f, i ? String(i[f] ?? "") : ""]));

const sameValue = (a: string, b: string) => {
  const [x, y] = [numOf(a), numOf(b)];
  return x !== null && y !== null && Number.isFinite(x) && Number.isFinite(y) ? Math.abs(x - y) < 0.0005 : a.trim() === b.trim();
};

export async function runTransferReport(ctx: TransferCtx, wb: ParsedWorkbook): Promise<TransferResult> {
  const sheet = transferSheetOf(wb);
  const tab: TabResult = {
    name: TRANSFER_REPORT, rows: 0, created: 0, changed: 0, unchanged: 0, waiting: 0, waitingFor: new Map(), errors: [], warnings: [], samples: [],
  };
  const notices: string[] = [];
  const details: string[] = [];
  const warn = (row: number, message: string) => tab.warnings.push({ row, message, severity: "warning" } satisfies RowWarning);

  const rows = sheet.rows.map((r) => transferRowOf(r, sheet.headers)).filter((r): r is TransferRow => r !== null);
  const skipped = sheet.rows.length - rows.length;
  if (skipped) details.push(`${skipped} row${skipped === 1 ? "" : "s"} with no Source Bin and no BTM (blank or totals) not read.`);
  const notRead = NOT_READ.map((g) => ({ ...g, columns: g.columns.filter((c) => sheet.headers.some((h) => norm(h) === norm(c))) })).filter((g) => g.columns.length);
  for (const g of notRead) details.push(`Not read: ${g.columns.join(", ")} (${g.why}).`);
  tab.rows = rows.length;

  // Same BTM on several rows: each is its own load (user: "just a warning"), said once at the BTM's first row.
  const byBtm = new Map<string, TransferRow[]>();
  for (const r of rows) if (r.btmNo) byBtm.set(r.btmNo.toUpperCase(), [...(byBtm.get(r.btmNo.toUpperCase()) ?? []), r]);
  for (const [btm, rs] of byBtm) {
    if (rs.length < 2) continue;
    warn(rs[0]!.rowNumber, `BTM ${btm} is on ${rs.length} rows (${rs.map((r) => `row ${r.rowNumber} from ${r.binCode || "no bin"}`).join(", ")}). Each row is saved as its own load. Please check.`);
  }

  const started: string[] = [];
  const closedAt = new Map<string, number>();
  const seenPair = new Map<string, number>();
  const sent = new Map<string, { kg: number; row: number }>();

  for (const r of rows) {
    // The n-th row of a BTM and bin is the n-th load of them, so a file uploaded again finds every load it made.
    const pair = `${r.btmNo.toUpperCase()}|${r.binCode}`;
    const nth = seenPair.get(pair) ?? 0;
    seenPair.set(pair, nth + 1);

    const closed = closedAt.get(r.binCode);
    if (closed !== undefined) warn(r.rowNumber, `${r.binCode} was marked Closed on row ${closed}, but this row sends more from it. Please check.`);
    if (r.issue.binStatus === "Closed" && r.binCode) closedAt.set(r.binCode, r.rowNumber);

    await ctx.tx.$executeRawUnsafe("SAVEPOINT transfer_row");
    try {
      const outcome = await oneRow(ctx, r, nth, started, warn, tab);
      await ctx.tx.$executeRawUnsafe("RELEASE SAVEPOINT transfer_row");
      tab[outcome]++;
      if (outcome === "created" && r.netKg !== null) {
        const s = sent.get(r.binCode) ?? { kg: 0, row: r.rowNumber };
        s.kg += r.netKg;
        sent.set(r.binCode, s);
      }
    } catch (e) {
      await ctx.tx.$executeRawUnsafe("ROLLBACK TO SAVEPOINT transfer_row");
      if (!(e instanceof ValidationError)) throw e;
      tab.errors.push({ row: r.rowNumber, message: e.message });
    }
  }

  // Less RCN in the bin than the file sends: real (drying loss, gross vs net), so a warning, never a refusal.
  for (const [bin, s] of sent) {
    const has = ctx.stock.get(bin)?.kg ?? 0;
    if (s.kg > has + 0.5) warn(s.row, `The file sends ${kg(s.kg)} kg from ${bin}, but the app has ${kg(has)} kg in it. Please check.`);
  }
  if (started.length) notices.push(`${started.length} bin${started.length === 1 ? "" : "s"} will be sent to production: ${list(started)}.`);
  return { tab, notices, details };
}

type Outcome = "created" | "changed" | "unchanged";

async function oneRow(ctx: TransferCtx, r: TransferRow, nth: number, started: string[], warn: (row: number, m: string) => void, tab: TabResult): Promise<Outcome> {
  if (!r.binCode) throw new ValidationError("Source Bin is empty: which warehouse bin did this load come from?");
  if (!r.btmNo) throw new ValidationError("BTM is empty: give the slip's number.");
  if (!isIsoDate(r.date)) throw new ValidationError(r.date ? `Date "${r.date}" isn't a date.` : "Date is empty.");
  // The issue's own rules first, so a row it refuses starts nothing.
  const problems = rcnIssueProblems(r.issue);
  const hard = Object.entries(problems).find(([, p]) => p && !p.soft);
  if (hard) throw new ValidationError(hard[1]!.message);
  for (const p of Object.values(problems)) if (p?.soft) warn(r.rowNumber, p.message);

  await runFor(ctx, r.binCode, r.date, started);

  const loads = sameBtmAndBin(await ctx.tx.rcnReceipt.findMany({
    where: { binCode: r.binCode, batch: { warehouse: ctx.site } }, select: { id: true, btmNo: true, binCode: true, date: true, issue: true }, orderBy: { id: "asc" },
  }), r.btmNo, r.binCode);
  let load = loads[nth];
  if (load && r.date && load.date !== r.date) warn(r.rowNumber, `BTM ${r.btmNo} from ${r.binCode} is already ${load.id}, dated ${load.date}: the file's date ${r.date} isn't used.`);
  if (!load) {
    const made = await createRcnReceiptIn(ctx.tx, ctx.site, ctx.actor.id, { date: r.date, btmNo: r.btmNo, binCode: r.binCode });
    load = { id: made.id, btmNo: made.btmNo, binCode: made.binCode, date: made.date, issue: null };
  }

  const before = savedIssue(load.issue as Record<string, unknown> | null);
  const changes: Change[] = RCN_ISSUE_FIELDS.filter((f) => !sameValue(before[f] ?? "", r.issue[f])).map((f) => ({ column: RCN_ISSUE_LABELS[f], from: before[f] ?? "", to: r.issue[f] }));
  if (load.issue && !changes.length) return "unchanged";
  await saveRcnIssueIn(ctx.tx, ctx.site, ctx.actor.id, load.id, r.issue);
  if (tab.samples.length < SAMPLE_LIMIT) tab.samples.push({ row: r.rowNumber, key: `BTM ${r.btmNo} · ${r.binCode} · ${load.id}`, changes });
  return load.issue ? "changed" : "created";
}
