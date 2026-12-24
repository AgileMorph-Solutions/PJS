/**
 * The Delivery Plan endpoints through the HTTP layer: who may plan, approve and link, that a
 * warehouse is kept to its own plans, and that the whole-warehouse plan view (which isn't filtered
 * per supplier) never reaches a Branch Manager or QFS Officer. The arithmetic itself is covered in
 * the contract's deliveryPlan.test.ts and systemIds.test.ts; this is the wiring around it.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth/password.js";
import { createReceipt, setBranch, setStageFields } from "../src/services/receipts.js";

const prisma = new PrismaClient();
const app = buildApp();
const PW = "test-password-1";
const P = "dprtest-";
const SITE = "DPRTEST-SITE";
const OTHER = "DPRTEST-OTHER";
const cookies: Record<string, string> = {};

async function mkUser(key: string, role: string, warehouse: string | null) {
  await prisma.user.create({ data: { username: P + key, displayName: key, role, warehouse, passwordHash: hashPassword(PW) } });
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: P + key, password: PW } });
  expect(res.statusCode, `login ${key}`).toBe(200);
  cookies[key] = String(res.headers["set-cookie"]).split(";")[0]!;
}
const as = (u: string, method: "GET" | "POST" | "PATCH", url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as any, headers: { cookie: cookies[u]! } });

async function cleanup() {
  await prisma.receipt.deleteMany({ where: { warehouse: { in: [SITE, OTHER] } } });
  await prisma.deliveryPlan.deleteMany({ where: { destinationWarehouse: { in: [SITE, OTHER] } } });
  await prisma.user.deleteMany({ where: { username: { startsWith: P } } });
  await prisma.warehouse.deleteMany({ where: { name: { in: [SITE, OTHER] } } });
}

beforeAll(async () => {
  await cleanup();
  await prisma.warehouse.create({ data: { name: SITE, kind: "REGIONAL_CENTRAL", type: "UNIT", code: "DPR1" } });
  await prisma.warehouse.create({ data: { name: OTHER, kind: "REGIONAL_CENTRAL", type: "UNIT", code: "DPR2" } });
  await mkUser("wi", "warehouse_incharge", SITE);
  await mkUser("wiOther", "warehouse_incharge", OTHER);
  await mkUser("bm", "branch_manager", SITE);
  await mkUser("qfs", "qfs_officer", SITE);
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
});

describe("delivery plan routes", () => {
  let planId: string;
  let truck: string;

  it("an incharge plans a delivery into their own warehouse (named or not), never into another", async () => {
    const plan = {
      supplierName: "Route Supplier", supplierCode: "LBA-RT", expectedQuantityKg: 40000, expectedTrucks: 2,
      expectedArrivalDate: "2031-05-01", expectedDeliveryEnd: "2031-05-31",
    };
    expect((await as("wi", "POST", "/api/delivery-plans", { ...plan, destinationWarehouse: OTHER })).statusCode).toBe(403);
    const res = await as("wi", "POST", "/api/delivery-plans", plan); // no destination: their own
    expect(res.statusCode).toBe(201);
    planId = res.json().id;
    expect(res.json()).toMatchObject({ id: "DP-DPR1-2031-001", destinationWarehouse: SITE, status: "planned", progress: { arrivals: 0, remainingKg: 40000 } });
  });

  it("needs an expected quantity to make a plan, and won't let it be emptied afterwards; an older plan without one can still be edited", async () => {
    const base = { supplierName: "Qty Supplier", expectedArrivalDate: "2031-07-01" };
    for (const bad of [undefined, "", "0", null]) {
      const res = await as("wi", "POST", "/api/delivery-plans", { ...base, expectedQuantityKg: bad });
      expect(res.statusCode, `quantity ${String(bad)}`).toBe(422);
      expect(res.json().error).toMatch(/expected quantity/i);
    }
    expect((await as("wi", "PATCH", `/api/delivery-plans/${planId}`, { expectedQuantityKg: "" })).statusCode).toBe(422);
    expect((await as("wi", "PATCH", `/api/delivery-plans/${planId}`, { expectedQuantityKg: 45000 })).statusCode).toBe(200);

    const older = (await as("wi", "POST", "/api/delivery-plans", { ...base, expectedQuantityKg: 1000 })).json().id;
    await prisma.deliveryPlan.update({ where: { id: older }, data: { expectedQuantityKg: null } }); // as a plan made before the rule
    const edit = await as("wi", "PATCH", `/api/delivery-plans/${older}`, { expectedQuantityKg: null, remarks: "still editable" });
    expect(edit.statusCode).toBe(200);
    expect(edit.json().remarks).toBe("still editable");
  });

  it("a warehouse can't read or change another warehouse's plan", async () => {
    expect((await as("wiOther", "GET", `/api/delivery-plans/${planId}`)).statusCode).toBe(403);
    expect((await as("wiOther", "PATCH", `/api/delivery-plans/${planId}`, { remarks: "x" })).statusCode).toBe(403);
    expect((await as("wiOther", "GET", "/api/delivery-plans")).json()).toEqual([]);
  });

  it("an unplanned truck can be linked to the plan afterwards, and the plan then counts it", async () => {
    truck = (await as("wi", "POST", "/api/receipts", { warehouse: SITE, arrivalDate: "2031-05-03" })).json().id;
    await as("wi", "PATCH", `/api/receipts/${truck}`, { lbaCode: "LBA-RT" });
    expect((await as("wi", "GET", `/api/receipts/${truck}/plan-info`)).json()).toMatchObject({ type: "unplanned", planLinkStatus: "not_planned", approval: "pending" });

    const linked = await as("wi", "POST", `/api/receipts/${truck}/delivery-plan`, { deliveryPlanId: planId });
    expect(linked.statusCode).toBe(200);
    expect(linked.json()).toMatchObject({ deliveryPlanId: planId, planLinkStatus: "linked_later", type: "planned" });
    expect((await as("wi", "GET", `/api/delivery-plans/${planId}`)).json()).toMatchObject({ status: "partially_received", receiptIds: [truck] });
  });

  it("refuses a second link with a 422 and a plain reason, and a missing plan id with a 400", async () => {
    const again = await as("wi", "POST", `/api/receipts/${truck}/delivery-plan`, { deliveryPlanId: planId });
    expect(again.statusCode).toBe(422);
    expect(again.json().error).toMatch(/already linked/);
    expect((await as("wi", "POST", `/api/receipts/${truck}/delivery-plan`, {})).statusCode).toBe(400);
  });

  it("approving an exception is recorded against the signed-in user; approving a planned truck is refused", async () => {
    const odd = (await as("wi", "POST", "/api/receipts", { warehouse: SITE, arrivalDate: "2031-05-04" })).json().id;
    const ok = await as("wi", "POST", `/api/receipts/${odd}/exception-approval`, { note: "Called the supplier" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ approval: "approved", approvedBy: "wi", approvalNote: "Called the supplier" });
    expect((await as("wi", "POST", `/api/receipts/${truck}/exception-approval`, {})).statusCode).toBe(422);
  });

  it("the plan view is closed to the QFS Officer; the Branch Manager reads it, and approves no exception", async () => {
    for (const [u, status] of [["bm", 200], ["qfs", 403]] as const) {
      expect((await as(u, "GET", "/api/receipts/plan-info")).statusCode, `${u} plan-info`).toBe(status);
      expect((await as(u, "GET", `/api/receipts/${truck}/plan-info`)).statusCode, `${u} one plan-info`).toBe(status);
      expect((await as(u, "POST", `/api/receipts/${truck}/exception-approval`, {})).statusCode, `${u} approve`).toBe(403);
    }
    expect((await as("qfs", "POST", "/api/delivery-plans", { supplierName: "x" })).statusCode).toBe(403);
    const list = await as("wi", "GET", `/api/receipts/plan-info?warehouse=${encodeURIComponent(SITE)}`);
    expect(list.statusCode).toBe(200);
    expect(list.json().map((r: any) => r.receiptId)).toContain(truck);
  });

  it("the Branch Manager makes and changes plans, at their own warehouse only (24 Dec 2026)", async () => {
    const plan = { supplierName: "BM planned", expectedArrivalDate: "2031-05-20", expectedQuantityKg: 30000 };
    const made = await as("bm", "POST", "/api/delivery-plans", plan);
    expect(made.statusCode, made.body).toBe(201);
    expect(made.json().destinationWarehouse).toBe(SITE);
    const changed = await as("bm", "PATCH", `/api/delivery-plans/${made.json().id}`, { remarks: "Two trucks" });
    expect(changed.statusCode, changed.body).toBe(200);
    expect((await as("bm", "POST", "/api/delivery-plans", { ...plan, destinationWarehouse: "YAKRO FACTORY" })).statusCode).toBe(403);
    await prisma.deliveryPlan.delete({ where: { id: made.json().id } });
  });

  it("cancelling over HTTP needs a reason and records who did it", async () => {
    expect((await as("wi", "PATCH", `/api/delivery-plans/${planId}`, { cancelled: true })).statusCode).toBe(422);
    const res = await as("wi", "PATCH", `/api/delivery-plans/${planId}`, { cancelled: true, cancelReason: "Supplier withdrew" });
    expect(res.json()).toMatchObject({ status: "cancelled", cancelReason: "Supplier withdrew" });
    expect((await prisma.deliveryPlan.findUniqueOrThrow({ where: { id: planId }, include: { canceller: true } })).canceller?.username).toBe(`${P}wi`);
  });
});

describe("delivery plan detail", () => {
  let planId: string;
  let accepted: string;
  let rejected: string;
  let waiting: string;

  beforeAll(async () => {
    planId = (await as("wi", "POST", "/api/delivery-plans", {
      supplierName: "Detail Supplier", supplierCode: "LBA-DT", expectedQuantityKg: 50000, expectedTrucks: 4, expectedArrivalDate: "2031-06-01", expectedDeliveryEnd: "2031-06-30",
    })).json().id;
    const truck = async (veh: string, date: string) => {
      const r = await createReceipt(SITE, date, planId);
      await setStageFields(r.id, "n-gate", { "VEHICLE NO.": veh });
      await setStageFields(r.id, "n-verify", { "SUPPLIERS NAME": "Detail Supplier", "LBA CODE": "LBA-DT" });
      return r.id;
    };
    accepted = await truck("DT-1", "2031-06-05");
    await setBranch(accepted, "n-qfs", "pass");
    await setStageFields(accepted, "n-unload", { "BON SACS (good bags)": "100" });
    await setStageFields(accepted, "n-grn", { "GRN Weight (kept separate from Gross/Net/Paid)": "30000" });
    rejected = await truck("DT-2", "2031-06-06");
    await setBranch(rejected, "n-qfs", "fail", "Moisture too high");
    waiting = await truck("DT-3", "2031-06-07"); // arrived, nothing decided yet
  });

  it("lists every truck with how it was judged: accepted with its GRN kg, rejected with its reason, and one still waiting", async () => {
    const plan = (await as("wi", "GET", `/api/delivery-plans/${planId}`)).json();
    expect(plan.trucks.map((t: any) => t.receiptId)).toEqual([accepted, rejected, waiting]); // arrival order
    expect(plan.trucks[0]).toMatchObject({ vehicleNo: "DT-1", status: "grn_completed", rejected: false, rejectionReason: null, grnKg: 30000, type: "planned" });
    expect(plan.trucks[1]).toMatchObject({ vehicleNo: "DT-2", status: "rejected", rejected: true, rejectionReason: "Moisture too high", grnKg: null, lotNo: null });
    expect(plan.trucks[2]).toMatchObject({ vehicleNo: "DT-3", rejected: false, grnKg: null });
  });

  it("the counts add up to the same trucks the table shows: arrived = accepted + rejected, and the one without a GRN is awaiting it", async () => {
    const { progress, trucks } = (await as("wi", "GET", `/api/delivery-plans/${planId}`)).json();
    expect(progress).toMatchObject({ arrivals: 3, acceptedTrucks: 2, rejectedTrucks: 1, awaitingGrnTrucks: 1, actualKg: 30000 });
    expect(progress.arrivals).toBe(progress.acceptedTrucks + progress.rejectedTrucks);
    expect(trucks).toHaveLength(progress.arrivals);
  });

  it("the list stays lean: totals only, no per-truck records", async () => {
    const row = (await as("wi", "GET", "/api/delivery-plans")).json().find((p: any) => p.id === planId);
    expect(row.trucks).toBeUndefined();
    expect(row.progress).toMatchObject({ arrivals: 3, rejectedTrucks: 1 });
  });
});
