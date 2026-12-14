import { describe, expect, it } from "vitest";
import { bormaBlocks, bormaOvens, bormaProcess, bormaRejectionKg, ovenHours, qc8Averages, qc8Figures, trolleyFigures } from "../src/domain/borma.js";
import { busyMachines, entryDateAhead, entryError, entryFieldNotes, entryFinishError, entryNotes, entryOpenStarts, entryStarts, finishedValues, isOpenEntry } from "../src/domain/lotEntries.js";
import { lotStatus } from "../src/domain/cooking.js";
import { chainMachinePeeling, machinePeelingError, machinePeelingFieldNotes, machinePeelingProblems, sentToManualPeelingKg } from "../src/domain/machinePeeling.js";
import { peelerBand, peelerSummary, peelingOverview, peelingDayError, peelingDayFieldNotes, peelingDayNotes, peelingFigures } from "../src/domain/peeling.js";

// Real rows of the client's files (8 Dec 2026).
const trolley119 = { bormaNo: "1", trolleyNo: "119", material: "Wholes", trolleyKg: "222.5", grossKg: "567.9", afterTrolleyKg: "222.5", afterGrossKg: "546.5", to: "Packing" };

describe("Borma, as files 18, 20 and 14 have it", () => {
  it("works out a trolley's nets and loss as file 18 (ANG26G15, trolley 119: 345.4 → 324 kg, 6.2 %)", () => {
    const f = trolleyFigures(trolley119);
    expect(f).toMatchObject({ netBeforeKg: 345.4, netAfterKg: 324, lossKg: 21.4 });
    expect(f.lossPct!).toBeCloseTo(6.1957, 3);
    // The trolley after is the one before unless typed (equal on 99.6 % of the sheet's lines).
    expect(trolleyFigures({ ...trolley119, afterTrolleyKg: "" }).netAfterKg).toBe(324);
  });

  it("saves a trolley as it goes in, and weighs it after: the destination starts from its material", () => {
    const going = { ...trolley119, afterTrolleyKg: "", afterGrossKg: "", to: "" };
    expect(entryError("borma_trolley", { date: "2026-07-20", values: going })).toBeNull();
    const line = { kind: "borma_trolley", status: "approved", values: going };
    expect(isOpenEntry(line)).toBe(true);
    expect(entryOpenStarts("borma_trolley", going, new Date())).toEqual({ afterTrolleyKg: "222.5", to: "Packing" });
    expect(entryOpenStarts("borma_trolley", { ...going, material: "Pieces" }, new Date()).to).toBe("Peeling");
    expect(entryFinishError("borma_trolley", "2026-07-20", going, { to: "Packing" })).toMatch(/Enter after gross weight/);
    expect(entryFinishError("borma_trolley", "2026-07-20", going, { afterGrossKg: "546.5", to: "Packing" })).toBeNull();
    expect(isOpenEntry({ ...line, values: finishedValues("borma_trolley", going, { afterGrossKg: "546.5", to: "Packing" }) })).toBe(false);
  });

  it("only warns about a trolley that gains weight or loses an unusual share", () => {
    expect(entryNotes("borma_trolley", { ...trolley119, afterGrossKg: "570" }, {})).toEqual([expect.stringMatching(/can't gain weight/)]);
    expect(entryNotes("borma_trolley", { ...trolley119, afterGrossKg: "500" }, {})).toEqual([expect.stringMatching(/usually loses 2–10 %/)]);
    expect(entryNotes("borma_trolley", { ...trolley119, bormaNo: "15" }, {})).toEqual([expect.stringMatching(/14 Borma ovens/)]);
  });

  it("starts an oven run as file 20 runs them, on the next free oven, and stops it later", () => {
    const now = new Date(2026, 6, 2, 7, 44);
    const run = entryStarts("borma_run", now, undefined, ["1", "2"]);
    expect(run).toEqual({
      bormaNo: "3", start: "07:44", pressureBar: "3",
      cycle1Temp: "77", cycle1Hours: "4", cycle2Temp: "76", cycle2Hours: "3", cycle3Temp: "75", cycle3Hours: "2", cycle4Temp: "72", cycle4Hours: "0",
    });
    expect(entryError("borma_run", { date: "2026-07-02", values: run })).toBeNull();
    // 55 runs of December have no cycles at all.
    expect(entryError("borma_run", { date: "2026-12-01", values: { bormaNo: "3", start: "07:44", pressureBar: "3" } })).toBeNull();
    expect(busyMachines("borma_run", [{ kind: "borma_run", status: "approved", values: run }])).toEqual(["3"]);
    // File 20's first line: 07:44 to 16:44 is 9 h, as its cycles add up to.
    expect(ovenHours({ start: "07:44", stop: "16:44" })).toBe(9);
    expect(entryNotes("borma_run", { ...run, stop: "16:44" }, {})).toEqual([]);
    expect(entryNotes("borma_run", { ...run, stop: "10:44" }, {})).toEqual([expect.stringMatching(/ran 3 h but its cycles add up to 9 h/)]);
    expect(entryNotes("borma_run", run, { busy: ["3"] })).toEqual([expect.stringMatching(/Borma 3 is still running/)]);
  });

  it("works out QC-8 as file 14 (ANG26E01,E02 of 22/05: 68 % good, 1.1 % pieces, 2 % dirt/oil)", () => {
    const v = { sampleG: "1000", nutCount: "270", moisture: "3.3", goodKernelsG: "680", piecesG: "11", scorchedG: "9", spottedG: "76", puk3G: "22", shrivelledG: "53", dessertG: "17", oilG: "11", dirtyG: "9", rejectionG: "9", huskG: "103" };
    const f = qc8Figures(v);
    expect(f.goodKernelsPct).toBeCloseTo(68);
    expect(f.piecesPct).toBeCloseTo(1.1);
    expect(f.dirtOilPct).toBeCloseTo(2);
    expect(f.huskPct).toBeCloseTo(10.3);
    expect(f.spottedPct).toBeCloseTo(9.8); // with its PUK3, as the sheet's formula
    expect(f.errorG).toBe(0);
    expect(entryNotes("qc8", v, {})).toEqual([]);
    expect(entryNotes("qc8", { ...v, huskG: "90" }, {})).toEqual([expect.stringMatching(/add up to 987 g/)]);
    expect(entryNotes("qc8", { ...v, bWholesG: "900", bBrokenG: "60" }, {})).toEqual([expect.stringMatching(/Before peeling, the parts add up to 960 g/)]);
    expect(entryNotes("qc8", { ...v, bWholesG: "950", bBrokenG: "50" }, {})).toEqual([]);
    expect(entryError("qc8", { date: "2026-05-22", values: v })).toMatch(/Choose OK or No · back to Borma/);
    expect(entryError("qc8", { date: "2026-05-22", values: v, decision: "no" })).toBeNull();
  });

  it("adds a Lot's trolleys up into file 8's report, leaving a trolley still in the oven out of the loss", () => {
    const b = bormaProcess([
      { values: trolley119 },
      { values: { ...trolley119, material: "Pieces", grossKg: "322.5", afterGrossKg: "312.5", to: "Peeling" } },
      { values: { ...trolley119, afterGrossKg: "" } },
    ]);
    expect(b.before).toEqual({ Wholes: 690.8, Pieces: 100, Reject: 0, Oil: 0 });
    expect(b.after).toEqual({ Wholes: 324, Pieces: 90, Reject: 0, Oil: 0 });
    expect(b).toMatchObject({ beforeKg: 790.8, afterKg: 414, lossKg: 31.4, toPacking: 324, toPeeling: 90, trolleys: 3, inOven: 1 });
    expect(b.lossPct!).toBeCloseTo((31.4 / 445.4) * 100);
  });

  it("splits a Lot into file 18's Packing, Peeling and Final report, and lists each Borma's trolleys, loss and hours", () => {
    const lines = [
      { values: trolley119 },
      { values: { ...trolley119, bormaNo: "2", material: "Reject", grossKg: "322.5", afterGrossKg: "312.5", to: "Peeling" } },
      { values: { ...trolley119, bormaNo: "2", material: "Oil", grossKg: "272.5", afterGrossKg: "270.5", to: "Peeling" } },
      { values: { ...trolley119, bormaNo: "10", afterGrossKg: "", to: "" } },
    ];
    const b = bormaBlocks(lines);
    expect(b.packing).toMatchObject({ trolleys: 1, grossBeforeKg: 567.9, netBeforeKg: 345.4, netAfterKg: 324, lossKg: 21.4 });
    expect(b.peeling).toMatchObject({ trolleys: 2, netBeforeKg: 150, netAfterKg: 138, lossKg: 12, lossPct: 8 });
    expect(b.final).toMatchObject({ trolleys: 3, netBeforeKg: 495.4, netAfterKg: 462, lossKg: 33.4 });
    expect(bormaRejectionKg(b.final.after)).toBe(138);
    const ovens = bormaOvens(lines, [{ values: { bormaNo: "2", start: "07:44", stop: "16:44" } }, { values: { bormaNo: "2", start: "07:44" } }]);
    expect(ovens.map((o) => [o.bormaNo, o.trolleys, o.runs, o.hours])).toEqual([["1", 1, 0, 0], ["2", 2, 2, 9], ["10", 1, 0, 0]]);
    expect(ovens[1]!.avgLossPct).toBeCloseTo((10 + 4) / 2);
    expect(ovens[2]!.avgLossPct).toBeNull();
  });

  it("averages a Lot's QC-8 samples", () => {
    expect(qc8Averages([])).toBeNull();
    expect(qc8Averages([{ values: { sampleG: "1000", scorchedG: "10" } }, { values: { sampleG: "1000", scorchedG: "30" } }])).toMatchObject({ samples: 2, scorchedPct: 2 });
  });

  it("dries a Lot once every trolley is weighed after and QC-8 says OK", () => {
    expect(lotStatus({ inCooling: true, cooling: "ok", shellingDays: 1, colourSorted: true, dried: true })).toBe("dried");
    expect(lotStatus({ inCooling: true, cooling: "ok", shellingDays: 1, colourSorted: true, dried: false })).toBe("colour_sorted");
  });
});

/** Real rows of the sheets pass without a word; a typing slip is named under its box. Every one still saves. */
describe("usual ranges of the Borma, peeling and grading forms", () => {
  it("warns under the box of a trolley's weight", () => {
    expect(entryFieldNotes("borma_trolley", trolley119)).toEqual({});
    const slip = { ...trolley119, trolleyNo: "3359", trolleyKg: "22.5", grossKg: "5679", bormaNo: "15" };
    expect(entryFieldNotes("borma_trolley", slip)).toEqual({
      trolleyNo: "Trolley no is above the usual range (0–450). Please check.",
      trolleyKg: "Before trolley weight is below the usual range (212–228 kg). Please check.",
      grossKg: "Before gross weight is above the usual range (250–600 kg). Please check.",
      bormaNo: expect.stringMatching(/14 Borma ovens/),
    });
    expect(entryError("borma_trolley", { date: "2026-07-20", values: slip })).toBeNull();
    // Not a number is the form's own problem, said once.
    expect(entryFieldNotes("borma_trolley", { ...trolley119, trolleyKg: "abc" })).toEqual({});
    // Trolleys are numbered (every one of file 18's rows): letters are refused.
    expect(entryError("borma_trolley", { date: "2026-07-20", values: { ...trolley119, trolleyNo: "abc" } })).toBe("Trolley no must be a number, 0 or more.");
  });

  it("says when a trolley is still in a Borma, on any Lot", () => {
    const loads = [{ lotCode: "ANG26G14", date: "2026-07-20", values: { ...trolley119, bormaNo: "7", afterGrossKg: "" } }];
    expect(entryNotes("borma_trolley", { ...trolley119, afterGrossKg: "" }, { loads })).toEqual([expect.stringMatching(/Trolley 119 is still in Borma 7 \(Lot ANG26G14\)/)]);
    expect(entryNotes("borma_trolley", { ...trolley119, trolleyNo: "109" }, { loads })).toEqual([]);
  });

  it("warns about an oven run's pressure, cycles and hours", () => {
    const run = { bormaNo: "3", start: "07:44", stop: "16:44", pressureBar: "3", cycle1Temp: "77", cycle1Hours: "4", cycle2Temp: "76", cycle2Hours: "3", cycle3Temp: "75", cycle3Hours: "2", cycle4Temp: "72", cycle4Hours: "0" };
    expect(entryNotes("borma_run", run, {})).toEqual([]);
    expect(Object.keys(entryFieldNotes("borma_run", { ...run, pressureBar: "30", cycle1Temp: "177", cycle2Hours: "30" }))).toEqual(["pressureBar", "cycle1Temp", "cycle2Hours"]);
    // No cycles typed: the hours are held against the usual ones.
    expect(entryNotes("borma_run", { bormaNo: "3", pressureBar: "3", start: "07:44", stop: "09:44" }, {})).toEqual([expect.stringMatching(/ran 2 h: a run usually takes 7.5–12.5 h/)]);
  });

  it("warns about QC-8's moisture, nut count, sample and grams (file 14 has a moisture typed 303)", () => {
    expect(entryFieldNotes("qc8", { sampleG: "1000", nutCount: "270", moisture: "3.3", bWholesG: "905", goodKernelsG: "680", huskG: "103" })).toEqual({});
    expect(entryFieldNotes("qc8", { sampleG: "100", nutCount: "842", moisture: "303", bBrokenG: "642", huskG: "10" })).toEqual({
      sampleG: expect.stringMatching(/usually 1,000 g/), nutCount: expect.stringMatching(/above the usual range \(210–330\)/), moisture: expect.stringMatching(/2.4–4.6 %/),
      bBrokenG: expect.stringMatching(/^Broken before is above/), huskG: expect.stringMatching(/^Husk is below/),
    });
  });

  it("refuses a date ahead on what is typed, the day itself is fine", () => {
    for (const kind of ["borma_trolley", "borma_run", "qc8"] as const) {
      expect(entryDateAhead(kind, "2026-12-12", "2026-12-11")).toMatch(/future/);
      expect(entryDateAhead(kind, "2026-12-11", "2026-12-11")).toBeNull();
    }
    expect(machinePeelingError({ date: "2026-12-12", inputKg: "4000" }, "2026-12-11")).toMatch(/future/);
    expect(peelingDayError({ date: "2026-12-12", grades: { CW: "40" } }, "2026-12-11")).toMatch(/future/);
  });

  it("warns about a machine day's kg and husk %", () => {
    const day = { date: "2026-07-28", inputKg: "17690.8", peeled: { WHOLES: "3913.18", "FS/LWP": "7996.74", HUSK: "2520.54" }, graded: { LP: "2921.8" } };
    expect(machinePeelingFieldNotes(day)).toEqual({});
    expect(Object.keys(machinePeelingFieldNotes({ ...day, inputKg: "176908", peeled: { WHOLES: "39131.8" }, graded: { SS: "7577" } }))).toEqual(["inputKg", "peeled:WHOLES", "graded:SS"]);
    const [d] = chainMachinePeeling([{ id: 1, date: "2026-07-28", inputKg: "4000", peeled: { WHOLES: "2000", HUSK: "2000" }, graded: {} }]);
    expect(d!.notes).toEqual([expect.stringMatching(/HUSK % is 50.0 %: it is usually 9–21 %/)]);
  });

  it("warns about a grade, a worker's kg and the kg per head", () => {
    const day = { date: "2026-08-17", grades: { CW: "44", PUK2: "2.1", WW: "20" }, workers: [{ name: "KONAN", kg: "14.7" }] };
    expect(peelingDayFieldNotes(day)).toEqual({});
    expect(peelingDayFieldNotes({ grades: { CW: "440", PUK2: "21", WW: "440" }, workers: [{ name: "KONAN", kg: "147" }, { name: "", kg: "" }] })).toEqual({
      CW: expect.stringMatching(/0–300 kg/), PUK2: expect.stringMatching(/0–14 kg/), WW: expect.stringMatching(/0–55 kg/), "worker:0": expect.stringMatching(/^KONAN's kg is above the usual range \(0–22 kg\)/),
    });
    expect(peelingDayNotes({ grades: { CW: "66.1" }, workers: [{ name: "KONAN", kg: "66.1" }] })).toEqual([expect.stringMatching(/66.1 kg per head: it is usually 3–13 kg/)]);
  });
});

describe("machine peeling and grading, as the Daily report's High Care Process tab", () => {
  const d28 = { id: 1, date: "2026-07-28", inputKg: "17690.8", peeled: { WHOLES: "3913.18", "FS/LWP": "7996.74", SWP: "2956.25", BB: "294.09", HUSK: "2520.54" }, graded: {} };
  const d29 = { id: 2, date: "2026-07-29", inputKg: "4004.2", peeled: { WHOLES: "1120.8", "FS/LWP": "1791.2", SWP: "485.4", BB: "40.1", HUSK: "566.7" }, graded: { SS: "757.7", LP: "1587.5" } };

  it("works out 28 and 29 July as the sheet: husk %, totals, and the WIP carried to the next day", () => {
    const [a, b] = chainMachinePeeling([d29, d28]);
    expect(a!.figures).toMatchObject({ peeledKg: 17680.8, gradingInputKg: 15160.26, gradedKg: 0, wipKg: 15160.26 });
    expect(a!.figures.huskPct!).toBeCloseTo(14.248, 2);
    expect(b!.figures).toMatchObject({ wipBeforeKg: 15160.26, gradingInputKg: 18597.76, gradedKg: 2345.2, wipKg: 16252.56 });
    expect(b!.figures.groups["EXP-BRO"]).toBe(2345.2);
    expect([...a!.notes, ...b!.notes]).toEqual([]);
  });

  it("only warns when the kg don't balance, and refuses only what isn't a number", () => {
    const [d] = chainMachinePeeling([{ ...d28, peeled: { WHOLES: "100" }, graded: { TW: "150", UPW: "50" } }]);
    expect(d!.notes).toEqual([expect.stringMatching(/17690.8 kg went into the peeler and 100 kg came out/), expect.stringMatching(/200 kg is graded, more than the 100 kg/)]);
    expect(machinePeelingError({ ...d28, graded: { TW: "x" } })).toMatch(/TW must be a number/);
    expect(machinePeelingProblems({ date: "2026-07-28" })).toEqual({ day: expect.stringMatching(/peeled or graded/) });
    // 30 Jul on the sheet can grade without peeling: the WIP is enough.
    expect(machinePeelingError({ date: "2026-07-30", graded: { SS: "10" } })).toBeNull();
    expect(sentToManualPeelingKg([d!], 500)).toBe(200);
    expect(sentToManualPeelingKg([], 500)).toBe(500);
    expect(sentToManualPeelingKg(chainMachinePeeling([d28]), 500)).toBe(500); // peeled, not graded yet
  });
});

describe("manual peeling, as the client's workbook has it", () => {
  // Online Sheet, 17/08/2026: 74.8 kg, 11 workers, 6.8 kg a head.
  const grades = { WW: "44", CW: "4", SW: "0.8", DW: "1.6", PUK2: "2.1", PUK3: "0.9", SS: "1", LP: "1.4", OW: "7.5", SB: "5.9", Rejection: "5.6" };
  const workers = Array.from({ length: 11 }, (_, i) => ({ name: `WORKER ${i + 1}`, kg: "6.8" }));

  it("works out the day's total, manpower and kg per head", () => {
    expect(peelingFigures({ grades, workers })).toEqual({ totalKg: 74.8, rejectionKg: 5.6, manpower: 11, avgPerHead: 6.8, workersKg: 74.8 });
    expect(peelingDayError({ date: "2026-08-17", grades, workers })).toBeNull();
    expect(peelingDayError({ date: "2026-08-17", grades: {}, workers })).toMatch(/at least one grade/);
    expect(peelingDayError({ date: "2026-08-17", grades, workers: [{ name: "KONAN", kg: "" }] })).toMatch(/KONAN's kg/);
  });

  it("only warns when the workers and the grades disagree, a worker is twice, or more is peeled than sent", () => {
    expect(peelingDayNotes({ grades, workers }, 100)).toEqual([]);
    expect(peelingDayNotes({ grades, workers: [{ name: "A", kg: "50" }] })).toEqual([expect.stringMatching(/workers' kg add up to 50 kg, the grades to 74.8 kg/), expect.stringMatching(/74.8 kg per head/)]);
    expect(peelingDayNotes({ grades, workers: [...workers, { name: "worker 1", kg: "0" }] }, 100)).toEqual([expect.stringMatching(/WORKER 1 is on the day twice/)]);
    expect(peelingDayNotes({ grades, workers }, 50)).toEqual([expect.stringMatching(/more than the 50 kg/)]);
  });

  it("rates each worker by kg a day, in the workbook's bands", () => {
    expect([12, 11, 9.5, 7, 6, 4.4].map(peelerBand)).toEqual(["Good", "Average", "Average", "Poor", "Poor", "V. poor"]);
    const s = peelerSummary([{ workers: [{ name: "Konan", kg: "6" }, { name: "Tea", kg: "12" }] }, { workers: [{ name: "KONAN", frNo: "12", kg: "8" }] }]);
    expect(s).toEqual([
      { name: "Tea", frNo: "", days: 1, kg: 12, kgPerDay: 12, band: "Good" },
      { name: "Konan", frNo: "12", days: 2, kg: 14, kgPerDay: 7, band: "Poor" },
    ]);
  });

  it("builds the workbook's monthly Overview from the days", () => {
    const w = (name: string, kg: string) => ({ name, kg });
    const [aug, sep] = peelingOverview([
      { date: "2026-09-01", workers: [w("A", "12")] },
      { date: "2026-08-17", workers: [w("A", "6"), w("B", "12")] },
      { date: "2026-08-18", workers: [w("A", "8")] },
      { date: "2026-08-19", workers: [] },
    ]);
    expect(aug).toMatchObject({ month: "2026-08", volumeKg: 26, workingDays: 2, fte: 3, ftePerDay: 1.5, kgPerFte: 8.67, workers: 2 });
    expect(aug!.bands.map((b) => [b.label, b.workers, b.share])).toEqual([["Good", 1, 0.5], ["Average", 0, 0], ["Need improvement", 0, 0], ["Poor", 1, 0.5], ["V. poor", 0, 0]]);
    expect(aug!.presence[0]).toEqual({ label: "1 - 5 days", workers: 2, share: 1 });
    expect(sep!.month).toBe("2026-09");
  });
});
