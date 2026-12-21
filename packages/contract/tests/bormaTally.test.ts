import { describe, expect, it } from "vitest";
import { bormaTally, tallyDifference, tallyNote } from "../src/domain/bormaTally.js";

const into = (Wholes: number, Pieces: number, Reject: number, Oil: number) => ({ Wholes, Pieces, Reject, Oil });
const day = (wholesKg: string, piecesKg: string, rejectionKg: string, oilKg = "", blackRejectionKg = "") => ({ kg: { wholesKg, piecesKg, rejectionKg, oilKg, blackRejectionKg } });
// Real Lot ANG26L03 (files 7 and 18, December 2026): file 7 types 949.5 as Rejection, file 18 has it on Oil trolleys.
const L03 = [day("33850", "1206", "949.5", "", "69.5")];

describe("Shelling's output tallied with the Borma's input", () => {
  it("tallies ANG26L03: rejection and oil are one line, black rejection is left out", () => {
    const t = bormaTally({ shellingDays: L03, before: into(33850, 1206, 0, 949.5), finished: false });
    expect(t.state).toBe("tallied");
    expect(t.total).toMatchObject({ shelledKg: 36005.5, intoKg: 36005.5, differenceKg: 0 });
    expect(tallyNote(t)).toBeNull();
  });

  it("takes half a kilo of scale rounding as tallied (ANG26L02: 29,936 against 29,936.5)", () => {
    const t = bormaTally({ shellingDays: [day("29936", "1039", "658")], before: into(29936.5, 1039, 0, 658), finished: true });
    expect(t.state).toBe("tallied");
    expect(tallyDifference(t.total)).toBe("0.5 kg");
  });

  it("says what is left while trolleys go in, and that it is short once the Lot is dried", () => {
    const at = (finished: boolean) => bormaTally({ shellingDays: L03, before: into(30000, 1206, 0, 949.5), finished });
    expect(at(false).state).toBe("left");
    expect(tallyDifference(at(false).lines[0]!)).toBe("3,850 kg left to go in");
    expect(tallyNote(at(false))).toBeNull();
    expect(at(true).state).toBe("short");
    expect(tallyNote(at(true))).toMatch(/3,850 kg came out of Shelling but never went into the Borma/);
  });

  it("points out a Lot with another Lot's trolleys (ANG26H05: 38,384.9 out, 49,836 in)", () => {
    const t = bormaTally({ shellingDays: [day("37190", "56.3", "1138.6")], before: into(48641.1, 56.3, 1138.6, 0), finished: true });
    expect(t.state).toBe("over");
    expect(tallyNote(t)).toMatch(/11,451.1 kg more went into the Borma/);
  });

  it("catches a trolley with the wrong material, also before every trolley is in", () => {
    const done = bormaTally({ shellingDays: L03, before: into(33550, 1506, 0, 949.5), finished: false });
    expect(done.state).toBe("material");
    expect(tallyNote(done)).toMatch(/total agrees but the materials don't/);
    const halfway = bormaTally({ shellingDays: L03, before: into(10000, 1506, 0, 0), finished: false });
    expect(halfway.state).toBe("left");
    expect(tallyNote(halfway)).toMatch(/More pieces went into the Borma/);
  });

  it("adds up a Lot shelled over two days, and has not started without a trolley", () => {
    const t = bormaTally({ shellingDays: [day("100", "5", "2"), day("200", "5", "", "3")], before: into(0, 0, 0, 0), finished: false });
    expect(t.lines.map((l) => l.shelledKg)).toEqual([300, 10, 5]);
    expect(t.state).toBe("not_started");
  });
});
