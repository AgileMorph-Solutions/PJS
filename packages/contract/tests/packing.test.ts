import { describe, expect, it } from "vitest";
import { PACKING_PRODUCTS } from "../src/data/packingProducts.js";
import { ageBucket, contractRows, fgStock, lineFigures, packedOutError, packingProblems, packingTotals, pouchesKg, type PackedLine, type PackedOut } from "../src/domain/packing.js";

const BK = "100000000150"; // BK_Wholes, 20 kg pouch
const SW320 = "100000000128"; // 50 lb pouch
const out = (v: Partial<PackedOut>): PackedOut => ({ id: 1, kind: "dispatch", contractNo: "PG/IVC/RC-KN/2026/004", pouches: 0, createdBy: "pi", createdAt: "2026-05-20T08:00:00.000Z", ...v });
const line = (v: Partial<PackedLine>): PackedLine => ({ id: 1, batchCode: "R1", date: "2026-05-15", productCode: BK, source: "Borma", factoryBin: "ANA-01", lotCode: "ANG26E01", pouches: 178, outs: [], createdBy: "pi", ...v });

describe("packing", () => {
  it("works the kg out as the client's sheet does", () => {
    // His rows: 178 pouches of BK_Wholes = 3,560 kg; 10 of SW320 50 lbs = 226.8 kg.
    expect(pouchesKg(BK, 178)).toBe(3560);
    expect(pouchesKg(SW320, 10)).toBe(226.8);
    expect(new Set(PACKING_PRODUCTS.map((p) => p.code)).size).toBe(PACKING_PRODUCTS.length);
    expect(new Set(PACKING_PRODUCTS.map((p) => p.label)).size).toBe(PACKING_PRODUCTS.length);
  });

  it("splits a line between contracts and opened pouches, and keeps the rest in stock", () => {
    const l = line({ outs: [out({ pouches: 46 }), out({ id: 2, kind: "repack", contractNo: null, pouches: 12 })] });
    expect(lineFigures(l)).toMatchObject({ packedKg: 3560, dispatched: 46, dispatchedKg: 920, opened: 12, left: 120, leftKg: 2400 });
  });

  it("shows a stock below 0 instead of hiding it", () => {
    expect(fgStock([line({ pouches: 10, outs: [out({ pouches: 15 })] })], "2026-05-20")[0]).toMatchObject({ left: -5, leftKg: -100, oldestDays: null });
  });

  it("ages the stock from its packing date, on the Aging report's limits", () => {
    expect([0, 29, 30, 89, 90, 179, 180, 364, 365].map(ageBucket)).toEqual(["d30", "d30", "d90", "d90", "d180", "d180", "d365", "d365", "over"]);
    const rows = fgStock([line({}), line({ id: 2, date: "2026-12-01", pouches: 5 }), line({ id: 3, date: "2026-05-15", pouches: 9, outs: [out({ pouches: 9 })] })], "2026-12-17");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ packed: 192, left: 183, oldestDays: 216, ages: { d30: 5, d365: 178 } });
    expect(packingTotals([line({})], "2026-12-17")).toMatchObject({ leftPouches: 178, ageKg: { d365: 3560 } });
  });

  it("reads one contract written with stray spaces as one", () => {
    const rows = contractRows([line({ outs: [out({ contractNo: " 007/KER/IVC/LS/PGF/2026", pouches: 3 })] }), line({ id: 2, productCode: SW320, outs: [out({ contractNo: "007/KER/IVC/LS/PGF/2026 ", pouches: 2 })] })]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ contractNo: "007/KER/IVC/LS/PGF/2026", pouches: 5, kg: 105.36 });
  });

  it("asks for what is missing", () => {
    expect(Object.keys(packingProblems({ pouches: "2.5" })).sort()).toEqual(["date", "factoryBin", "pouches", "productCode", "source"]);
    expect(packingProblems({ date: "2026-05-15", productCode: BK, source: "Colour sorter", factoryBin: "ANA-01", pouches: "178" }, "2026-05-15")).toEqual({});
    expect(packedOutError({ kind: "dispatch", lines: [{ packedId: 1, pouches: "2" }] })).toMatch(/contract/);
    expect(packedOutError({ kind: "repack", lines: [{ packedId: 1, pouches: "2" }] })).toBeNull();
    expect(packedOutError({ kind: "repack", lines: [{ packedId: 1, pouches: "2" }, { packedId: 1, pouches: "3" }] })).toMatch(/twice/);
  });
});
