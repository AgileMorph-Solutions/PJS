import { describe, expect, it } from "vitest";
import { traceBins, traceFlow, traceIssues, traceRates, traceTimeline, type TraceLot, type TracePacked, type TraceRaw } from "../src/domain/traceability.js";

const raw = (v: Partial<TraceRaw> = {}): TraceRaw => ({ runCode: "R1", factoryBin: "ANA-02", date: "2026-06-05", loadId: "RR-1", btmNo: "1", warehouseBin: "BIN-02", netKg: 0, dustKg: 0, voidsKg: 0, netKnown: true, ...v });
const lot = (v: Partial<TraceLot> = {}): TraceLot => ({
  code: "ANG26F05", runCode: "R1", factoryBin: "ANA-02", status: "shelled", date: "2026-06-06", cookedKg: 0, shelledKg: 0, sizes: [], coolingSilos: [], coolingAt: null, coolingCheck: "ok", bormaCheck: "ok",
  tally: "tallied", tallyNote: null, cookDays: [], shellDays: [], driedDays: [], ...v,
  shelling: { wholesKg: 0, piecesKg: 0, rejectionKg: 0, oilKg: 0, blackRejectionKg: 0, shellDustKg: 0, shellKg: 0, ...v.shelling },
  borma: { trolleys: 0, intoKg: 0, inOvenKg: 0, afterKg: 0, lossKg: 0, toPackingKg: 0, toPeelingKg: 0, ...v.borma },
});

// BIN ANA-02 (Lots F05-F10) of the client's own "Grading Output" sheet, Traceability Document 2026.
const ana02raw = raw({ netKg: 535520.35, dustKg: 4075.6, voidsKg: 37.3 });
const ana02 = lot({
  status: "dried", cookedKg: 531407.45, shelledKg: 531407.45,
  shelling: { wholesKg: 136177.4, piecesKg: 4579.3, rejectionKg: 1548.9, oilKg: 1877.5, blackRejectionKg: 2185.5, shellDustKg: 7971.11, shellKg: 377067.74 },
  borma: { trolleys: 1, intoKg: 144183.1, inOvenKg: 0, afterKg: 136160, lossKg: 8023.1, toPackingKg: 128780, toPeelingKg: 7380 },
});

const pouches = (v: Partial<TracePacked>): TracePacked => ({ runCode: "R1", factoryBin: "ANA-02", lotCode: null, date: "2026-06-10", product: "BK_Wholes · 20 kg pouch", pouches: 0, packedKg: 0, dispatchedKg: 0, openedKg: 0, leftKg: 0, contracts: [], ...v });

describe("packing in the traceability flow", () => {
  const packed = [pouches({ packedKg: 1000, dispatchedKg: 600, openedKg: 100, leftKg: 300 })];
  const dried = lot({ borma: { ...ana02.borma, afterKg: 1200 } });

  it("adds Packed and Dispatched, and what is still between the Borma and the pouches", () => {
    const f = traceFlow([], [dried], packed, { huskKg: 50, rejectionKg: 30 });
    expect(f.out).toEqual([]);
    expect(f.stages.slice(-2).map((s) => [s.key, s.kg, ...s.branches.map((b) => `${b.key} ${b.kg}`)])).toEqual([["packed", 900, "husk 50", "rejection 30", "before_packing 220"], ["dispatched", 600, "in_stock 300"]]);
  });

  it("lists a bin that packed more than it dried, even when the factory as a whole did not", () => {
    const other = lot({ code: "ANG26F20", factoryBin: "ANA-05A", borma: { ...ana02.borma, afterKg: 5000 } });
    const over = [pouches({ packedKg: 1300, dispatchedKg: 1400, leftKg: -100 })];
    expect(traceIssues([], [dried, other], over).map((i) => i.title)).toEqual(expect.arrayContaining(["Packed more than was dried", "More sent out than was packed"]));
    expect(traceIssues([], [dried, other], packed).map((i) => i.title)).not.toContain("Packed more than was dried");
  });
});

describe("the traceability flow", () => {
  const flow = traceFlow([ana02raw], [ana02]);

  it("follows BIN ANA-02 from raw to dried as the client's sheet has it", () => {
    expect(flow.stages.map((s) => [s.key, s.kg])).toEqual([["raw", 535520.35], ["cooked", 531407.45], ["shelled", 531407.45], ["into_borma", 144183.1], ["dried", 136160]]);
    expect(flow.out.map((b) => [b.key, b.kg])).toEqual([["packing", 128780], ["peeling", 7380]]);
    expect(traceIssues([ana02raw], [ana02])).toEqual([]);
  });

  it("accounts for every kg: each stage is the next one and its branches", () => {
    flow.stages.slice(1).forEach((s, i) => {
      expect(s.kg + s.branches.reduce((n, b) => n + b.kg, 0)).toBeCloseTo(flow.stages[i]!.kg, 1);
    });
  });

  it("reads the sheet's rates: good kernels 26 %, wholes 97 %, dry loss 5.56 %", () => {
    const r = traceRates([ana02]);
    expect(r.kernelYieldPct).toBeCloseTo(26.49, 2);
    expect(r.wholesPct).toBeCloseTo(96.75, 2);
    expect(r.dryLossPct).toBeCloseTo(5.56, 2);
  });

  it("shows unfinished kg as waiting, never as a loss", () => {
    const f = traceFlow([raw({ netKg: 1000 })], [lot({ cookedKg: 600, shelledKg: 400, shelling: { ...ana02.shelling, wholesKg: 100, piecesKg: 0, rejectionKg: 0, oilKg: 0 }, borma: { ...ana02.borma, intoKg: 70, inOvenKg: 30, afterKg: 37, lossKg: 3 } })]);
    expect(f.stages.flatMap((s) => s.branches).filter((b) => b.kind === "waiting").map((b) => [b.key, b.kg])).toEqual([["before_cooking", 400], ["before_shelling", 200], ["before_borma", 30], ["in_oven", 30]]);
  });

  it("calls kernels missing only once the Lot is dried, and one Lot's surplus never hides another's gap", () => {
    const k = { ...ana02.shelling, wholesKg: 100, piecesKg: 0, rejectionKg: 0, oilKg: 0 };
    const f = traceFlow([], [lot({ status: "dried", shelling: k, borma: { ...ana02.borma, intoKg: 80 } }), lot({ code: "ANG26F06", shelling: k, borma: { ...ana02.borma, intoKg: 120 } })]);
    expect(f.stages.find((s) => s.key === "into_borma")!.branches.find((b) => b.key === "missing")).toMatchObject({ kg: 20, kind: "missing" });
  });

  it("starts at cooking when no load is weighed, and says so", () => {
    expect(traceFlow([], [ana02]).stages[0]!.key).toBe("cooked");
    expect(traceIssues([], [ana02])[0]!.title).toBe("No raw cashew weighed");
  });

  it("points out steps that disagree without changing them", () => {
    const titles = traceIssues([raw({ netKg: 100, netKnown: false })], [lot({ cookedKg: 200, shelledKg: 300, tally: "over", borma: { ...ana02.borma, lossKg: -5 } })]).map((i) => i.title);
    expect(titles).toEqual(["Cooked more than came in", "Day-end weights missing", "Shelled more than was cooked", "Shelling and Borma don't tally", "Heavier after the Borma than before"]);
  });
});

describe("traceability by production bin and over time", () => {
  it("adds up a line per production bin, in the order first used", () => {
    const rows = traceBins([raw({ factoryBin: "ANA-05A", date: "2026-06-14", netKg: 50 }), ana02raw], [ana02, lot({ code: "X", factoryBin: null, date: "2026-06-20", cookedKg: 5 })]);
    expect(rows.map((r) => [r.factoryBin, r.rawKg, r.cookedKg, r.lots.length])).toEqual([["ANA-02", 535520.35, 531407.45, 1], ["ANA-05A", 50, 0, 0], [null, 0, 5, 1]]);
  });

  it("draws a column a day, idle days included, and a column a week once it is long", () => {
    const short = traceTimeline([lot({ cookDays: [{ date: "2026-06-01", kg: 10 }], shellDays: [{ date: "2026-06-03", kg: 9 }] })]);
    expect(short).toMatchObject({ by: "day", periods: [{ start: "2026-06-01", cookedKg: 10 }, { start: "2026-06-02", cookedKg: 0, shelledKg: 0 }, { start: "2026-06-03", shelledKg: 9 }] });
    const long = traceTimeline([lot({ cookDays: [{ date: "2026-06-03", kg: 10 }, { date: "2026-06-07", kg: 1 }, { date: "2026-08-03", kg: 5 }] })]);
    expect(long.by).toBe("week");
    // Wed 3 June and Sun 7 June are the week of Monday 1 June.
    expect(long.periods[0]).toMatchObject({ start: "2026-06-01", cookedKg: 11 });
    expect(long.periods).toHaveLength(10);
    expect(long.periods.at(-1)).toMatchObject({ start: "2026-08-03", cookedKg: 5 });
  });
});
