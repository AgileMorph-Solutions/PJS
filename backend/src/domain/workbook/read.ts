/**
 * Uploaded .xlsx -> per-sheet rows keyed by header. Only structure is handled here (row 1 is the
 * header, or row 2 under a one-cell title, unless the caller picks it; blank rows skipped, size limits); what a cell MEANS — its type, whether it changed — is
 * cells.ts and the sheet planners.
 */
import ExcelJS from "exceljs";
import { ValidationError } from "../validation.js";
import type { ParsedSheet, ParsedWorkbook } from "./types.js";

// Per sheet. WarehouseDischarge alone has 123 columns, so the old importers' 100-column guard
// (services/imports.ts) would reject a normal export; this one is sized for our own tables. The client's own cooker log
// (17. Cooking Cycles Monitoring, Online sheet) had 20,697 lines by Dec 2026 and grows ~190 a day, hence 60,000.
const MAX_ROWS = 60_000;
const MAX_COLS = 200;

const isBlankCell = (v: unknown) => v === null || v === undefined || v === "";

const filledCells = (row: ExcelJS.Row) => (row.values as unknown[]).slice(1).filter((v) => !isBlankCell(v)).length;

/**
 * Row 1, unless it is a title: the client's own sheets put one cell over their headers ("RCN Receipts Tally Sheet" over
 * SL.NO, DATE, …). A first row of one cell above a row of several is that title. Our own exports always start on their
 * headers, and a one-column sheet's second row has one cell too, so neither moves.
 */
function headerRowOf(ws: ExcelJS.Worksheet): number {
  const first = ws.getRow(1);
  const second = ws.getRow(2);
  return filledCells(first) === 1 && filledCells(second) > 1 ? 2 : 1;
}

/** How many rows from the top a caller's header picker is shown: the client's sheets put a title, a total or a band of sizes
 * over their headers (file 24's headers are on row 3, under a row of mm sizes). */
export const HEADER_SCAN_ROWS = 10;

/** The sheet's first rows as text, for a caller that picks the header row itself (domain/productionWorkbook/recognise.ts). */
function topRows(ws: ExcelJS.Worksheet): string[][] {
  const rows: string[][] = [];
  for (let n = 1; n <= Math.min(HEADER_SCAN_ROWS, ws.rowCount); n++) {
    rows.push((ws.getRow(n).values as unknown[]).slice(1).map((v) => (isBlankCell(v) || typeof v === "object" ? "" : String(v).trim())));
  }
  return rows;
}

export interface ReadOptions {
  /** The header row (1-based) of a sheet, from its first rows and its name, or 0 to leave the sheet out; omitted, row 1
   * or row 2 under a one-cell title. */
  headerRow?: (sheetName: string, firstRows: string[][]) => number;
}

export async function readWorkbook(buffer: Buffer | ArrayBuffer, opts: ReadOptions = {}): Promise<ParsedWorkbook> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as ArrayBuffer);
  } catch {
    throw new ValidationError("That file couldn't be read as an .xlsx workbook.");
  }

  const sheets = new Map<string, ParsedSheet>();
  const notices: string[] = [];

  for (const ws of wb.worksheets) {
    // "_README" (and anything else starting with an underscore) is documentation, not data.
    if (ws.name.startsWith("_")) continue;
    if (ws.actualRowCount > MAX_ROWS + 1) throw new ValidationError(`Sheet "${ws.name}" has more than ${MAX_ROWS} rows.`);
    if (ws.actualColumnCount > MAX_COLS) throw new ValidationError(`Sheet "${ws.name}" has more than ${MAX_COLS} columns.`);

    const headers: string[] = [];
    const rows: ParsedSheet["rows"] = [];
    const headerRow = opts.headerRow?.(ws.name, topRows(ws)) ?? headerRowOf(ws);
    // 0: the picker found no data sheet here (a pivot table, a chart's data, a print form) and has said so itself.
    if (headerRow === 0) continue;
    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      if (rowNumber < headerRow) return;
      if (rowNumber === headerRow) {
        (row.values as unknown[]).slice(1).forEach((v, i) => {
          // A merged header is one column: ExcelJS repeats its text in every cell it covers (the client's tally Print
          // form merges F1:G1), which would read as two columns of the same name.
          const cell = row.getCell(i + 1);
          const covered = cell.isMerged && cell.master.address !== cell.address;
          headers[i] = covered || v === null || v === undefined ? "" : String(v).trim();
        });
        return;
      }
      const cells: Record<string, unknown> = {};
      let any = false;
      headers.forEach((h, i) => {
        if (!h) return;
        const v = row.getCell(i + 1).value;
        cells[h] = v;
        if (!isBlankCell(v)) any = true;
      });
      if (any) rows.push({ rowNumber, cells });
    });

    const named = headers.filter(Boolean);
    const dup = named.find((h, i) => named.indexOf(h) !== i);
    if (dup) throw new ValidationError(`Sheet "${ws.name}" has two columns named "${dup}".`);
    sheets.set(ws.name, { name: ws.name, headers: named, rows });
  }

  return { sheets, notices };
}
