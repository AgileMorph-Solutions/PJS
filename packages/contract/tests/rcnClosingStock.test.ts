import { describe, expect, it } from "vitest";
import { rcnClosingStock, type SiteBins } from "../src/domain/rcnClosingStock";

// Two Bins at one warehouse: 100 t in, a 20 t issue, 30 t more in, a 25 t issue the same day as a move.
const yakro: SiteBins = {
  warehouse: "YAKRO FACTORY",
  bins: [
    {
      binCode: "BIN-10", kg: 55_000,
      history: [
        { kind: "production", date: "2026-12-12", kg: -25_000, ref: "RR-YAK-2026-0002" },
        { kind: "bin_out", date: "2026-12-12", kg: -0, ref: "1" },
        { kind: "lot_in", date: "2026-12-11", kg: 30_000 },
        { kind: "production", date: "2026-12-10", kg: -20_000, ref: "RR-YAK-2026-0001" },
        { kind: "lot_in", date: "2026-12-01", kg: 70_000 },
      ],
    },
    { binCode: "BIN-2", kg: 30_000, history: [{ kind: "lot_in", date: "2026-12-01", kg: 30_000 }, { kind: "lot_in", date: "", state: "weighed_with_other_lots" }] },
    { binCode: "BIN-3", kg: 0, history: [] },
  ],
};

describe("closing balance of RCN (14 Dec 2026)", () => {
  it("gives the stock now, Bin by Bin, leaving out empty Bins", () => {
    const s = rcnClosingStock([yakro]);
    expect(s.totalKg).toBe(85_000);
    expect(s.bins.map((b) => [b.binCode, b.kg])).toEqual([["BIN-2", 30_000], ["BIN-10", 55_000]]);
  });

  it("gives the stock left after each load issued, newest first; the newest equals the stock now", () => {
    const { issues } = rcnClosingStock([yakro]);
    expect(issues.map((i) => [i.loadId, i.issuedKg, i.balanceAfterKg])).toEqual([
      ["RR-YAK-2026-0002", 25_000, 85_000],
      ["RR-YAK-2026-0001", 20_000, 80_000], // 100 t in, less 20 t
    ]);
  });

  it("counts every warehouse shown in the balance", () => {
    const bouake: SiteBins = { warehouse: "BOUAKE", bins: [{ binCode: "BKE-1", kg: 15_000, history: [{ kind: "lot_in", date: "2026-12-11", kg: 15_000 }] }] };
    const s = rcnClosingStock([yakro, bouake]);
    expect(s.totalKg).toBe(100_000);
    expect(s.issues.map((i) => i.balanceAfterKg)).toEqual([100_000, 80_000]); // Bouaké's 15 t came the day after the first issue
  });

  it("shows a Bin gone below zero as it is, never clamped", () => {
    const s = rcnClosingStock([{ warehouse: "W", bins: [{ binCode: "B", kg: -500, history: [{ kind: "production", date: "2026-12-01", kg: -500, ref: "RR-1" }] }] }]);
    expect(s.bins[0]!.kg).toBe(-500);
    expect(s.issues[0]!.balanceAfterKg).toBe(-500);
  });
});
