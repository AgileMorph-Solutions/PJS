import { describe, it, expect } from "vitest";
import { transferSummary } from "../src/domain/transferSummary";
import { transferState, transferVariance } from "../src/domain/transfers";
import type { TransferLine, TransferRequest } from "../src/types/receipt";

type LineIn = Partial<TransferLine> & Pick<TransferLine, "bags" | "netWeightKg">;
/** A BKT as the API sends it: its variance and state worked out by the same functions. */
function bkt(id: string, over: Partial<Omit<TransferRequest, "lines">> & { lines: LineIn[] }): TransferRequest {
  const lines = over.lines.map((l, i) => ({
    id: i, transferLotId: null, transferLotNo: null, transferLotBins: [], receiptId: null, lotNumber: null, supplierName: "", vehicleNo: "", fiche: null,
    moisture: null, kor: null, nutCount: null, binCode: null, receivedBinCode: null, bagsReceived: null, receptionId: null, receivedLotNo: null, ...l,
  })) as TransferLine[];
  const base = {
    id, transferDate: "2026-11-02", fromWarehouse: "BOUAKE", toWarehouse: "YAKRO FACTORY", toStore: null, status: "received", remarks: null,
    dispatchWhReceiptNo: null, receiveWhReceiptNo: null, truckNo: "T", transporter: null, driver: null, driverPhone: null,
    dispatchedGrossKg: null, dispatchedAt: "2026-11-02T08:00:00Z", dispatchedBy: null, bagsReceived: null, damagedBags: null, receivedGrossKg: null,
    korReceived: null, moistureReceived: null, nutCountReceived: null, receivedComment: null, receivedLotNoRaw: null, receivedAt: null, receivedBy: null,
    ...over, lines,
  } as Omit<TransferRequest, "state" | "variance">;
  return { ...base, state: transferState(base), variance: transferVariance(base) };
}

describe("the transfers summary (14 Dec 2026: how many sent, how many received, in detail)", () => {
  const ts = [
    // Arrived as sent: 600 bags, 40,000 kg net (gross − 1 kg a bag).
    bkt("BKT-1", { lines: [{ bags: 600, netWeightKg: 40000, transferLotId: 1, transferLotNo: "TL-1", transferLotBins: ["BKE-02", "BKE-01"] }], dispatchedGrossKg: 40600, bagsReceived: 600, receivedGrossKg: 40600 }),
    // Arrived 10 bags and 1,210 kg short; 3 damaged.
    bkt("BKT-2", { transferDate: "2026-11-20", lines: [{ bags: 500, netWeightKg: 30000, binCode: "BKE-03" }], dispatchedGrossKg: 30500, bagsReceived: 490, receivedGrossKg: 29280, damagedBags: 3 }),
    // On the road since 1 Dec: sent, not received, and no shortage.
    bkt("BKT-3", { transferDate: "2026-12-01", status: "dispatched", dispatchedAt: "2026-12-01T07:00:00Z", lines: [{ bags: 300, netWeightKg: 20000, binCode: "BKE-03" }] }),
    // Made, not sent yet: counted as a BKT only.
    bkt("BKT-4", { transferDate: "2026-12-10", status: "requested", dispatchedAt: null, lines: [{ bags: 100, netWeightKg: 6000, binCode: "BKE-09" }] }),
    // Another route, arrived with no arrival weight recorded: its figures are missing, never taken as zero.
    bkt("BKT-5", { fromWarehouse: "BONDOUKOU", lines: [{ bags: 200, netWeightKg: 12000, binCode: "BDK-01" }], bagsReceived: 200 }),
  ];
  const s = transferSummary(ts, "2026-12-14");

  it("counts every BKT, and sent vs received; a truck on the road is sent, not received, and not a shortage", () => {
    expect(s.totals).toMatchObject({ bkts: 5, waiting: 1, sent: 4, received: 3, onRoad: 1, withDifference: 1 });
    expect(s.totals).toMatchObject({ bagsSent: 1600, kgSent: 102000, bagsReceived: 1290, damagedBags: 3, kgReceived: 68790 });
    // Only arrived trucks that recorded both sides: BKT-2's 10 bags and 1,210 kg short.
    expect(s.totals).toMatchObject({ bagVariance: -10, kgVariance: -1210, missingFigures: 1 });
  });

  it("splits the same figures by route and by month, newest month first", () => {
    expect(s.byRoute.map((r) => [r.key, r.bkts, r.sent, r.received, r.kgSent])).toEqual([
      ["BOUAKE → YAKRO FACTORY", 4, 3, 2, 90000],
      ["BONDOUKOU → YAKRO FACTORY", 1, 1, 1, 12000],
    ]);
    expect(s.byMonth.map((r) => [r.key, r.bkts, r.sent, r.onRoad, r.waiting])).toEqual([["2026-12", 2, 1, 1, 1], ["2026-11", 3, 3, 0, 0]]);
  });

  it("lists the trucks that arrived with a difference, and those on the road with their days, oldest first", () => {
    expect(s.differences.map((t) => t.id)).toEqual(["BKT-2"]);
    expect(s.onRoad.map((o) => [o.transfer.id, o.days])).toEqual([["BKT-3", 13]]);
  });

  it("adds up what each source Bin sent (a lot's Bins together), leaving out what hasn't left", () => {
    expect(s.bySourceBin).toEqual([
      { bins: "BKE-03", bkts: 2, lots: [], bags: 800, kg: 50000 },
      { bins: "BKE-01 + BKE-02", bkts: 1, lots: ["TL-1"], bags: 600, kg: 40000 },
      { bins: "BDK-01", bkts: 1, lots: [], bags: 200, kg: 12000 },
    ]);
  });

  it("is all zeros with no BKT", () => {
    expect(transferSummary([], "2026-12-14")).toMatchObject({ totals: { bkts: 0, sent: 0, received: 0, kgSent: 0 }, byRoute: [], byMonth: [], differences: [], onRoad: [], bySourceBin: [] });
  });
});
