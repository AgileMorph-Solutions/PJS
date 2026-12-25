/**
 * The truck's origin, wherever it is shown (25 Dec 2026): typed on the Verify documents step, it was missing from the truck's
 * Overview, the Origins master's counts and the Excel export, which read the receipt's own column that no form fills.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { createReceipt, getReceipt, setStageFields } from "../src/services/receipts.js";

const prisma = new PrismaClient();
const SITE = "TRUCK-ORIGIN-TEST";
const TOWN = "TRUCK-ORIGIN-TOWN";
const cleanup = async () => {
  await prisma.receipt.deleteMany({ where: { warehouse: SITE } });
  await prisma.warehouse.deleteMany({ where: { name: SITE } });
  await prisma.origin.deleteMany({ where: { name: TOWN } });
};

beforeAll(async () => {
  await cleanup();
  await prisma.warehouse.create({ data: { name: SITE, kind: "REGIONAL_CENTRAL", type: "UNIT", code: "TOT" } });
  await prisma.origin.create({ data: { name: TOWN, source: "test" } });
});
afterAll(async () => { await cleanup(); await prisma.$disconnect(); });

describe("a truck's origin", () => {
  it("is the one on its documents step, and is kept on the receipt too", async () => {
    const { id } = await createReceipt(SITE, "2031-05-01");
    expect((await getReceipt(id))!.origin).toBeUndefined();
    await setStageFields(id, "n-verify", { ORIGIN: TOWN });
    expect((await getReceipt(id))!.origin).toBe(TOWN);
    expect((await prisma.receipt.findUniqueOrThrow({ where: { id } })).origin).toBe(TOWN);
    await setStageFields(id, "n-verify", { ORIGIN: "" });
    expect((await getReceipt(id))!.origin).toBeUndefined();
  });

  it("follows the step on a truck recorded before the two were kept together", async () => {
    const { id } = await createReceipt(SITE, "2031-05-02");
    await setStageFields(id, "n-verify", { ORIGIN: TOWN });
    await prisma.receipt.update({ where: { id }, data: { origin: null } });
    expect((await getReceipt(id))!.origin).toBe(TOWN);
  });
});
