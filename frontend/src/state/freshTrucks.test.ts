import { describe, expect, it } from "vitest";
import type { ReceiptRecord } from "../types/receipt";
import { mergeFreshTrucks } from "./freshTrucks";

const truck = (id: string, plate: string) => ({ id, vehicleNo: plate, stageData: {}, branches: {}, timeline: [] }) as unknown as ReceiptRecord;
const never = () => false;

describe("mergeFreshTrucks", () => {
  it("takes a new truck and a changed one, and leaves the rest as they were", () => {
    const shown = [truck("A", "1"), truck("B", "1")];
    const { trucks, changed } = mergeFreshTrucks(shown, [truck("A", "1"), truck("B", "2"), truck("C", "1")], never);
    expect(trucks.map((t) => t.vehicleNo)).toEqual(["1", "2", "1"]);
    expect(trucks[0]).toBe(shown[0]);
    expect(changed).toEqual(["B", "C"]);
  });

  it("gives the very same list back when nothing changed, so nothing redraws", () => {
    const shown = [truck("A", "1"), truck("B", "1")];
    const r = mergeFreshTrucks(shown, [truck("A", "1"), truck("B", "1")], never);
    expect(r.trucks).toBe(shown);
    expect(r.changed).toEqual([]);
  });

  it("never replaces a truck someone is typing in, nor drops one recorded since the read began", () => {
    const shown = [truck("A", "typing"), truck("NEW", "1")];
    const { trucks } = mergeFreshTrucks(shown, [truck("A", "older")], (id) => id === "A" || id === "NEW");
    expect(trucks.map((t) => t.vehicleNo)).toEqual(["typing", "1"]);
  });

  it("drops a truck the server no longer has", () => {
    const { trucks, changed } = mergeFreshTrucks([truck("A", "1"), truck("GONE", "1")], [truck("A", "1")], never);
    expect(trucks.map((t) => t.id)).toEqual(["A"]);
    expect(changed).toEqual(["GONE"]);
  });
});
