/**
 * Sending RCN from the Unit warehouse to the Central one from the workbook (3 Dec 2026, user: "the client should be able to
 * run the transfer by Excel too"): the Dispatch page's steps, one sheet each, written through the very same services the
 * page calls (services/transferLots.ts, services/transfers.ts), so an upload is held to every rule the page is.
 *
 *   Transfer Lots — one row per Bin a lot is made from: make the lot (createTransferLot), then weigh it and record its
 *                   quality (weighTransferLot). Rows with the same Lot No are one lot.
 *   BKT Loading   — one row per lot on a truck: make the BKT with its lots (createTransfer), add lots to one still loading
 *                   (addTransferLines), and dispatch it once the truck's details are all there (dispatchTransfer). Rows with
 *                   the same BKT are one truck; with BKT blank, rows with the same Truck No and Date are one new truck.
 *
 * Planning checks what can be checked from the file and the database (a lot or BKT that exists, rows that agree); the
 * services' own rules are met when the rows are written, and the preview runs those writes and rolls them back
 * (services/workbook.ts), so what they refuse shows before anything is saved. A BKT that has left can't be changed here: it
 * is corrected in the app (Edit BKT), where who may change which half is decided.
 *
 * The Central warehouse receives such a truck on its Truck Reception sheet (receiptSheet.ts: From BKT / Transfer Lot No).
 */
import { normalizeOriginName } from "@anagroci/contract/domain/origin";
import { normalizeLotNo, readNumber, TRANSFER_CUT_GRAMS, TRANSFER_LOT_STATUS_LABELS, type LotWeighingDraft, type TransferCutGram } from "@anagroci/contract/domain/transferLot";
import { normalizeTransferId, yearOf } from "@anagroci/contract/domain/ids";
import { normalizeTruckNo, TRANSFER_STATE_LABELS } from "@anagroci/contract/domain/transfers";
import { listTransferLots, createTransferLotIn, updateTransferLotIn, weighTransferLotIn } from "../../services/transferLots.js";
import { addTransferLinesIn, createTransferIn, dispatchTransferIn, listTransferDestinations, listTransfers } from "../../services/transfers.js";
import type { WriteOpts } from "../../services/receipts.js";
import { prisma } from "../../db.js";
import { ValidationError } from "../validation.js";
import { canonical, parseCell } from "./cells.js";
import { forRow } from "./rowFailure.js";
import type { FileKeys } from "./tableSheet.js";
import { SAMPLE_LIMIT, type Change, type Ctx, type ParsedSheet, type RowError, type SheetResult, type TableOp } from "./types.js";

type Cells = Record<string, unknown>;
type Row = { rowNumber: number; cells: Cells };

/** A cell as text, trimmed; blank is "". Dates come back ISO (parseCell). */
function cell(cells: Cells, key: string): string {
  const p = parseCell(cells[key], "String");
  return p.ok && p.value !== null ? String(p.value).trim() : "";
}

const sameNumber = (a: string, b: number | string | null | undefined) =>
  (a === "" && (b === null || b === undefined || b === "")) || (a !== "" && b !== null && b !== undefined && b !== "" && readNumber(a) === Number(b));

const opts = (ctx: Ctx): WriteOpts => ({ actor: { id: ctx.userId, via: "import", role: ctx.role } });

/**
 * The one value a group of rows gives for a column. Rows of one lot (or one truck) repeat it, or leave it blank on all but
 * one; two different values can't both be right, so they are an error on the row that disagrees.
 */
function groupValue(rows: Row[], key: string, label: string, errs: RowError[]): string {
  let value = "";
  for (const r of rows) {
    const v = cell(r.cells, key);
    if (!v) continue;
    if (!value) value = v;
    else if (canonical(v) !== canonical(value)) errs.push({ row: r.rowNumber, column: key, message: `says ${v}, but row ${rows[0]!.rowNumber} of the same ${label} says ${value}` });
  }
  return value;
}

function groupBy(rows: Row[], keyOf: (r: Row) => string): Map<string, Row[]> {
  const out = new Map<string, Row[]>();
  for (const r of rows) {
    const k = keyOf(r);
    out.set(k, [...(out.get(k) ?? []), r]);
  }
  return out;
}

function emptyResult(sheet: ParsedSheet): SheetResult {
  return { name: sheet.name, rows: sheet.rows.length, created: 0, changed: 0, unchanged: 0, errors: [], samples: [], ops: [] };
}

const isBlankRow = (r: Row) => Object.values(r.cells).every((v) => v === null || v === undefined || String(v).trim() === "");

// ── Transfer Lots ────────────────────────────────────────────────────────────────────────────────

export async function transferLotRows(site?: string[]): Promise<Record<string, unknown>[]> {
  const lots = site ? await listTransferLots(site) : [];
  return lots.flatMap((l) => l.bins.map((b) => ({
    lotNo: l.lotNo, lotDate: l.lotDate, binCode: b.binCode, bags: b.bags, grossWeightKg: l.grossWeightKg,
    moisture: l.moisture, kor: l.kor, nutCount: l.nutCount, ...l.cutTest, remarks: l.remarks,
    netKg: l.netKg, onTrucks: [...new Set(l.pieces.map((p) => p.transferId))].join(" / ") || null, status: TRANSFER_LOT_STATUS_LABELS[l.status],
  })));
}

interface LotOpData {
  id?: number;
  lotNo: string;
  lotDate: string;
  remarks: string;
  bins: { binCode: string; bags: string }[];
  /** Write the Bins / date / remarks (update only; a new lot always writes them). */
  lotChanged: boolean;
  /** Record the weight and quality, given as they will stand. */
  weigh?: LotWeighingDraft;
}

export async function planTransferLots(ctx: Ctx, sheet: ParsedSheet): Promise<SheetResult> {
  const result = emptyResult(sheet);
  const rows = sheet.rows.filter((r) => !isBlankRow(r));
  result.unchanged += sheet.rows.length - rows.length;
  // A lot without a number is a new lot of its own, one per row: the app numbers it.
  const groups = groupBy(rows, (r) => normalizeLotNo(cell(r.cells, "lotNo")) || `#${r.rowNumber}`);
  const named = [...groups.keys()].filter((k) => !k.startsWith("#"));
  const stored = new Map((await ctx.db.transferLot.findMany({ where: { warehouse: { in: ctx.site }, lotNo: { in: named } }, include: { bins: { orderBy: { id: "asc" } } } }))
    .map((l) => [l.lotNo, l]));

  for (const [key, group] of groups) {
    const errs: RowError[] = [];
    const first = group[0]!.rowNumber;
    const lotNo = key.startsWith("#") ? "" : key;
    const v = (k: string, what = "lot") => groupValue(group, k, what, errs);
    const lotDate = v("lotDate");
    const remarks = v("remarks");
    // KOR is worked out from the grams (14 Dec 2026), so the file's KOR column is never read.
    const gross = v("grossWeightKg"), moisture = v("moisture"), nutCount = v("nutCount");
    const grams = Object.fromEntries(TRANSFER_CUT_GRAMS.map((k) => [k, v(k)])) as Record<TransferCutGram, string>;
    const bins = group.map((r) => ({ binCode: cell(r.cells, "binCode").toUpperCase(), bags: cell(r.cells, "bags"), row: r.rowNumber }));
    for (const b of bins) {
      if (!b.binCode) errs.push({ row: b.row, column: "binCode", message: "Enter the Bin the bags were taken from" });
      if (!b.bags) errs.push({ row: b.row, column: "bags", message: "Enter the bags taken from this Bin" });
    }
    // Asked only of a weighing the file writes: a lot saved in the app with quality and no weight downloads that way, and
    // uploading it back unchanged must pass.
    const noGross = () => errs.push({ row: first, column: "grossWeightKg", message: "Enter the lot's gross weight: it is recorded together with the quality" });
    if (lotDate && yearOf(lotDate) === undefined) errs.push({ row: first, column: "lotDate", message: `"${lotDate}" isn't a date` });

    const existing = lotNo ? stored.get(lotNo) : undefined;
    const changes: Change[] = [];
    const data: LotOpData = { id: existing?.id, lotNo, lotDate, remarks, bins: bins.map(({ binCode, bags }) => ({ binCode, bags })), lotChanged: !existing };

    if (existing) {
      const binsNow = existing.bins.map((b) => `${b.binCode}:${b.bags}`).sort().join(",");
      const binsFile = bins.map((b) => `${b.binCode}:${readNumber(b.bags) ?? b.bags}`).sort().join(",");
      if (binsNow !== binsFile) changes.push({ column: "binCode", from: binsNow, to: binsFile });
      if (lotDate && lotDate !== existing.lotDate) changes.push({ column: "lotDate", from: existing.lotDate, to: lotDate });
      if (remarks !== (existing.remarks ?? "")) changes.push({ column: "remarks", from: existing.remarks ?? "", to: remarks });
      data.lotChanged = changes.length > 0;
      data.lotDate = lotDate || existing.lotDate;
      // A blank weight or quality is "not in the file", never "un-weigh it": the lot keeps what it has.
      const weighChanges: Change[] = [];
      const cmp = (k: string, file: string, now: { toString(): string } | number | null) => {
        if (file && !sameNumber(file, now === null ? null : Number(now))) weighChanges.push({ column: k, from: now === null ? "" : String(now), to: file });
      };
      cmp("grossWeightKg", gross, existing.grossWeightKg); cmp("moisture", moisture, existing.moisture); cmp("nutCount", nutCount, existing.nutCount);
      for (const k of TRANSFER_CUT_GRAMS) cmp(k, grams[k], existing[k]);
      if (weighChanges.length) {
        const keep = (file: string, now: { toString(): string } | number | null) => file || (now === null ? "" : String(now));
        data.weigh = {
          grossWeightKg: keep(gross, existing.grossWeightKg), moisture: keep(moisture, existing.moisture), nutCount: keep(nutCount, existing.nutCount),
          ...Object.fromEntries(TRANSFER_CUT_GRAMS.map((k) => [k, keep(grams[k], existing[k])])),
        };
        if (!data.weigh.grossWeightKg) noGross();
        changes.push(...weighChanges);
      }
    } else {
      if (!lotDate) errs.push({ row: first, column: "lotDate", message: "Enter the date the lot was made" });
      if (gross) data.weigh = { grossWeightKg: gross, moisture, nutCount, ...grams };
      else if (moisture || nutCount || Object.values(grams).some(Boolean)) noGross();
      changes.push({ column: "lotNo", from: "", to: lotNo || "(new)" });
    }

    if (errs.length) { result.errors.push(...errs); continue; }
    if (existing && !changes.length) { result.unchanged += group.length; continue; }
    (result.ops as TableOp[]).push({ kind: existing ? "update" : "create", row: first, key: lotNo || undefined, data: data as unknown as Record<string, unknown> });
    if (existing) result.changed++; else result.created++;
    if (result.samples.length < SAMPLE_LIMIT) result.samples.push({ row: first, key: lotNo || "(new)", changes: changes.slice(0, 6) });
  }
  return result;
}

export async function applyTransferLots(ctx: Ctx, ops: TableOp[], title: string): Promise<void> {
  for (const op of ops) {
    const d = op.data as unknown as LotOpData;
    await forRow(title, op.row, async () => {
      let id = d.id;
      if (op.kind === "create") {
        id = await createTransferLotIn(ctx.db, { warehouse: ctx.warehouse, lotDate: d.lotDate, lotNo: d.lotNo || null, remarks: d.remarks || null, bins: d.bins }, opts(ctx));
      } else if (d.lotChanged) {
        await updateTransferLotIn(ctx.db, id!, { lotDate: d.lotDate, remarks: d.remarks, bins: d.bins }, opts(ctx));
      }
      if (d.weigh) await weighTransferLotIn(ctx.db, id!, d.weigh, opts(ctx));
    });
  }
}

// ── BKT Loading ──────────────────────────────────────────────────────────────────────────────────

export async function bktLoadingRows(site?: string[]): Promise<Record<string, unknown>[]> {
  if (!site) return [];
  const states = new Map((await listTransfers(site)).map((t) => [t.id, t]));
  const bkts = await prisma.transferRequest.findMany({
    where: { fromWarehouse: { in: site } },
    orderBy: { id: "asc" },
    include: { lines: { orderBy: { id: "asc" }, include: { transferLot: { select: { lotNo: true } }, receipt: { select: { lot: { select: { lotNumber: true } } } } } } },
  });
  return bkts.flatMap((t) => t.lines.map((l) => ({
    bkt: t.id, transferDate: t.transferDate, toWarehouse: t.toStore ?? t.toWarehouse, lotNo: lineLabel(l),
    bags: l.bags,
    // What was typed for the line, never the share worked out from its lot: that one follows the lot by itself.
    netWeightKg: l.netWeightKg === null ? null : Number(l.netWeightKg),
    truckNo: t.truckNo, transporter: t.transporter, driver: t.driver, driverPhone: t.driverPhone,
    dispatchedGrossKg: t.dispatchedGrossKg === null ? null : Number(t.dispatchedGrossKg), whReceiptNo: t.dispatchWhReceiptNo, remarks: t.remarks, origin: t.origin,
    state: states.get(t.id) ? TRANSFER_STATE_LABELS[states.get(t.id)!.state] : null,
  })));
}

/** What the Lot No column says for a line: its transfer lot, or on an older BKT its supplier Lot or its Bin. */
export function lineLabel(l: { binCode: string | null; transferLot: { lotNo: string } | null; receipt: { lot: { lotNumber: string | null } | null } | null }): string {
  return l.transferLot?.lotNo ?? l.receipt?.lot?.lotNumber ?? `BIN ${l.binCode ?? "?"}`;
}

const DISPATCH_FIELDS = [
  ["truckNo", "Truck No"], ["transporter", "Transporter"], ["driver", "Driver"], ["driverPhone", "Driver Phone"],
  ["dispatchedGrossKg", "Loaded Truck Weight (kg)"], ["whReceiptNo", "Warehouse Receipt No"],
] as const;

interface BktOpData {
  id?: string;
  transferDate: string;
  toWarehouse: string;
  remarks: string;
  origin: string;
  /** Lots to put on the truck: by Lot No, looked up when written (a lot may be made by the same upload). */
  add: { lotNo: string; bags: number; netWeightKg: string; row: number }[];
  dispatch?: Record<(typeof DISPATCH_FIELDS)[number][0], string>;
}

export async function planBktLoading(ctx: Ctx, sheet: ParsedSheet, fileKeys: FileKeys): Promise<SheetResult> {
  const result = emptyResult(sheet);
  const rows = sheet.rows.filter((r) => !isBlankRow(r));
  result.unchanged += sheet.rows.length - rows.length;
  const year = Number(ctx.today.slice(0, 4));
  const bktOf = (r: Row) => {
    const raw = cell(r.cells, "bkt");
    if (raw) return normalizeTransferId(raw, yearOf(cell(r.cells, "transferDate")) ?? year) ?? raw.toUpperCase();
    // A new truck: its rows share the truck and the day; with no truck yet, each row is a truck of its own.
    const truck = normalizeTruckNo(cell(r.cells, "truckNo"));
    return truck ? `new|${cell(r.cells, "transferDate")}|${truck}` : `new|#${r.rowNumber}`;
  };
  const groups = groupBy(rows, bktOf);
  const ids = [...groups.keys()].filter((k) => !k.startsWith("new|"));
  const stored = new Map((await ctx.db.transferRequest.findMany({
    where: { id: { in: ids } },
    include: { lines: { include: { transferLot: { select: { lotNo: true } }, receipt: { select: { lot: { select: { lotNumber: true } } } } } } },
  })).map((t) => [t.id, t]));
  const lotNos = [...new Set(rows.map((r) => normalizeLotNo(cell(r.cells, "lotNo"))).filter(Boolean))];
  const lotsHere = new Set((await ctx.db.transferLot.findMany({ where: { warehouse: { in: ctx.site }, lotNo: { in: lotNos } }, select: { lotNo: true } })).map((l) => l.lotNo));
  const lotsInFile = fileKeys.get("TransferLots.lotNo") ?? new Set<string>();
  const origins = new Set((await ctx.db.origin.findMany({ select: { name: true } })).map((o) => o.name));
  let destinations: string[] | undefined;

  for (const [key, group] of groups) {
    const errs: RowError[] = [];
    const first = group[0]!.rowNumber;
    const v = (k: string) => groupValue(group, k, "BKT", errs);
    const header = { transferDate: v("transferDate"), toWarehouse: v("toWarehouse"), remarks: v("remarks"), origin: normalizeOriginName(v("origin")) };
    const given = Object.fromEntries(DISPATCH_FIELDS.map(([k]) => [k, v(k)])) as Record<(typeof DISPATCH_FIELDS)[number][0], string>;
    const existing = key.startsWith("new|") ? undefined : stored.get(key);
    if (!key.startsWith("new|") && !existing) {
      errs.push({ row: first, column: "bkt", message: `BKT "${cell(group[0]!.cells, "bkt")}" doesn't exist — leave BKT blank to add a new truck` });
    }
    if (existing && !ctx.site.includes(existing.fromWarehouse)) errs.push({ row: first, column: "bkt", message: `${existing.id} is sent from ${existing.fromWarehouse}, not from this warehouse` });

    const changes: Change[] = [];
    const add: BktOpData["add"] = [];
    const onTruck = new Map((existing?.lines ?? []).map((l) => [normalizeLotNo(lineLabel(l)), l]));
    for (const r of group) {
      const lotNo = normalizeLotNo(cell(r.cells, "lotNo"));
      const bags = cell(r.cells, "bags");
      const net = cell(r.cells, "netWeightKg");
      if (!lotNo) { errs.push({ row: r.rowNumber, column: "lotNo", message: "Enter the lot going on this truck" }); continue; }
      const line = onTruck.get(lotNo);
      if (line) {
        // Already on the truck: the file may repeat it, not change it — a lot's bags on a truck are corrected in the app.
        if (bags && !sameNumber(bags, line.bags)) errs.push({ row: r.rowNumber, column: "bags", message: `${lotNo} is on ${existing!.id} with ${line.bags ?? "no"} bags — change it in the app (Edit BKT)` });
        if (net && !sameNumber(net, line.netWeightKg === null ? null : Number(line.netWeightKg))) errs.push({ row: r.rowNumber, column: "netWeightKg", message: `${lotNo}'s weight on ${existing!.id} is changed in the app (Edit BKT)` });
        continue;
      }
      if (!lotsHere.has(lotNo) && !lotsInFile.has(lotNo)) { errs.push({ row: r.rowNumber, column: "lotNo", message: `Lot ${lotNo} isn't a transfer lot of this warehouse — add it on the Transfer Lots sheet first` }); continue; }
      const n = readNumber(bags);
      if (n === null || n === undefined || !Number.isInteger(n) || n <= 0) { errs.push({ row: r.rowNumber, column: "bags", message: "Enter the bags of this lot on the truck (a whole number)" }); continue; }
      if (add.some((a) => a.lotNo === lotNo)) { errs.push({ row: r.rowNumber, column: "lotNo", message: `Lot ${lotNo} is on this truck twice — put all its bags on one row` }); continue; }
      add.push({ lotNo, bags: n, netWeightKg: net, row: r.rowNumber });
      changes.push({ column: "lotNo", from: "", to: `${lotNo} (${n} bags)` });
    }

    const dispatchGiven = DISPATCH_FIELDS.filter(([k]) => given[k]);
    let dispatch: BktOpData["dispatch"];
    if (existing && existing.status !== "requested") {
      // It has left: what the file says must be what the app holds.
      if (add.length) errs.push({ row: add[0]!.row, column: "lotNo", message: `${existing.id} has already left — a lot can't be added to it here` });
      const now: Record<string, string | number | null> = {
        truckNo: existing.truckNo, transporter: existing.transporter, driver: existing.driver, driverPhone: existing.driverPhone,
        dispatchedGrossKg: existing.dispatchedGrossKg === null ? null : Number(existing.dispatchedGrossKg), whReceiptNo: existing.dispatchWhReceiptNo,
      };
      for (const [k, label] of DISPATCH_FIELDS) {
        const file = given[k];
        const differs = k === "dispatchedGrossKg" ? !sameNumber(file, now[k]) : k === "truckNo" ? normalizeTruckNo(file) !== (now[k] ?? "") : canonical(file) !== canonical(now[k] === null ? "" : String(now[k]));
        if (file && differs) errs.push({ row: first, column: k, message: `${label} of ${existing.id} is ${now[k] ?? "blank"} — it has left, so correct it in the app (Edit BKT)` });
      }
    } else if (dispatchGiven.length) {
      const missing = DISPATCH_FIELDS.filter(([k]) => !given[k]).map(([, label]) => label);
      if (missing.length) errs.push({ row: first, column: missing[0] === "Truck No" ? "truckNo" : undefined, message: `To dispatch the truck, also fill in ${missing.join(", ")} (or leave all the truck's details blank to keep it loading)` });
      else { dispatch = given; changes.push({ column: "state", from: existing ? "Loading" : "", to: "Dispatched" }); }
    }

    if (existing) {
      if (header.origin && header.origin !== (existing.origin ?? "")) errs.push({ row: first, column: "origin", message: `Origin of ${existing.id} is ${existing.origin ?? "blank"} — change it in the app (Edit BKT)` });
      if (header.transferDate && header.transferDate !== existing.transferDate) errs.push({ row: first, column: "transferDate", message: `${existing.id} is dated ${existing.transferDate} — change it in the app (Edit BKT)` });
      const to = existing.toStore ?? existing.toWarehouse;
      if (header.toWarehouse && canonical(header.toWarehouse) !== canonical(to) && canonical(header.toWarehouse) !== canonical(existing.toWarehouse)) {
        errs.push({ row: first, column: "toWarehouse", message: `${existing.id} goes to ${to} — change it in the app (Edit BKT)` });
      }
    } else {
      if (header.origin && !origins.has(header.origin)) errs.push({ row: first, column: "origin", message: `Origin "${header.origin}" isn't in Masters › Origins — add the town there first` });
      if (!header.transferDate) errs.push({ row: first, column: "transferDate", message: "Enter the date of the transfer" });
      else if (yearOf(header.transferDate) === undefined) errs.push({ row: first, column: "transferDate", message: `"${header.transferDate}" isn't a date` });
      if (!header.toWarehouse) {
        // One Central warehouse to send to: it needn't be typed.
        destinations ??= (await listTransferDestinations(ctx.warehouse)).flatMap((d) => [d.site]);
        if (destinations.length === 1) header.toWarehouse = destinations[0]!;
        else errs.push({ row: first, column: "toWarehouse", message: "Enter the warehouse the truck goes to" });
      }
      if (!add.length && !errs.length) errs.push({ row: first, column: "lotNo", message: "A new truck needs at least one lot on it" });
    }

    if (errs.length) { result.errors.push(...errs); continue; }
    if (existing && !add.length && !dispatch) { result.unchanged += group.length; continue; }
    const data: BktOpData = { id: existing?.id, ...header, add, dispatch };
    (result.ops as TableOp[]).push({ kind: existing ? "update" : "create", row: first, key: existing?.id, data: data as unknown as Record<string, unknown> });
    if (existing) result.changed++; else result.created++;
    if (result.samples.length < SAMPLE_LIMIT) result.samples.push({ row: first, key: existing?.id ?? "(new BKT)", changes: changes.slice(0, 6) });
  }
  return result;
}

export async function applyBktLoading(ctx: Ctx, ops: TableOp[], title: string): Promise<void> {
  for (const op of ops) {
    const d = op.data as unknown as BktOpData;
    await forRow(title, op.row, async () => {
      // By Lot No now, not when planned: a lot made by this same upload (Transfer Lots sheet) exists only from here.
      const lines = [];
      for (const a of d.add) {
        const lot = await ctx.db.transferLot.findFirst({ where: { warehouse: { in: ctx.site }, lotNo: a.lotNo }, select: { id: true } });
        if (!lot) throw new ValidationError(`row ${a.row}: Lot ${a.lotNo} isn't a transfer lot of this warehouse`);
        lines.push({ transferLotId: lot.id, bags: a.bags, netWeightKg: a.netWeightKg || null });
      }
      let id = d.id;
      if (op.kind === "create") {
        id = await createTransferIn(ctx.db, { transferDate: d.transferDate, fromWarehouse: ctx.warehouse, toWarehouse: d.toWarehouse, remarks: d.remarks || null, origin: d.origin || null, lines }, opts(ctx));
      } else if (lines.length) {
        await addTransferLinesIn(ctx.db, id!, lines, opts(ctx));
      }
      if (d.dispatch) {
        await dispatchTransferIn(ctx.db, id!, {
          truckNo: d.dispatch.truckNo, transporter: d.dispatch.transporter, driver: d.dispatch.driver, driverPhone: d.dispatch.driverPhone,
          dispatchedGrossKg: d.dispatch.dispatchedGrossKg, whReceiptNo: d.dispatch.whReceiptNo,
        }, opts(ctx));
      }
    });
  }
}

