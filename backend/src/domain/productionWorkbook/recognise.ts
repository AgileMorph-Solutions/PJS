/**
 * Which of the client's files a sheet is, from its headings (user, 10 Dec 2026: "production guy will upload excel and forms
 * will auto fill"). The floor uploads its own files as they are, so their sheet names say nothing ("Sheet1" is files 6, 7,
 * 13, 22 and 23; "Online" is 17, 19 and 25), and their headings sit on row 1, 2 or 3 under a title, a total or a band of
 * sizes. The headings are what each file always keeps, so a sheet is the tab (tabs.ts) whose columns it shares most.
 *
 * Some files are reports the app works out from another (the client's 1, 3, 4, 5 from the tally sheet and the silos):
 * they are recognised so the preview can say "not needed" rather than "not ours". Pivot tables, chart data and print
 * forms match nothing and are left out, said once.
 */
import { normalizeHeader } from "../workbook/fields.js";
import { HEADER_SCAN_ROWS, readWorkbook } from "../workbook/read.js";
import type { ParsedSheet, ParsedWorkbook } from "../workbook/types.js";
import { RETIRED_TABS, TABS, tabHeader, type Tab, type TabField } from "./tabs.js";

/** Below this share of columns in common, a sheet isn't taken for a tab: a Date and a Lot No alone are in every file. */
const MIN_SCORE = 0.4;
const MIN_COLUMNS = 3;

/**
 * The client's reports, by a heading only they have, and the file the app works each one out from. Their own words,
 * from docs/updated-production-files (Dec 2026).
 */
export const REPORTS: { file: string; from: string; stage: string; madeFrom: string; words: string[] }[] = [
  { file: "1. RCN Receipts", from: "19. RCN Receipts Tally Sheet", stage: "Intake", madeFrom: "19", words: ["Received Gross Qty (kgs)", "Pallets+Bags Wt (kgs)"] },
  { file: "3. RCN Stock Report", from: "19. RCN Receipts Tally Sheet and what the warehouse sent", stage: "Intake", madeFrom: "19 and what the warehouse sent", words: ["Opening Stock in RCN bags (Kg's)"] },
  { file: "4. Calibration Process report", from: "19. RCN Receipts Tally Sheet", stage: "Calibration", madeFrom: "19", words: ["Net Weight of RCN Issued to Silos (kg's)"] },
  { file: "5. Calibrated RCN Silos Stock report", from: "the tally sheet and the cooker log", stage: "Calibration", madeFrom: "19 and 17", words: ["Sized RCN (KG's)", "Cooked Qty (KG's)"] },
];

const wordsOf = (f: TabField) => [f.label, ...(f.aliases ?? [])].map(tabHeader);

/**
 * How much of a tab the headings are: columns in common over all columns of either (a Jaccard share), so a small tab
 * doesn't win on a big sheet that only shares its Date and Lot No. Our own download scores 1 on its own tab.
 */
export function scoreTab(tab: Tab, headers: string[]): number {
  const hs = [...new Set(headers.map(tabHeader).filter(Boolean))];
  if (!hs.length) return 0;
  const words = new Set(tab.fields.flatMap(wordsOf));
  const shared = hs.filter((h) => words.has(h)).length;
  if (shared < MIN_COLUMNS) return 0;
  return shared / (tab.fields.length + hs.length - shared);
}

export type SheetMatch =
  | { kind: "tab"; tab: Tab; score: number }
  | { kind: "report"; file: string; from: string; madeFrom: string }
  | { kind: "none" };

/** What a row of headings is: a tab, a report the app works out, or neither. */
export function matchHeaders(headers: string[]): SheetMatch {
  const hs = new Set(headers.map(tabHeader));
  const report = REPORTS.find((r) => r.words.every((w) => hs.has(tabHeader(w))));
  if (report) return { kind: "report", file: report.file, from: report.from, madeFrom: report.madeFrom };
  let best: SheetMatch = { kind: "none" };
  for (const tab of TABS) {
    const score = scoreTab(tab, headers);
    if (score >= MIN_SCORE && (best.kind !== "tab" || score > best.score)) best = { kind: "tab", tab, score };
  }
  return best;
}

const isRetired = (sheetName: string) => Object.keys(RETIRED_TABS).some((t) => normalizeHeader(t) === normalizeHeader(sheetName));

/** A tab answering to the sheet's name: our own download's tabs, and the older names a file may still carry. */
export function tabByName(sheetName: string): Tab | undefined {
  const name = normalizeHeader(sheetName);
  return TABS.find((t) => [t.title, ...(t.aliases ?? [])].some((n) => normalizeHeader(n) === name));
}

/**
 * A sheet, by its name and headings together. Our own download names its tabs, and that name wins while the headings
 * don't say otherwise (its "RCN Receipts summary" has the client's file 1 columns, but is ours to upload). The client's
 * sheets have names that say nothing ("Sheet1", "Online" — also an old name of our tally tab): there the headings decide.
 */
export function classifySheet(sheetName: string, headers: string[]): SheetMatch {
  // An older download's retired tab is never read as the live tab it looks like (the old "Cooking Checks" has the
  // columns of "Cooling Checks"): apply.ts says why it is ignored.
  if (isRetired(sheetName)) return { kind: "none" };
  const named = tabByName(sheetName);
  const m = matchHeaders(headers);
  if (named && (m.kind === "none" || (m.kind === "tab" && m.tab.id === named.id))) return { kind: "tab", tab: named, score: m.kind === "tab" ? m.score : 0 };
  if (named && scoreTab(named, headers) >= MIN_SCORE) return { kind: "tab", tab: named, score: scoreTab(named, headers) };
  return m;
}

/** The sheet's tab, from its name and the headings it was read with. */
export function tabOfSheet(sheetName: string, headers: string[]): Tab | undefined {
  const m = classifySheet(sheetName, headers);
  return m.kind === "tab" ? m.tab : undefined;
}

/**
 * A header picker for readWorkbook: the first rows, each tried as the headings, and the one that is most clearly a tab
 * (or a report) taken. A sheet that is neither is left out (0), its name added to `notRead`; a report is said in
 * `notices`.
 */
export function headerPicker(fileLabel: string, notices: string[], notRead: string[] = []) {
  return (sheetName: string, firstRows: string[][]): number => {
    let pick = { row: 0, score: -1 };
    for (const [i, row] of firstRows.slice(0, HEADER_SCAN_ROWS).entries()) {
      const m = classifySheet(sheetName, row);
      if (m.kind === "report") {
        notices.push(`${m.file}: no need to upload this one, the app makes it from ${m.madeFrom.replace(/^(\d+)/, "file $1")}.`);
        return 0;
      }
      if (m.kind === "tab" && m.score > pick.score) pick = { row: i + 1, score: m.score };
    }
    if (pick.row) return pick.row;
    // An older download's retired tab: apply.ts says why it is ignored. Its headings are on row 1.
    if (isRetired(sheetName)) return 1;
    notRead.push(sheetName);
    return 0;
  };
}

/**
 * The files of one upload as one workbook: each file read with the header picker, its sheets named "file › sheet" when
 * there are several files, so every message says which file it means. A file's second sheet with the same columns (file
 * 18's Print form copies its tally) is left out: only the one most like the file's tab is read.
 */
export async function readProductionFiles(files: { name: string; buffer: Buffer | ArrayBuffer }[]): Promise<ParsedWorkbook> {
  const sheets = new Map<string, ParsedSheet>();
  const notices: string[] = [];
  const details: string[] = [];
  for (const file of files) {
    const notRead: string[] = [];
    const wb = await readWorkbook(file.buffer, { headerRow: headerPicker(file.name, notices, notRead) });
    notices.push(...wb.notices);
    if (notRead.length) details.push(`${file.name}: sheet${notRead.length > 1 ? "s" : ""} ${notRead.map((n) => `"${n.trim()}"`).join(", ")} not read (summaries, charts or print forms, or a file not in the app yet).`);
    const best = new Map<string, { sheet: ParsedSheet; score: number }>();
    for (const sheet of wb.sheets.values()) {
      const m = classifySheet(sheet.name, sheet.headers);
      const id = m.kind === "tab" ? m.tab.id : `name:${sheet.name}`;
      const score = m.kind === "tab" ? m.score : 0;
      const had = best.get(id);
      if (had && had.score >= score) { details.push(`${file.name}: sheet "${sheet.name}" not read, it repeats "${had.sheet.name}".`); continue; }
      if (had) details.push(`${file.name}: sheet "${had.sheet.name}" not read, it repeats "${sheet.name}".`);
      best.set(id, { sheet, score });
    }
    for (const { sheet } of best.values()) {
      const name = files.length > 1 ? `${file.name.replace(/\.xlsx$/i, "")} › ${sheet.name}` : sheet.name;
      sheets.set(name, { ...sheet, name });
    }
  }
  return { sheets, notices, details };
}
