/**
 * Price Approval corrects reception details (user, 25 Dec 2026): they send corrected values with a reason; the Warehouse Incharge
 * of that truck's warehouse sees them on Approvals and approves or rejects. What must hold: nothing on the truck changes before
 * the approval; the reason is required and kept; only correctable fields go (never the price, the LBA code or a calculation); only
 * the truck's own warehouse is involved; an approval applies even on a locked record, records who asked, who approved and why,
 * and refuses to overwrite a value someone changed after the correction was sent.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth/password.js";
import { ensureBin, truckToGrn, GRN_WEIGHT } from "./helpers/truckToGrn.js";

const prisma = new PrismaClient();
const app = buildApp();
const PW = "test-password-1";
const SITE = "RCX";
const OTHER = "RCX-OTHER";
const LOADED = "Loaded truck weight (kg)";
const VEHICLE = "VEHICLE NO.";
const cookies: Record<string, string> = {};
const ids: Record<string, string> = {};

async function cleanup() {
  await prisma.formSubmission.deleteMany({ where: { receipt: { warehouse: { in: [SITE, OTHER] } } } });
  await prisma.receipt.deleteMany({ where: { warehouse: { in: [SITE, OTHER] } } });
  await prisma.bin.deleteMany({ where: { warehouseName: { in: [SITE, OTHER] } } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "rcx-" } } });
  await prisma.warehouse.deleteMany({ where: { name: { in: [SITE, OTHER] } } });
}
async function login(key: string, role: string, warehouse: string | null) {
  const u = await prisma.user.create({ data: { username: `rcx-${key}`, displayName: key, role, warehouse, passwordHash: hashPassword(PW) } });
  ids[key] = u.id;
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: `rcx-${key}`, password: PW } });
  cookies[key] = String(res.headers["set-cookie"]).split(";")[0]!;
}
const call = (who: string, method: "GET" | "POST" | "PUT" | "PATCH", url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as object | undefined, headers: { cookie: cookies[who]!, ...(payload ? { "content-type": "application/json" } : {}) } });
const stageData = async (id: string) => {
  const r = (await call("pa", "GET", `/api/receipts/${id}`)).json();
  return (r.data ?? r).stageData as Record<string, Record<string, string>>;
};
const correct = (who: string, id: string, values: unknown, message?: string) =>
  call(who, "POST", `/api/receipts/${id}/corrections`, { values, message });

let bin: string;
const truck = () => truckToGrn({ warehouse: SITE, actor: { id: ids.admin! }, bin });

beforeAll(async () => {
  await cleanup();
  await prisma.warehouse.create({ data: { name: SITE, kind: "REGIONAL_CENTRAL", type: "UNIT", code: "RCX" } });
  await prisma.warehouse.create({ data: { name: OTHER, kind: "REGIONAL_CENTRAL", type: "UNIT", code: "RCO" } });
  // The town truckToGrn records; a real one, so it may already be there and is never deleted.
  await prisma.origin.upsert({ where: { name: "DIANRA" }, create: { name: "DIANRA", source: "test" }, update: {} });
  await login("admin", "admin", null);
  await login("wi", "warehouse_incharge", SITE);
  await login("pa", "price_approver", SITE);
  await login("bm", "branch_manager", SITE);
  await login("otherwi", "warehouse_incharge", OTHER);
  await login("otherpa", "price_approver", OTHER);
  bin = await ensureBin(prisma, SITE);
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
  await app.close();
});

describe("sending a correction", () => {
  it("is kept for the Incharge with the reason and what was recorded, and changes nothing on the truck", async () => {
    const id = await truck();
    const plate = (await stageData(id))["n-gate"]![VEHICLE]!;
    const res = await correct("pa", id, { "n-gross": { [LOADED]: "57300" }, "n-gate": { [VEHICLE]: "827KT01" } }, "Ticket shows 57,300 kg");
    expect(res.statusCode).toBe(201);
    expect((await stageData(id))["n-gross"]![LOADED]).toBe("56300");

    const list = (await call("wi", "GET", `/api/submissions?status=submitted&receiptId=${id}`)).json();
    const [sub] = (list.data ?? list) as { formId: string; message: string; values: unknown; previousValues: unknown; submittedBy: string }[];
    expect(sub).toMatchObject({
      formId: "reception-correction", message: "Ticket shows 57,300 kg", submittedBy: "pa",
      values: { "n-gross": { [LOADED]: "57300" }, "n-gate": { [VEHICLE]: "827KT01" } },
      previousValues: { "n-gross": { [LOADED]: "56300" }, "n-gate": { [VEHICLE]: plate } },
    });
  });

  it("needs a reason, a changed value, and correctable fields only", async () => {
    const id = await truck();
    expect((await correct("pa", id, { "n-gross": { [LOADED]: "57300" } })).json().error).toMatch(/why/);
    expect((await correct("pa", id, { "n-gross": { [LOADED]: "56300" } }, "same")).json().error).toMatch(/already recorded/);
    for (const values of [{ "n-grn": { PRICE: "500" } }, { "n-verify": { "LBA CODE": "X" } }, { "n-gross": { "GROSS WT KGS": "1" } }, { "n-qfs": { KOR: "50" } }]) {
      expect((await correct("pa", id, values, "why")).statusCode, JSON.stringify(values)).toBe(422);
    }
    expect((await correct("pa", id, { "n-gate": { [VEHICLE]: "  " } }, "why")).statusCode).toBe(422);
  });

  it("changes a recorded value only: an empty field is the Incharge's to fill in", async () => {
    const id = await truck();
    const res = await correct("pa", id, { "n-gate": { REMARKS: "Gate note" } }, "why");
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatch(/isn't recorded on this truck yet/);
  });

  it("refuses a value the reception's field rules say can't be right, and takes one that is only unusual", async () => {
    const id = await truck();
    const bad = await correct("pa", id, { "n-gross": { [LOADED]: "abc" } }, "why");
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error).toMatch(/must be a number/);
    expect((await correct("pa", id, { "n-gross": { [LOADED]: "0" } }, "why")).statusCode).toBe(422);
    // Outside the usual range warns at reception, so it can be sent: the Incharge sees the warning.
    expect((await correct("pa", id, { "n-gross": { [LOADED]: "90000" } }, "the ticket says so")).statusCode).toBe(201);
  });

  it("refuses a fiche number another truck has, when it is sent rather than at approval", async () => {
    const [id, other] = [await truck(), await truck()];
    const taken = (await stageData(other))["n-verify"]!.FICHE!;
    const res = await correct("pa", id, { "n-verify": { FICHE: taken } }, "why");
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatch(/Invalid fiche/);
  });

  it("one at a time per truck", async () => {
    const id = await truck();
    expect((await correct("pa", id, { "n-gate": { [VEHICLE]: "827KT01" } }, "first")).statusCode).toBe(201);
    expect((await correct("pa", id, { "n-gate": { [VEHICLE]: "AA459KL03" } }, "second")).json().error).toMatch(/already waiting/);
  });

  it("is Price Approval's, at the truck's own warehouse", async () => {
    const id = await truck();
    for (const who of ["wi", "bm", "otherpa"]) expect((await correct(who, id, { "n-gate": { [VEHICLE]: "827KT01" } }, "why")).statusCode, who).toBe(403);
  });
});

describe("the Warehouse Incharge decides", () => {
  it("approving applies the values, recalculates what follows them, and logs who asked, who approved and why", async () => {
    const id = await truck();
    await correct("pa", id, { "n-gross": { [LOADED]: "57300" } }, "Ticket shows 57,300 kg");
    const [sub] = (await prisma.formSubmission.findMany({ where: { receiptId: id } }));
    // Another warehouse's Incharge can't decide it.
    expect((await call("otherwi", "POST", `/api/submissions/${sub!.id}/approve`)).statusCode).toBe(403);
    expect((await call("wi", "POST", `/api/submissions/${sub!.id}/approve`)).statusCode).toBe(200);

    const data = await stageData(id);
    expect(data["n-gross"]).toMatchObject({ [LOADED]: "57300", "GROSS WT KGS": "42300" });
    const log = (await call("wi", "GET", `/api/receipts/${id}/field-changes`)).json();
    const row = ((log.data ?? log) as { label: string; via: string; by: string; approvedBy: string; reason: string; oldValue: string }[]).find((c) => c.label === LOADED);
    expect(row).toMatchObject({ via: "correction", by: "pa", approvedBy: "wi", reason: "Ticket shows 57,300 kg", oldValue: "56300" });
    const timeline = await prisma.timelineEntry.findMany({ where: { receiptId: id, note: { startsWith: "Correction approved" } } });
    expect(timeline[0]?.note).toContain("Ticket shows 57,300 kg");
  });

  it("applies on a locked record, which stays locked", async () => {
    const id = await truck();
    await call("pa", "PUT", `/api/receipts/${id}/price`, { price: "470" });
    await call("wi", "PATCH", `/api/receipts/${id}/stages/n-grn`, { fields: { [GRN_WEIGHT]: "40762" } });
    expect((await prisma.receipt.findUniqueOrThrow({ where: { id } })).lockedAt).not.toBeNull();
    // The Incharge's own direct edit is still refused by the lock.
    expect((await call("wi", "PATCH", `/api/receipts/${id}/stages/n-gate`, { fields: { REMARKS: "x" } })).statusCode).toBe(422);

    await correct("pa", id, { "n-gate": { [VEHICLE]: "827KT01" } }, "The plate was mistyped");
    const [sub] = await prisma.formSubmission.findMany({ where: { receiptId: id } });
    expect((await call("wi", "POST", `/api/submissions/${sub!.id}/approve`)).statusCode).toBe(200);
    expect((await stageData(id))["n-gate"]![VEHICLE]).toBe("827KT01");
    expect((await prisma.receipt.findUniqueOrThrow({ where: { id } })).lockedAt).not.toBeNull();
  });

  it("won't overwrite a value changed after the correction was sent", async () => {
    const id = await truck();
    await correct("pa", id, { "n-gross": { [LOADED]: "57300" } }, "Ticket");
    await call("wi", "PATCH", `/api/receipts/${id}/stages/n-gross`, { fields: { [LOADED]: "56400" } });
    const [sub] = await prisma.formSubmission.findMany({ where: { receiptId: id } });
    const res = await call("wi", "POST", `/api/submissions/${sub!.id}/approve`);
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatch(/was 56300, now 56400/);
    expect((await stageData(id))["n-gross"]![LOADED]).toBe("56400");
  });

  it("rejecting needs a reason and leaves the truck as it was; another correction may follow", async () => {
    const id = await truck();
    const plate = (await stageData(id))["n-gate"]![VEHICLE]!;
    await correct("pa", id, { "n-gate": { [VEHICLE]: "827KT01" } }, "why");
    const [sub] = await prisma.formSubmission.findMany({ where: { receiptId: id } });
    expect((await call("wi", "POST", `/api/submissions/${sub!.id}/reject`, {})).statusCode).toBe(422);
    expect((await call("wi", "POST", `/api/submissions/${sub!.id}/reject`, { reason: "The ticket is right" })).statusCode).toBe(200);
    expect((await stageData(id))["n-gate"]![VEHICLE]).toBe(plate);
    expect((await correct("pa", id, { "n-gate": { [VEHICLE]: "AA459KL03" } }, "again")).statusCode).toBe(201);
  });
});
