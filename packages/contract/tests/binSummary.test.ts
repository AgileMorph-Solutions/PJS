import { describe, it, expect } from "vitest";
import { warehouseBinStock, lotsSentOnBkts, lotLinesSentOnBkts } from "../src/domain/productionBatch";
import { binSummary } from "../src/domain/binSummary";
import { GRN_QUANTITY_LABEL } from "../src/domain/receiptStatus";
import type { ReceiptRecord, TransferRequest } from "../src/types/receipt";

const READY = { "n-qfs": "pass", "n-drying": "none", "n-xferdec": "production" };
function truck(id: string, supplierName: string, day: string, extra: { grn?: string; bags?: string; moisture?: string; kor?: string; bins?: string } = {}): ReceiptRecord {
  return {
    id, source: "entered", arrivalDate: day, supplierName, lbaCode: "L", vehicleNo: `V-${id}`, warehouse: "YAKRO FACTORY", lotNo: `LOT-${id}`,
    stageData: {
      "n-unload": { "DATE OF OFFLOADING": day, ...(extra.bags ? { "SACS (bags)": extra.bags } : {}) },
      "n-bin": { "Bin Number": extra.bins ?? "BIN-01" },
      "n-qfs": { ...(extra.moisture ? { "Final moisture (%)": extra.moisture } : {}), ...(extra.kor ? { "FINAL KOR": extra.kor } : {}) },
      ...(extra.grn ? { "n-grn": { [GRN_QUANTITY_LABEL]: extra.grn, PRICE: "470" } } : {}),
    },
    branches: READY, timeline: [],
  };
}

describe("a Bin's summary (14 Dec 2026: quantity, suppliers, truck details)", () => {
  const transfers = [
    { id: "BKT-1", status: "dispatched", fromWarehouse: "S", transferDate: "2026-06-05", dispatchedAt: "2026-06-06T08:00:00Z", lines: [{ receiptId: "A1", netWeightKg: 10000 }] },
  ] as unknown as TransferRequest[];
  const stock = warehouseBinStock(
    [
      truck("A1", "RCN KONE", "2026-06-01", { grn: "10000", bags: "120", moisture: "8.5", kor: "47" }),
      truck("A2", "KONE", "2026-06-03", { grn: "5000", bags: "60" }),
      truck("B1", "TRAORE", "2026-06-02", { grn: "8000", bags: "80", bins: "BIN-01 / BIN-02" }), // which kg went where isn't recorded
    ],
    [], new Map(), [{ binCode: "BIN-01", netKg: 1000, date: "2026-06-08", ref: "RR-1" }],
    [{ binCode: "BIN-01", kg: -500, kind: "bin_out", ref: "Move #1 to BIN-02", date: "2026-06-07" }],
    lotsSentOnBkts(transfers, ["S"]), lotLinesSentOnBkts(transfers, ["S"]),
  );
  const bin = stock.get("BIN-01")!;
  const s = binSummary(bin.history);

  it("lists every truck that brought RCN, newest first, with its supplier, vehicle, bags and quality — even one that left", () => {
    expect(s.trucks.map((t) => [t.receiptId, t.supplierName, t.vehicleNo, t.bags, t.kg, t.state])).toEqual([
      ["A2", "KONE", "V-A2", 60, 5000, undefined],
      ["B1", "TRAORE", "V-B1", 80, undefined, "split_across_bins"],
      ["A1", "KONE", "V-A1", 120, 10000, undefined],
    ]);
    expect(s.trucks[2]).toMatchObject({ moisture: 8.5, kor: 47, lotNo: "LOT-A1", date: "2026-06-01" });
  });

  it("adds trucks up per supplier (the RCN prefix dropped, so one supplier is one row), biggest first, never guessing a missing weight", () => {
    expect(s.suppliers).toEqual([
      { supplierName: "KONE", trucks: 2, bags: 180, kg: 15000, noWeight: 0, sharePct: 100, firstDate: "2026-06-01", lastDate: "2026-06-03" },
      { supplierName: "TRAORE", trucks: 1, bags: 80, kg: 0, noWeight: 1, sharePct: 0, firstDate: "2026-06-02", lastDate: "2026-06-02" },
    ]);
  });

  it("adds up what came in and went out, by kind, from the same history the Bin's stock comes from", () => {
    expect(s.inKg).toBe(15000);
    expect(s.outKg).toBe(10000 + 1000 + 500);
    expect(s.flows.map((f) => [f.kind, f.direction, f.entries, f.kg, f.noWeight])).toEqual([
      ["lot_in", "in", 3, 15000, 1],
      ["lot_sent", "out", 1, 10000, 0],
      ["production", "out", 1, 1000, 0],
      ["bin_out", "out", 1, 500, 0],
    ]);
    expect(bin.kg).toBe(s.inKg - s.outKg);
    expect([s.firstDate, s.lastDate]).toEqual(["2026-06-01", "2026-06-08"]);
  });

  it("is empty for a Bin nothing was put in", () => {
    expect(binSummary([])).toEqual({ inKg: 0, outKg: 0, flows: [], suppliers: [], trucks: [], firstDate: "", lastDate: "" });
  });
});
