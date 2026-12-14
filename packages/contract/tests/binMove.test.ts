import { describe, it, expect } from "vitest";
import { binMoveMovements, binMoveProblems } from "../src/domain/binMove";
import { warehouseBinStock } from "../src/domain/productionBatch";

const TODAY = "2026-12-14";
const ok = { toBin: "BIN-02", kg: "5000", date: TODAY };

describe("moving RCN between Bins", () => {
  it("accepts a move within what the Bin holds, all of it included", () => {
    expect(binMoveProblems("BIN-01", 20000, ok, TODAY)).toEqual({});
    expect(binMoveProblems("BIN-01", 5000, ok, TODAY)).toEqual({});
  });
  it("refuses the same Bin, no Bin, a bad or too large kg, and a future day", () => {
    expect(binMoveProblems("BIN-01", 20000, { ...ok, toBin: "bin-01" }, TODAY).toBin).toMatch(/another Bin/);
    expect(binMoveProblems("BIN-01", 20000, { ...ok, toBin: " " }, TODAY).toBin).toBeDefined();
    for (const kg of ["", "abc", "0", "-5"]) expect(binMoveProblems("BIN-01", 20000, { ...ok, kg }, TODAY).kg, kg).toBeDefined();
    expect(binMoveProblems("BIN-01", 4999, ok, TODAY).kg).toMatch(/holds 4,999 kg/);
    expect(binMoveProblems("BIN-01", -10, ok, TODAY).kg).toMatch(/nothing to move/);
    expect(binMoveProblems("BIN-01", 20000, { ...ok, date: "2026-12-15" }, TODAY).date).toMatch(/future/);
  });
  it("takes a whole number of bags, or none when they weren't counted", () => {
    for (const bags of ["", "62", 62]) expect(binMoveProblems("BIN-01", 20000, { ...ok, bags }, TODAY), String(bags)).toEqual({});
    for (const bags of ["abc", "0", "-3", "2.5"]) expect(binMoveProblems("BIN-01", 20000, { ...ok, bags }, TODAY).bags, bags).toBeDefined();
  });
  it("takes the kg off one Bin and puts the same kg in the other, in both histories", () => {
    const bins = warehouseBinStock([], [], new Map(), [], [
      { binCode: "BIN-01", kg: 20000, kind: "drying_back", ref: "Drying #1", date: "2026-12-01" },
      ...binMoveMovements([{ id: 7, fromBin: "BIN-01", toBin: "BIN-02", kg: 5000, date: TODAY }]),
    ]);
    expect([bins.get("BIN-01")!.kg, bins.get("BIN-02")!.kg]).toEqual([15000, 5000]);
    expect(bins.get("BIN-01")!.history[0]).toMatchObject({ kind: "bin_out", kg: -5000, ref: "Move #7 to BIN-02" });
    expect(bins.get("BIN-02")!.history[0]).toMatchObject({ kind: "bin_in", kg: 5000, ref: "Move #7 from BIN-01" });
  });
});
