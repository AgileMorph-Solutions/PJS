/** Stage 7, Packing & dispatch (21 Dec 2026): pouches packed, sent out on contracts or opened again, and what Traceability makes of them. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth/password.js";

const prisma = new PrismaClient();
const app = buildApp();
const SITE = "PCK-FACTORY";
const OTHER = "PCK-OTHER";
const PW = "test-password-1";
const BK = "100000000150";
const cookies: Record<string, string> = {};

async function cleanup() {
  const at = { in: [SITE, OTHER] };
  await prisma.packedOut.deleteMany({ where: { packed: { batch: { warehouse: at } } } });
  await prisma.packedLine.deleteMany({ where: { batch: { warehouse: at } } });
  await prisma.factoryLot.deleteMany({ where: { batch: { warehouse: at } } });
  await prisma.productionBatch.deleteMany({ where: { warehouse: at } });
  await prisma.factoryBin.deleteMany({ where: { warehouse: at } });
  await prisma.user.deleteMany({ where: { username: { startsWith: "pck-" } } });
  await prisma.warehouse.deleteMany({ where: { name: at } });
}

async function login(key: string, role: string, warehouse = SITE) {
  const u = await prisma.user.create({ data: { username: `pck-${key}`, displayName: key, role, warehouse, passwordHash: hashPassword(PW) } });
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: `pck-${key}`, password: PW } });
  cookies[key] = String(res.headers["set-cookie"]).split(";")[0]!;
  return u.id;
}
const call = (who: string, method: "GET" | "POST" | "DELETE", url: string, payload?: unknown) =>
  app.inject({ method, url: `/api/production${url}`, payload: payload as object | undefined, headers: { cookie: cookies[who]!, ...(payload ? { "content-type": "application/json" } : {}) } });
const lines = async () => (await call("pi", "GET", "/packing")).json().lines;
const row = { batchCode: "PCK-RUN-1", date: "2026-05-15", productCode: BK, source: "Borma", factoryBin: "ANA-01", pouches: "178" };

beforeAll(async () => {
  await cleanup();
  await prisma.warehouse.create({ data: { name: SITE, kind: "FACTORY", type: "CENTRAL", code: "PCK" } });
  await prisma.warehouse.create({ data: { name: OTHER, kind: "FACTORY", type: "CENTRAL", code: "PCO" } });
  await prisma.factoryBin.createMany({ data: [{ warehouse: SITE, code: "ANA-01" }, { warehouse: SITE, code: "ANA-02" }] });
  const pi = await login("pi", "production_incharge");
  await login("fm", "factory_manager");
  await login("wi", "warehouse_incharge");
  await login("qfs", "qfs_officer");
  await login("pi2", "production_incharge", OTHER);
  await prisma.productionBatch.create({ data: { code: "PCK-RUN-1", name: "PCK-RUN-1", warehouse: SITE, startDate: "2026-05-01", createdById: pi } });
  await prisma.productionBatch.create({ data: { code: "PCK-RUN-2", name: "PCK-RUN-2", warehouse: SITE, startDate: "2026-06-01", createdById: pi } });
  await prisma.factoryLot.create({ data: { code: "PCK26E01", batchCode: "PCK-RUN-1", factoryBin: "ANA-02", createdById: pi } });
});
afterAll(async () => { await cleanup(); await app.close(); await prisma.$disconnect(); });

describe("Packing & dispatch", () => {
  it("records pouches, and refuses a bin or a Lot the factory doesn't have", async () => {
    expect((await call("pi", "POST", "/packed-lines", row)).statusCode).toBe(201);
    expect((await call("pi", "POST", "/packed-lines", { ...row, factoryBin: "ANA-99" })).statusCode).toBe(422);
    expect((await call("pi", "POST", "/packed-lines", { ...row, lotCode: "NOPE" })).statusCode).toBe(422);
    // A Lot is packed in its own run, and a run is the factory's own.
    expect((await call("pi", "POST", "/packed-lines", { ...row, batchCode: "PCK-RUN-2", lotCode: "PCK26E01" })).statusCode).toBe(422);
    expect((await call("pi", "POST", "/packed-lines", { ...row, batchCode: undefined })).statusCode).toBe(422);
    expect((await call("pi2", "POST", "/packed-lines", row)).statusCode).toBe(422);
    // A Lot is from one bin: its own wins over the one sent.
    expect((await call("pi", "POST", "/packed-lines", { ...row, lotCode: "PCK26E01", pouches: "10" })).statusCode).toBe(201);
    expect((await lines()).map((l: { factoryBin: string; pouches: number }) => [l.factoryBin, l.pouches])).toEqual([["ANA-01", 178], ["ANA-02", 10]]);
  });

  it("sends one line out on two contracts, takes pouches of two lines on one, and saves none if one line is wrong", async () => {
    const [a, b] = await lines();
    expect((await call("pi", "POST", "/packed-outs", { kind: "dispatch", contractNo: "PG/004", lines: [{ packedId: a.id, pouches: "46" }] })).statusCode).toBe(201);
    expect((await call("pi", "POST", "/packed-outs", { kind: "dispatch", contractNo: " PG/005 ", lines: [{ packedId: a.id, pouches: "100" }, { packedId: b.id, pouches: "4" }] })).statusCode).toBe(201);
    expect((await call("pi", "POST", "/packed-outs", { kind: "repack", lines: [{ packedId: b.id, pouches: "1" }, { packedId: 999999999, pouches: "1" }] })).statusCode).toBe(422);
    expect((await call("pi", "POST", "/packed-outs", { kind: "repack", lines: [{ packedId: b.id, pouches: "2" }] })).statusCode).toBe(201);
    const after = await lines();
    expect(after[0].outs.map((o: { contractNo: string; pouches: number }) => [o.contractNo, o.pouches])).toEqual([["PG/004", 46], ["PG/005", 100]]);
    expect(after[1].outs).toHaveLength(2);
  });

  it("carries the pouches into Traceability, under the run they were packed in", async () => {
    const { packed } = (await call("fm", "GET", "/traceability")).json();
    expect(packed.find((p: { lotCode: string }) => p.lotCode === "PCK26E01")).toMatchObject({ runCode: "PCK-RUN-1", factoryBin: "ANA-02", packedKg: 200, dispatchedKg: 80, openedKg: 40, leftKg: 80, contracts: ["PG/005"] });
    expect(packed.find((p: { factoryBin: string }) => p.factoryBin === "ANA-01")).toMatchObject({ runCode: "PCK-RUN-1", packedKg: 3560, leftKg: 640 });
  });

  it("removes a line only once nothing has left it", async () => {
    const [, b] = await lines();
    expect((await call("pi", "DELETE", `/packed-lines/${b.id}`)).statusCode).toBe(422);
    for (const o of b.outs) expect((await call("pi", "DELETE", `/packed-outs/${o.id}`)).statusCode).toBe(204);
    expect((await call("pi", "DELETE", `/packed-lines/${b.id}`)).statusCode).toBe(204);
    expect(await lines()).toHaveLength(1);
  });

  it("is the factory's own: watched by its manager, closed to the warehouse and to another factory", async () => {
    const [a] = await lines();
    expect((await call("fm", "GET", "/packing")).statusCode).toBe(200);
    expect((await call("fm", "POST", "/packed-lines", row)).statusCode).toBe(403);
    for (const who of ["wi", "qfs"]) expect((await call(who, "GET", "/packing")).statusCode).toBe(403);
    expect((await call("qfs", "GET", "/traceability")).statusCode).toBe(403);
    expect((await call("pi2", "GET", "/packing")).json().lines).toEqual([]);
    expect((await call("pi2", "DELETE", `/packed-outs/${a.outs[0].id}`)).statusCode).toBe(422);
    expect((await call("pi2", "POST", "/packed-outs", { kind: "repack", lines: [{ packedId: a.id, pouches: "1" }] })).statusCode).toBe(422);
  });
});
