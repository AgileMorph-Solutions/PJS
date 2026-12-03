import { describe, it, expect } from "vitest";
import { dayClosingStock, withDayClosingStock, type DayTruck } from "../src/domain/dayClosingStock.js";
import { deriveStatus } from "../src/domain/receiptStatus.js";

const truck = (over: Partial<DayTruck> & { net?: string; stock?: boolean; closing?: string }): DayTruck => ({
  warehouse: over.warehouse ?? "YAKRO FACTORY",
  arrivalDate: over.arrivalDate ?? "2026-12-03",
  branches: over.branches ?? { "n-qfs": "pass" },
  stageData: {
    ...(over.net !== undefined ? { "n-netwt": { "NET WT KGS": over.net } } : {}),
    ...(over.stock ? { "n-stock": { "Added to stock from this truck (kg)": "1", ...(over.closing !== undefined ? { "Closing stock (kg)": over.closing } : {}) } } : {}),
  },
});

describe("the day's closing stock (3 Dec 2026)", () => {
  it("adds up the net weight of every truck offloaded at the warehouse that day, this one included", () => {
    const day = [truck({ net: "5000" }), truck({ net: "40 762" }), truck({ net: "1234,5" })];
    expect(dayClosingStock(day, "YAKRO FACTORY", "2026-12-03")).toBe("46996.5");
  });

  it("leaves out other warehouses, other days, rejected trucks and trucks not unloaded yet", () => {
    const trucks = [
      truck({ net: "5000" }),
      truck({ net: "9000", warehouse: "BOUAKE" }),
      truck({ net: "9000", arrivalDate: "2026-12-02" }),
      truck({ net: "9000", branches: { "n-qfs": "fail" } }),
      truck({}),
    ];
    expect(dayClosingStock(trucks, "YAKRO FACTORY", "2026-12-03")).toBe("5000");
  });

  it("is 0, not blank, on a day where nothing has been offloaded yet", () => {
    expect(dayClosingStock([truck({})], "YAKRO FACTORY", "2026-12-03")).toBe("0");
  });

  it("is written only into a started stock step, so no truck's status moves", () => {
    const trucks = [truck({ net: "5000", stock: true }), truck({ net: "4000" })];
    const out = withDayClosingStock(trucks);
    expect(out[0]!.stageData["n-stock"]!["Closing stock (kg)"]).toBe("9000");
    expect(out[1]!.stageData["n-stock"]).toBeUndefined();
    expect(out.map((r) => deriveStatus(r))).toEqual(trucks.map((r) => deriveStatus(r)));
  });

  it("keeps a figure the warehouse typed, and works out a blank one", () => {
    const trucks = [truck({ net: "5000", stock: true, closing: "120000" }), truck({ net: "4000", stock: true, closing: "  " })];
    const [typed, blank] = withDayClosingStock(trucks);
    expect(typed!.stageData["n-stock"]!["Closing stock (kg)"]).toBe("120000");
    expect(blank!.stageData["n-stock"]!["Closing stock (kg)"]).toBe("9000");
  });

  it("serves the total as closing + added from the worked-out closing stock", () => {
    const [r] = withDayClosingStock([truck({ net: "5000", stock: true }), truck({ net: "4000" })]);
    expect(r!.stageData["n-stock"]!["Total warehouse stock after this truck (kg)"]).toBe("9001");
  });
});
