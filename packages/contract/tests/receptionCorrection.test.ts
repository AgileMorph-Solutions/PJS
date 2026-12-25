import { describe, expect, it } from "vitest";
import {
  CORRECTION_FORM_ID, CORRECTION_STAGES, canRequestCorrection, correctionBlocker, correctionChanges, correctionStale,
  correctionIssues, correctionOnEmpty, correctionStops, isCorrectableField, isRecorded, recordedBefore,
} from "../src/domain/receptionCorrection";
import { ROLES } from "../src/data/roles";
import { stageById } from "../src/data/stages";

describe("which fields a correction may carry", () => {
  it("covers typed reception fields", () => {
    expect(isCorrectableField("n-verify", "SUPPLIERS NAME")).toBe(true);
    expect(isCorrectableField("n-gate", "VEHICLE NO.")).toBe(true);
    expect(isCorrectableField("n-gross", "Loaded truck weight (kg)")).toBe(true);
    expect(isCorrectableField("n-grn", "GRN Weight (kept separate from Gross/Net/Paid)")).toBe(true);
    // A calculation a person may override is typed too.
    expect(isCorrectableField("n-netwt", "NET WT KGS")).toBe(true);
  });

  it("leaves out the price, the LBA code and values nobody types", () => {
    expect(isCorrectableField("n-grn", "PRICE")).toBe(false);
    expect(isCorrectableField("n-grn", "AMOUNT")).toBe(false);
    expect(isCorrectableField("n-verify", "LBA CODE")).toBe(false);
    expect(isCorrectableField("n-gross", "GROSS WT KGS")).toBe(false);
  });

  it("leaves out quality, the Lot, the Bin, and labels that don't exist", () => {
    expect(isCorrectableField("n-qfs", "KOR")).toBe(false);
    expect(isCorrectableField("n-lot", "Lot Number")).toBe(false);
    expect(isCorrectableField("n-bin", "Bin Number")).toBe(false);
    expect(isCorrectableField("n-verify", "NOT A FIELD")).toBe(false);
  });

  it("names only stages that exist, each with something to correct", () => {
    for (const id of CORRECTION_STAGES) {
      expect(stageById[id], id).toBeDefined();
      expect(stageById[id]!.fields.some((f) => isCorrectableField(id, f.n)), id).toBe(true);
    }
  });

  it("is asked for by Price Approval only", () => {
    expect(ROLES.filter((r) => canRequestCorrection(r.value)).map((r) => r.value)).toEqual(["price_approver"]);
  });
});

describe("what a correction changes", () => {
  const current = { "n-verify": { "SUPPLIERS NAME": "KONE", FICHE: "00076601" }, "n-gate": { "VEHICLE NO.": "AB 123 CD" } };

  it("lists only values that differ, trimmed", () => {
    const changes = correctionChanges(current, { "n-verify": { "SUPPLIERS NAME": "KONE ", FICHE: "00076602" }, "n-gate": { REMARKS: "late" } });
    expect(changes).toEqual([
      { stageId: "n-verify", label: "FICHE", from: "00076601", to: "00076602" },
      { stageId: "n-gate", label: "REMARKS", from: "", to: "late" },
    ]);
  });

  it("keeps what was recorded when it was sent, blank included", () => {
    expect(recordedBefore(current, { "n-verify": { FICHE: "1" }, "n-gate": { REMARKS: "x" } }))
      .toEqual({ "n-verify": { FICHE: "00076601" }, "n-gate": { REMARKS: "" } });
  });

  it("is stale when a value it would replace changed since it was sent", () => {
    const previous = { "n-verify": { FICHE: "00076601" }, "n-gate": { REMARKS: "" } };
    expect(correctionStale(previous, current)).toEqual([]);
    expect(correctionStale(previous, { ...current, "n-verify": { FICHE: "00099999" } }))
      .toEqual([{ stageId: "n-verify", label: "FICHE", from: "00076601", to: "00099999" }]);
  });

  it("waits one at a time per truck", () => {
    expect(correctionBlocker([])).toBeUndefined();
    expect(correctionBlocker([{ formId: CORRECTION_FORM_ID, status: "approved" }, { formId: "qfs-jute-check", status: "submitted" }])).toBeUndefined();
    expect(correctionBlocker([{ formId: CORRECTION_FORM_ID, status: "submitted" }])).toMatch(/already waiting/);
  });
});

describe("a correction is held to the reception's field rules", () => {
  const LOADED = "Loaded truck weight (kg)";
  const TARE = "Tare / empty truck weight (kg)";
  const change = (stageId: string, label: string, to: string, from = "") => ({ stageId, label, from, to });

  it("can't send a value that can't be right", () => {
    expect(correctionStops([change("n-gross", LOADED, "abc")])[0]).toMatch(/must be a number/);
    expect(correctionStops([change("n-gross", LOADED, "0")])[0]).toMatch(/more than 0/);
    expect(correctionStops([change("n-gross", LOADED, "-5")])).toHaveLength(1);
  });

  it("only warns about a value outside the usual range, or one that doesn't look right", () => {
    expect(correctionStops([change("n-gross", LOADED, "900000")])).toEqual([]);
    expect(correctionStops([change("n-gate", "VEHICLE NO.", "hello")])).toEqual([]);
    const issues = correctionIssues({}, [change("n-gross", LOADED, "900000")], { today: "2026-12-25" });
    expect(issues.map((i) => i.message).join(" ")).toMatch(/usual range/);
  });

  it("checks the corrected value against the truck's others, and only issues a change is part of", () => {
    const truck = { "n-gross": { [LOADED]: "40000", [TARE]: "15000" }, "n-gate": { "VEHICLE NO.": "hello" } };
    // An empty truck corrected to weigh more than the loaded one.
    const issues = correctionIssues(truck, [change("n-gross", TARE, "45000", "15000")], { today: "2026-12-25" });
    expect(issues.some((i) => i.involves.some(([s, l]) => s === "n-gross" && l === LOADED))).toBe(true);
    // The truck number's own warning is not about this correction.
    expect(issues.some((i) => i.label === "VEHICLE NO.")).toBe(false);
  });
});

describe("a correction changes recorded values only", () => {
  it("knows a field with a value from one without", () => {
    const truck = { "n-gate": { "VEHICLE NO.": "827KT01", REMARKS: "  " } };
    expect(isRecorded(truck, "n-gate", "VEHICLE NO.")).toBe(true);
    expect(isRecorded(truck, "n-gate", "REMARKS")).toBe(false);
    expect(isRecorded(truck, "n-gross", "Loaded truck weight (kg)")).toBe(false);
  });

  it("refuses filling an empty field, not changing a recorded one", () => {
    const changes = correctionChanges({ "n-gate": { "VEHICLE NO.": "827KT01" } }, { "n-gate": { "VEHICLE NO.": "AA459KL03", REMARKS: "Gate note" } });
    const refused = correctionOnEmpty(changes);
    expect(refused).toHaveLength(1);
    expect(refused[0]).toMatch(/^REMARKS isn't recorded/);
  });
});
