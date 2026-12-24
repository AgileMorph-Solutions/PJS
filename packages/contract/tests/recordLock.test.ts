import { stageGate } from "../src/domain/phaseGate";
import { describe, it, expect } from "vitest";
import { isGrnComplete, isGrnWeightRecorded, isWaitingForPrice, LOCKED_STAGES, LOCKED_DECISIONS } from "../src/domain/recordLock";
import { autoFill, isAutoField } from "../src/data/autoFields";
import { MODULE_STAGES, MODULE_STATUSES, moduleOfStage, RECEPTION_STAGES, OFFLOADING_STAGES } from "../src/data/modules";
import { ALL_STATUSES } from "../src/domain/receiptStatus";
import { STAGE_FIELD_MAP } from "../src/generated/stageFieldMap";
import { GRN_QUANTITY_LABEL } from "../src/domain/receiptStatus";

describe("when a record is complete enough to lock", () => {
  it("needs both the GRN quantity and the price, in either order", () => {
    expect(isGrnComplete({})).toBe(false);
    expect(isGrnComplete({ "n-grn": { [GRN_QUANTITY_LABEL]: "30000" } })).toBe(false);
    expect(isGrnComplete({ "n-grn": { PRICE: "470" } })).toBe(false);
    expect(isGrnComplete({ "n-grn": { PRICE: "470", [GRN_QUANTITY_LABEL]: "30000" } })).toBe(true);
    expect(isGrnComplete({ "n-grn": { PRICE: "470", [GRN_QUANTITY_LABEL]: "  " } })).toBe(false);
  });

  it("closes the reception record from the gate to the GRN, and leaves the steps after the GRN open", () => {
    for (const s of ["n-gate", "n-verify", "n-gross", "n-qfs", "n-unload", "n-netwt", "n-lot", "n-bin", "n-grn"]) expect(LOCKED_STAGES.has(s), s).toBe(true);
    for (const s of ["n-stock", "n-drying", "n-otheract", "n-ledger", "n-xferdec"]) expect(LOCKED_STAGES.has(s), s).toBe(false);
    expect([...LOCKED_DECISIONS]).toEqual(["n-qfs"]); // drying and transfer decisions happen after the GRN
  });
});

describe("the two receiving modules", () => {
  it("name only stages that exist, and never the same stage twice", () => {
    const ids = new Set(Object.keys(STAGE_FIELD_MAP));
    const all = [...RECEPTION_STAGES, ...OFFLOADING_STAGES];
    for (const s of all) expect(ids.has(s), `${s} is not a stage`).toBe(true);
    expect(new Set(all).size).toBe(all.length);
    expect(MODULE_STAGES.reception).toBe(RECEPTION_STAGES);
    expect(moduleOfStage("n-qfs")).toBe("reception");
    expect(moduleOfStage("n-grn")).toBe("offloading");
    expect(moduleOfStage("n-drying")).toBeNull();
  });
});

describe("which truck is in which module", () => {
  it("every status belongs to exactly one module, so no truck is in both lists or in neither", () => {
    const all = [...MODULE_STATUSES.reception, ...MODULE_STATUSES.offloading];
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual([...ALL_STATUSES].sort());
  });
});

describe("dates that fill themselves", () => {
  const ctx = { today: "2026-10-16", arrivalDate: "2026-10-14" };

  it("fills a blank arrival date from the receipt's own arrival date, and a blank offloading date with today", () => {
    expect(autoFill("n-gate", { "VEHICLE NO.": "1KT" }, undefined, ctx)).toMatchObject({ "DATE OF ARRIVAL": "2026-10-14" });
    expect(autoFill("n-unload", { "BON SACS (good bags)": "100" }, {}, ctx)).toEqual({ "DATE OF OFFLOADING": "2026-10-16" });
  });

  it("never overrides what the person gave, what is already stored, or a deliberate clear", () => {
    expect(autoFill("n-gate", { "DATE OF ARRIVAL": "2026-09-01" }, undefined, ctx)).not.toHaveProperty("DATE OF ARRIVAL");
    expect(autoFill("n-gate", { "VEHICLE NO.": "1KT" }, { "DATE OF ARRIVAL": "2026-09-01" }, ctx)).not.toHaveProperty("DATE OF ARRIVAL");
    expect(autoFill("n-gate", { "DATE OF ARRIVAL": "" }, undefined, ctx)).not.toHaveProperty("DATE OF ARRIVAL");
  });

  it("touches nothing on a stage that has no auto date", () => {
    expect(autoFill("n-qfs", { KOR: "47" }, undefined, ctx)).toEqual({});
    expect(isAutoField("n-gate", "DATE OF ARRIVAL")).toBe(true);
    expect(isAutoField("n-gate", "VEHICLE NO.")).toBe(false);
  });
});

describe("a GRN weight with no price yet (24 Dec 2026)", () => {
  const weighed = { "n-grn": { [GRN_QUANTITY_LABEL]: "30000" } };
  it("puts the Lot in stock and leaves the record open for its price", () => {
    expect(isGrnWeightRecorded(weighed)).toBe(true);
    expect(isGrnComplete(weighed)).toBe(false);
  });
  it("is what waits for Price Approval: not a truck with its price, a refused one, or one from the Unit warehouse", () => {
    const pass = { "n-qfs": "pass" };
    expect(isWaitingForPrice({ stageData: weighed, branches: pass })).toBe(true);
    expect(isWaitingForPrice({ stageData: { "n-grn": { ...weighed["n-grn"], PRICE: "470" } }, branches: pass })).toBe(false);
    expect(isWaitingForPrice({ stageData: {}, branches: pass })).toBe(false);
    expect(isWaitingForPrice({ stageData: weighed, branches: { "n-qfs": "fail" } })).toBe(false);
    expect(isWaitingForPrice({ stageData: weighed, branches: pass, transfer: {} })).toBe(false);
  });
  it("opens the Lot's last question (ready for production), while the steps that close the record's books still wait", () => {
    const r = { stageData: weighed, branches: { "n-qfs": "pass" } };
    expect(stageGate(r, "n-xferdec").open).toBe(true);
    expect(stageGate(r, "n-stock").open).toBe(false);
    expect(stageGate({ stageData: {}, branches: {} }, "n-xferdec").message).toMatch(/GRN weight is recorded/);
  });
});
