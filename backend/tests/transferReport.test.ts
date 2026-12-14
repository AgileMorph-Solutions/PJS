/**
 * The warehouse's own Transfer to Production Report, uploaded as it is (10 Dec 2026). What must never happen: a bin made
 * from the file, a run started on a bin with no RCN in the app, one bad row stopping the good ones, a second load from the
 * same file uploaded again.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import ExcelJS from "exceljs";
import { PrismaClient } from "@prisma/client";
import { createReceipt, setBranch, setStageFields } from "../src/services/receipts.js";
import { hashPassword } from "../src/auth/password.js";
import { commitTransferReport, previewTransferReport } from "../src/services/production/transferReportUpload.js";
import { startRun } from "../src/services/production/startRun.js";
import { transferRowOf } from "../src/domain/productionWorkbook/transferReport.js";

const prisma = new PrismaClient();
const SITE = "TRP-FACTORY";
const GRN = "GRN Weight (kept separate from Gross/Net/Paid)";
let wi: { id: string; role: "warehouse_incharge" };

async function cleanup() {
  await prisma.rcnIssue.deleteMany({ where: { rcnReceipt: { batch: { warehouse: SITE } } } });
  await prisma.rcnReceipt.deleteMany({ where: { batch: { warehouse: SITE } } });
  await prisma.productionBatch.deleteMany({ where: { warehouse: SITE } });
  await prisma.receipt.deleteMany({ where: { warehouse: SITE } });
  await prisma.bin.deleteMany({ where: { code: { startsWith: "TRP-" } } });
  await prisma.productionWorkbookUpload.deleteMany({ where: { warehouse: SITE } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "trp-" } } });
  await prisma.warehouse.deleteMany({ where: { name: SITE } });
}

async function lotInBin(bin: string, kg: string) {
  const r = await createReceipt(SITE, "2026-04-01");
  await setBranch(r.id, "n-qfs", "pass");
  await setStageFields(r.id, "n-bin", { "Bin Number": bin }, { bypassValidation: true });
  await setStageFields(r.id, "n-grn", { [GRN]: kg, PRICE: "470" }, { bypassValidation: true });
  await setBranch(r.id, "n-drying", "none");
  await setBranch(r.id, "n-xferdec", "production");
}

// The client's sheet, word for word: a title block, then the headers on row 5.
const HEADERS = [
  "SI NO", "Date", "RCN", "Source Bin", "DRY BIN", "Bin Status", "BTM", "KOR-Issued", "Moisture", "Fiche No", "Bag inStock afetr Dry",
  "No of Bag(Issued to Production)", "Avg Bag Wt (Empty  Bag)", "Bag Wt(Empty Bag)", "No of Pallet", "Avg Pallet Wt", "Pallet Weight (Kg)",
  "Gross Wt (After Drying Wt with Jute Bag)", "Net Wt (Without Jute Bag)", "Received By Production(Net Wt)", "Remarks",
];
type Row = (string | number | Date | null)[];
const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
/** The client's first row, BTM 1001: 644 × 0.69 = 444.36, 25 × 71.32 = 1,783, 48,375 − 444.36 = 47,930.64. */
const row = (bin: string, btm: number, over: Partial<Record<string, string | number | null>> = {}): Row => {
  const base: Record<string, string | number | Date | null> = {
    "SI NO": 1, Date: d("2026-04-22"), RCN: "Dry Rcn ", "Source Bin": bin, "DRY BIN": "ana-01", "Bin Status": "Running", BTM: btm,
    "KOR-Issued": 43.12, Moisture: 8.9, "Fiche No": 89770, "Bag inStock afetr Dry": 644, "No of Bag(Issued to Production)": 644,
    "Avg Bag Wt (Empty  Bag)": 0.69, "Bag Wt(Empty Bag)": 444.35999999999996, "No of Pallet": 25, "Avg Pallet Wt": 71.32,
    "Pallet Weight (Kg)": 1782.9999999999998, "Gross Wt (After Drying Wt with Jute Bag)": 48375, "Net Wt (Without Jute Bag)": 47930.64,
    "Received By Production(Net Wt)": 97398, Remarks: null, ...over,
  };
  return HEADERS.map((h) => base[h] ?? null);
};

async function report(rows: Row[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Issued to Production Section");
  ws.addRow(["ANAGROCI"]);
  ws.addRow(["Factory Warehouse RCN Transfer to Production Report"]);
  ws.addRow([]);
  ws.addRow(["", "", "", "", "", "", "", "Quality"]);
  ws.addRow(HEADERS);
  for (const r of rows) ws.addRow(r);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const preview = async (rows: Row[]) => previewTransferReport(wi, SITE, await report(rows), "transfer.xlsx");
const loadsOf = (bin: string) => prisma.rcnReceipt.findMany({ where: { binCode: bin, batch: { warehouse: SITE } }, include: { issue: true }, orderBy: { id: "asc" } });

beforeAll(async () => {
  await cleanup();
  await prisma.warehouse.create({ data: { name: SITE, kind: "FACTORY", type: "CENTRAL", code: "TRP" } });
  // TRP-01 has RCN; TRP-02 is in the master with none; TRP-03 has RCN and was sent on screen. TRP-99 is in no master.
  for (const code of ["TRP-01", "TRP-02", "TRP-03"]) await prisma.bin.create({ data: { code } });
  await lotInBin("TRP-01", "60000");
  await lotInBin("TRP-03", "500000");
  const u = await prisma.user.create({ data: { username: "trp-wi", displayName: "wi", role: "warehouse_incharge", warehouse: SITE, passwordHash: hashPassword("test-password-1") } });
  wi = { id: u.id, role: "warehouse_incharge" };
  await startRun(SITE, u.id, { startDate: "2026-04-20", bins: ["TRP-03"] });
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("a row of the report", () => {
  it("reads as the issue form holds it: the sheet's own formulas aren't typed over, DRY BIN is plain text", () => {
    const cells = Object.fromEntries(HEADERS.map((h, i) => [h, row("TRP-01", 1001)[i]]));
    const r = transferRowOf({ rowNumber: 6, cells }, HEADERS)!;
    expect(r).toMatchObject({ date: "2026-04-22", binCode: "TRP-01", btmNo: "1001", netKg: 47930.64 });
    expect(r.issue).toMatchObject({ rcnType: "Dry RCN", binStatus: "Running", dryBin: "ANA-01", bags: "644", grossKg: "48375", bagsKgTyped: "", palletKgTyped: "", netKgTyped: "" });
  });

  it("keeps a figure that differs from the formula, as typed over", () => {
    const cells = Object.fromEntries(HEADERS.map((h, i) => [h, row("TRP-01", 1001, { "Net Wt (Without Jute Bag)": 47900 })[i]]));
    expect(transferRowOf({ rowNumber: 6, cells }, HEADERS)!.issue.netKgTyped).toBe("47900");
  });
});

describe("the upload", () => {
  const FILE = () => [
    row("TRP-01", 1001),
    row("TRP-01", 1001, { "No of Bag(Issued to Production)": 600, "Bag inStock afetr Dry": 600 }),
    row("TRP-03", 1002, { "Bin Status": "Closed" }),
    row("TRP-03", 1003),
    row("TRP-02", 1004),
    row("TRP-99", 1005),
    row("TRP-01", 1006, { "No of Pallet": null }),
  ];

  it("previews without writing, and names every refused row in plain words", async () => {
    const p = await preview(FILE());
    const s = p.sheets[0]!;
    expect(s).toMatchObject({ rows: 7, created: 4, errorCount: 3 });
    expect(s.errors.map((e) => [e.row, e.message])).toEqual([
      [10, expect.stringMatching(/TRP-02 has no RCN in the app/)],
      [11, expect.stringMatching(/TRP-99 isn't in Masters › Bins/)],
      [12, "Enter the pallets."],
    ]);
    expect(p.notices).toEqual(["1 bin will be sent to production: TRP-01."]);
    expect(p.details.some((x) => /Not read: KOR-Issued, Moisture/.test(x))).toBe(true);
    expect(await loadsOf("TRP-01")).toHaveLength(0);
    expect(await prisma.productionBatchBin.count({ where: { binCode: "TRP-01" } })).toBe(0);
    // Never a bin from the file.
    expect(await prisma.bin.count({ where: { code: "TRP-99" } })).toBe(0);
  });

  it("warns, never refuses: the same BTM twice, a bin sent from after it closed, more RCN sent than the bin has", async () => {
    const w = (await preview(FILE())).sheets[0]!.warnings.map((x) => x.message);
    expect(w).toContainEqual(expect.stringMatching(/^BTM 1001 is on 2 rows/));
    expect(w).toContainEqual(expect.stringMatching(/^TRP-03 was marked Closed on row 8/));
    expect(w).toContainEqual(expect.stringMatching(/^The file sends 95,861 kg from TRP-01, but the app has 60,000 kg in it/));
  });

  it("saves the good rows and skips the bad ones: a run per new bin, a load and its issue per row", async () => {
    const r = await commitTransferReport(wi, (await preview(FILE())).token);
    expect(r).toMatchObject({ totalCreated: 4, totalUpdated: 0, skipped: 3 });
    const runs = await prisma.productionBatchBin.findMany({ where: { batch: { warehouse: SITE } }, orderBy: { binCode: "asc" } });
    expect(runs.map((b) => b.binCode)).toEqual(["TRP-01", "TRP-03"]);
    const loads = await loadsOf("TRP-01");
    expect(loads.map((l) => [l.btmNo, l.date, l.issue?.bags, l.issue?.dryBin])).toEqual([["1001", "2026-04-22", "644", "ANA-01"], ["1001", "2026-04-22", "600", "ANA-01"]]);
    expect(await loadsOf("TRP-03")).toHaveLength(2);
    expect(await loadsOf("TRP-02")).toHaveLength(0);
    expect(await prisma.productionWorkbookUpload.count({ where: { warehouse: SITE, uploadedById: wi.id } })).toBe(1);
  });

  it("the same file again changes nothing and makes no second load; a corrected value is changed on its own load", async () => {
    const again = (await preview(FILE())).sheets[0]!;
    expect(again).toMatchObject({ created: 0, changed: 0, unchanged: 4, errorCount: 3 });
    const fixed = FILE();
    fixed[1] = row("TRP-01", 1001, { "No of Bag(Issued to Production)": 610, "Bag inStock afetr Dry": 610 });
    await commitTransferReport(wi, (await preview(fixed)).token);
    const loads = await loadsOf("TRP-01");
    expect(loads.map((l) => l.issue?.bags)).toEqual(["644", "610"]);
  });
});
