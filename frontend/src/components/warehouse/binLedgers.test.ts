import { describe, it, expect } from "vitest";
import { binLedgerDefaults } from "./binLedgers";

// 1 Dec 2026, user: the Activity ledger's "Performed by" shows the signed-in person by default, and stays changeable.
describe("a new Activity ledger entry", () => {
  it("starts with the signed-in person as Performed by, beside now, this Bin and this warehouse", () => {
    expect(binLedgerDefaults("n-ledger", "BKE-002-BIN-003", "BOUAKE", "Warehouse Incharge")).toMatchObject({
      "Performed by": "Warehouse Incharge", "Linked Lot/Bin": "BKE-002-BIN-003", Location: "BOUAKE",
    });
  });

  it("leaves Performed by out when there is no name, so the server fills it rather than saving a blank", () => {
    expect(binLedgerDefaults("n-ledger", "BKE-002-BIN-003", "BOUAKE", "  ")).not.toHaveProperty("Performed by");
  });

  it("gives Other warehouse activities nothing to start with", () => {
    expect(binLedgerDefaults("n-otheract", "BKE-002-BIN-003", "BOUAKE", "Warehouse Incharge")).toEqual({});
  });
});
