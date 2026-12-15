/**
 * The stock step's "Closing stock (kg)" as it is served: the net weight of every other truck put into the warehouse up to the
 * truck's day (14 Dec 2026, user), on a throwaway warehouse.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "../src/db.js";
import { createReceipt, getReceipt, listReceipts, setBranch, setStageFields } from "../src/services/receipts.js";

const SITE = "CLST-SITE", OTHER = "CLST-OTHER";
const CLOSING = "Closing stock (kg)", ADDED = "Added to stock from this truck (kg)", TOTAL = "Total warehouse stock after this truck (kg)";
const raw = { bypassValidation: true };

async function cleanup() {
  await prisma.receipt.deleteMany({ where: { warehouse: { in: [SITE, OTHER] } } });
  await prisma.warehouse.deleteMany({ where: { name: { in: [SITE, OTHER] } } });
}
async function truck(warehouse: string, date: string, net: string, qfs: "pass" | "fail" = "pass") {
  const { id } = await createReceipt(warehouse, date);
  await setBranch(id, "n-qfs", qfs, qfs === "fail" ? "wet" : undefined, raw);
  await setStageFields(id, "n-netwt", { "NET WT KGS": net }, raw);
  return id;
}
const stock = async (id: string) => (await getReceipt(id))!.stageData["n-stock"]!;

beforeAll(async () => {
  await cleanup();
  await prisma.warehouse.create({ data: { name: SITE, kind: "FACTORY", type: "CENTRAL", code: "CLST" } });
  await prisma.warehouse.create({ data: { name: OTHER, kind: "REGIONAL_CENTRAL", type: "UNIT", code: "CLSO" } });
});
afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

describe("closing stock", () => {
  it("is every other truck's net up to that day, the same alone and in the list, and the total adds this truck once", async () => {
    await truck(SITE, "2026-11-01", "20000");
    await truck(SITE, "2026-12-02", "10000");
    await truck(SITE, "2026-12-03", "7000", "fail");
    await truck(SITE, "2026-12-04", "9000"); // a later day
    await truck(OTHER, "2026-11-01", "50000");
    const id = await truck(SITE, "2026-12-03", "40000");
    await setStageFields(id, "n-stock", { [ADDED]: "39500" }, raw);

    expect(await stock(id)).toMatchObject({ [CLOSING]: "30000", [TOTAL]: "69500" });
    const listed = (await listReceipts([SITE])).find((r) => r.id === id)!;
    expect(listed.stageData["n-stock"]).toMatchObject({ [CLOSING]: "30000", [TOTAL]: "69500" });

    // Another truck unloaded that day moves it; it is never stored while nobody typed one.
    await truck(SITE, "2026-12-03", "1000");
    expect((await stock(id))[CLOSING]).toBe("31000");

    // The warehouse's own figure wins; typing the worked-out one hands it back to the calculation.
    await setStageFields(id, "n-stock", { [CLOSING]: "120000" });
    expect((await stock(id))[CLOSING]).toBe("120000");
    await setStageFields(id, "n-stock", { [CLOSING]: "31000" });
    expect((await prisma.stageStockUpdate.findUniqueOrThrow({ where: { receiptId: id } })).closingStock ?? "").toBe("");
  });
});
