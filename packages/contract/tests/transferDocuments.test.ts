import { describe, it, expect } from "vitest";
import { blockingFicheUses, duplicateFicheWarning, ficheKey, invalidFicheMessage, isTransferDocumentKind, sameFicheNumber } from "../src/domain/transferDocuments";

describe("fiche numbers", () => {
  it("are the same fiche with or without the printed leading zeros, and a typed odd value still matches itself", () => {
    expect(sameFicheNumber("00076601", "76601")).toBe(true);
    expect(sameFicheNumber(" 76 601 ", "76601")).toBe(true);
    expect(sameFicheNumber("76601", "76602")).toBe(false);
    expect(sameFicheNumber("SVR-F-1", "svr-f-1")).toBe(true);
    expect(sameFicheNumber("", "")).toBe(false);
    expect(ficheKey(null)).toBe("");
  });

  it("warn with where else the number is, three places at most and how many more", () => {
    expect(duplicateFicheWarning("76601", [])).toBeNull();
    expect(duplicateFicheWarning("76601", [
      { on: "truck", receiptId: "REC-BKE-2026-0001", warehouse: "BOUAKE" },
      { on: "transfer", transferId: "BKT-2026-004", kind: "source" },
    ])).toBe("Fiche 76601 is already on truck REC-BKE-2026-0001 (BOUAKE), BKT-2026-004's source / reference fiche. Check the number.");
    const four = Array.from({ length: 4 }, (_, i) => ({ on: "truck" as const, receiptId: `R${i}`, warehouse: "W" }));
    expect(duplicateFicheWarning("1", four)).toContain("and 1 more");
  });

  // User, 24 Dec 2026: a duplicate fiche must not save. The exception is one paper two records share by design.
  it("are refused as duplicates, except a supplier truck and the source fiche of the BKT its Lot left on", () => {
    const truck = { on: "truck" as const, receiptId: "REC-BKE-2026-0001", warehouse: "BOUAKE" };
    const source = { on: "transfer" as const, transferId: "BKT-2026-004", kind: "source" as const };
    const transfer = { on: "transfer" as const, transferId: "BKT-2026-005", kind: "transfer" as const };
    const all = [truck, source, transfer];
    expect(blockingFicheUses("truck", all)).toEqual([truck, transfer]);
    expect(blockingFicheUses("source", all)).toEqual([transfer]);
    expect(blockingFicheUses("transfer", all)).toEqual(all);
    expect(invalidFicheMessage("truck", " 76601 ", [truck])).toBe("Invalid fiche: 76601 is already on truck REC-BKE-2026-0001 (BOUAKE). It wasn't saved. Check the number.");
    expect(invalidFicheMessage("truck", "76601", [source])).toBeNull();
    expect(invalidFicheMessage("truck", "76601", [])).toBeNull();
  });

  it("know only the two kinds of transfer fiche", () => {
    expect(isTransferDocumentKind("source")).toBe(true);
    expect(isTransferDocumentKind("transfer")).toBe(true);
    expect(isTransferDocumentKind("other")).toBe(false);
  });
});
