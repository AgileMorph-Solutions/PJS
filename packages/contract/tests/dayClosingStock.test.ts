import { describe, it, expect } from "vitest";
import { dayClosingStock, withDayClosingStock, type DayTruck } from "../src/domain/dayClosingStock.js";
import { deriveStatus } from "../src/domain/receiptStatus.js";

let n = 0;
const truck = (over: Partial<DayTruck> & { net?: string; stock?: boolean; closing?: string; unloaded?: string }): DayTruck => ({
  id: over.id ?? `T${++n}`,
  warehouse: over.warehouse ?? "YAKRO FACTORY",
  arrivalDate: over.arrivalDate ?? "2026-12-03",
  branches: over.branches ?? { "n-qfs": "pass" },
  stageData: {
    ...(over.net !== undefined ? { "n-netwt": { "NET WT KGS": over.net } } : {}),
    ...(over.unloaded !== undefined ? { "n-unload": { "DATE OF OFFLOADING": over.unloaded } } : {}),
    ...(over.stock ? { "n-stock": { "Added to stock from this truck (kg)": "1", ...(over.closing !== undefined ? { "Closing stock (kg)": over.closing } : {}) } } : {}),
  },
});

describe("the closing stock before a truck (14 Dec 2026)", () => {
  const mine = truck({ id: "MINE", net: "39000" });

  it("adds up every other truck up to this one's day, earlier days included, and not this truck", () => {
    const trucks = [mine, truck({ net: "5000" }), truck({ net: "40 762", arrivalDate: "2026-02-26" }), truck({ net: "1234,5", arrivalDate: "2026-12-02" })];
    expect(dayClosingStock(trucks, mine)).toBe("46996.5");
  });

  it("leaves out other warehouses, later days, rejected trucks and trucks not unloaded yet", () => {
    const trucks = [
      mine,
      truck({ net: "5000" }),
      truck({ net: "9000", warehouse: "BOUAKE" }),
      truck({ net: "9000", arrivalDate: "2026-12-04" }),
      truck({ net: "9000", branches: { "n-qfs": "fail" } }),
      truck({}),
    ];
    expect(dayClosingStock(trucks, mine)).toBe("5000");
  });

  // 14 Dec 2026, user: "trucks unloaded RCN net weight in warehouse till date". Half of Yakro's workbook trucks were unloaded a
  // day or more after they arrived: RCN is in the warehouse from the unloading, so that is the day that counts, on both sides.
  it("counts each truck from the day it was unloaded, up to the day this truck was unloaded, not by arrival", () => {
    const late = truck({ id: "LATE", net: "39000", arrivalDate: "2026-12-03", unloaded: "2026-12-05" });
    const trucks = [
      late,
      truck({ net: "1000", arrivalDate: "2026-12-01", unloaded: "2026-12-04" }), // arrived before, unloaded before this one: counts
      truck({ net: "2000", arrivalDate: "2026-12-02", unloaded: "2026-12-06" }), // arrived before, still on its truck: not yet
      truck({ net: "4000", arrivalDate: "2026-12-05", unloaded: "2026-12-05" }), // arrived after, unloaded the same day: counts
      truck({ net: "8000", arrivalDate: "2026-12-04" }), // no unloading date: its arrival day stands in
    ];
    expect(dayClosingStock(trucks, late)).toBe("13000");
    // A truck arrived on the 3rd, unloaded on the 4th: the one unloaded on the 5th is not in it yet.
    expect(dayClosingStock(trucks, truck({ id: "X", arrivalDate: "2026-12-03", unloaded: "2026-12-04" }))).toBe("9000");
  });

  it("is 0, not blank, for the warehouse's first truck", () => {
    expect(dayClosingStock([mine], mine)).toBe("0");
  });

  it("is written only into a started stock step, so no truck's status moves", () => {
    const trucks = [truck({ net: "5000", stock: true }), truck({ net: "4000" })];
    const out = withDayClosingStock(trucks);
    expect(out[0]!.stageData["n-stock"]!["Closing stock (kg)"]).toBe("4000");
    expect(out[1]!.stageData["n-stock"]).toBeUndefined();
    expect(out.map((r) => deriveStatus(r))).toEqual(trucks.map((r) => deriveStatus(r)));
  });

  it("gives a list the same figure as each truck on its own", () => {
    const trucks = ["2026-12-01", "2026-12-02", "2026-12-02", "2026-12-03"].map((arrivalDate, i) => truck({ net: String(1000 * (i + 1)), arrivalDate, stock: true }));
    expect(withDayClosingStock(trucks).map((r) => r.stageData["n-stock"]!["Closing stock (kg)"])).toEqual(trucks.map((t) => dayClosingStock(trucks, t)));
  });

  it("keeps a figure the warehouse typed, and works out a blank one", () => {
    const trucks = [truck({ net: "5000", stock: true, closing: "120000" }), truck({ net: "4000", stock: true, closing: "  " })];
    const [typed, blank] = withDayClosingStock(trucks);
    expect(typed!.stageData["n-stock"]!["Closing stock (kg)"]).toBe("120000");
    expect(blank!.stageData["n-stock"]!["Closing stock (kg)"]).toBe("5000");
  });

  it("serves the total as closing + added from the worked-out closing stock", () => {
    const [r] = withDayClosingStock([truck({ net: "5000", stock: true }), truck({ net: "4000" })]);
    expect(r!.stageData["n-stock"]!["Total warehouse stock after this truck (kg)"]).toBe("4001");
  });
});
