/**
 * Record locking (client review, Oct 2026): once a truck's reception record is complete it stops being editable, so
 * what was recorded is what stays recorded. Before this, only calculated fields were read-only.
 *
 * "Complete" is the GRN being complete: the quantity officially recognised into stock AND the price. They are entered
 * by different people (Warehouse Incharge, Price Approval), in either order, so locking on the quantity alone could
 * shut the price out. Admin can reopen a locked record, with a written reason that goes on the record's timeline.
 * Records that already exist are not locked retroactively; the rule applies as each one next reaches a complete GRN.
 */
import { GRN_QUANTITY_LABEL } from "./receiptStatus.js";
import { OFFLOADING_STAGES, RECEPTION_STAGES } from "../data/modules.js";

const PRICE_LABEL = "PRICE";

const filled = (v: string | undefined) => (v ?? "").trim() !== "";

/**
 * The GRN quantity is recorded: the RCN is officially in stock, so it is in its Bin and production can use it (user, 24 Dec
 * 2026). The price is not waited for here: it closes the record (isGrnComplete), it doesn't move any RCN.
 */
export function isGrnWeightRecorded(stageData: Record<string, Record<string, string>>): boolean {
  return filled(stageData["n-grn"]?.[GRN_QUANTITY_LABEL]);
}

/**
 * Both the GRN quantity and the price are recorded. A truck from the Unit warehouse (`priced: false`) has no price — nobody
 * is paid for RCN moved between the company's own warehouses — so its GRN is complete with the quantity alone (24 Nov 2026).
 */
export function isGrnComplete(stageData: Record<string, Record<string, string>>, priced = true): boolean {
  return isGrnWeightRecorded(stageData) && (!priced || filled(stageData["n-grn"]?.[PRICE_LABEL]));
}

/**
 * The truck is only waiting for its price: accepted, its GRN weight recorded, nothing in PRICE yet. What Price Approval works
 * through. A truck from the Unit warehouse never waits: it has no price.
 */
export function isWaitingForPrice(r: { stageData: Record<string, Record<string, string>>; branches: Record<string, string>; transfer?: unknown }): boolean {
  return r.branches["n-qfs"] === "pass" && !r.transfer && isGrnWeightRecorded(r.stageData) && !isGrnComplete(r.stageData);
}

/**
 * What a lock closes: the reception record itself, from the gate to the GRN. The steps that legitimately come after the
 * GRN (the system's stock update, drying, other warehouse activities, the transfer decision) stay open.
 */
export const LOCKED_STAGES: ReadonlySet<string> = new Set([...RECEPTION_STAGES, ...OFFLOADING_STAGES].filter((s) => s !== "n-stock"));

/** The only decision inside the locked record; the drying and transfer decisions come after the GRN. */
export const LOCKED_DECISIONS: ReadonlySet<string> = new Set(["n-qfs"]);

export const LOCKED_MESSAGE =
  "This record is locked: its GRN is complete, so it can no longer be changed. The Warehouse Incharge or an Admin can reopen it with a reason.";

/** Bin allocation, once finalised, is closed to changes as well, until the Warehouse Incharge or an Admin reopens it. */
export const BIN_FINALISED_MESSAGE =
  "The bin allocation has been finalised and can no longer be changed. The Warehouse Incharge or an Admin can reopen it with a reason.";
