/**
 * End-to-end through the HTTP layer (the repo's first buildApp().inject() test): sign-in, warehouse
 * scoping, role gates, and the submit → approve/reject flow. Runs against the live seeded database
 * like every other file here, with sentinel rows removed afterwards.
 *
 * The invariants that matter most: a PENDING submission must not move derived status or touch a
 * stage table; approval applies exactly the submitted values with an audit row; rejection is
 * terminal and applies nothing.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth/password.js";
import { createReceipt, setStageFields } from "../src/services/receipts.js";
import { ensureBin, truckToGrn } from "./helpers/truckToGrn.js";
import type { FieldChangeRecord } from "@anagroci/contract/types/receipt";

const prisma = new PrismaClient();
const app = buildApp();
const PW = "test-password-1";
const P = "umtest-";
const SUPPLIER = "UMTEST-SUP";

const cookies: Record<string, string> = {};
const ids: Record<string, string> = {};
let receiptA: string; // BOUAKE, the receipt the flows run on
let receiptB: string; // BOUAKE, the QFS jute-check flows run on
let priced: string; // BOUAKE, a truck through every phase to its GRN, so Price Approval can price it
const createdReceipts: string[] = [];

async function login(username: string) {
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username, password: PW } });
  expect(res.statusCode, `login ${username}`).toBe(200);
  const set = String(res.headers["set-cookie"]);
  cookies[username] = set.split(";")[0];
}
const as = (u: string, method: "GET" | "POST" | "PATCH" | "PUT", url: string, payload?: unknown) =>
  app.inject({ method, url, payload: payload as any, headers: { cookie: cookies[u] } });

async function mkUser(key: string, role: string, warehouse: string | null) {
  const u = await prisma.user.create({
    data: { username: P + key, displayName: key, role, warehouse, passwordHash: hashPassword(PW) },
  });
  ids[key] = u.id;
  await login(u.username);
}

async function cleanup() {
  // Trucks the shared helper walked through the phases are found by its vehicle prefix too, so a run that stopped half-way leaves none behind.
  await prisma.receipt.deleteMany({ where: { OR: [{ id: { in: createdReceipts } }, { warehouse: "BOUAKE", vehicleNo: { startsWith: "TTG" } }] } });
  await prisma.bin.deleteMany({ where: { code: "BOUAKE-BIN-T1" } });
  await prisma.supplierRequest.deleteMany({ where: { requestedBy: { username: { startsWith: P } } } });
  // assignedById has no cascade: an assigner can't be deleted while their assignments remain.
  await prisma.branchManagerSupplier.deleteMany({ where: { OR: [{ user: { username: { startsWith: P } } }, { assignedBy: { username: { startsWith: P } } }] } });
  await prisma.user.deleteMany({ where: { username: { startsWith: P } } });
  await prisma.supplier.deleteMany({ where: { code: { in: [SUPPLIER, "UMTEST-REQ"] } } });
}

beforeAll(async () => {
  await cleanup();
  await prisma.supplier.create({ data: { code: SUPPLIER, name: "UM Test Supplier" } });
  await mkUser("admin", "admin", null);
  await mkUser("wi", "warehouse_incharge", "BOUAKE");
  await mkUser("wiY", "warehouse_incharge", "YAKRO FACTORY");
  await mkUser("bm", "branch_manager", "BOUAKE");
  await mkUser("qfs", "qfs_officer", "BOUAKE");
  await mkUser("pa", "price_approver", "BOUAKE");

  receiptA = (await createReceipt("BOUAKE")).id;
  createdReceipts.push(receiptA);
  // receiptB takes the QFS jute-check flows, whose bag counts open only after the Pass (the phase order).
  receiptB = await truckToGrn({ warehouse: "BOUAKE", actor: { id: ids.admin! }, bin: "", supplierName: "UM Test Supplier", upTo: "pass" });
  createdReceipts.push(receiptB);
  await setStageFields(receiptA, "n-gate", { "VEHICLE NO.": "GATE-1" });
});
afterAll(async () => {
  await cleanup();
  await prisma.$disconnect();
  await app.close();
});

/** What the QFS Officer sends: a truck past arrival and weighing takes its first sample readings. */
const qfsForm = (extra: Record<string, Record<string, string>> = {}) => ({ values: { "n-qfs": { "Sample moisture (%)": "9.1" }, ...extra } });

describe("sign-in and scoping", () => {
  it("is 401 without a session, except health and login", async () => {
    expect((await app.inject({ method: "GET", url: "/api/receipts" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/api/health" })).statusCode).toBe(200);
    expect((await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: P + "wi", password: "nope" } })).statusCode).toBe(401);
  });

  it("returns the user's warehouse and its Unit/Central type", async () => {
    const me = (await as(P + "wi", "GET", "/api/auth/me")).json();
    expect(me).toMatchObject({ role: "warehouse_incharge", warehouse: "BOUAKE", warehouseType: "UNIT" });
  });

  it("pins non-admins to their own warehouse and lets admin see both", async () => {
    expect((await as(P + "wi", "GET", "/api/receipts?warehouse=YAKRO FACTORY")).statusCode).toBe(403);
    const mine = await as(P + "wi", "GET", "/api/receipts");
    expect(mine.statusCode).toBe(200);
    expect(mine.json().every((r: any) => ["BOUAKE"].includes(r.warehouse) || r.warehouse.startsWith("BKE"))).toBe(true);
    expect((await as(P + "admin", "GET", "/api/receipts?warehouse=YAKRO FACTORY")).statusCode).toBe(200);
  });

  it("blocks a Warehouse Incharge from another warehouse's receipt", async () => {
    expect((await as(P + "wiY", "GET", `/api/receipts/${receiptA}`)).statusCode).toBe(403);
    expect((await as(P + "wiY", "PATCH", `/api/receipts/${receiptA}/stages/n-gross`, { fields: { "GROSS WT KGS": "1" } })).statusCode).toBe(403);
  });

  it("keeps Branch Manager and QFS off direct writes", async () => {
    const patch = { fields: { "GROSS WT KGS": "1" } };
    expect((await as(P + "bm", "PATCH", `/api/receipts/${receiptA}/stages/n-gross`, patch)).statusCode).toBe(403);
    expect((await as(P + "qfs", "PATCH", `/api/receipts/${receiptA}/stages/n-gross`, patch)).statusCode).toBe(403);
    expect((await as(P + "bm", "GET", "/api/jute-ledgers")).statusCode).toBe(403);
  });
});

describe("user administration", () => {
  it("is admin-only", async () => {
    expect((await as(P + "wi", "GET", "/api/users")).statusCode).toBe(403);
    expect((await as(P + "admin", "GET", "/api/users")).statusCode).toBe(200);
  });

  // People work at a warehouse (BOUAKE); stores aren't a concept any more, so an old store row is refused: services/users.ts.
  it("refuses a name that isn't in the master, and an old store row", async () => {
    const body = { username: P + "x", password: PW, role: "warehouse_incharge" };
    const unknown = await as(P + "admin", "POST", "/api/users", { ...body, warehouse: "YAMOUSSOUKRO" });
    expect(unknown.statusCode).toBe(422);
    await prisma.warehouse.create({ data: { name: "UMTEST-STORE", site: "BOUAKE" } });
    try {
      const store = await as(P + "admin", "POST", "/api/users", { ...body, warehouse: "UMTEST-STORE" });
      expect(store.statusCode).toBe(422);
      expect(store.json().error).toMatch(/Choose BOUAKE/);
    } finally {
      await prisma.warehouse.delete({ where: { name: "UMTEST-STORE" } });
    }
    expect(await prisma.user.count({ where: { username: P + "x" } })).toBe(0);
  });

  it("creates a user on a warehouse, landing in its section", async () => {
    const res = await as(P + "admin", "POST", "/api/users", { username: P + "made", password: PW, role: "qfs_officer", warehouse: "BOUAKE" });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ warehouse: "BOUAKE", site: "BOUAKE", warehouseType: "UNIT" });
  });

  // The factory roles work at a Central warehouse only; a Unit one is refused on create and on a later move.
  it("puts a Production Incharge or Factory Manager on a Central warehouse only", async () => {
    for (const role of ["production_incharge", "factory_manager"]) {
      const unit = await as(P + "admin", "POST", "/api/users", { username: P + role, password: PW, role, warehouse: "BOUAKE" });
      expect(unit.statusCode).toBe(422);
      expect(unit.json().error).toMatch(/Central warehouse/);
      const central = await as(P + "admin", "POST", "/api/users", { username: P + role, password: PW, role, warehouse: "YAKRO FACTORY" });
      expect(central.statusCode).toBe(201);
      expect(central.json()).toMatchObject({ role, warehouse: "YAKRO FACTORY", warehouseType: "CENTRAL" });
      expect((await as(P + "admin", "PATCH", `/api/users/${central.json().id}`, { warehouse: "BOUAKE" })).statusCode).toBe(422);
    }
  });

  it("lets a factory role into Production, and keeps it off procurement's trucks", async () => {
    await login(P + "production_incharge");
    expect((await as(P + "production_incharge", "GET", "/api/auth/me")).statusCode).toBe(200);
    expect((await as(P + "production_incharge", "GET", "/api/receipts")).statusCode).toBe(403);
    expect((await as(P + "production_incharge", "GET", "/api/production/batches")).statusCode).toBe(200);
  });
});

describe("what the Branch Manager reaches (24 Dec 2026: plans and reads, enters no reception)", () => {
  it("sees every truck of their warehouse, whoever its supplier is assigned to, and none of another's", async () => {
    const mine = (await as(P + "bm", "GET", "/api/receipts")).json().map((r: any) => r.id);
    expect(mine).toEqual(expect.arrayContaining([receiptA, receiptB]));
    expect((await as(P + "bm", "GET", `/api/receipts/${receiptB}`)).statusCode).toBe(200);
    expect((await as(P + "bm", "GET", "/api/receipts?warehouse=YAKRO FACTORY")).statusCode).toBe(403);
  });

  it("has no form to submit, and approves nothing", async () => {
    expect((await as(P + "bm", "POST", `/api/receipts/${receiptA}/submissions`, { values: { "n-verify": { FICHE: "F-100" } } })).statusCode).toBe(403);
    expect((await as(P + "bm", "POST", "/api/submissions/x/approve")).statusCode).toBe(403);
  });

  it("only lets a Warehouse Incharge assign suppliers, and only known ones", async () => {
    expect((await as(P + "bm", "PUT", `/api/branch-managers/${ids.bm}/suppliers`, { codes: [SUPPLIER] })).statusCode).toBe(403);
    expect((await as(P + "wi", "PUT", `/api/branch-managers/${ids.bm}/suppliers`, { codes: ["NO-SUCH"] })).statusCode).toBe(422);
    expect((await as(P + "wiY", "PUT", `/api/branch-managers/${ids.bm}/suppliers`, { codes: [SUPPLIER] })).statusCode).toBe(403);
    expect((await as(P + "wi", "PUT", `/api/branch-managers/${ids.bm}/suppliers`, { codes: [SUPPLIER] })).statusCode).toBe(200);
    expect((await as(P + "bm", "GET", "/api/my-suppliers")).json().map((s: any) => s.code)).toEqual([SUPPLIER]);
  });

  it("a form of theirs still waiting from before can be approved", async () => {
    const old = await prisma.formSubmission.create({ data: { receiptId: receiptB, formId: "bm-reception", values: { "n-verify": { "REF.": "UM-OLD" } }, submittedById: ids.bm! } });
    expect((await as(P + "wi", "POST", `/api/submissions/${old.id}/approve`)).statusCode).toBe(200);
  });
});

describe("QFS submission → Warehouse Incharge approval, and what the change log says", () => {
  let submissionId: string;
  beforeAll(async () => {
    receiptA = await truckToGrn({ warehouse: "BOUAKE", actor: { id: ids.wi! }, bin: "", supplierName: "UM Test Supplier", upTo: "weight" });
    createdReceipts.push(receiptA);
  });

  it("rejects fields outside the form — including the Lot and the weights the system produces", async () => {
    const extras: Record<string, Record<string, string>>[] = [
      { "n-gross": { "Tare / empty truck weight (kg)": "1" } }, { "n-lot": { "Lot Number": "UMTEST-LOT-1" } },
      { "n-netwt": { "NET WT KGS": "40500" } }, { "n-gate": { "VEHICLE NO.": "OTHER" } }, { "n-verify": { FICHE: "F-100" } },
    ];
    for (const extra of extras) {
      const res = await as(P + "qfs", "POST", `/api/receipts/${receiptA}/submissions`, qfsForm(extra));
      expect(res.statusCode).toBe(422);
      expect(res.json().error).toMatch(/isn't part of the QFS Officer/);
    }
  });

  // REC-BKE-2026-0706 (23 Nov 2026): a QFS Officer pressed Submit with every value recorded and the one open field blank.
  it("refuses an empty form with a message that says what to do", async () => {
    const res = await as(P + "qfs", "POST", `/api/receipts/${receiptA}/submissions`, { values: { "n-qfs": { "Sample moisture (%)": "  " } } });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatch(/Nothing to submit: type a value in a field that isn't recorded yet/);
  });

  it("stores a pending submission without touching the receipt, and refuses a second one", async () => {
    const before = (await as(P + "wi", "GET", `/api/receipts/${receiptA}`)).json();
    const res = await as(P + "qfs", "POST", `/api/receipts/${receiptA}/submissions`, qfsForm());
    expect(res.statusCode, res.body).toBe(201);
    submissionId = res.json().id;
    const after = (await as(P + "wi", "GET", `/api/receipts/${receiptA}`)).json();
    expect(after.status).toBe(before.status);
    expect(after.stageData).toEqual(before.stageData);
    expect((await as(P + "qfs", "POST", `/api/receipts/${receiptA}/submissions`, qfsForm())).statusCode).toBe(422);
  });

  it("shows the queue to the Warehouse Incharge, and is not another warehouse's to approve", async () => {
    const queue = (await as(P + "wi", "GET", "/api/submissions?status=submitted")).json();
    expect(queue.some((s: any) => s.id === submissionId)).toBe(true);
    expect((await as(P + "wiY", "POST", `/api/submissions/${submissionId}/approve`)).statusCode).toBe(403);
  });

  it("applies exactly the submitted values on approval, with audit and actor", async () => {
    const before = await prisma.stageFieldChange.count({ where: { receiptId: receiptA } });
    expect((await as(P + "wi", "POST", `/api/submissions/${submissionId}/approve`)).statusCode).toBe(200);
    const r = (await as(P + "wi", "GET", `/api/receipts/${receiptA}`)).json();
    expect(r.stageData["n-qfs"]["Sample moisture (%)"]).toBe("9.1");
    expect(r.lotNo ?? "").toBe(""); // approving readings never hands out a Lot: that happens on quality pass
    const changes = await prisma.stageFieldChange.findMany({ where: { receiptId: receiptA, via: "approval" } });
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ label: "Sample moisture (%)", oldValue: null, newValue: "9.1", userId: ids.wi, submissionId });
    expect(await prisma.stageFieldChange.count({ where: { receiptId: receiptA } })).toBe(before + 1);
    expect(r.timeline[r.timeline.length - 1].note).toMatch(/Approved/);
    expect((await prisma.timelineEntry.findFirst({ where: { receiptId: receiptA }, orderBy: { id: "desc" } }))!.actorId).toBe(ids.wi);
  });

  it("can't approve or reject it twice", async () => {
    expect((await as(P + "wi", "POST", `/api/submissions/${submissionId}/approve`)).statusCode).toBe(422);
    expect((await as(P + "wi", "POST", `/api/submissions/${submissionId}/reject`, { reason: "late" })).statusCode).toBe(422);
  });

  it("audits a Warehouse Incharge's direct correction", async () => {
    const res = await as(P + "wi", "PATCH", `/api/receipts/${receiptA}/stages/n-qfs`, { fields: { "Sample moisture (%)": "9.3" } });
    expect(res.statusCode, res.body).toBe(200);
    const c = await prisma.stageFieldChange.findFirst({ where: { receiptId: receiptA, via: "direct", label: "Sample moisture (%)" } });
    expect(c).toMatchObject({ oldValue: "9.1", newValue: "9.3" });
  });

  it("Price Approval's price goes straight onto the truck, audited as theirs", async () => {
    // The price is the GRN's, and the GRN opens only after the phases before it.
    priced = await truckToGrn({ warehouse: "BOUAKE", actor: { id: ids.admin! }, bin: await ensureBin(prisma, "BOUAKE"), lbaCode: SUPPLIER, supplierName: "UM Test Supplier" });
    createdReceipts.push(priced);
    expect((await as(P + "bm", "PUT", `/api/receipts/${priced}/price`, { price: "470" })).statusCode).toBe(403);
    expect((await as(P + "pa", "PUT", `/api/receipts/${priced}/price`, { price: "470" })).statusCode).toBe(200);
    const c = await prisma.stageFieldChange.findFirst({ where: { receiptId: priced, label: "PRICE" } });
    expect(c).toMatchObject({ via: "direct", userId: ids.pa, newValue: "470" });
  });

  it("field history shows every change to an admin, newest first, with who made it", async () => {
    const res = await as(P + "admin", "GET", `/api/receipts/${receiptA}/field-changes`);
    expect(res.statusCode).toBe(200);
    const rows = res.json() as FieldChangeRecord[];
    const pricedRows = (await as(P + "admin", "GET", `/api/receipts/${priced}/field-changes`)).json() as FieldChangeRecord[];
    expect(pricedRows.find((r) => r.label === "PRICE")).toMatchObject({ by: "pa", oldValue: null, newValue: "470", via: "direct" });
    expect(rows.find((r) => r.newValue === "9.3")).toMatchObject({ by: "wi", oldValue: "9.1", approvedBy: null });
    // An approved form's values are the submitter's, not the approver's: the approver is named separately.
    expect(rows.find((r) => r.via === "approval")).toMatchObject({ by: "qfs", approvedBy: "wi", newValue: "9.1" });
    expect(rows.map((r) => r.at)).toEqual([...rows.map((r) => r.at)].sort().reverse());
  });

  it("field history never shows the Warehouse Incharge a price or amount change", async () => {
    const res = await as(P + "wi", "GET", `/api/receipts/${priced}/field-changes`);
    expect(res.statusCode).toBe(200);
    const rows = res.json() as FieldChangeRecord[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((r) => r.stageId === "n-grn" && (r.label === "PRICE" || r.label === "AMOUNT"))).toEqual([]);
    // The price must not surface under any other label either. Compared value by value, not by searching the body:
    // row ids and millisecond timestamps can contain "470" by chance.
    expect(rows.filter((r) => r.oldValue === "470" || r.newValue === "470")).toEqual([]);
  });

  it("field history is closed to the narrow roles and to another warehouse", async () => {
    expect((await as(P + "bm", "GET", `/api/receipts/${receiptA}/field-changes`)).statusCode).toBe(403);
    expect((await as(P + "wiY", "GET", `/api/receipts/${receiptA}/field-changes`)).statusCode).toBe(403);
  });
});

describe("QFS Officer submission and terminal rejection", () => {
  // The truck has passed quality, so its sample readings are in: the final ones are still the QFS Officer's to send.
  const form = { values: { "n-qfs": { "Final moisture (%)": "9.4", "Final nut count": "180" } } };
  const moisture = async () => (await as(P + "wi", "GET", `/api/receipts/${receiptB}`)).json().stageData["n-qfs"]?.["Final moisture (%)"];
  let id: string;

  // 26 Nov 2026 (user): counting bags at unloading isn't the QFS Officer's; the Warehouse Incharge records it.
  it("refuses the bag count from the QFS Officer: it isn't on their form any more", async () => {
    const bags = { values: { "n-unload": { "BON SACS (good bags)": "463", "HUMID SACS (damp bags)": "0", "Sacs déchirés (torn bags)": "15" } } };
    const res = await as(P + "qfs", "POST", `/api/receipts/${receiptB}/submissions`, bags);
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatch(/isn't part of the QFS Officer — quality analysis form/);
  });

  it("stores the quality reading as pending", async () => {
    const res = await as(P + "qfs", "POST", `/api/receipts/${receiptB}/submissions`, form);
    expect(res.statusCode).toBe(201);
    id = res.json().id;
    expect(await moisture()).toBeUndefined();
  });

  it("requires a reason to reject", async () => {
    expect((await as(P + "wi", "POST", `/api/submissions/${id}/reject`, {})).statusCode).toBe(422);
  });

  it("rejects terminally: nothing applied, no resubmission", async () => {
    expect((await as(P + "wi", "POST", `/api/submissions/${id}/reject`, { reason: "Count doesn't match the tally sheet" })).statusCode).toBe(200);
    expect(await moisture()).toBeUndefined();
    const again = await as(P + "qfs", "POST", `/api/receipts/${receiptB}/submissions`, form);
    expect(again.statusCode).toBe(422);
    expect(again.json().error).toMatch(/rejected/);
    expect((await as(P + "qfs", "GET", "/api/submissions")).json()[0]).toMatchObject({ status: "rejected", rejectReason: "Count doesn't match the tally sheet" });
  });

  it("lets the Warehouse Incharge fix the data afterwards", async () => {
    const res = await as(P + "wi", "PATCH", `/api/receipts/${receiptB}/stages/n-unload`, { fields: { "BON SACS (good bags)": "460" } });
    expect(res.statusCode).toBe(200);
  });
});

describe("QFS Officer quality analysis", () => {
  let receiptId: string;
  let submissionId: string;
  // KOR isn't among them: in the app it is only ever the cut test's result (Nov 2026), so nobody submits it.
  const quality = { "Final moisture (%)": "10.3", "Final nut count": "165" };

  beforeAll(async () => {
    // Bag counts open only once the truck has passed quality (the phase order), so this one has: arrival, weight and the Pass done.
    receiptId = await truckToGrn({ warehouse: "BOUAKE", actor: { id: ids.admin! }, bin: "", lbaCode: SUPPLIER, supplierName: "UM Test Supplier", upTo: "pass" });
    createdReceipts.push(receiptId);
  });

  it("takes the measurements in one submission (the bag counts are no longer theirs, 26 Nov 2026)", async () => {
    const res = await as(P + "qfs", "POST", `/api/receipts/${receiptId}/submissions`, { values: { "n-qfs": quality } });
    expect(res.statusCode).toBe(201);
    submissionId = res.json().id;
  });

  it("applies the measurements on approval but changes no Pass/Fail decision", async () => {
    const before = (await as(P + "wi", "GET", `/api/receipts/${receiptId}`)).json();
    expect(before.stageData["n-qfs"]).not.toMatchObject(quality);

    expect((await as(P + "wi", "POST", `/api/submissions/${submissionId}/approve`)).statusCode).toBe(200);
    const after = (await as(P + "wi", "GET", `/api/receipts/${receiptId}`)).json();
    expect(after.stageData["n-qfs"]).toMatchObject(quality);
    // The decision is the Warehouse Incharge's: the approval leaves the one they took as it was.
    expect(after.branches["n-qfs"]).toBe(before.branches["n-qfs"]);
  });

  it("records the cut-test grams, and KOR then follows them when the Incharge approves", async () => {
    const id = await truckToGrn({ warehouse: "BOUAKE", actor: { id: ids.admin! }, bin: "", lbaCode: SUPPLIER, supplierName: "UM Test Supplier", upTo: "weight" });
    createdReceipts.push(id);
    const grams = { "Sample – Good Kernel (g)": "270", "Sample – Immature (g)": "30", "Sample – Spotted (g)": "20", "Sample – Void (g)": "12" };
    const res = await as(P + "qfs", "POST", `/api/receipts/${id}/submissions`, { values: { "n-qfs": { "Final moisture (%)": "10.3", ...grams } } });
    expect(res.statusCode).toBe(201);
    expect((await as(P + "wi", "POST", `/api/submissions/${res.json().id}/approve`)).statusCode).toBe(200);
    const after = (await as(P + "wi", "GET", `/api/receipts/${id}`)).json();
    expect(after.stageData["n-qfs"]).toMatchObject({ ...grams, KOR: "52.03" }); // (270 + ½ × 50) × 0.17637
  });

  it("refuses a typed KOR sent with the grams that decide it — at submit, where the submitter can fix it", async () => {
    const id = (await createReceipt("BOUAKE")).id;
    createdReceipts.push(id);
    await setStageFields(id, "n-verify", { "LBA CODE": SUPPLIER });
    const grams = { "Sample – Good Kernel (g)": "270", "Sample – Immature (g)": "30", "Sample – Spotted (g)": "20" };
    const res = await as(P + "qfs", "POST", `/api/receipts/${id}/submissions`, { values: { "n-qfs": { ...grams, KOR: "40" } } });
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toMatch(/KOR is calculated/);
    // Grams already on the receipt count too: KOR typed alone afterwards is refused the same way.
    await setStageFields(id, "n-qfs", grams);
    const alone = await as(P + "qfs", "POST", `/api/receipts/${id}/submissions`, { values: { "n-qfs": { KOR: "40" } } });
    expect(alone.statusCode).toBe(422);
    // …and without grams too: in the app KOR is never typed (Nov 2026); only an upload keeps a sheet's own KOR.
    const bare = (await createReceipt("BOUAKE")).id;
    createdReceipts.push(bare);
    await setStageFields(bare, "n-verify", { "LBA CODE": SUPPLIER });
    expect((await as(P + "qfs", "POST", `/api/receipts/${bare}/submissions`, { values: { "n-qfs": { KOR: "47.69" } } })).statusCode).toBe(422);
  });

  it("still refuses QFS a field outside its form, and the Pass/Fail decision itself", async () => {
    const other = (await createReceipt("BOUAKE")).id;
    createdReceipts.push(other);
    const outside = await as(P + "qfs", "POST", `/api/receipts/${other}/submissions`, { values: { "n-gross": { "GROSS WT KGS": "1" } } });
    expect(outside.statusCode).toBe(422);
    expect((await as(P + "qfs", "POST", `/api/receipts/${other}/branch`, { stageId: "n-qfs", branchId: "pass" })).statusCode).toBe(403);
  });
});

describe("supplier requests", () => {
  it("runs request → approval, adding the supplier and assigning it", async () => {
    const req = await as(P + "bm", "POST", "/api/supplier-requests", { name: "UM Requested Supplier", code: "UMTEST-REQ" });
    expect(req.statusCode).toBe(201);
    const id = req.json().id;
    expect((await as(P + "bm", "POST", `/api/supplier-requests/${id}/approve`)).statusCode).toBe(403);
    expect((await as(P + "wi", "POST", `/api/supplier-requests/${id}/approve`, {})).statusCode).toBe(200);
    expect((await prisma.supplier.findUnique({ where: { code: "UMTEST-REQ" } }))?.name).toBe("UM Requested Supplier");
    expect((await as(P + "bm", "GET", "/api/my-suppliers")).json().map((s: any) => s.code)).toContain("UMTEST-REQ");
  });
});
