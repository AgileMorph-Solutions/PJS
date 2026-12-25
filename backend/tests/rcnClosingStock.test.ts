/**
 * The Dashboard's RCN closing stock at a Unit warehouse, as served (15 Dec 2026, user: "how much goes to factory, we need to
 * track that in unit warehouse"): RCN leaves the warehouse when its truck does. A lot weighed out of its Bins is still the
 * warehouse's stock until its BKT is dispatched; a put-back moves nothing out; each truck takes out exactly what it carried.
 * On throwaway warehouses with empty Bins, so every figure is this file's own (the Bins go below zero, shown as they are).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "../src/db.js";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth/password.js";
import { createTransferLot, putBackTransferLot, weighTransferLot } from "../src/services/transferLots.js";
import { createTransfer, dispatchTransfer } from "../src/services/transfers.js";
import { rcnClosingStockAt } from "../src/services/rcnClosingStock.js";

const app = buildApp();
const U = "RCSTEST-UNIT", C = "RCSTEST-CENTRAL";
const BIN_A = "RCSTEST-U-A", BIN_B = "RCSTEST-U-B";
const PW = "test-password-1";
const today = new Date().toISOString().slice(0, 10);
const CREW = { whReceiptNo: "9101", transporter: "KONE & FILS", driver: "Kone" };
let phone = 303040500;

async function cleanup() {
  await prisma.transferRequest.deleteMany({ where: { OR: [{ fromWarehouse: { in: [U, C] } }, { toWarehouse: { in: [U, C] } }] } });
  await prisma.transferLotReturn.deleteMany({ where: { lot: { warehouse: U } } });
  await prisma.transferLot.deleteMany({ where: { warehouse: U } });
  await prisma.changeLog.deleteMany({ where: { user: { username: { startsWith: "rcstest-" } } } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "rcstest-" } } });
  await prisma.bin.deleteMany({ where: { code: { in: [BIN_A, BIN_B] } } });
  await prisma.warehouse.deleteMany({ where: { name: { in: [U, C] } } });
}

/** A truck to the Central warehouse with these bags of the lot, dispatched now at its pieces' net + 1 kg a bag. */
async function truck(lotId: number, bags: number, truckNo: string, dispatch = true) {
  const t = await createTransfer({ transferDate: today, fromWarehouse: U, toWarehouse: C, lines: [{ transferLotId: lotId, bags }] });
  if (!dispatch) return t;
  const gross = t.lines.reduce((a, l) => a + (l.netWeightKg ?? 0) + (l.bags ?? 0), 0);
  return dispatchTransfer(t.id, { ...CREW, driverPhone: String(++phone).padStart(10, "0"), transferFicheNo: String(88500000 + phone % 100000), truckNo, dispatchedGrossKg: gross });
}

const stock = () => rcnClosingStockAt([U]);
const binKg = async () => Object.fromEntries((await stock()).bins.map((b) => [b.binCode, b.kg]));

beforeAll(async () => {
  await cleanup();
  await prisma.warehouse.create({ data: { name: U, kind: "REGIONAL_CENTRAL", type: "UNIT", code: "RCSU" } });
  await prisma.warehouse.create({ data: { name: C, kind: "FACTORY", type: "CENTRAL", code: "RCSC" } });
  await prisma.bin.createMany({ data: [{ code: BIN_A, warehouseName: U, source: "test" }, { code: BIN_B, warehouseName: U, source: "test" }] });
  await prisma.user.create({ data: { username: "rcstest-unit", displayName: "unit", role: "warehouse_incharge", warehouse: U, passwordHash: hashPassword(PW) } });
});
afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

describe("RCN closing stock at a Unit warehouse: it leaves when its truck does", () => {
  it("follows one lot from weighing to its last truck, the total moving only when a truck leaves", async () => {
    // 300 bags from A, 200 from B, 41,500 kg on the scale: 41,000 kg net, 24,600 / 16,400 by bags.
    const made = await createTransferLot({ warehouse: U, lotDate: today, bins: [{ binCode: BIN_A, bags: 300 }, { binCode: BIN_B, bags: 200 }] });
    const lot = await weighTransferLot(made.id, { grossWeightKg: "41500", moisture: "9", goodKernelG: "243", immatureG: "4", spottedG: "22", nutCount: "180" });

    // Weighed: out of the Bins, still in the warehouse.
    let s = await stock();
    expect(await binKg()).toEqual({ [BIN_A]: -24_600, [BIN_B]: -16_400 });
    expect(s.totalKg).toBe(0);
    expect(s.waiting).toEqual([{ warehouse: U, lotId: lot.id, lotNo: lot.lotNo, bags: 500, kg: 41_000 }]);
    expect(s.sends).toEqual([]);

    // On a BKT not dispatched yet: nothing has left.
    const waitingTruck = await truck(lot.id, 300, "RCS-1", false);
    expect((await stock()).totalKg).toBe(0);

    // Dispatched: the warehouse is 24,600 kg lighter, and the truck says so.
    const first = await dispatchTransfer(waitingTruck.id, { ...CREW, driverPhone: String(++phone).padStart(10, "0"), transferFicheNo: String(88500000 + phone % 100000), truckNo: "RCS-1", dispatchedGrossKg: 24_900 });
    s = await stock();
    expect(s.totalKg).toBe(-24_600);
    expect(s.waiting).toEqual([{ warehouse: U, lotId: lot.id, lotNo: lot.lotNo, bags: 200, kg: 16_400 }]);
    expect(s.sends).toEqual([{
      warehouse: U, transferId: first.id, date: today, sentKg: 24_600, differenceKg: 0, balanceAfterKg: -24_600,
      truckNo: first.truckNo, toWarehouse: C, bags: 300, loaded: [lot.lotNo],
    }]);

    // 150 bags put back, weighed 12,250 kg: into Bin B, out of the lot. The warehouse holds what it held.
    await putBackTransferLot(lot.id, { binCode: BIN_B, bags: 150, netWeightKg: "12250" });
    s = await stock();
    expect(await binKg()).toEqual({ [BIN_A]: -24_600, [BIN_B]: -4_150 });
    expect(s.totalKg).toBe(-24_600);
    expect(s.waiting).toEqual([{ warehouse: U, lotId: lot.id, lotNo: lot.lotNo, bags: 50, kg: 4_150 }]);

    // The last 50 bags leave at their share, 4,100 kg: the lot is gone, and the 50 kg the scales don't agree on goes with it.
    const second = await truck(lot.id, 50, "RCS-2");
    s = await stock();
    expect(s.waiting).toEqual([]);
    expect(s.totalKg).toBe(-28_750);
    expect(s.sends.map((t) => [t.transferId, t.truckNo, t.bags, t.sentKg, t.differenceKg, t.balanceAfterKg])).toEqual([
      [second.id, second.truckNo, 50, 4_100, -50, -28_750],
      [first.id, first.truckNo, 300, 24_600, 0, -24_600],
    ]);
    // Shown on its own, never as RCN sent: 24,600 + 4,100 on trucks and 12,250 put back are 50 kg short of the 41,000 weighed.
    expect(s.differences).toEqual([{
      warehouse: U, lotId: lot.id, lotNo: lot.lotNo, date: today, weighedKg: 41_000, onTrucksKg: 28_700, putBackKg: 12_250, differenceKg: -50, transferId: second.id,
    }]);
    // The newest line always equals the total shown above it; nothing is issued to production at a Unit warehouse.
    expect(s.sends[0]!.balanceAfterKg).toBe(s.totalKg);
    expect(s.issues).toEqual([]);
  });

  it("serves it to the warehouse's own Incharge", async () => {
    const login = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: "rcstest-unit", password: PW } });
    const cookie = String(login.headers["set-cookie"]).split(";")[0]!;
    const res = await app.inject({ method: "GET", url: "/api/rcn-closing-stock", headers: { cookie } });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ warehouses: [U], totalKg: -28_750, waiting: [], sends: [{ truckNo: "RCS2", bags: 50 }, { truckNo: "RCS1", bags: 300 }] });
    // Not the Central warehouse's: a BKT coming in is that warehouse's send, never the receiver's.
    expect((await rcnClosingStockAt([C])).sends).toEqual([]);
  });
});
