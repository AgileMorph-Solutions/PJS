/**
 * A BKT's two CCA fiches (23 Dec 2026): kept once on the BKT, uploaded from either end, and every fiche number checked against
 * every other one — trucks' FICHE and every BKT's fiches: a duplicate is refused, the source fiche's own supplier truck only warned of. The truck's own receptions carry its transfer fiche, so
 * they are not a repeat of it. The reader is stubbed: no test calls Claude.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { buildApp } from "../src/app.js";
import { hashPassword } from "../src/auth/password.js";
import { createReceipt, setStageFields } from "../src/services/receipts.js";
import { getTransferDocuments, saveTransferFicheNumber, uploadTransferDocument } from "../src/services/transferDocuments.js";
import { ficheUsesForReceipt } from "../src/services/ficheNumbers.js";
import type { FicheReader } from "../src/services/ficheReader.js";

const prisma = new PrismaClient();
const app = buildApp();
const PW = "test-password-1";
const P = "tdoctest-";
const UNIT = "TDOCTEST-UNIT";
const CENTRAL = "TDOCTEST-CENTRAL";
const OUTSIDE = "TDOCTEST-OUTSIDE";
const BKT = "BKT-TDOCTEST-1";
const OTHER_BKT = "BKT-TDOCTEST-2";
const cookies: Record<string, string> = {};
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const file = { fileName: "fiche.jpg", mimeType: "image/jpeg", data: JPEG };

const reading = (ficheNumber: string): FicheReader => async () => ({
  reading: { isCcaTransferFiche: true, ficheNumber, buyerCode: "", storeName: "", subPrefecture: "", department: "", village: "", unclear: "" },
  model: "stub",
});

async function mkUser(key: string, warehouse: string) {
  await prisma.user.create({ data: { username: P + key, displayName: key, role: "warehouse_incharge", warehouse, passwordHash: hashPassword(PW) } });
  const res = await app.inject({ method: "POST", url: "/api/auth/login", payload: { username: P + key, password: PW } });
  expect(res.statusCode, `login ${key}`).toBe(200);
  cookies[key] = String(res.headers["set-cookie"]).split(";")[0]!;
}
const actor = async () => ({ id: (await prisma.user.findFirstOrThrow({ where: { username: P + "unit" } })).id });

async function cleanup() {
  await prisma.receipt.deleteMany({ where: { warehouse: { in: [UNIT, CENTRAL, OUTSIDE] } } });
  await prisma.transferRequest.deleteMany({ where: { id: { in: [BKT, OTHER_BKT, "BKT-TDOCTEST-3"] } } });
  await prisma.user.deleteMany({ where: { username: { startsWith: P } } });
  await prisma.warehouse.deleteMany({ where: { name: { in: [UNIT, CENTRAL, OUTSIDE] } } });
}

let supplierTruck: string;
let reception: string;
const savedKey = process.env.ANTHROPIC_API_KEY;

beforeAll(async () => {
  delete process.env.ANTHROPIC_API_KEY;
  await cleanup();
  await prisma.warehouse.create({ data: { name: UNIT, kind: "REGIONAL_CENTRAL", type: "UNIT", code: "TD1" } });
  await prisma.warehouse.create({ data: { name: CENTRAL, kind: "FACTORY", type: "CENTRAL", code: "TD2" } });
  await prisma.warehouse.create({ data: { name: OUTSIDE, kind: "REGIONAL_CENTRAL", type: "UNIT", code: "TD3" } });
  await mkUser("unit", UNIT);
  await mkUser("central", CENTRAL);
  await mkUser("outside", OUTSIDE);
  for (const id of [BKT, OTHER_BKT]) {
    await prisma.transferRequest.create({ data: { id, transferDate: "2031-04-01", fromWarehouse: UNIT, toWarehouse: CENTRAL } });
  }
  // The supplier truck the RCN first came in on, with the fiche that becomes the BKT's source fiche.
  supplierTruck = (await createReceipt(UNIT, "2031-03-01")).id;
  await setStageFields(supplierTruck, "n-verify", { FICHE: "99970001" }, { bypassValidation: true });
  // A reception of the BKT at the Central warehouse, holding the BKT's new transfer fiche.
  const line = await prisma.transferRequestLine.create({ data: { transferId: BKT, bags: 10 } });
  reception = (await createReceipt(CENTRAL, "2031-04-02")).id;
  await prisma.receipt.update({ where: { id: reception }, data: { transferLineId: line.id } });
  await setStageFields(reception, "n-verify", { FICHE: "99970002" }, { bypassValidation: true });
});
afterAll(async () => {
  if (savedKey !== undefined) process.env.ANTHROPIC_API_KEY = savedKey;
  await cleanup();
  await prisma.$disconnect();
});

describe("a BKT's two fiches", () => {
  it("are both listed, empty, before anything is uploaded", async () => {
    const view = await getTransferDocuments(BKT);
    expect(view.documents.map((d) => [d.kind, d.document])).toEqual([["source", null], ["transfer", null]]);
  });

  it("warn on the source fiche when its number is on a truck too — every fiche number is checked", async () => {
    const view = await uploadTransferDocument(BKT, "source", file, await actor(), reading("0099970001"));
    const source = view.documents.find((d) => d.kind === "source")!;
    expect(source.ficheNumber).toBe("99970001");
    expect(source.duplicates).toEqual([{ on: "truck", receiptId: supplierTruck, warehouse: UNIT }]);
  });

  it("don't count the truck's own receptions as a repeat of its transfer fiche, but do count another BKT's", async () => {
    let view = await uploadTransferDocument(BKT, "transfer", file, await actor(), reading("99970002"));
    expect(view.documents.find((d) => d.kind === "transfer")!.duplicates).toEqual([]);

    // The same paper on another BKT isn't kept (24 Dec 2026), as either of its fiches.
    for (const kind of ["transfer", "source"] as const) {
      await expect(uploadTransferDocument(OTHER_BKT, kind, file, await actor(), reading("099970002"))).rejects.toThrow(/Invalid fiche: 99970002 is already on .*BKT-TDOCTEST-1/);
    }
    expect((await getTransferDocuments(OTHER_BKT)).documents.every((d) => d.document === null)).toBe(true);

    // One kept before the rule still shows, with where else it is.
    await uploadTransferDocument(OTHER_BKT, "transfer", file, await actor(), reading("99970099"));
    await prisma.transferRequest.update({ where: { id: OTHER_BKT }, data: { transferFicheNo: "99970002" } });
    view = await getTransferDocuments(BKT);
    expect(view.documents.find((d) => d.kind === "transfer")!.duplicates).toEqual([{ on: "transfer", transferId: OTHER_BKT, kind: "transfer" }]);
    // The other BKT's warning names this one's fiche and its reception, which holds the same number.
    const other = (await getTransferDocuments(OTHER_BKT)).documents.find((d) => d.kind === "transfer")!;
    expect(other.duplicates).toEqual(expect.arrayContaining([
      { on: "truck", receiptId: reception, warehouse: CENTRAL },
      { on: "transfer", transferId: BKT, kind: "transfer" },
    ]));
  });

  it("warn on a reception's FICHE only for what is not its own truck's transfer fiche", async () => {
    expect(await ficheUsesForReceipt(reception, "99970002")).toEqual([{ on: "transfer", transferId: OTHER_BKT, kind: "transfer" }]);
    expect(await ficheUsesForReceipt(supplierTruck, "99970001")).toEqual([{ on: "transfer", transferId: BKT, kind: "source" }]);
    expect(await ficheUsesForReceipt(supplierTruck, "")).toEqual([]);
  });

  it("refuse a truck the number of a BKT's transfer fiche, and let the supplier truck keep the paper that became a source fiche", async () => {
    const asPerson = { actor: { ...(await actor()), via: "direct" as const } };
    await expect(setStageFields(supplierTruck, "n-verify", { FICHE: "99970002" }, asPerson)).rejects.toThrow(/Invalid fiche: 99970002/);
    await setStageFields(supplierTruck, "n-verify", { FICHE: "" }, asPerson);
    await setStageFields(supplierTruck, "n-verify", { FICHE: "99970001" }, asPerson);
    expect((await prisma.stageVerifyDocs.findUniqueOrThrow({ where: { receiptId: supplierTruck } })).fiche).toBe("99970001");
  });
});

describe("a duplicate can't get past the check (25 Dec 2026)", () => {
  it("by being recorded with a space in it", async () => {
    const asPerson = { actor: { ...(await actor()), via: "direct" as const } };
    const other = (await createReceipt(UNIT, "2031-03-02")).id;
    await setStageFields(other, "n-verify", { FICHE: "9997 0033" }, { bypassValidation: true });
    await expect(setStageFields(supplierTruck, "n-verify", { FICHE: "99970033" }, asPerson)).rejects.toThrow(/Invalid fiche: 99970033/);
    await expect(saveTransferFicheNumber(OTHER_BKT, "transfer", "99970033")).rejects.toThrow(/Invalid fiche: 99970033/);
  });

  it("by being saved by two people at the same moment", async () => {
    const asPerson = { actor: { ...(await actor()), via: "direct" as const } };
    const trucks = await Promise.all(["2031-03-03", "2031-03-04"].map(async (d, i) => (await createReceipt(i ? OUTSIDE : UNIT, d)).id));
    for (let n = 0; n < 5; n++) {
      const saves = await Promise.allSettled(trucks.map((id) => setStageFields(id, "n-verify", { FICHE: String(99970060 + n) }, asPerson)));
      expect(saves.map((s) => s.status).sort()).toEqual(["fulfilled", "rejected"]);
    }
  });
});

describe("a fiche number typed by hand (24 Dec 2026)", () => {
  const T = "BKT-TDOCTEST-3";
  const numbers = async () => Object.fromEntries((await getTransferDocuments(T)).documents.map((d) => [d.kind, d.ficheNumber]));
  const unread: FicheReader = async () => ({ reading: { isCcaTransferFiche: true, ficheNumber: "", buyerCode: "", storeName: "", unclear: "" }, model: "stub" });
  beforeAll(() => prisma.transferRequest.create({ data: { id: T, transferDate: "2031-04-01", fromWarehouse: UNIT, toWarehouse: CENTRAL } }));

  it("is kept without a file, in the one way numbers are written, and blank clears it", async () => {
    const view = await saveTransferFicheNumber(T, "transfer", " 0099970050 ");
    expect(view.documents[1]).toMatchObject({ kind: "transfer", document: null, ficheNumber: "99970050" });
    await saveTransferFicheNumber(T, "transfer", "");
    expect(await numbers()).toEqual({ source: "", transfer: "" });
  });

  it("is refused, and nothing saved, when it isn't a number or is already used, typed or read", async () => {
    await saveTransferFicheNumber(T, "transfer", "99970050");
    await expect(saveTransferFicheNumber(T, "transfer", "76A01")).rejects.toThrow(/Numbers only/);
    await expect(saveTransferFicheNumber(T, "transfer", "99970001")).rejects.toThrow(/Invalid fiche: 99970001/);
    // The same paper can't be both of one truck's fiches.
    await expect(saveTransferFicheNumber(T, "source", "99970050")).rejects.toThrow(/Invalid fiche: 99970050/);
    // A typed number stops another truck's upload, though no file here carries it.
    await expect(uploadTransferDocument(OTHER_BKT, "transfer", file, await actor(), reading("99970050"))).rejects.toThrow(/BKT-TDOCTEST-3/);
    expect(await numbers()).toEqual({ source: "", transfer: "99970050" });
  });

  it("stays when the uploaded fiche can't be read, and gives way to one that can", async () => {
    await uploadTransferDocument(T, "transfer", file, await actor(), unread);
    expect((await numbers()).transfer).toBe("99970050");
    await uploadTransferDocument(T, "transfer", file, await actor(), reading("99970051"));
    expect((await numbers()).transfer).toBe("99970051");
    // That one came off the file now replaced, so it goes with it.
    await uploadTransferDocument(T, "transfer", file, await actor(), unread);
    expect((await numbers()).transfer).toBe("");
  });
});

describe("the routes", () => {
  it("save a typed number and say where a number is used, for either end only", async () => {
    const put = (u: string, number: string) => app.inject({ method: "PUT", url: `/api/transfers/${OTHER_BKT}/documents/transfer/number`, payload: { number }, headers: { cookie: cookies[u]! } });
    expect((await put("central", "99970077")).json().documents[1].ficheNumber).toBe("99970077");
    expect((await put("unit", "99970001")).statusCode).toBe(422);
    expect((await put("outside", "99970078")).statusCode).toBe(403);
    expect((await get("unit", `/api/transfers/${BKT}/documents/transfer/uses?number=99970077`)).json()).toEqual([{ on: "transfer", transferId: OTHER_BKT, kind: "transfer" }]);
    expect((await get("outside", `/api/transfers/${BKT}/documents/transfer/uses?number=1`)).statusCode).toBe(403);
    // Back to the number the tests below look for.
    await prisma.transferRequest.update({ where: { id: OTHER_BKT }, data: { transferFicheNo: "99970002" } });
  });

  const upload = (u: string, url: string) => {
    const boundary = "----tdoctest";
    const payload = Buffer.concat([
      Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="fiche.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`),
      JPEG,
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    return app.inject({ method: "POST", url, payload, headers: { "content-type": `multipart/form-data; boundary=${boundary}`, cookie: cookies[u]! } });
  };
  const get = (u: string, url: string) => app.inject({ method: "GET", url, headers: { cookie: cookies[u]! } });

  it("let either end of the truck upload and see the fiches, and nobody else", async () => {
    const res = await upload("central", `/api/transfers/${OTHER_BKT}/documents/source`);
    expect(res.statusCode).toBe(200);
    // No reader key in tests: the file is kept, unread, and says why.
    expect(res.json().documents[0].document).toMatchObject({ fileName: "fiche.jpg", reading: null, uploadedBy: "central" });
    expect((await get("unit", `/api/transfers/${OTHER_BKT}/documents`)).json().documents[0].document.uploadedBy).toBe("central");
    const shown = await get("unit", `/api/transfers/${OTHER_BKT}/documents/source/file`);
    expect(shown.statusCode).toBe(200);
    expect(shown.headers["x-content-type-options"]).toBe("nosniff");
    expect((await get("outside", `/api/transfers/${OTHER_BKT}/documents`)).statusCode).toBe(403);
    expect((await upload("outside", `/api/transfers/${OTHER_BKT}/documents/source`)).statusCode).toBe(403);
  });

  it("know only the two kinds", async () => {
    expect((await get("unit", `/api/transfers/${BKT}/documents/other/file`)).statusCode).toBe(404);
  });

  it("tell a reception's FICHE where else it is", async () => {
    const res = await get("central", `/api/receipts/${reception}/fiche-uses?number=99970002`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual([{ on: "transfer", transferId: OTHER_BKT, kind: "transfer" }]);
  });
});
