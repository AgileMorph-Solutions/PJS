/**
 * The floor uploads its own Excel files as they are (10 Dec 2026): each must be taken for the file it is by its headings,
 * since its sheet name says nothing ("Sheet1" is five files, "Online" three) and its headings sit on row 1, 2 or 3. Run
 * over the client's real files in docs/updated-production-files, so a heading they change or a new file that looks like
 * another shows up here, not as rows read into the wrong records. Skipped where the docs aren't mounted (the container).
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readProductionFiles } from "../src/domain/productionWorkbook/recognise.js";
import { tabOfSheet } from "../src/domain/productionWorkbook/recognise.js";
import { TABS } from "../src/domain/productionWorkbook/tabs.js";

const DIR = fileURLToPath(new URL("../../docs/updated-production-files/", import.meta.url));
const title = (id: string) => TABS.find((t) => t.id === id)!.title;

/** Each file up to shelling: the sheet that holds its records, the tab it is, and how many data rows it reads. */
const FILES: [file: string, sheet: string, tab: string][] = [
  ["19.RCN Receipts Tally Sheet.xlsx", "Online", "tally"],
  ["2. Input RCN Quality report.xlsx", "2. Input RCN Quality report", "checks"],
  ["24. Wholes Manual Calibration.xlsx", "Sheet2", "siloChecks"],
  ["6. Cooking Process Report.xlsx", "Sheet1", "cooking"],
  ["17. Cooking Cycles Monitoring report.xlsx", "Online", "entry:cooker_log"],
  ["7. Shelling process Report.xlsx", "Sheet1", "shellingDays"],
  ["23. Shelling Line wise Processing Data.xlsx", "Sheet1", "entry:line_run"],
  ["25.Shelling Frequency Machine Report.xlsx", "Online ", "entry:qc5_frequency"],
  ["13. Shelling Machine Quality Reports.xlsx", "Sheet1", "entry:qc5_capacity"],
  ["11. Shell Waste Sample Report.xlsx", "Report", "entry:qc6"],
];

// The real files are big (file 13 has 31,060 rows): each reads in seconds, not the default 5.
describe.skipIf(!existsSync(DIR))("the client's own files, recognised by their headings", { timeout: 60_000 }, () => {
  for (const [file, sheet, tab] of FILES) {
    it(`${file} is read as ${title(tab)}, from its "${sheet}" sheet and nothing else`, async () => {
      const wb = await readProductionFiles([{ name: file, buffer: readFileSync(DIR + file) }]);
      const read = [...wb.sheets.values()].map((s) => [s.name, tabOfSheet(s.name, s.headers)?.id]);
      expect(read).toEqual([[sheet, tab]]);
      // The headings were found wherever they sit, so the rows are records, not the title or the size band above them.
      const s = wb.sheets.get(sheet)!;
      expect(s.headers).toEqual(expect.arrayContaining([expect.stringMatching(/date/i)]));
    });
  }

  it("the reports the app works out are named as such, never read: 1, 3, 4 and 5", async () => {
    const files = ["1. RCN Receipts.xlsx", "3. RCN Stock Report.xlsx", "4. Calibration Process report.xlsx", "5. Calibrated RCN Silos Stock report.xlsx"];
    const wb = await readProductionFiles(files.map((name) => ({ name, buffer: readFileSync(DIR + name) })));
    expect(wb.sheets.size).toBe(0);
    for (const f of ["1. RCN Receipts", "3. RCN Stock Report", "4. Calibration Process report", "5. Calibrated RCN Silos Stock report"]) {
      expect(wb.notices).toContainEqual(expect.stringContaining(`${f}: no need to upload this one, the app makes it from file`));
    }
  });

  it("several files at once: each sheet named by its file, so every message says which file it means", async () => {
    const files = ["7. Shelling process Report.xlsx", "23. Shelling Line wise Processing Data.xlsx"];
    const wb = await readProductionFiles(files.map((name) => ({ name, buffer: readFileSync(DIR + name) })));
    expect([...wb.sheets.keys()]).toEqual(["7. Shelling process Report › Sheet1", "23. Shelling Line wise Processing Data › Sheet1"]);
    expect([...wb.sheets.values()].map((s) => tabOfSheet(s.name.split(" › ")[1]!, s.headers)?.id)).toEqual(["shellingDays", "entry:line_run"]);
  });

  it("file 2's source bin is its Lot No column (BIN-03B), not its BIN No (the production bin)", async () => {
    const name = "2. Input RCN Quality report.xlsx";
    const wb = await readProductionFiles([{ name, buffer: readFileSync(DIR + name) }]);
    const tab = TABS.find((t) => t.id === "checks")!;
    const byLabel = (h: string) => tab.fields.find((f) => [f.label, ...(f.aliases ?? [])].includes(h));
    const s = [...wb.sheets.values()][0]!;
    expect(byLabel("Lot No")?.key).toBe("binCode");
    expect(byLabel("BIN No")).toMatchObject({ key: "factoryBin", derived: true });
    expect(s.rows.some((r) => r.cells["Lot No"] === "BIN-03B")).toBe(true);
  });
});
