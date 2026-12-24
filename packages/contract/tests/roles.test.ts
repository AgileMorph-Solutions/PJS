import { describe, it, expect } from "vitest";
import { ROLE_FORMS, ROLES, canManageDeliveryPlans, canWriteStageDirectly, formById, formForRole } from "../src/data/roles.js";
import { STAGE_FIELD_MAP } from "../src/generated/stageFieldMap.js";

describe("role forms", () => {
  it("only reference stage labels that still exist in the field dictionary", () => {
    for (const form of ROLE_FORMS) {
      for (const { stageId, labels } of form.stages) {
        const spec = STAGE_FIELD_MAP[stageId];
        expect(spec, `${form.id}: unknown stage ${stageId}`).toBeTruthy();
        for (const label of labels) {
          expect(
            spec.fields.some((f) => f.label === label),
            `${form.id}: ${stageId} has no field "${label}"`
          ).toBe(true);
        }
      }
    }
  });

  it("gives only the QFS Officer a form; the Branch Manager's old one still opens what was sent on it (24 Dec 2026)", () => {
    expect(ROLES.filter((r) => formForRole(r.value)).map((r) => r.value)).toEqual(["qfs_officer"]);
    expect(formForRole("qfs_officer")?.id).toBe("qfs-jute-check");
    expect(formById("bm-reception")?.title).toMatch(/Branch Manager/);
  });

  it("lists the roles in the order of the hierarchy, Price Approval beside the QFS Officer", () => {
    expect(ROLES.map((r) => r.value).slice(0, 5)).toEqual(["admin", "branch_manager", "warehouse_incharge", "qfs_officer", "price_approver"]);
  });

  it("lets only admin and warehouse incharge write stages without approval", () => {
    const direct = ROLES.filter((r) => canWriteStageDirectly(r.value)).map((r) => r.value);
    expect(direct.sort()).toEqual(["admin", "warehouse_incharge"]);
  });
});

import { canSeeField, canSetPrice, redactStageData } from "../src/data/roles";
describe("price and amount visibility (Oct 2026)", () => {
  const sd = { "n-grn": { PRICE: "470", AMOUNT: "19158140", "GRN Weight (kept separate from Gross/Net/Paid)": "40762" }, "n-gate": { "VEHICLE NO.": "X" } };
  it("hides price and amount from the Warehouse Incharge only", () => {
    expect(canSeeField("warehouse_incharge", "n-grn", "PRICE")).toBe(false);
    expect(canSeeField("warehouse_incharge", "n-grn", "AMOUNT")).toBe(false);
    expect(canSeeField("warehouse_incharge", "n-grn", "GRN Weight (kept separate from Gross/Net/Paid)")).toBe(true);
    for (const role of ["admin", "branch_manager", "qfs_officer", "price_approver"] as const) expect(canSeeField(role, "n-grn", "PRICE")).toBe(true);
  });
  it("strips them from stage data without touching anything else, or the original", () => {
    expect(redactStageData(sd, "warehouse_incharge")).toEqual({ "n-grn": { "GRN Weight (kept separate from Gross/Net/Paid)": "40762" }, "n-gate": { "VEHICLE NO.": "X" } });
    expect(sd["n-grn"].PRICE).toBe("470");
    expect(redactStageData(sd, "admin")).toBe(sd);
  });
  it("lets Price Approval and Admin set the price, and no longer the Branch Manager (24 Dec 2026)", () => {
    expect(ROLES.filter((r) => canSetPrice(r.value)).map((r) => r.value)).toEqual(["admin", "price_approver"]);
  });
  it("lets the Branch Manager plan deliveries beside the Incharge and Admin; Price Approval and the QFS Officer don't", () => {
    expect(ROLES.filter((r) => canManageDeliveryPlans(r.value)).map((r) => r.value)).toEqual(["admin", "branch_manager", "warehouse_incharge"]);
  });
});


import { canAccessProduction } from "../src/data/roles";
describe("production access", () => {
  it("is for the Central (factory) warehouse's Incharge and QFS Officer, and admin", () => {
    expect(canAccessProduction("admin", null)).toBe(true);
    expect(canAccessProduction("warehouse_incharge", "CENTRAL")).toBe(true);
    expect(canAccessProduction("qfs_officer", "CENTRAL")).toBe(true);
  });
  it("is closed to Unit warehouse users, whatever their role", () => {
    for (const role of ["warehouse_incharge", "qfs_officer", "branch_manager"] as const) {
      expect(canAccessProduction(role, "UNIT")).toBe(false);
    }
  });
  it("is closed to a Branch Manager even at the factory, and to anyone with no warehouse yet", () => {
    expect(canAccessProduction("branch_manager", "CENTRAL")).toBe(false);
    expect(canAccessProduction("warehouse_incharge", null)).toBe(false);
    expect(canAccessProduction("qfs_officer", undefined)).toBe(false);
  });
});

import { roleFitsWarehouseType } from "../src/data/roles";
describe("which warehouse category a role fits", () => {
  it("puts Production Incharge and Factory Manager at a Central warehouse only", () => {
    for (const role of ["production_incharge", "factory_manager"] as const) {
      expect(roleFitsWarehouseType(role, "CENTRAL")).toBe(true);
      expect(roleFitsWarehouseType(role, "UNIT")).toBe(false);
      expect(roleFitsWarehouseType(role, null)).toBe(false);
    }
  });
  it("leaves the warehouse roles free to work at either category", () => {
    for (const role of ["warehouse_incharge", "branch_manager", "qfs_officer"] as const) {
      expect(roleFitsWarehouseType(role, "UNIT")).toBe(true);
      expect(roleFitsWarehouseType(role, "CENTRAL")).toBe(true);
    }
  });
});

import { canRecordIntake, canRunProduction } from "../src/data/roles";
// Lokesh, 16 Nov 2026 ("Option 1"): the warehouse records and weighs a load, production accepts it and runs what follows.
describe("the two sides of production", () => {
  it("gives the load's intake to the warehouse and everything after its acceptance to production; Admin does both", () => {
    expect(ROLES.filter((r) => canRecordIntake(r.value)).map((r) => r.value)).toEqual(["admin", "warehouse_incharge"]);
    expect(ROLES.filter((r) => canRunProduction(r.value)).map((r) => r.value)).toEqual(["admin", "production_incharge"]);
  });
  it("opens Production to the factory roles at a Central warehouse, the Factory Manager to watch", () => {
    for (const role of ["production_incharge", "factory_manager"] as const) {
      expect(canAccessProduction(role, "CENTRAL")).toBe(true);
      expect(canAccessProduction(role, "UNIT")).toBe(false);
    }
    expect(canRecordIntake("factory_manager") || canRunProduction("factory_manager")).toBe(false);
  });
});

import { canSeeFactory } from "../src/data/roles";
// 18 Nov 2026: "the warehouse guy will not see the entire production process" — the production team sees all of it.
describe("who sees production past the intake", () => {
  it("is the production team and Admin; the warehouse team (Incharge and QFS Officer) sees only its loads", () => {
    expect(ROLES.filter((r) => canSeeFactory(r.value)).map((r) => r.value)).toEqual(["admin", "production_incharge", "factory_manager"]);
  });
});

describe("a recorded value is changed only by the Warehouse Incharge or an Admin (22 Nov 2026)", () => {
  it("lets Admin and the Incharge change it, and nobody else", async () => {
    const { canChangeRecordedValue } = await import("../src/data/roles");
    const who = (stageId: string, label: string) => ROLES.filter((r) => canChangeRecordedValue(r.value, stageId, label)).map((r) => r.value);
    expect(who("n-gate", "VEHICLE NO.")).toEqual(["admin", "warehouse_incharge"]);
    // The price is Price Approval's own field, and only that one.
    expect(who("n-grn", "PRICE")).toEqual(["admin", "price_approver"]);
  });

  it("finds only real changes: filling a blank field, or sending the same value again, is not one", async () => {
    const { changesToRecorded, withoutUnchanged } = await import("../src/data/roles");
    const current = { "n-gate": { "VEHICLE NO.": "AB-123", "WH NO.": "" } };
    expect(changesToRecorded(current, { "n-gate": { "VEHICLE NO.": " AB-123 ", "WH NO.": "BKE-001" } })).toEqual([]);
    expect(changesToRecorded(current, { "n-gate": { "VEHICLE NO.": "XY-999" } })).toEqual([{ stageId: "n-gate", label: "VEHICLE NO.", recorded: "AB-123" }]);
    expect(withoutUnchanged(current, { "n-gate": { "VEHICLE NO.": "AB-123", "WH NO.": "BKE-001" } })).toEqual({ "n-gate": { "WH NO.": "BKE-001" } });
  });

  it("says whom to ask: a price is Price Approval's, since the Incharge never sees it", async () => {
    const { recordedValueMessage } = await import("../src/data/roles");
    expect(recordedValueMessage([{ stageId: "n-grn", label: "PRICE", recorded: "470" }])).toMatch(/Already recorded: PRICE \(470\).*only be changed by Price Approval or an Admin/);
    expect(recordedValueMessage([{ stageId: "n-grn", label: "PRICE", recorded: "470" }, { stageId: "n-gate", label: "VEHICLE NO.", recorded: "A" }])).toMatch(/only be changed by an Admin/);
    expect(recordedValueMessage([{ stageId: "n-gate", label: "VEHICLE NO.", recorded: "AB-123" }])).toMatch(/Warehouse Incharge or an Admin/);
  });
});

describe("sending a form again", () => {
  it("is allowed for a first form, and after approvals; a pending one or a rejection stops it", async () => {
    const { submitAgainBlocker } = await import("../src/data/roles");
    expect(submitAgainBlocker([])).toBeUndefined();
    expect(submitAgainBlocker([{ status: "approved" }, { status: "approved" }])).toBeUndefined();
    expect(submitAgainBlocker([{ status: "approved" }, { status: "submitted" }])).toMatch(/waiting for approval/);
    expect(submitAgainBlocker([{ status: "approved" }, { status: "rejected" }])).toMatch(/rejected/);
  });
});
