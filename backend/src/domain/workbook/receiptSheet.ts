/**
 * The Receipt sheet — the one multi-table sheet. A receipt is stored as a `Receipt` row plus up to
 * 16 stage tables, so each header is `Table.column` (e.g. `StageGateEntry.vehicleNo`), plus one
 * `ReceiptBranch.<stage>` column per decision and a read-only derived status.
 *
 * Reading goes through the same record the API serves; writing goes through the same code every
 * other edit uses (applyStageFields / applyBranch), so the lot-clash, lot-before-bin and
 * rejection-needs-a-reason rules all still apply — and only cells that CHANGED are written, so a
 * record that already breaks a rule (a rejected truck with no reason) isn't re-judged by an upload
 * that doesn't touch it.
 */
import { STAGE_FIELD_MAP } from "@anagroci/contract/generated/stageFieldMap";
import { DECISION_BRANCHES } from "@anagroci/contract/domain/decisions";
import { deriveStatus, STATUS_LABELS } from "@anagroci/contract/domain/receiptStatus";
import type { ReceiptPlanInfo, ReceiptRecord, ReceiptStatus } from "@anagroci/contract/types/receipt";
import {
  EXCEPTION_APPROVAL_LABELS, PLAN_FLAG_LABELS, PLAN_LINK_LABELS, RECEPTION_TYPE_LABELS,
} from "@anagroci/contract/domain/deliveryPlan";
import { listReceiptPlanInfo } from "../../services/receiptPlanInfo.js";
import { derivedRuleInForce } from "@anagroci/contract/domain/receiptMath";
import { RECEIPT_STAGE_MIRRORS } from "@anagroci/contract/domain/receiptMirror";
import {
  applyBranch, applyStageFields, listReceipts, loadReceiptRow, SYSTEM_LOT_MESSAGE,
} from "../../services/receipts.js";
import { nextReceiptId, warehouseCodeFor } from "../../services/ids.js";
import { createLineReception } from "../../services/transferReceptions.js";
import { fieldApplies } from "@anagroci/contract/domain/transferReception";
import { normalizeLotNo } from "@anagroci/contract/domain/transferLot";
import { normalizeTransferId, yearOf } from "@anagroci/contract/domain/ids";
import { lineLabel } from "./transferSheets.js";
import { toReceiptRecord } from "../../serialize.js";
import { assertLotBeforeBin, assertRejectionHasReason, ValidationError } from "../validation.js";
import { canonical, parseCell } from "./cells.js";
import { checkUploadRow, type UploadCheckInput } from "@anagroci/contract/domain/uploadChecks";
import { LOCKED_DECISIONS, LOCKED_STAGES } from "@anagroci/contract/domain/recordLock";
import type { FileKeys } from "./tableSheet.js";
import { SAMPLE_LIMIT, type Change, type Ctx, type ParsedSheet, type ReceiptOp, type RowError, type RowWarning, type SheetResult } from "./types.js";

export const RECEIPT_KEY = "Receipt.id";
/** Receipt's own columns that ReceiptRecord carries (lotNo / binNo are projections of the n-lot /
 * n-bin stage rows, so they appear under those tables instead of twice). */
const TOP = ["id", "source", "arrivalDate", "supplierName", "lbaCode", "vehicleNo", "warehouse", "origin"] as const;
const DECISION_STAGES = Object.keys(DECISION_BRANCHES);
const DERIVED_STATUS = "status (derived)";
/**
 * Columns the file SHOWS about a truck that the app works out. An upload never writes one: the status is in
 * RECEIPT_COLUMNS but filtered out where an upload is read (planReceipts), and the plan columns aren't in
 * RECEIPT_COLUMNS at all.
 */
export const RECEIPT_DERIVED_COLUMNS = [DERIVED_STATUS, "plan.deliveryPlanId", "plan.receptionType", "plan.flags", "plan.linkStatus", "plan.approval"];
const STAGES = Object.values(STAGE_FIELD_MAP);

export const RECEIPT_COLUMNS: string[] = [
  ...TOP.map((c) => `Receipt.${c}`),
  ...STAGES.flatMap((s) => s.fields.map((f) => `${s.model}.${f.col}`)),
  ...DECISION_STAGES.map((id) => `ReceiptBranch.${id}`),
  DERIVED_STATUS,
];

/** header -> where it lives */
const STAGE_HEADER = new Map<string, { stageId: string; label: string }>(STAGES.flatMap((s) => s.fields.map((f) => [`${s.model}.${f.col}`, { stageId: s.stageId, label: f.label }] as [string, { stageId: string; label: string }])));
const BRANCH_HEADER = new Map<string, string>(DECISION_STAGES.map((id) => [`ReceiptBranch.${id}`, id] as [string, string]));
const REASON_HEADER = "StageRejection.reason";
const TRANSFER_BKT = "transfer.bkt";
const TRANSFER_LOT = "transfer.lot";
/** The Central file's "From BKT" / "Transfer Lot No": read only on a new row, to receive that BKT line (transferLineFor). */
export const RECEIPT_TRANSFER_COLUMNS = [TRANSFER_BKT, TRANSFER_LOT];

type Flat = Record<string, unknown>;

function flatten(r: ReceiptRecord & { status: string }): Flat {
  const row: Flat = {};
  for (const c of TOP) row[`Receipt.${c}`] = r[c];
  for (const s of STAGES) {
    const values = r.stageData[s.stageId];
    for (const f of s.fields) row[`${s.model}.${f.col}`] = values?.[f.label];
  }
  for (const id of DECISION_STAGES) row[`ReceiptBranch.${id}`] = r.branches[id];
  // The BKT and lot a truck from the Unit warehouse came with (the Central file's From BKT / Transfer Lot No).
  row[TRANSFER_BKT] = r.transfer?.transferId ?? null;
  row[TRANSFER_LOT] = r.transfer?.sentAs ?? null;
  // The label a person reads ("GRN completed"), not the internal id ("grn_completed") — it is a column the client asked for.
  row[DERIVED_STATUS] = STATUS_LABELS[r.status as ReceiptStatus] ?? r.status;
  return row;
}

/**
 * What the app works out about each truck's plan — shown beside the truck, never read back (none of these keys is
 * in RECEIPT_COLUMNS, so an upload can't write them).
 */
function planColumns(i: ReceiptPlanInfo | undefined): Flat {
  if (!i) return {};
  return {
    "plan.deliveryPlanId": i.deliveryPlanId,
    "plan.receptionType": RECEPTION_TYPE_LABELS[i.type],
    "plan.flags": i.flags.map((f) => PLAN_FLAG_LABELS[f]).join("; ") || null,
    "plan.linkStatus": PLAN_LINK_LABELS[i.planLinkStatus],
    "plan.approval": EXCEPTION_APPROVAL_LABELS[i.approval],
  };
}

export async function receiptRows(site?: string[]): Promise<Flat[]> {
  const [receipts, info] = await Promise.all([listReceipts(site), listReceiptPlanInfo(site)]);
  const byId = new Map(info.map((i) => [i.receiptId, i]));
  return receipts.map((r) => ({ ...flatten(r), ...planColumns(byId.get(r.id)) }));
}

const str = (v: unknown): string | null => (v === null || v === undefined || v === "" ? null : String(v));

/** The file shows the receipt's columns; a change is written to their stage twins too so they can't
 * drift (the pairs are the contract's, shared with the stage write path). */
const MIRROR = RECEIPT_STAGE_MIRRORS;

export async function planReceipts(ctx: Ctx, sheet: ParsedSheet, _fileKeys: FileKeys): Promise<SheetResult> {
  const result: SheetResult = { name: sheet.name, rows: sheet.rows.length, created: 0, changed: 0, unchanged: 0, errors: [], samples: [], ops: [] };
  const ops: ReceiptOp[] = [];
  const present = sheet.headers.filter((h) => h !== RECEIPT_KEY && RECEIPT_COLUMNS.includes(h) && h !== DERIVED_STATUS && h !== "Receipt.source");

  // Every receipt, indexed — an id that exists but belongs to another warehouse must be found to be
  // refused, not mistaken for a new one.
  const all = await listReceipts();
  const byId = new Map(all.map((r) => [r.id, { record: r, flat: flatten(r) }]));
  const seenIds = new Set<string>();
  /** BKT lines a row of this file already receives: one lot is one reception. */
  const claimedLines = new Set<number>();
  const toCheck: { op: ReceiptOp; ownId?: string; input: Pick<UploadCheckInput, "arrivalDate" | "supplierName" | "lbaCode" | "stageData"> }[] = [];

  for (const { rowNumber, cells } of sheet.rows) {
    const errs: RowError[] = [];
    const err = (message: string, column?: string) => errs.push({ row: rowNumber, column, message });

    const idCell = parseCell(cells[RECEIPT_KEY], "String");
    const id = idCell.ok ? str(idCell.value) : null;
    if (!idCell.ok) err(idCell.error, RECEIPT_KEY);
    if (id && seenIds.has(id)) err(`${id} appears more than once in this sheet`, RECEIPT_KEY);
    if (id) seenIds.add(id);

    const existing = id ? byId.get(id) : undefined;
    if (id && !existing) err(`unknown receipt id "${id}" — leave the id blank to add a new receipt`, RECEIPT_KEY);
    if (existing && !ctx.site.includes(existing.record.warehouse)) err(`${id} belongs to another warehouse`, RECEIPT_KEY);

    // Parse every writable cell the sheet carries (as strings — that is how stage values are stored).
    const given = new Map<string, string | null>();
    for (const h of present) {
      const p = parseCell(cells[h], "String");
      // A decision is typed as words ("Pass", "FAIL "); stored as pass / fail.
      if (p.ok) given.set(h, BRANCH_HEADER.has(h) ? str(p.value)?.trim().toLowerCase() ?? null : str(p.value));
      else err(p.error, h);
    }

    // What changes, by where it lives. A new receipt writes only what was filled in; an existing one
    // writes any cell that differs from what's stored (including one cleared to blank).
    const changes: Change[] = [];
    // The stage values as they will stand once this row is applied: what the receipt holds, overlaid with
    // what the row gives — so a typed-until-calculated field is judged against the grams in the same row.
    const inputsAfterRow: Record<string, Record<string, string>> = {};
    for (const [stageId, fields] of Object.entries(existing?.record.stageData ?? {})) inputsAfterRow[stageId] = { ...fields };
    for (const h of present) {
      if (!STAGE_HEADER.has(h)) continue;
      const { stageId, label } = STAGE_HEADER.get(h)!;
      (inputsAfterRow[stageId] ??= {})[label] = given.get(h) ?? "";
    }
    const top: Record<string, unknown> = {};
    const stages: Record<string, Record<string, string>> = {};
    const branches: Record<string, string> = {};
    for (const h of present) {
      const next = given.get(h) ?? null;
      const prev = existing ? str(existing.flat[h]) : null;
      if (canonical(prev) === canonical(next)) continue;
      changes.push({ column: h, from: canonical(prev), to: canonical(next) });

      if (h.startsWith("Receipt.")) {
        const col = h.slice("Receipt.".length);
        if ((col === "warehouse" || col === "arrivalDate") && next === null) err(`can't be blank`, h);
        else top[col] = col === "origin" ? next : next ?? "";
      } else if (STAGE_HEADER.has(h)) {
        const { stageId, label } = STAGE_HEADER.get(h)!;
        // Only a CHANGED cell gets here, so an exported file re-uploaded untouched still passes. A field
        // that is typed until its inputs exist (KOR) is locked only when they are in the file or on the receipt:
        // the client's sheets hold KOR without the grams it comes from.
        const rule = derivedRuleInForce(inputsAfterRow, stageId, label, "upload");
        if (stageId === "n-lot") err(SYSTEM_LOT_MESSAGE, h);
        else if (rule) err(`is calculated (${rule.formula}) — change the values it is calculated from instead`, h);
        else (stages[stageId] ??= {})[label] = next ?? "";
      } else if (BRANCH_HEADER.has(h)) {
        const stageId = BRANCH_HEADER.get(h)!;
        if (next === null) err(`a recorded decision can't be cleared`, h);
        else if (!DECISION_BRANCHES[stageId].some((b) => b.id === next)) {
          err(`"${next}" isn't a valid decision (use ${DECISION_BRANCHES[stageId].map((b) => b.id).join(" or ")})`, h);
        } else branches[stageId] = next;
      }
    }

    // A record whose GRN is complete is locked (contract domain/recordLock.ts): the file can't change what it closed.
    if (existing?.record.lockedAt) {
      const closed = changes.find((c) => {
        const stage = STAGE_HEADER.get(c.column)?.stageId;
        const decision = BRANCH_HEADER.get(c.column);
        return c.column.startsWith("Receipt.") || (stage !== undefined && LOCKED_STAGES.has(stage)) || (decision !== undefined && LOCKED_DECISIONS.has(decision));
      });
      if (closed) err(`is locked (its GRN is complete) — the Warehouse Incharge or an Admin can reopen it in the app, then upload again`, closed.column);
    }

    // A truck from the Unit warehouse (Central file): a new row naming its BKT and lot is that lot's reception, made as
    // "From Unit warehouse" makes it; an existing truck's BKT and lot are what it arrived with and stay so.
    let transfer: ReceiptOp["transfer"];
    const textCell = (h: string) => {
      if (!sheet.headers.includes(h)) return null;
      const p = parseCell(cells[h], "String");
      return p.ok ? str(p.value)?.trim() || null : null;
    };
    const bktCell = textCell(TRANSFER_BKT), lotCell = textCell(TRANSFER_LOT);
    if (existing) {
      for (const [h, v] of [[TRANSFER_BKT, bktCell], [TRANSFER_LOT, lotCell]] as const) {
        if (sheet.headers.includes(h) && canonical(v) !== canonical(str(existing.flat[h]))) err(`is what the truck arrived with and can't be changed here`, h);
      }
    } else if (bktCell || lotCell) {
      const found = await transferLineFor(ctx, bktCell, lotCell, top, stages, claimedLines);
      if (typeof found === "string") err(found, bktCell ? TRANSFER_BKT : TRANSFER_LOT);
      else {
        transfer = { transferId: found.transferId, lineId: found.lineId };
        top.warehouse = found.warehouse;
        top.vehicleNo ??= found.truckNo ?? "";
      }
    }

    // Keep the stage twin of a changed receipt column in step — for a new receipt always, for an
    // existing one only where that stage already exists (so editing a truck number doesn't, by
    // itself, move a receipt that was never at the gate to "arrived").
    for (const [col, [stageId, stageLabel]] of Object.entries(MIRROR)) {
      if (!(col in top)) continue;
      if (existing && !existing.record.stageData[stageId]) continue;
      (stages[stageId] ??= {})[stageLabel] ??= String(top[col] ?? "");
    }

    if (!existing) {
      // New receipt: the section's warehouse and today's date are the obvious defaults.
      top.warehouse = (top.warehouse as string | undefined) ?? ctx.warehouse;
      top.arrivalDate = (top.arrivalDate as string | undefined) ?? ctx.today;
      for (const c of ["supplierName", "lbaCode", "vehicleNo"]) top[c] ??= "";
      // Only non-blank stage values create anything.
      for (const [stageId, fields] of Object.entries(stages)) {
        for (const label of Object.keys(fields)) if (fields[label] === "") delete fields[label];
        if (!Object.keys(fields).length) delete stages[stageId];
      }
    }

    const warehouse = (top.warehouse as string | undefined) ?? existing?.record.warehouse;
    if (warehouse && !ctx.site.includes(warehouse)) err(`warehouse "${warehouse}" isn't this section's warehouse`, "Receipt.warehouse");

    // The same hard rules the app applies, checked now so the preview shows them.
    const finalOf = (h: string) => (given.has(h) ? given.get(h) ?? null : existing ? str(existing.flat[h]) : null);
    try {
      // A new row is given a Receipt ID on commit, which needs the warehouse's code.
      if (!existing && warehouse) await warehouseCodeFor(ctx.db, warehouse);
      // A Pass in this same row issues the Lot before the Bin is written (see applyReceipt).
      const lot = (existing ? str(existing.flat["StageLotAssignment.lotNumber"]) : null) ?? (branches["n-qfs"] === "pass" ? "(issued on pass)" : null);
      if (stages["n-bin"]?.["Bin Number"]) assertLotBeforeBin(lot, stages["n-bin"]["Bin Number"]);
      if (branches["n-qfs"]) assertRejectionHasReason(branches["n-qfs"], finalOf(REASON_HEADER) ?? undefined);
    } catch (e) {
      if (e instanceof ValidationError) err(e.message);
      else throw e;
    }

    const nothing = !changes.length && existing;
    if (errs.length) result.errors.push(...errs);
    else if (nothing) result.unchanged++;
    else if (!existing && !changes.length) result.unchanged++; // a fully blank row — nothing to add
    else {
      ops.push({ kind: existing ? "update" : "create", row: rowNumber, id: id ?? undefined, top, stages, branches, reason: finalOf(REASON_HEADER) ?? undefined, transfer });
      // The row as it will stand once applied, kept for the soft checks that run after every row is planned.
      toCheck.push({
        op: ops[ops.length - 1]!, ownId: existing?.record.id,
        input: {
          arrivalDate: String(top.arrivalDate ?? existing?.record.arrivalDate ?? ""), supplierName: String(top.supplierName ?? existing?.record.supplierName ?? ""),
          lbaCode: String(top.lbaCode ?? existing?.record.lbaCode ?? ""), stageData: inputsAfterRow,
        },
      });
      if (existing) result.changed++; else result.created++;
      if (result.samples.length < SAMPLE_LIMIT) result.samples.push({ row: rowNumber, key: id ?? "(new)", changes: changes.slice(0, 6) });
    }
  }

  result.ops = ops;
  result.warnings = await softChecks(ctx, toCheck);
  return result;
}

/**
 * Soft checks on the rows that will be written (never on untouched rows, so re-uploading an export
 * doesn't re-report old problems). The two lookups are done once for the whole sheet, not per row.
 */
async function softChecks(
  ctx: Ctx, rows: { op: ReceiptOp; ownId?: string; input: Pick<UploadCheckInput, "arrivalDate" | "supplierName" | "lbaCode" | "stageData"> }[]
): Promise<RowWarning[]> {
  if (!rows.length) return [];
  const suppliers = new Map((await ctx.db.supplier.findMany({ select: { code: true, name: true } })).map((s) => [s.code, s.name]));
  const fiches = [...new Set(rows.map((r) => (r.input.stageData["n-verify"]?.["FICHE"] ?? "").trim()).filter(Boolean))];
  const used = fiches.length ? await ctx.db.stageVerifyDocs.findMany({ where: { fiche: { in: fiches } }, select: { receiptId: true, fiche: true } }) : [];
  const out: RowWarning[] = [];
  for (const { op, ownId, input } of rows) {
    const fiche = (input.stageData["n-verify"]?.["FICHE"] ?? "").trim();
    const ficheUsedBy = fiche ? used.filter((u) => u.fiche === fiche && u.receiptId !== ownId).map((u) => u.receiptId) : [];
    const found = checkUploadRow({ ...input, today: ctx.today, suppliers, ficheUsedBy });
    op.warnings = found.map((w) => ({ row: op.row, column: w.column, message: w.message, severity: w.severity }));
    out.push(...op.warnings);
  }
  return out;
}

/** Writes one planned receipt, through the same stage-write code as every other edit; the whole
 * upload is ONE timeline entry per receipt. */
export async function applyReceipt(ctx: Ctx, op: ReceiptOp, sheetName: string): Promise<void> {
  const tx = ctx.db;
  const actor = { id: ctx.userId, via: "import" as const };
  let id = op.id;

  if (op.kind === "create") {
    if (typeof op.top.origin === "string" && op.top.origin) {
      await tx.origin.upsert({ where: { name: op.top.origin }, update: {}, create: { name: op.top.origin, source: `workbook: ${ctx.filename}` } });
    }
    if (op.transfer) {
      // That lot's reception, the same record "From Unit warehouse" makes; the row's own values follow below.
      const t = await tx.transferRequest.findUniqueOrThrow({ where: { id: op.transfer.transferId } });
      id = await createLineReception(tx, t, op.transfer.lineId, op.top.arrivalDate as string, { actor });
      const own = Object.fromEntries(Object.entries(op.top).filter(([k]) => ["vehicleNo", "origin"].includes(k)));
      if (Object.keys(own).length) await tx.receipt.update({ where: { id }, data: own });
    } else {
    id = await nextReceiptId(tx, op.top.warehouse as string, op.top.arrivalDate as string);
    await tx.receipt.create({
      data: {
        id, source: "entered",
        arrivalDate: op.top.arrivalDate as string, supplierName: (op.top.supplierName as string) ?? "",
        lbaCode: (op.top.lbaCode as string) ?? "", vehicleNo: (op.top.vehicleNo as string) ?? "",
        warehouse: op.top.warehouse as string, origin: (op.top.origin as string | null | undefined) ?? null,
        timeline: { create: [{ status: "planned", at: new Date().toISOString(), actorId: ctx.userId }] },
      },
    });
    }
  } else if (Object.keys(op.top).length) {
    // An origin is just a town name and the app has no screen for adding one, so a new name in the
    // file is added (as the earlier importers did), not refused.
    if (typeof op.top.origin === "string" && op.top.origin) {
      await tx.origin.upsert({ where: { name: op.top.origin }, update: {}, create: { name: op.top.origin, source: `workbook: ${ctx.filename}` } });
    }
    await tx.receipt.update({ where: { id: id! }, data: op.top });
  }

  // Decisions first: a quality Pass issues the Lot, and a Bin in the same row needs that Lot to exist.
  for (const [stageId, branchId] of Object.entries(op.branches)) {
    await applyBranch(tx, id!, stageId, branchId, op.reason, { actor });
  }
  for (const s of STAGES) {
    if (op.stages[s.stageId]) await applyStageFields(tx, id!, s.stageId, op.stages[s.stageId], { actor });
  }

  const fresh = await loadReceiptRow(id!, tx);
  const status = deriveStatus(toReceiptRecord(fresh!) as ReceiptRecord);
  await tx.timelineEntry.create({
    data: { receiptId: id!, status, at: new Date().toISOString(), actorId: ctx.userId, note: `${op.kind === "create" ? "Created" : "Updated"} from workbook (${ctx.filename})` },
  });
  // Kept against the truck so they show on its details page; the upload already went through.
  if (op.warnings?.length) {
    await tx.uploadIssue.createMany({
      data: op.warnings.map((w) => ({
        receiptId: id!, filename: ctx.filename, sheet: sheetName, row: w.row, column: w.column ?? null, severity: w.severity, message: w.message, uploadedById: ctx.userId,
      })),
    });
  }
}

/**
 * The BKT line a new Truck Reception row receives (From BKT / Transfer Lot No), or why it can't: the BKT must have left for
 * this warehouse, the lot be on it, and not be received already (here or by another row of the same file). A truck from the
 * Unit warehouse has no supplier and no price, so a row giving one is refused, as the Reception page leaves them out.
 */
async function transferLineFor(
  ctx: Ctx, bktCell: string | null, lotCell: string | null,
  top: Record<string, unknown>, stages: Record<string, Record<string, string>>, claimed: Set<number>,
): Promise<string | { transferId: string; lineId: number; warehouse: string; truckNo: string | null }> {
  if (!bktCell) return "Enter the BKT this lot came on (From BKT)";
  const year = yearOf(String(top.arrivalDate ?? "")) ?? Number(ctx.today.slice(0, 4));
  const id = normalizeTransferId(bktCell, year) ?? bktCell.toUpperCase();
  const t = await ctx.db.transferRequest.findUnique({
    where: { id },
    include: { lines: { orderBy: { id: "asc" }, include: { transferLot: { select: { lotNo: true } }, receipt: { select: { lot: { select: { lotNumber: true } } } }, reception: { select: { id: true } } } } },
  });
  if (!t) return `BKT "${bktCell}" doesn't exist`;
  const at = t.toStore ?? t.toWarehouse;
  if (!ctx.site.includes(at) && !ctx.site.includes(t.toWarehouse)) return `${t.id} goes to ${at}, not to this warehouse`;
  if (t.status === "requested") return `${t.id} hasn't been dispatched yet — there is no truck to receive`;
  const lot = lotCell ? normalizeLotNo(lotCell) : null;
  const line = lot ? t.lines.find((l) => normalizeLotNo(lineLabel(l)) === lot) : t.lines.length === 1 ? t.lines[0] : undefined;
  if (!line) return lot ? `Lot ${lot} isn't on ${t.id} (on it: ${t.lines.map(lineLabel).join(", ")})` : `${t.id} carries ${t.lines.length} lots — say which one in Transfer Lot No`;
  if (line.reception) return `${lineLabel(line)} of ${t.id} is already received as ${line.reception.id} — use that Receipt ID to change it`;
  if (claimed.has(line.id)) return `${lineLabel(line)} of ${t.id} is on another row of this sheet already — one lot is one reception`;
  if (String(top.supplierName ?? "").trim() || String(top.lbaCode ?? "").trim()) return "A truck from the Unit warehouse has no supplier — leave Supplier Name and Supplier Code blank";
  if (top.warehouse && top.warehouse !== at) return `${t.id} goes to ${at}: leave the warehouse blank or put ${at}`;
  for (const [stageId, fields] of Object.entries(stages)) {
    const not = Object.keys(fields).filter((label) => fields[label] !== "" && !fieldApplies({ transfer: true }, stageId, label));
    if (not.length) return `${not.join(", ")}: not recorded for a truck from the Unit warehouse (no supplier, no price)`;
  }
  claimed.add(line.id);
  return { transferId: t.id, lineId: line.id, warehouse: at, truckNo: t.truckNo };
}
