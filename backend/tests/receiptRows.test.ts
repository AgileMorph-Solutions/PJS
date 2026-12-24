/**
 * The list of trucks is read in one hand-built query (services/receiptRows.ts) for speed; a single truck still goes through
 * Prisma's include. If the two ever read a truck differently, a list and that truck's own page would show different figures.
 * So: every truck in the database, plus one with each awkward case, must come out the same both ways.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { STAGE_FIELD_MAP } from "@anagroci/contract/generated/stageFieldMap";
import { createReceipt, listReceipts, setStageFields } from "../src/services/receipts.js";
import { loadReceiptRows } from "../src/services/receiptRows.js";
import { toReceiptRecord } from "../src/serialize.js";
import { RECEIPT_INCLUDE } from "../src/stageStore.js";

const prisma = new PrismaClient();
const SITE = "ROWS-SITE";
const OTHER = "ROWS-OTHER";
const LOT = "ROWS-LOT-1";
const D = "2034-06-06";
let id: string;

async function cleanup() {
  await prisma.receipt.deleteMany({ where: { warehouse: { in: [SITE, OTHER] } } });
  await prisma.transferRequest.deleteMany({ where: { id: "ROWS-BKT" } });
  await prisma.transferLot.deleteMany({ where: { lotNo: LOT } });
  await prisma.bin.deleteMany({ where: { code: "ROWS-BIN" } });
  await prisma.warehouse.deleteMany({ where: { name: { in: [SITE, OTHER] } } });
}

beforeAll(async () => {
  await cleanup();
  await prisma.warehouse.createMany({ data: [{ name: SITE, type: "CENTRAL", code: "RWS1" }, { name: OTHER, type: "UNIT", code: "RWS2" }] });
  id = (await createReceipt(SITE, D)).id;
  await createReceipt(SITE, D); // nothing recorded on it
  await createReceipt(OTHER, D);

  // Every column of every step, with text a careless read would change: blank, "0", trailing zeros, accents, quotes.
  const awkward = ["", "0", "9.50", "44,94", "Sacs déchirés — \"x\"\n'y'", "007"];
  let n = 0;
  for (const [stageId, spec] of Object.entries(STAGE_FIELD_MAP)) {
    const values = Object.fromEntries(spec.fields.map((f) => [f.label, awkward[n++ % awkward.length]!]));
    if (stageId === "n-lot") values["Lot Number"] = LOT;
    await setStageFields(id, stageId, values, { bypassValidation: true });
  }
  // A step started with nothing in it, a decision, several rows of one activity, and a truck from the Unit warehouse.
  await prisma.receiptBranch.createMany({ data: [{ receiptId: id, stageId: "n-qfs", branchId: "pass" }], skipDuplicates: true });
  await prisma.otherActivity.createMany({ data: [{ receiptId: id, seq: 8 }, { receiptId: id, seq: 7 }] });
  await prisma.bin.create({ data: { code: "ROWS-BIN", warehouseName: OTHER, source: "test" } });
  const lot = await prisma.transferLot.create({ data: { lotNo: LOT, warehouse: OTHER, lotDate: D, grossWeightKg: 1010, moisture: 9.5, kor: 47.2, nutCount: 178, bins: { create: [{ binCode: "ROWS-BIN", bags: 10 }] } } });
  const bkt = await prisma.transferRequest.create({ data: { id: "ROWS-BKT", transferDate: D, fromWarehouse: OTHER, toWarehouse: SITE, truckNo: "1 AB", lines: { create: [{ transferLotId: lot.id, bags: 10 }] } }, include: { lines: true } });
  await prisma.receipt.update({ where: { id }, data: { transferLineId: bkt.lines[0]!.id, lockedAt: new Date() } });
});
afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

const byId = (rows: Record<string, unknown>[]) => rows.map(toReceiptRecord).sort((a, b) => (a.id < b.id ? -1 : 1));

describe("the fast read of the truck list", () => {
  it("covers the awkward truck: its steps, its BKT and its lock are all there", async () => {
    const r = byId(await loadReceiptRows([SITE])).find((x) => x.id === id)!;
    expect(Object.keys(r.stageData).length).toBe(Object.keys(STAGE_FIELD_MAP).length);
    expect(r).toMatchObject({ lotNo: LOT, branches: { "n-qfs": "pass" }, transfer: { transferId: "ROWS-BKT", sent: { bags: 10 } } });
    expect(r.lockedAt).toBeTruthy();
    expect(r.timeline.length).toBeGreaterThan(0);
  });

  it("gives exactly what Prisma's include gives, for every truck and for one warehouse's", async () => {
    for (const site of [undefined, [SITE], [SITE, OTHER], ["NO-SUCH-WAREHOUSE"]]) {
      const slow = await prisma.receipt.findMany({ where: site ? { warehouse: { in: site } } : {}, include: RECEIPT_INCLUDE });
      expect(byId(await loadReceiptRows(site))).toEqual(byId(slow));
    }
  });

  it("keeps to the warehouses asked for, oldest first", async () => {
    const mine = await listReceipts([SITE]);
    expect(mine.map((r) => r.warehouse)).toEqual([SITE, SITE]);
    expect(mine[0]!.id).toBe(id);
  });
});
