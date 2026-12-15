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

  it("lists no truck for a warehouse that sends none, and no lot waiting", () => {
    expect(rcnClosingStock([yakro])).toMatchObject({ sends: [], waiting: [] });
  });

  it("shows a Bin gone below zero as it is, never clamped", () => {
    const s = rcnClosingStock([{ warehouse: "W", bins: [{ binCode: "B", kg: -500, history: [{ kind: "production", date: "2026-12-01", kg: -500, ref: "RR-1" }] }] }]);
    expect(s.bins[0]!.kg).toBe(-500);
    expect(s.issues[0]!.balanceAfterKg).toBe(-500);
  });
});

// 15 Dec 2026 (user): a Unit warehouse sends to the factory on BKTs, and RCN leaves it when the truck leaves. 70 t came in;
// lot L-1 (375 bags, 30 t) was weighed out of BKE-1, 12 bags of it (1 t) put back, 200 bags (16 t) left on BKT-001, 100 bags
// (8 t) are on BKT-003, not dispatched yet. BKT-002 took 5 t straight from BKE-2. So 70 − 16 − 5 = 49 t are still there.
const bouake: SiteBins = {
  warehouse: "BOUAKE UNIT",
  bins: [
    {
      binCode: "BKE-1", kg: 21_000,
      history: [
        { kind: "lot_back", date: "2026-12-05", kg: 1_000, ref: "L-1" },
        { kind: "lot_out", date: "2026-12-03", kg: -30_000, ref: "L-1" },
        { kind: "lot_in", date: "2026-12-01", kg: 50_000 },
      ],
    },
    {
      binCode: "BKE-2", kg: 15_000,
      history: [{ kind: "transfer_out", date: "2026-12-04", kg: -5_000, ref: "BKT-2026-002" }, { kind: "lot_in", date: "2026-12-02", kg: 20_000 }],
    },
  ],
  lots: [{
    id: 1, lotNo: "L-1", bags: 375, netKg: 30_000,
    pieces: [{ transferId: "BKT-2026-001", bags: 200, netKg: 16_000, status: "received" }, { transferId: "BKT-2026-003", bags: 100, netKg: 8_000, status: "requested" }],
    returns: [{ bags: 12, netKg: 1_000 }],
  }],
  trucks: [
    { id: "BKT-2026-001", dispatchedAt: "2026-12-04T08:15:00.000Z", transferDate: "2026-12-03" },
    { id: "BKT-2026-002", dispatchedAt: "2026-12-04T10:00:00.000Z", transferDate: "2026-12-04" },
    { id: "BKT-2026-003", dispatchedAt: null, transferDate: "2026-12-06" },
  ],
};

describe("closing balance at a Unit warehouse: RCN leaves when its truck does (15 Dec 2026)", () => {
  it("counts a weighed lot as stock until its truck leaves: the Bins and the lot's bags not on a dispatched truck", () => {
    const s = rcnClosingStock([bouake]);
    expect(s.totalKg).toBe(49_000);
    // 375 − 200 dispatched − 12 put back; the 100 on BKT-003 haven't left. 30 t − 16 t − 1 t.
    expect(s.waiting).toEqual([{ warehouse: "BOUAKE UNIT", lotId: 1, lotNo: "L-1", bags: 163, kg: 13_000 }]);
  });

  it("gives the stock left after each truck, newest first, each dropping by what that truck carried", () => {
    const { sends, issues } = rcnClosingStock([bouake]);
    expect(issues).toEqual([]);
    expect(sends).toEqual([
      { warehouse: "BOUAKE UNIT", transferId: "BKT-2026-002", date: "2026-12-04", sentKg: 5_000, differenceKg: 0, balanceAfterKg: 49_000 },
      { warehouse: "BOUAKE UNIT", transferId: "BKT-2026-001", date: "2026-12-04", sentKg: 16_000, differenceKg: 0, balanceAfterKg: 54_000 },
    ]);
    // Before both: the 70 t in. Weighing the lot (12-03) and putting bags back (12-05) moved nothing out of the warehouse.
    expect(sends[1]!.balanceAfterKg + sends[1]!.sentKg).toBe(70_000);
  });

  it("puts one truck carrying several lots and Bins on one line", () => {
    const two: SiteBins = {
      ...bouake,
      bins: [...bouake.bins, { binCode: "BKE-3", kg: -2_000, history: [{ kind: "transfer_out", date: "2026-12-04", kg: -2_000, ref: "BKT-2026-001" }] }],
    };
    const { sends, totalKg } = rcnClosingStock([two]);
    expect(totalKg).toBe(47_000);
    expect(sends.map((t) => [t.transferId, t.sentKg, t.balanceAfterKg])).toEqual([["BKT-2026-002", 5_000, 47_000], ["BKT-2026-001", 18_000, 52_000]]);
  });

  it("takes what the weighings of a lot all gone don't account for out the day its last bags went, not listed as waiting", () => {
    // 500 bags, 41 t: 300 on a truck at their share (24.6 t), 150 put back weighed 12,250 kg (share 12,300), the last 50 on a
    // truck at their share (4,100 kg): 50 kg of the lot's net is in neither, the scales' difference.
    const closed: SiteBins = {
      warehouse: "U",
      bins: [{
        binCode: "U-1", kg: 108_850,
        history: [
          { kind: "lot_back", date: "2026-12-06", kg: 12_250, ref: "L-2" },
          { kind: "lot_out", date: "2026-12-03", kg: -41_000, ref: "L-2" },
          { kind: "lot_in", date: "2026-12-01", kg: 137_600 },
        ],
      }],
      trucks: [
        { id: "BKT-1", dispatchedAt: "2026-12-04T09:00:00.000Z", transferDate: "2026-12-04" },
        { id: "BKT-2", dispatchedAt: "2026-12-07T09:00:00.000Z", transferDate: "2026-12-07" },
      ],
      lots: [{
        id: 2, lotNo: "L-2", bags: 500, netKg: 41_000,
        pieces: [{ transferId: "BKT-1", bags: 300, netKg: 24_600, status: "dispatched" }, { transferId: "BKT-2", bags: 50, netKg: 4_100, status: "received" }],
        returns: [{ bags: 150, netKg: 12_250, date: "2026-12-06" }],
      }],
    };
    const s = rcnClosingStock([closed]);
    expect(s.waiting).toEqual([]);
    expect(s.totalKg).toBe(108_850);
    // 137.6 t − 24.6 t = 113 t after BKT-1; then the 50 kg difference and BKT-2's 4.1 t on 12-07.
    expect(s.sends.map((t) => [t.transferId, t.sentKg, t.differenceKg, t.balanceAfterKg])).toEqual([["BKT-2", 4_100, -50, 108_850], ["BKT-1", 24_600, 0, 113_000]]);
    // Shown as it is, never folded into what a truck carried: 24,600 + 4,100 on trucks + 12,250 put back = 40,950 of 41,000.
    expect(s.differences).toEqual([{
      warehouse: "U", lotId: 2, lotNo: "L-2", date: "2026-12-07", weighedKg: 41_000, onTrucksKg: 28_700, putBackKg: 12_250, differenceKg: -50, transferId: "BKT-2",
    }]);
    // Each line adds up: the balance before the truck, less what it carried, plus the difference.
    expect(s.sends[1]!.balanceAfterKg - s.sends[0]!.sentKg + s.sends[0]!.differenceKg).toBe(s.sends[0]!.balanceAfterKg);

    // Ended by a put-back: the difference is the put-back's day, on no truck.
    const backLast: SiteBins = { ...closed, lots: closed.lots!.map((l) => ({ ...l, returns: l.returns.map((r) => ({ ...r, date: "2026-12-08" })) })) };
    const b = rcnClosingStock([backLast]);
    expect(b.differences.map((d) => [d.date, d.transferId, d.differenceKg])).toEqual([["2026-12-08", null, -50]]);
    expect(b.sends.map((t) => t.differenceKg)).toEqual([0, 0]);

    // All on one day (the backend test's case): the difference still goes with the truck that ended the lot, not before the first.
    const oneDay: SiteBins = {
      ...closed,
      bins: closed.bins.map((b) => ({ ...b, history: b.history.map((h) => ({ ...h, date: "2026-12-04" })) })),
      trucks: closed.trucks!.map((t) => ({ ...t, dispatchedAt: "2026-12-04T09:00:00.000Z", transferDate: "2026-12-04" })),
      lots: closed.lots!.map((l) => ({ ...l, returns: l.returns.map((r) => ({ ...r, date: "2026-12-04" })) })),
    };
    expect(rcnClosingStock([oneDay]).sends.map((t) => [t.transferId, t.balanceAfterKg])).toEqual([["BKT-2", 108_850], ["BKT-1", 113_000]]);
  });

  it("without its lots given, reads the Bins' history as it is (the Central warehouse's way)", () => {
    const { lots: _lots, trucks: _trucks, ...binsOnly } = bouake;
    const s = rcnClosingStock([binsOnly]);
    expect(s.totalKg).toBe(36_000);
    expect(s.waiting).toEqual([]);
    expect(s.differences).toEqual([]);
    expect(s.sends.map((t) => [t.transferId, t.sentKg])).toEqual([["BKT-2026-002", 5_000]]);
  });

  it("adds both kinds of warehouse together", () => {
    const s = rcnClosingStock([yakro, bouake]);
    expect(s.totalKg).toBe(134_000);
    expect(s.issues).toHaveLength(2);
    expect(s.sends).toHaveLength(2);
  });
});
