import { describe, it, expect } from "vitest";
import { isAllowed } from "../src/auth/policy.js";
import { canReadWarehouseFeeds, ROLES } from "@anagroci/contract/data/roles";

// The default-deny guard: a new route must be listed in policy.ts before a Branch Manager or QFS
// Officer can reach it. These pin what they can NOT do, which is what a careless edit would break.
describe("role access policy", () => {
  it("lets admin and warehouse incharge do anything", () => {
    for (const role of ["admin", "warehouse_incharge"] as const) {
      expect(isAllowed(role, "PATCH", "/api/receipts/REC-2026-0001/stages/n-gross")).toBe(true);
      expect(isAllowed(role, "POST", "/api/imports/abc/commit")).toBe(true);
    }
  });

  it("keeps Branch Manager and QFS Officer away from direct stage writes, imports and ledgers", () => {
    for (const role of ["branch_manager", "qfs_officer", "price_approver"] as const) {
      expect(isAllowed(role, "PATCH", "/api/receipts/REC-2026-0001/stages/n-gross")).toBe(false);
      expect(isAllowed(role, "POST", "/api/receipts")).toBe(false);
      expect(isAllowed(role, "POST", "/api/receipts/REC-2026-0001/branch")).toBe(false);
      expect(isAllowed(role, "POST", "/api/imports/preview")).toBe(false);
      expect(isAllowed(role, "POST", "/api/masters/suppliers")).toBe(false);
      expect(isAllowed(role, "GET", "/api/jute-ledgers")).toBe(false);
      expect(isAllowed(role, "GET", "/api/data-quality")).toBe(false);
      expect(isAllowed(role, "POST", "/api/submissions/x/approve")).toBe(false);
      expect(isAllowed(role, "POST", "/api/receipts/batch")).toBe(false);
      expect(isAllowed(role, "POST", "/api/receipts/REC-BKE-2026-0001/fiche")).toBe(false);
      expect(isAllowed(role, "POST", "/api/receipts/REC-BKE-2026-0001/bin/finalise")).toBe(false);
      expect(isAllowed(role, "POST", "/api/transfers")).toBe(false);
      expect(isAllowed(role, "POST", "/api/production/batches")).toBe(false);
      expect(isAllowed(role, "POST", "/api/users")).toBe(false);
      // Approving an exception and linking a truck to a plan are incharge actions.
      expect(isAllowed(role, "POST", "/api/receipts/REC-BKE-2026-0001/exception-approval")).toBe(false);
      expect(isAllowed(role, "POST", "/api/receipts/REC-BKE-2026-0001/delivery-plan")).toBe(false);
    }
  });

  // User, 24 Dec 2026: the Branch Manager plans deliveries and otherwise reads; the price is Price Approval's.
  it("gives each role below the Incharge its own writes in procurement and no other's", () => {
    const WRITES = {
      plans: [["POST", "/api/delivery-plans"], ["PATCH", "/api/delivery-plans/DP-1"]],
      price: [["PUT", "/api/receipts/REC-1/price"]],
      quality: [["POST", "/api/receipts/REC-1/submissions"], ["POST", "/api/quality-submissions"]],
    } as const;
    const can = (role: "branch_manager" | "price_approver" | "qfs_officer") =>
      Object.entries(WRITES).filter(([, reqs]) => reqs.every(([m, p]) => isAllowed(role, m, p))).map(([k]) => k);
    expect(can("branch_manager")).toEqual(["plans"]);
    expect(can("price_approver")).toEqual(["price"]);
    expect(can("qfs_officer")).toEqual(["quality"]);
    for (const [m, p] of [...WRITES.plans, ...WRITES.quality]) expect(isAllowed("price_approver", m, p), `${m} ${p}`).toBe(false);
    for (const [m, p] of [...WRITES.price, ...WRITES.quality]) expect(isAllowed("branch_manager", m, p), `${m} ${p}`).toBe(false);
  });

  it("lets the Branch Manager monitor: the dashboard, supplier totals and quality checks", () => {
    for (const path of ["/api/dashboard", "/api/dashboard/suppliers", "/api/quality-checks"]) {
      expect(isAllowed("branch_manager", "GET", path), path).toBe(true);
      expect(isAllowed("price_approver", "GET", path), path).toBe(false);
    }
  });

  it("lets them read receipts", () => {
    for (const role of ["branch_manager", "qfs_officer", "price_approver"] as const) {
      expect(isAllowed(role, "GET", "/api/receipts")).toBe(true);
      expect(isAllowed(role, "GET", "/api/receipts/REC-2026-0001")).toBe(true);
      expect(isAllowed(role, "GET", "/api/receipts/downstream")).toBe(true);
    }
  });

  // An unlisted role falls through to "everything": the factory roles must be listed, and kept to Production.
  it("keeps Production Incharge and Factory Manager to Production: no procurement trucks (prices), ledgers or users", () => {
    for (const role of ["production_incharge", "factory_manager"] as const) {
      expect(isAllowed(role, "GET", "/api/auth/me")).toBe(true);
      expect(isAllowed(role, "GET", "/api/masters")).toBe(true);
      expect(isAllowed(role, "GET", "/api/production/batches")).toBe(true);
      expect(isAllowed(role, "GET", "/api/production/workbook")).toBe(true);
      expect(isAllowed(role, "GET", "/api/receipts")).toBe(false);
      expect(isAllowed(role, "GET", "/api/jute-ledgers")).toBe(false);
      expect(isAllowed(role, "POST", "/api/users")).toBe(false);
      expect(isAllowed(role, "POST", "/api/masters/suppliers")).toBe(false);
    }
  });

  it("lets the Production Incharge write in Production, and the Factory Manager only read it", () => {
    expect(isAllowed("production_incharge", "PUT", "/api/production/batches/PR-1/day-ends")).toBe(true);
    expect(isAllowed("production_incharge", "DELETE", "/api/production/lot-cook-runs/3")).toBe(true);
    for (const [method, path] of [["PUT", "/api/production/batches/PR-1/day-ends"], ["POST", "/api/production/batches/PR-1/take-outs"], ["POST", "/api/production/factory-lots"], ["POST", "/api/production/workbook/preview"]] as const) {
      expect(isAllowed("factory_manager", method, path)).toBe(false);
    }
  });

  it("only lets a Branch Manager use the supplier request routes", () => {
    expect(isAllowed("branch_manager", "POST", "/api/supplier-requests")).toBe(true);
    expect(isAllowed("branch_manager", "GET", "/api/my-suppliers")).toBe(true);
    expect(isAllowed("qfs_officer", "POST", "/api/supplier-requests")).toBe(false);
    expect(isAllowed("branch_manager", "POST", "/api/supplier-requests/x/approve")).toBe(false);
  });
});

// The receipt page asks for these feeds only when canReadWarehouseFeeds says the role may have them. If the page and the
// policy ever disagree, a role either gets a page with a hole in it or a console full of 403s.
describe("warehouse feeds on the receipt page", () => {
  const FEEDS = ["/api/delivery-plans", "/api/drying-batches", "/api/receipts/REC-BKE-2026-0001/links", "/api/receipts/plan-info", "/api/receipts/REC-BKE-2026-0001/plan-info", "/api/transfers"];
  it("are asked for exactly by the roles the policy lets read them", () => {
    for (const { value: role } of ROLES) {
      for (const path of FEEDS) {
        expect(isAllowed(role, "GET", path), `${role} ${path}`).toBe(canReadWarehouseFeeds(role));
      }
    }
  });
});
