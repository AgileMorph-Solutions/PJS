/**
 * Client change, Oct 2026: "Hide price/amount fields from the Warehouse In-Charge and show them to the Branch Manager."
 * What must hold: nothing the Incharge receives carries a price or an amount (truck, list, approvals, export); the Incharge can't
 * write them by any route (form, stage write, upload); Price Approval sets the price directly, without approval (24 Dec 2026: no
 * longer the Branch Manager, who still sees it); Admin keeps seeing everything; and the GRN lock still waits for the price the Incharge can't see.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import ExcelJS from "exceljs";
import { PrismaClient } from "@prisma/client";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth/password.js";
import { setStageFields } from "../src/services/receipts.js";
import { ensureBin, truckToGrn } from "./helpers/truckToGrn.js";
import { siteBinStock } from "../src/services/binStock.js";
import { downloadWorkbook, previewWorkbook, sectionFor } from "../src/services/workbook.js";

const prisma = new PrismaClient();
const app = buildApp();
const PW = "test-password-1";
const SITE = "PVX";
const MINE = "PVX-SUP-A";
const NOT_MINE = "PVX-SUP-B";
const cookies: Record<string, string> = {};
const ids: Record<string, string> = {};
const GRN = "GRN Weight (kept separate from Gross/Net/Paid)";

async function cleanup() {
  await prisma.branchManagerSupplier.deleteMany({ where: { supplierCode: { startsWith: "PVX" } } });
  await prisma.formSubmission.deleteMany({ where: { receipt: { warehouse: SITE } } });
  await prisma.receipt.deleteMany({ where: { warehouse: SITE } });
  await prisma.supplier.deleteMany({ where: { code: { startsWith: "PVX" } } });
  await prisma.bin.deleteMany({ where: { warehouseName: SITE } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "pvx-" } } });
  await prisma.warehouse.deleteMany({ where: { name: SITE } });
}
async function login(key: string, role: string, warehouse: string | null) {
  const u = await prisma.user.create({ data: { username: `pvx-${key}`, displayName: key, role, warehouse, passwordHash: hashPassword(PW) } });
  ids[key] = u.id;
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: `pvx-${key}`, password: PW } });
  cookies[key] = String(res.headers["set-cookie"]).split(";")[0]!;
}
const call = (who: string, method: "GET" | "POST" | "PUT" | "PATCH", url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as object | undefined, headers: { cookie: cookies[who]!, ...(payload ? { "content-type": "application/json" } : {}) } });

/** A truck ready for its GRN: every phase before it done, as the phase gates require; the weight and price are the GRN's own. */
let bin: string;
async function truck(lba: string) {
  return truckToGrn({ warehouse: SITE, actor: { id: ids.admin! }, bin, supplierName: lba, lbaCode: lba });
}
const hasMoney = (stageData: Record<string, Record<string, string>>) => Boolean(stageData["n-grn"] && ("PRICE" in stageData["n-grn"] || "AMOUNT" in stageData["n-grn"]));

let mine: string;
let notMine: string;
beforeAll(async () => {
  await cleanup();
  await prisma.warehouse.create({ data: { name: SITE, kind: "REGIONAL_CENTRAL", type: "UNIT", code: "PVX" } });
  await prisma.supplier.createMany({ data: [{ code: MINE, name: "PVX A" }, { code: NOT_MINE, name: "PVX B" }] });
  await login("admin", "admin", null);
  await login("wi", "warehouse_incharge", SITE);
  await login("bm", "branch_manager", SITE);
  await login("pa", "price_approver", SITE);
  bin = await ensureBin(prisma, SITE);
  mine = await truck(MINE);
  notMine = await truck(NOT_MINE);
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
  await app.close();
});

describe("Price Approval sets the price", () => {
  it("directly, with no approval; the amount follows (price × paid weight)", async () => {
    const res = await call("pa", "PUT", `/api/receipts/${mine}/price`, { price: "470" });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.stageData["n-grn"]).toMatchObject({ PRICE: "470", AMOUNT: "19158140" });
    expect(await prisma.formSubmission.count({ where: { receiptId: mine } })).toBe(0);
  });

  it("and nobody else but an Admin; and only as a real price", async () => {
    for (const who of ["bm", "wi"]) expect((await call(who, "PUT", `/api/receipts/${notMine}/price`, { price: "470" })).statusCode, who).toBe(403);
    const bad = await call("pa", "PUT", `/api/receipts/${mine}/price`, { price: "abc" });
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error).toMatch(/number above 0/);
  });

  it("neither they nor the Branch Manager have a form to submit", async () => {
    for (const who of ["bm", "pa"]) {
      expect((await call(who, "POST", `/api/receipts/${mine}/submissions`, { values: { "n-gate": { "VEHICLE NO.": "X" } } })).statusCode, who).toBe(403);
    }
  });
});

describe("the Warehouse Incharge never sees or writes a price", () => {
  it("not on the truck, not in the list, not in the truck's links; Admin, Price Approval and the Branch Manager do", async () => {
    const one = (await call("wi", "GET", `/api/receipts/${mine}`)).json();
    expect(hasMoney(one.data?.stageData ?? one.stageData)).toBe(false);
    const list = (await call("wi", "GET", "/api/receipts")).json();
    const rows = (list.data ?? list) as { id: string; stageData: Record<string, Record<string, string>> }[];
    expect(rows.find((r) => r.id === mine)).toBeTruthy();
    expect(rows.some((r) => hasMoney(r.stageData))).toBe(false);
    for (const who of ["admin", "bm", "pa"]) {
      const r = (await call(who, "GET", `/api/receipts/${mine}`)).json();
      expect((r.data ?? r).stageData["n-grn"]).toMatchObject({ PRICE: "470", AMOUNT: "19158140" });
    }
  });

  it("can't write it by a stage write or by the price route", async () => {
    const write = await call("wi", "PATCH", `/api/receipts/${mine}/stages/n-grn`, { fields: { PRICE: "999" } });
    expect(write.statusCode).toBe(403);
    expect((await call("wi", "PUT", `/api/receipts/${mine}/price`, { price: "999" })).statusCode).toBe(403);
    // Its other GRN field is still the Incharge's to write.
    expect((await call("wi", "PATCH", `/api/receipts/${notMine}/stages/n-grn`, { fields: { [GRN]: "40000" } })).statusCode).toBe(200);
  });

  it("an export leaves the price and amount columns out for the Incharge, not for Admin; an upload of them is ignored", async () => {
    const section = await sectionFor(SITE);
    const headersOf = async (role: "warehouse_incharge" | "admin") => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load((await downloadWorkbook(section, {}, false, role)).buffer as ArrayBuffer);
      return (wb.getWorksheet("Truck Reception")!.getRow(1).values as unknown[]).filter(Boolean).map(String);
    };
    expect(await headersOf("warehouse_incharge")).not.toEqual(expect.arrayContaining(["Price (CFA/kg)"]));
    expect((await headersOf("warehouse_incharge")).some((h) => /Price|Amount/.test(h))).toBe(false);
    expect(await headersOf("admin")).toEqual(expect.arrayContaining(["Price (CFA/kg)", "Amount (CFA)"]));

    // The Admin's file, price column and all, uploaded by the Incharge with a changed price: the column is ignored and said so.
    const adminFile = await downloadWorkbook(section, {}, false, "admin");
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(adminFile.buffer as ArrayBuffer);
    const ws = wb.getWorksheet("Truck Reception")!;
    const header = (ws.getRow(1).values as unknown[]).map(String);
    const priceCol = header.indexOf("Price (CFA/kg)");
    ws.eachRow((row, n) => { if (n > 1) row.getCell(priceCol).value = 1; });
    const buffer = Buffer.from(await wb.xlsx.writeBuffer());
    const preview = await previewWorkbook({ id: ids.wi!, role: "warehouse_incharge" }, section, buffer, "pvx.xlsx");
    expect(preview.notices.join(" ")).toMatch(/"Price \(CFA\/kg\)".*ignored/);
    expect(preview.totalChanged).toBe(0);
  });
});

describe("the GRN lock", () => {
  it("still waits for the price: the Incharge's GRN quantity locks a truck whose price Price Approval set", async () => {
    expect((await prisma.receipt.findUniqueOrThrow({ where: { id: mine } })).lockedAt).toBeNull();
    const res = await call("wi", "PATCH", `/api/receipts/${mine}/stages/n-grn`, { fields: { [GRN]: "40762" } });
    expect(res.statusCode).toBe(200);
    expect((await prisma.receipt.findUniqueOrThrow({ where: { id: mine } })).lockedAt).not.toBeNull();
    const late = await call("pa", "PUT", `/api/receipts/${mine}/price`, { price: "480" });
    expect(late.statusCode).toBe(422);
  });

  // User, 24 Dec 2026: the Bin must show in production once the GRN is done, not after every reception step.
  it("a GRN weight with no price puts the Lot in its Bin's stock, and leaves the record open", async () => {
    const stock = await siteBinStock([SITE]);
    expect(stock.get(bin)?.lots.map((l) => l.receiptId)).toEqual(expect.arrayContaining([mine, notMine]));
    expect((await prisma.receipt.findUniqueOrThrow({ where: { id: notMine } })).lockedAt).toBeNull();
  });
});
