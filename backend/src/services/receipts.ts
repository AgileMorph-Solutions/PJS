/**
 * The receipt service. Routes and the seeder both go through here, which is why every mutating
 * function takes `bypassValidation`.
 *
 * That flag exists for one honest reason: the real seed data violates the rules. Six of the 50
 * imported receipts are rejected with no recorded reason. Importing them through the HTTP
 * validation path would mean either dropping six real trucks or inventing six reasons — both
 * forbidden by ground rule §4. So the seeder bypasses the hard rules and the violations are
 * reported by /api/data-quality instead.
 */
import { Prisma } from "@prisma/client";
import { STAGE_FIELD_MAP } from "@anagroci/contract/generated/stageFieldMap";
import { deriveStatus } from "@anagroci/contract/domain/receiptStatus";
import type { ReceiptRecord } from "@anagroci/contract/types/receipt";
import { DERIVED_RULES, computeDerivedFields, derivedRuleInForce, parseQty, staleDerivedFields, stockFillOnGrn } from "@anagroci/contract/domain/receiptMath";
import { RECEIPT_STAGE_MIRRORS, STAGE_TO_RECEIPT_COLUMNS } from "@anagroci/contract/domain/receiptMirror";
import { currentFormOfSiteId } from "@anagroci/contract/domain/ids";
import { splitBinNumber } from "@anagroci/contract/domain/binNumber";
import { AUTO_FIELDS, autoFill, nextSerial, type AutoFillContext } from "@anagroci/contract/data/autoFields";
import { WAREHOUSE_KIND_LABEL, WAREHOUSE_KINDS, type WarehouseKind } from "@anagroci/contract/data/warehouseKinds";
import { BIN_FINALISE_FIELDS, FINALISED_WHEN_LABEL } from "@anagroci/contract/domain/binFinalise";
import { BIN_FINALISED_MESSAGE, LOCKED_DECISIONS, LOCKED_MESSAGE, LOCKED_STAGES, isGrnComplete } from "@anagroci/contract/domain/recordLock";
import { fieldApplies } from "@anagroci/contract/domain/transferReception";
import { decisionBranchesFor } from "@anagroci/contract/domain/decisions";
import { productionReadinessGaps } from "@anagroci/contract/domain/productionBatch";
import { dryingOnYard, dryingRoundsByLot, straightToProduction } from "./dryingRounds.js";
import { decisionGate, stageGate } from "@anagroci/contract/domain/phaseGate";
import { supplierNameKey } from "@anagroci/contract/domain/supplierCode";
import { prisma } from "../db.js";
import { loadReceiptRows } from "./receiptRows.js";
import { RECEIPT_INCLUDE, assembleStageData, toColumnPayload, STAGE_MODEL_DELEGATE } from "../stageStore.js";
import { toReceiptRecord } from "../serialize.js";
import { assertLotBeforeBin, assertRejectionHasReason, binWithoutWarehouseMessage, ForbiddenError, ValidationError } from "../domain/validation.js";
import { canChangeRecordedValue, canSeeField, canSetPrice, changesToRecorded, recordedValueMessage, type Role } from "@anagroci/contract/data/roles";
import { lotNumberInUse, nextLotNumber, nextReceiptId, siteOf, siteTypeOf } from "./ids.js";
import { planFitProblem } from "./receiptPlanInfo.js";
import { assertKnownOrigin } from "./masters.js";
import { normalizeOriginName } from "@anagroci/contract/domain/origin";
import { assertFicheNotDuplicate } from "./ficheNumbers.js";
import { resolveSite } from "../domain/site.js";
import { dayClosingStockAt, withDayStockOne } from "./dayStock.js";
import { DAY_CLOSING_STOCK_LABEL, isDayClosingStock, withDayClosingStock } from "@anagroci/contract/domain/dayClosingStock";

type Tx = Prisma.TransactionClient;
export interface WriteOpts {
  bypassValidation?: boolean;
  /** Who is writing, and how — when set, every changed field is recorded in StageFieldChange.
   * The seeder and importers pass nothing: their data predates users and gets no invented actor. */
  actor?: {
    id: string; via: "direct" | "approval" | "import"; role?: Role;
    /** For "approval": the submission being applied, so the change log can name who typed the values, not just who approved them. */
    submissionId?: string;
  };
  /**
   * An approved reception correction (contract domain/receptionCorrection.ts): its values apply inside a locked record. The
   * Warehouse Incharge approving it is who may reopen that record anyway, and Price Approval's reason goes on the timeline.
   * The record stays locked.
   */
  correction?: boolean;
}

/** The receipt as it is sent to the screen: the stored record plus what is worked out across trucks (the closing stock). */
async function served(id: string) {
  return withDayStockOne(toReceiptRecord((await loadReceiptRow(id))!));
}

export async function loadReceiptRow(id: string, tx: Tx | typeof prisma = prisma) {
  return tx.receipt.findUnique({ where: { id }, include: RECEIPT_INCLUDE });
}

export async function getReceipt(id: string) {
  // An old REC-2026-NNNN id (a bookmark, an export, a printed form) resolves to the renumbered receipt,
  // and so does one issued under a since-replaced warehouse code (REC-BKE01-… → REC-BKE-…).
  const row = (await loadReceiptRow(id)) ?? (await loadByLegacyId(id)) ?? (await loadBySupersededCode(id));
  return row ? withDayStockOne(toReceiptRecord(row)) : null;
}

async function loadByLegacyId(legacyId: string) {
  const hit = await prisma.receipt.findUnique({ where: { legacyId }, select: { id: true } });
  return hit ? loadReceiptRow(hit.id) : null;
}

async function loadBySupersededCode(id: string) {
  const current = currentFormOfSiteId(id);
  return current ? loadReceiptRow(current) : null;
}

export interface ReceiptActivities {
  otherActivities: unknown[];
  activityLedger: unknown[];
}

/**
 * The full 1:N history for n-otheract / n-ledger. ReceiptRecord.stageData can only carry the most
 * recent row of each (see stageStore.ts) — this is the real sequence doc §7 asks for.
 */
export async function getReceiptActivities(id: string): Promise<ReceiptActivities> {
  const [otherActivities, activityLedger] = await Promise.all([
    prisma.otherActivity.findMany({ where: { receiptId: id }, orderBy: { seq: "asc" } }),
    prisma.activityLedgerEntry.findMany({ where: { receiptId: id }, orderBy: { seq: "asc" } }),
  ]);
  return { otherActivities, activityLedger };
}

/** `site` is a resolved list of names (see domain/site.ts's resolveSite) — the caller expands the
 * site before calling in, so this stays a plain Prisma filter with no site-lookup of its own. */
export async function listReceipts(site?: string[]) {
  const rows = await loadReceiptRows(site);
  // A warehouse's whole list holds every truck up to each of its days, so the closing stock needs no second query.
  return withDayClosingStock(rows.map(toReceiptRecord));
}

/**
 * A blank receipt with a seeded `planned` timeline entry. Recording the arrival is what issues the
 * Receipt ID (REC-<warehouse code>-<arrival year>-NNN), so the warehouse and arrival date are known
 * up front — the year in the id is the arrival date's, not the day the form happened to be opened.
 */
export async function createReceipt(warehouse?: string, arrivalDate?: string, deliveryPlanId?: string) {
  const row = await prisma.$transaction(async (tx) => {
    const now = new Date().toISOString();
    // Arriving against a plan copies what the plan already knows, so nobody types it twice. Only the
    // receipt's own columns — the stage rows are written when the gate step is actually filled, so
    // picking a plan doesn't on its own move the truck to "arrived".
    const plan = deliveryPlanId ? await tx.deliveryPlan.findUnique({ where: { id: deliveryPlanId } }) : null;
    if (deliveryPlanId && !plan) throw new ValidationError(`Delivery plan ${deliveryPlanId} doesn't exist.`);
    // A plan is filed under its site; the receipt may name the site or one of its stores (a store-bound user's own).
    // Same rule as linking a truck afterwards (planFitProblem); the supplier isn't known yet, so it isn't compared.
    if (plan && warehouse) {
      const site = (await siteOf(tx, warehouse)) ?? warehouse;
      const problem = planFitProblem(plan, { site, store: warehouse !== site ? warehouse : null, lbaCode: "" });
      if (problem) throw new ValidationError(problem);
    }
    // Receipt.warehouse is a hard FK, so a blank receipt needs a real warehouse to point at. The named warehouse wins
    // over the plan; with none named, a plan for one store files the truck at that store (Reception is per store).
    const wh = warehouse ?? plan?.destinationStore ?? plan?.destinationWarehouse
      ?? (await tx.warehouse.findFirst({ where: { site: null, code: { not: null } }, orderBy: { name: "asc" } }))?.name;
    if (!wh) throw new ValidationError("No warehouse with a code exists yet — set one in Masters › Warehouses before creating a receipt.");
    const date = arrivalDate ?? now.slice(0, 10);
    const id = await nextReceiptId(tx, wh, date);
    await tx.receipt.create({
      data: {
        id,
        source: "entered",
        arrivalDate: date,
        supplierName: plan?.supplierName ?? "",
        lbaCode: plan?.supplierCode ?? "",
        vehicleNo: "",
        warehouse: wh,
        deliveryPlanId: plan?.id ?? null,
        timeline: { create: [{ status: "planned", at: now }] },
      },
    });
    return loadReceiptRow(id, tx);
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

  return toReceiptRecord(row!);
}

/** Mirrors updateReceiptField(id, patch) — top-level ReceiptRecord fields only. */
const PATCHABLE = ["source", "arrivalDate", "supplierName", "lbaCode", "vehicleNo", "warehouse", "origin"] as const;

export async function patchReceipt(id: string, patch: Record<string, unknown>, opts: WriteOpts = {}) {
  const data: Record<string, unknown> = {};
  if (!opts.bypassValidation) await assertRecordOpen(prisma, id);
  for (const k of PATCHABLE) if (k in patch) data[k] = patch[k] === "" && k === "origin" ? null : patch[k];
  // lotNo / binNo are not columns here — they live on their stage rows. Route them properly
  // instead of silently ignoring them. The Lot is issued by the system on quality pass, so a
  // request to set one is refused rather than routed.
  if ("lotNo" in patch && !opts.bypassValidation) throw new ValidationError(SYSTEM_LOT_MESSAGE);
  if ("lotNo" in patch) await setStageFields(id, "n-lot", { "Lot Number": String(patch.lotNo ?? "") }, opts);
  if ("binNo" in patch) await setStageFields(id, "n-bin", { "Bin Number": String(patch.binNo ?? "") }, opts);

  if (Object.keys(data).length) await prisma.receipt.update({ where: { id }, data });
  return served(id);
}

/**
 * The partial unique index is the real guarantee (it can't be raced); this check exists only so the
 * caller gets the rule explained rather than a bare constraint violation. Scoped to the receipt's
 * OWN warehouse, matching writeLotsOntoReceipts (services/imports.ts) and the DB index itself — a
 * global check would reject Yakro's Lot 1 as a clash with Bouaké's Lot 1. Shared with the
 * submission flow so a clashing Lot is rejected at submit time, not first discovered at approval.
 */
export async function assertLotAvailable(tx: Tx | typeof prisma, receiptId: string, warehouse: string, lotNumber: string) {
  const clash = await tx.stageLotAssignment.findFirst({
    where: { lotNumber, warehouseName: warehouse, receiptId: { not: receiptId } },
    select: { receiptId: true },
  });
  if (clash) {
    throw new ValidationError(
      `Lot ${lotNumber} is already assigned to receipt ${clash.receiptId} at ${warehouse} — one truck = one Lot, always.`
    );
  }
}

/**
 * Write one or more fields of one stage.
 *
 * Always upserts the StageEntry, even when every incoming value is "". That reproduces the
 * frontend's current behaviour exactly — where typing and deleting a character in a system stage
 * permanently sets that status — because the migration must be behaviour-preserving. The
 * resulting "present but empty" stages are reported by /api/data-quality rather than silently
 * changed. See stageStore.ts's header.
 *
 * This is the transactional body, exposed so a caller that needs several writes to land atomically
 * (approving a submission touches up to six stages plus the timeline) can run them in one
 * transaction. Everything else goes through setStageFields below.
 *
 * Two kinds of field are the system's, not the caller's (Oct 2026 team feedback): the Lot (issued
 * on quality pass — see applyBranch) and the calculated weights/totals/amount (contract's
 * domain/receiptMath.ts). A person writing either is refused; after any write that feeds a
 * calculation, the calculated fields are rewritten in the same transaction. Imports and the seeder
 * (bypassValidation) skip both: they carry the workbook's own recorded values, which are kept
 * verbatim even where they disagree with the formula (44 real rows' bag totals do) and reported.
 */
export async function applyStageFields(
  tx: Tx,
  id: string,
  stageId: string,
  fields: Record<string, string>,
  opts: WriteOpts = {}
) {
  // The closing stock is worked out on read while blank (contract dayClosingStock). The very figure worked out — a
  // sheet sending back what it was downloaded with, or a person retyping it — is kept blank, so it goes on following the
  // warehouse's trucks; any other figure is the warehouse's own and is stored.
  // Imports and the seeder (bypassValidation) store what their source holds, verbatim.
  if (!opts.bypassValidation && DAY_CLOSING_STOCK_LABEL in fields && isDayClosingStock(stageId, DAY_CLOSING_STOCK_LABEL)) {
    const worked = await dayClosingStockAt(id);
    if (worked !== null && parseQty(fields[DAY_CLOSING_STOCK_LABEL]) === parseQty(worked)) {
      fields = { ...fields, [DAY_CLOSING_STOCK_LABEL]: "" };
    }
  }
  // The record as it was before this write: a calculated value whose input is now cleared is blanked only if the app had
  // worked it out from those inputs (refreshDerivedFields).
  let before: Record<string, Record<string, string>> | undefined;
  if (!opts.bypassValidation) {
    // A person typing in the app (a direct edit, or an approved form) may never type KOR; an upload or a script writes
    // what its source recorded, as the client's sheets do (KOR without the grams).
    const inApp = opts.actor?.via === "direct" || opts.actor?.via === "approval";
    const current = await assertCallerMayWrite(tx, id, stageId, fields, opts.actor?.role, inApp ? "app" : "upload");
    before = current;
    // Once a value is recorded, only its owner changes it (22 Nov 2026; contract canChangeRecordedValue): the Incharge or an
    // Admin, and for a price Price Approval or an Admin.
    if (opts.actor?.via === "direct" && opts.actor.role) {
      const role = opts.actor.role;
      const conflicts = changesToRecorded(current, { [stageId]: fields }).filter((c) => !canChangeRecordedValue(role, c.stageId, c.label));
      if (conflicts.length) throw new ValidationError(recordedValueMessage(conflicts));
    }
    const meta = await tx.receipt.findUnique({ where: { id }, select: { arrivalDate: true, lockedAt: true, warehouse: true, source: true, transferLineId: true } });
    if (meta?.lockedAt && LOCKED_STAGES.has(stageId) && !opts.correction) throw new ValidationError(LOCKED_MESSAGE);
    if (stageId === "n-bin" && (current["n-bin"]?.["Bin allocation date"] ?? "").trim()) throw new ValidationError(BIN_FINALISED_MESSAGE);
    const ruled = isPersonEdit(opts, meta?.source);
    // A truck sent from the drying yard straight to production never gets a Bin: its GRN doesn't wait for one.
    // While the truck's RCN is out on the drying yard it is in no Bin: the Bin step waits for it to come back.
    const facts = stageId === "n-grn" ? { straightToProduction: await straightToProduction(tx, id) }
      : stageId === "n-bin" ? { onDryingYard: await dryingOnYard(tx, id) } : {};
    if (ruled) assertStageOpen(stageGate({ stageData: current, branches: await branchesOf(tx, id), transfer: meta?.transferLineId ?? undefined }, stageId, facts));
    // A field the step carries but the person left blank fills itself (contract data/autoFields.ts), whatever route the write came by.
    if (AUTO_FIELDS[stageId]) fields = { ...fields, ...autoFill(stageId, fields, current[stageId], await autoFillContext(tx, meta, current, opts, stageId, fields)) };
    if (stageId === "n-gate") fields = await withWarehouseType(tx, fields, current["n-gate"]);
    if (stageId === "n-verify") {
      fields = await withLbaCode(tx, fields, current["n-verify"]);
      // One fiche, one truck (user, 24 Dec 2026): a number already used elsewhere isn't saved. A person's entry only; a
      // workbook upload is reported, never refused.
      if (opts.actor && opts.actor.via !== "import") await assertFicheNotDuplicate(tx, id, fields["FICHE"], current["n-verify"]?.["FICHE"]);
    }
  }
  await writeStageFields(tx, id, stageId, fields, opts);
  if (!opts.bypassValidation) await syncReceiptColumns(tx, id, stageId, fields);
  // A changed Lot is changed where this truck's Bin step names it too, so the two never disagree.
  const oldLot = (before?.["n-lot"]?.["Lot Number"] ?? "").trim();
  if (stageId === "n-lot" && oldLot && fields["Lot Number"] !== undefined && (before?.["n-bin"]?.["Linked Lot Number(s)"] ?? "").trim() === oldLot) {
    await writeStageFields(tx, id, "n-bin", { "Linked Lot Number(s)": fields["Lot Number"].trim() }, opts);
  }
  if (!opts.bypassValidation && DERIVED_INPUT_STAGES.has(stageId)) await refreshDerivedFields(tx, id, opts, before);
  if (!opts.bypassValidation && stageId === "n-grn") await lockIfGrnComplete(tx, id, opts);
}

/**
 * The phase order (contract domain/phaseGate.ts) holds for what a person enters in the app: a direct edit, an approved
 * form, the batch grid. Field values themselves are never refused (contract domain/fieldRules.ts only warns, and the forms
 * show it). Not for an Excel upload (via "import"), which is reported and never refused, nor for a record imported from the 2026 workbooks, which never had most of these fields. The seeder and
 * importers pass bypassValidation and never get here.
 */
function isPersonEdit(opts: WriteOpts, source: string | undefined): boolean {
  return Boolean(opts.actor) && opts.actor!.via !== "import" && source !== "imported";
}

async function branchesOf(tx: Tx, id: string): Promise<Record<string, string>> {
  const rows = await tx.receiptBranch.findMany({ where: { receiptId: id }, select: { stageId: true, branchId: true } });
  return Object.fromEntries(rows.map((r) => [r.stageId, r.branchId]));
}

function assertStageOpen(gate: { open: boolean; message?: string }) {
  if (!gate.open) throw new ValidationError(gate.message ?? "This step isn't open yet.");
}

/**
 * The LBA code is the supplier's own code in the Supplier master (Supplier.code), never typed (team, 20 Nov 2026: "LBA code
 * is always linked to supplier"): picking or changing the supplier writes its code beside it, and clearing the supplier
 * clears it, so the two can't disagree. A code sent that names a different supplier is refused rather than saved beside the
 * wrong name. A name the master doesn't know (an older upload's spelling) keeps whatever code it came with.
 */
async function withLbaCode(tx: Tx, fields: Record<string, string>, stored: Record<string, string> | undefined): Promise<Record<string, string>> {
  if (!("SUPPLIERS NAME" in fields || "LBA CODE" in fields)) return fields;
  const name = (fields["SUPPLIERS NAME"] ?? stored?.["SUPPLIERS NAME"] ?? "").trim();
  if (!name) return "SUPPLIERS NAME" in fields ? { ...fields, "LBA CODE": "" } : fields;
  const key = supplierNameKey(name);
  const match = (await tx.supplier.findMany({ select: { code: true, name: true } })).filter((s) => supplierNameKey(s.name) === key);
  if (match.length !== 1) return fields; // unknown, or two suppliers share the name: nothing safe to fill
  const code = (fields["LBA CODE"] ?? "").trim();
  if (code && code !== match[0]!.code) throw new ValidationError(`LBA code ${code} isn't ${name}'s code (${match[0]!.code}). Pick the supplier from the list.`);
  return { ...fields, "LBA CODE": match[0]!.code };
}

const WH_LOCATION = "WH LOCATION";
const WAREHOUSE_TYPE = "Warehouse type (Village/Regional/Factory)";

const WAREHOUSE_TYPE_LABELS = WAREHOUSE_KINDS.map((k) => k.label);
export const WAREHOUSE_TYPE_MESSAGE = `The warehouse type must be one of ${WAREHOUSE_TYPE_LABELS.join(", ")}.`;

/** The Village / Regional Central / Factory label of a warehouse in the master; a store takes its site's. Undefined when unknown or unset. */
async function warehouseKindOf(tx: Tx, name: string): Promise<string | undefined> {
  const row = name ? await tx.warehouse.findUnique({ where: { name }, select: { kind: true, site: true } }) : null;
  const kind = row?.site ? (await tx.warehouse.findUnique({ where: { name: row.site }, select: { kind: true } }))?.kind : row?.kind;
  return kind ? WAREHOUSE_KIND_LABEL[kind as WarehouseKind] : undefined;
}

/**
 * Arrival's WH LOCATION is picked from the Warehouses master, and its Warehouse type is filled from it — recomputed whenever
 * the location changes, and filled when it is still blank. A person may override the type (Nov 2026) with one of the master's
 * kinds; that pick stands until the location changes again. A location the master doesn't have is refused here, for new
 * writes only: older and imported records keep what they recorded.
 */
async function withWarehouseType(tx: Tx, fields: Record<string, string>, stored: Record<string, string> | undefined): Promise<Record<string, string>> {
  const given = WH_LOCATION in fields;
  const location = (given ? fields[WH_LOCATION] : stored?.[WH_LOCATION])?.trim() ?? "";
  if (given && location && !(await tx.warehouse.findUnique({ where: { name: location }, select: { name: true } }))) {
    throw new ValidationError(`"${location}" isn't a warehouse in Masters › Warehouses. Choose the WH LOCATION from the list.`);
  }
  const typedGiven = WAREHOUSE_TYPE in fields;
  const typed = (fields[WAREHOUSE_TYPE] ?? "").trim();
  if (typed && !WAREHOUSE_TYPE_LABELS.includes(typed)) throw new ValidationError(WAREHOUSE_TYPE_MESSAGE);
  // The person's own pick (or clearing it, with no new location) wins over the master's.
  if (typedGiven && (typed || !given)) return fields;
  if (!given && (stored?.[WAREHOUSE_TYPE] ?? "").trim()) return fields;
  const kind = location ? await warehouseKindOf(tx, location) : undefined;
  if (!given && !kind) return fields; // nothing to fill, and nothing changed: leave the stage as it is
  return { ...fields, [WAREHOUSE_TYPE]: kind ?? "" };
}

/**
 * What an auto field can be filled from: the receipt's own dates, warehouse, Lot and Bin, and who is writing. Anything
 * the records don't hold (no Lot yet, an import with no actor) is left out, so the field stays blank.
 */
async function autoFillContext(
  tx: Tx,
  meta: { arrivalDate: string; warehouse: string } | null,
  current: Record<string, Record<string, string>>,
  opts: WriteOpts,
  stageId: string,
  fields: Record<string, string>,
): Promise<AutoFillContext> {
  const actor = opts.actor?.id ? await tx.user.findUnique({ where: { id: opts.actor.id }, select: { displayName: true } }) : null;
  // The next S N is only looked up when this write leaves it to the system: the gate step, with no S N typed or stored.
  const snBlank = stageId === "n-gate" && !("S N" in fields) && !(current["n-gate"]?.["S N"] ?? "").trim();
  return {
    nextSn: snBlank && meta?.warehouse ? await nextGateSn(tx, meta.warehouse) : undefined,
    today: new Date().toISOString().slice(0, 10),
    arrivalDate: meta?.arrivalDate ?? "",
    site: meta?.warehouse ?? "",
    lot: current["n-lot"]?.["Lot Number"],
    bin: current["n-bin"]?.["Bin Number"],
    actorName: actor?.displayName,
  };
}

/** The next S N at a warehouse: after every S N its trucks have, typed, filled in or brought by an upload (26 Nov 2026). */
async function nextGateSn(tx: Tx, warehouse: string): Promise<string> {
  const rows = await tx.stageGateEntry.findMany({ where: { receipt: { warehouse }, sn: { not: null } }, select: { sn: true } });
  return nextSerial(rows.map((r) => r.sn));
}

/** Refuses a change to a receipt whose GRN is complete (the lock), as one place for every route that edits its own columns. */
async function assertRecordOpen(db: Tx | typeof prisma, id: string) {
  const r = await db.receipt.findUnique({ where: { id }, select: { lockedAt: true } });
  if (r?.lockedAt) throw new ValidationError(LOCKED_MESSAGE);
}

/**
 * Locks the reception record the moment its GRN is complete (the quantity and the price, in either order). The actor is
 * who completed it; a seeder or import (no validation) never gets here, so existing records are left open.
 */
async function lockIfGrnComplete(tx: Tx, id: string, opts: WriteOpts) {
  let row = await loadReceiptRow(id, tx);
  // A truck from the Unit warehouse has no price: its GRN is complete with the quantity (contract recordLock).
  if (!row || row.lockedAt || !isGrnComplete(assembleStageData(row as Record<string, unknown>), !row.transferLineId)) return;
  // The truck goes into stock with its GRN (contract stockFillOnGrn): written as part of the same save, by the same person,
  // straight to the stock step — whoever completed the GRN (Price Approval's price can) needn't be able to edit that step.
  const stock = stockFillOnGrn(assembleStageData(row as Record<string, unknown>), true);
  if (Object.keys(stock).length) {
    await writeStageFields(tx, id, "n-stock", stock, opts);
    await refreshDerivedFields(tx, id, opts);
    row = (await loadReceiptRow(id, tx))!;
  }
  await tx.receipt.update({ where: { id }, data: { lockedAt: new Date(), lockedById: opts.actor?.id ?? null } });
  await tx.timelineEntry.create({
    data: { receiptId: id, status: deriveStatus(toReceiptRecord(row) as ReceiptRecord), at: new Date().toISOString(), actorId: opts.actor?.id, note: "Record locked: the GRN is complete" },
  });
}

/**
 * The receipt's supplier, LBA code and truck number are each stored twice — on the receipt (what the
 * list shows) and on the gate/verify stage (the record of the step). Typing one on the stage form
 * moves the other in the same transaction, so the list can't show a supplier the stage doesn't have.
 * Imports and the seeder (bypassValidation) keep what the workbook recorded.
 */
async function syncReceiptColumns(tx: Tx, id: string, stageId: string, fields: Record<string, string>) {
  const data: Record<string, string | null> = {};
  for (const col of STAGE_TO_RECEIPT_COLUMNS) {
    const [mirrorStage, label] = RECEIPT_STAGE_MIRRORS[col]!;
    if (mirrorStage === stageId && label in fields) data[col] = fields[label]!.trim();
  }
  // Receipt.origin points at the Origins master, so it holds the master's spelling, or nothing when the step is blank.
  if (typeof data.origin === "string") {
    data.origin = (await tx.origin.findUnique({ where: { name: normalizeOriginName(data.origin) } }))?.name ?? null;
  }
  if (Object.keys(data).length) await tx.receipt.update({ where: { id }, data });
}

export const SYSTEM_BIN_DATE_MESSAGE =
  "The bin allocation date and who finalised it are stamped when the allocation is finalised — they can't be typed. Use Finalise.";

export const SYSTEM_LOT_MESSAGE =
  "The Lot Number is issued by the system when the truck passes quality. To use a different one, change it on the truck's Lot step.";

/**
 * The Lot is issued on quality pass, and since 25 Nov 2026 a person may replace it with a different number (only the number:
 * who and when stay the system's). Never before it is issued, never emptied, unique at the warehouse (assertLotAvailable, on
 * the write), and not once a drying round carries it: rounds find their truck by the Lot's number, so renaming it would cut
 * them off.
 */
async function assertLotChange(tx: Tx, id: string, fields: Record<string, string>) {
  const others = Object.keys(fields).filter((label) => label !== "Lot Number");
  if (others.length) throw new ValidationError(`${others.join(", ")}: filled in by the system when the Lot is issued, not typed.`);
  if (!("Lot Number" in fields)) return;
  const issued = (await tx.stageLotAssignment.findUnique({ where: { receiptId: id }, select: { lotNumber: true } }))?.lotNumber?.trim();
  if (!issued) throw new ValidationError("The Lot Number is issued when the truck passes quality. It can be changed after that.");
  const lotNo = (fields["Lot Number"] ?? "").trim();
  if (!lotNo) throw new ValidationError("A truck that passed quality keeps a Lot Number. Type the new one instead of clearing it.");
  if (lotNo === issued) return;
  // However it is spelled, and against every Lot at the site: other trucks, the imported discharge sheet, transfer lots.
  const warehouse = (await tx.receipt.findUniqueOrThrow({ where: { id }, select: { warehouse: true } })).warehouse;
  const taken = await lotNumberInUse(tx, warehouse, lotNo);
  if (taken && taken !== `the Lot of truck ${id}`) throw new ValidationError(`Lot ${lotNo} is already ${taken}. Choose another number.`);
  if (await tx.dryingBatch.findFirst({ where: { lotNo: issued }, select: { sn: true } })) {
    throw new ValidationError(`Lot ${issued} is already on a drying round, which finds the truck by this number. It can't be changed now.`);
  }
}

async function assertCallerMayWrite(tx: Tx, id: string, stageId: string, fields: Record<string, string>, role?: Role, from: "app" | "upload" = "app") {
  if (stageId === "n-lot") {
    if (from !== "app") throw new ValidationError(SYSTEM_LOT_MESSAGE);
    await assertLotChange(tx, id, fields);
  }
  // A truck from the Unit warehouse has no supplier and no price: those fields aren't part of its record (contract transferReception).
  const fromTransfer = Boolean((await tx.receipt.findUnique({ where: { id }, select: { transferLineId: true } }))?.transferLineId);
  const notApplying = Object.keys(fields).filter((label) => !fieldApplies({ transfer: fromTransfer || undefined }, stageId, label));
  if (notApplying.length) {
    throw new ValidationError(fromTransfer
      ? `${notApplying.join(", ")}: not recorded for a truck from the Unit warehouse (no supplier, no price).`
      : `${notApplying.join(", ")}: only recorded for a truck from the Unit warehouse.`);
  }
  // A field hidden from the writer's role is not theirs to write either (price and amount, for the Warehouse Incharge).
  if (role) for (const label of Object.keys(fields)) if (!canSeeField(role, stageId, label)) throw new ForbiddenError(PRICE_NOT_YOURS_MESSAGE);
  if (stageId === "n-bin" && BIN_FINALISE_FIELDS.some((label) => label in fields)) throw new ValidationError(SYSTEM_BIN_DATE_MESSAGE);
  // Typed in the app, the truck's origin is one of the master's towns; an upload adds its sheet's own (receiptSheet.ts).
  if (from === "app" && stageId === "n-verify" && "ORIGIN" in fields) await assertKnownOrigin(tx, fields["ORIGIN"]);
  // A value that is typed until its inputs exist (KOR, before the cut-test grams) is the system's only
  // once they do — judged on the stage as it will stand after this write, so grams and KOR sent
  // together are refused rather than leaving a typed number the next recalculation would overwrite.
  const current = assembleStageData((await loadReceiptRow(id, tx)) as Record<string, unknown>);
  const after = { ...current, [stageId]: { ...current[stageId], ...fields } };
  for (const label of Object.keys(fields)) {
    const rule = derivedRuleInForce(after, stageId, label, from);
    if (rule) throw new ValidationError(`${label} is calculated (${rule.formula}) — change the values it is calculated from instead.`);
  }
  return current;
}

/** Stages whose fields feed at least one calculation — a write anywhere else can't change a derived value. */
const DERIVED_INPUT_STAGES = new Set(DERIVED_RULES.flatMap((r) => r.inputs.map(([stageId]) => stageId)));

/**
 * Rewrites every calculated field whose inputs are all present and whose stored value differs, and blanks one the app
 * had calculated whose inputs are no longer all there (staleDerivedFields — never a value an upload brought in).
 * Calculated values are audited like any other change (same actor, same channel), so the history
 * shows why a net weight moved.
 */
async function refreshDerivedFields(tx: Tx, id: string, opts: WriteOpts, before?: Record<string, Record<string, string>>) {
  if (before) {
    const stale = staleDerivedFields(assembleStageData((await loadReceiptRow(id, tx)) as Record<string, unknown>), before);
    for (const [stageId, values] of Object.entries(stale)) await writeStageFields(tx, id, stageId, values, opts);
  }
  const row = await loadReceiptRow(id, tx);
  const current = assembleStageData(row as Record<string, unknown>);
  for (const [stageId, values] of Object.entries(computeDerivedFields(current, before))) {
    const changed = Object.fromEntries(Object.entries(values).filter(([label, v]) => current[stageId]?.[label] !== v));
    if (Object.keys(changed).length) await writeStageFields(tx, id, stageId, changed, opts);
  }
}

/** The write itself, with no say over WHO may write which field — callers above decide that. */
async function writeStageFields(
  tx: Tx,
  id: string,
  stageId: string,
  fields: Record<string, string>,
  opts: WriteOpts
) {
  const spec = STAGE_FIELD_MAP[stageId];
  if (!spec) throw new ValidationError(`Unknown stage "${stageId}"`);

  const data: Record<string, unknown> = toColumnPayload(stageId, fields);
  const delegate = STAGE_MODEL_DELEGATE[stageId];

  if (!opts.bypassValidation && stageId === "n-bin" && "Bin Number" in fields) {
    const existing = await tx.stageLotAssignment.findUnique({ where: { receiptId: id } });
    assertLotBeforeBin(existing?.lotNumber, fields["Bin Number"]);
    const meta = await tx.receipt.findUnique({ where: { id }, select: { warehouse: true, source: true } });
    await assertBinIsAPhysicalBin(tx, fields["Bin Number"], isPersonEdit(opts, meta?.source ?? undefined) ? meta?.warehouse : undefined);
  }

  if (stageId === "n-lot") {
    // warehouseName is not a stage field (see the model's own comment) — it's a controlled copy
    // of Receipt.warehouse, kept in sync here on every n-lot write rather than only by the
    // discharge importer's write-back, so a manually-entered Lot is scoped by warehouse exactly
    // like an imported one. Without this, a hand-typed Lot stores warehouseName = NULL, and
    // Postgres's partial unique index never treats two NULLs as equal — it would silently bypass
    // per-warehouse uniqueness rather than enforce it.
    const receipt = await tx.receipt.findUnique({ where: { id }, select: { warehouse: true } });
    data.warehouseName = receipt!.warehouse;

    if (!opts.bypassValidation && (fields["Lot Number"] ?? "").trim()) {
      await assertLotAvailable(tx, id, receipt!.warehouse, fields["Lot Number"].trim());
    }
  }

  await tx.stageEntry.upsert({
    where: { receiptId_stageId: { receiptId: id, stageId } },
    update: {},
    create: { receiptId: id, stageId },
  });

  const model = (tx as any)[delegate];

  if (opts.actor) {
    const before =
      spec.cardinality === "many"
        ? await model.findFirst({ where: { receiptId: id }, orderBy: { seq: "desc" } })
        : await model.findUnique({ where: { receiptId: id } });
    const changes = Object.entries(fields).flatMap(([label, value]) => {
      const col = spec.fields.find((f) => f.label === label)!.col;
      const old = before?.[col] ?? null;
      return String(old ?? "") === value ? [] : [{
        receiptId: id, stageId, label, oldValue: old === null ? null : String(old), newValue: value,
        userId: opts.actor!.id, via: opts.actor!.via, submissionId: opts.actor!.submissionId ?? null,
      }];
    });
    if (changes.length) await tx.stageFieldChange.createMany({ data: changes });
  }

  if (spec.cardinality === "many") {
    // The assembler projects the highest-seq row, so setStageField targets that same row,
    // creating seq 1 if none exists. Extra rows are created via the activities endpoint.
    const latest = await model.findFirst({ where: { receiptId: id }, orderBy: { seq: "desc" } });
    if (latest) await model.update({ where: { id: latest.id }, data });
    else await model.create({ data: { receiptId: id, seq: 1, ...data } });
  } else {
    await model.upsert({
      where: { receiptId: id },
      update: data,
      create: { receiptId: id, ...data },
    });
  }
}

export const PRICE_NOT_YOURS_MESSAGE = "The price is recorded by Price Approval (or an Admin).";

/**
 * The negotiated price per kg, set directly by Price Approval (or an Admin), with no approval step: the Warehouse Incharge,
 * who approves the QFS Officer's form, may not see prices (Oct 2026). The amount follows by
 * itself (price × paid weight), and a price that completes the GRN locks the record, exactly as any other GRN write.
 */
export async function setPrice(id: string, price: unknown, actor: { id: string; role: Role }) {
  if (!canSetPrice(actor.role)) throw new ForbiddenError(PRICE_NOT_YOURS_MESSAGE);
  const v = String(price ?? "").trim();
  if (v !== "") {
    const n = Number(v.replace(/\s/g, "").replace(",", "."));
    if (!Number.isFinite(n) || n <= 0) throw new ValidationError("The price must be a number above 0 (CFA per kg).");
  }
  return setStageFields(id, "n-grn", { PRICE: v }, { actor: { id: actor.id, via: "direct", role: actor.role } });
}

export async function setStageFields(
  id: string,
  stageId: string,
  fields: Record<string, string>,
  opts: WriteOpts = {}
) {
  await prisma.$transaction((tx) => applyStageFields(tx, id, stageId, fields, opts));

  return served(id);
}

/**
 * The decision write itself, without the timeline entry — exposed so a caller that records several
 * changes at once (the workbook upload) can run it inside its own transaction and append ONE
 * timeline entry for the lot. A QFS fail still needs a reason, here as everywhere.
 */
/**
 * The last decision depends on the site: Unit asks "transfer?", Central asks "ready for production?", and
 * neither can answer the other's question. Ready also has to be true, so a batch never plans around a Lot
 * still waiting on its GRN or drying; and a Lot on a BKT is committed to that truck.
 */
async function assertLastDecisionAllowed(tx: Tx, id: string, branchId: string) {
  const line = branchId === "transfer" ? null : await tx.transferRequestLine.findFirst({ where: { receiptId: id }, select: { transferId: true } });
  if (line) throw new ValidationError(`This Lot is already on transfer ${line.transferId}, so it can't be changed to stay at this warehouse.`);

  const row = await loadReceiptRow(id, tx);
  if (!row) return;
  const siteType = await siteTypeOf(tx, row.warehouse);
  if (!decisionBranchesFor("n-xferdec", siteType)!.some((b) => b.id === branchId)) {
    throw new ValidationError(
      branchId === "transfer"
        ? "RCN at a Central warehouse can't be transferred. Mark it ready for production, or keep it in the warehouse."
        : "Only a Lot at a Central warehouse can be marked ready for production."
    );
  }
  if (branchId === "production") {
    const record = toReceiptRecord(row) as ReceiptRecord;
    const rounds = record.lotNo ? (await dryingRoundsByLot(tx, [record.lotNo])).get(record.lotNo) : undefined;
    const gaps = productionReadinessGaps(record, rounds);
    if (gaps.length) throw new ValidationError(`This Lot can't be marked ready for production yet: ${gaps.join(", ")}.`);
  }
}

export async function applyBranch(
  tx: Tx,
  id: string,
  stageId: string,
  branchId: string,
  reason?: string,
  opts: WriteOpts = {}
) {
  if (!opts.bypassValidation && stageId === "n-qfs") assertRejectionHasReason(branchId, reason);
  if (!opts.bypassValidation) {
    const meta = await tx.receipt.findUnique({ where: { id }, select: { source: true, transferLineId: true } });
    if (isPersonEdit(opts, meta?.source)) {
      const stageData = assembleStageData((await loadReceiptRow(id, tx)) as Record<string, unknown>);
      assertStageOpen(decisionGate({ stageData, branches: await branchesOf(tx, id), transfer: meta?.transferLineId ?? undefined }, stageId, branchId));
    }
  }
  // The quality decision is part of the locked record; the drying and transfer decisions come after the GRN and stay open.
  if (!opts.bypassValidation && LOCKED_DECISIONS.has(stageId)) await assertRecordOpen(tx, id);
  if (!opts.bypassValidation && stageId === "n-xferdec") await assertLastDecisionAllowed(tx, id, branchId);

  await tx.receiptBranch.upsert({
    where: { receiptId_stageId: { receiptId: id, stageId } },
    update: { branchId, decidedAt: new Date() },
    create: { receiptId: id, stageId, branchId },
  });

  if (stageId === "n-qfs" && branchId === "fail" && reason) {
    await tx.stageEntry.upsert({
      where: { receiptId_stageId: { receiptId: id, stageId: "n-reject" } },
      update: {},
      create: { receiptId: id, stageId: "n-reject" },
    });
    await tx.stageRejection.upsert({
      where: { receiptId: id },
      update: { reason },
      create: { receiptId: id, reason },
    });
  }

  // Imports and the seeder record history: a truck the workbook never gave a Lot doesn't get one
  // invented now.
  if (stageId === "n-qfs" && branchId === "pass" && !opts.bypassValidation) {
    return { lotIssued: await issueLotIfMissing(tx, id, opts) };
  }
  return {};
}

/**
 * A Bin is a physical location INSIDE a store (BKE-002-BIN-012), not the store itself (BKE-002) —
 * the client's point 3. New allocations must name a Bin the master holds and must not name a store.
 * Several Bins for one Lot may be written "BKE-002-BIN-004 / BKE-002-BIN-006", as their sheet does.
 * Only NEW writes are held to this: Bin values already stored are never rewritten, and the ones
 * that are really store codes are reported by the data-quality audit instead.
 *
 * `atWarehouse`, for a person's edit: the Bin must also be one of the truck's own site. Bouaké's bins (BKE-…) and Yakro's
 * (BIN-…) are separate sets in the client's sheets, and a Lot at Bouaké was being put in a Yakro bin. An upload keeps what
 * its sheet says.
 */
async function assertBinIsAPhysicalBin(tx: Tx, value: string | undefined, atWarehouse?: string | null) {
  const site = atWarehouse ? await resolveSite((await siteOf(tx, atWarehouse)) ?? atWarehouse) : undefined;
  for (const code of splitBinNumber(value)) {
    const store = await tx.warehouse.findFirst({ where: { name: code, site: { not: null } }, select: { name: true } });
    if (store) {
      throw new ValidationError(`${code} is a store (a warehouse code), not a Bin. Choose the Bin inside it, e.g. ${code}-BIN-012.`);
    }
    const bin = await tx.bin.findUnique({ where: { code }, select: { code: true, warehouseName: true } });
    if (!bin) {
      throw new ValidationError(`Bin "${code}" isn't in the Bin master — add it in Masters › Bins first, so the same place is never spelled two ways.`);
    }
    if (site && !bin.warehouseName) throw new ValidationError(binWithoutWarehouseMessage(code));
    if (site && !site.includes(bin.warehouseName!)) throw new ValidationError(`Bin ${code} is in ${bin.warehouseName}, not at ${atWarehouse}. Choose one of this warehouse's bins.`);
  }
}

/**
 * Passing quality is the "accepted reception" moment — one accepted truck creates one original Lot
 * (Oct 2026 team feedback). Issued at most once: switching the decision to fail and back to pass
 * keeps the Lot it already has, and a Lot is never taken back or reused.
 */
async function issueLotIfMissing(tx: Tx, id: string, opts: WriteOpts): Promise<string | undefined> {
  const existing = await tx.stageLotAssignment.findUnique({ where: { receiptId: id }, select: { lotNumber: true } });
  if (existing?.lotNumber?.trim()) return undefined;

  const receipt = await tx.receipt.findUniqueOrThrow({ where: { id }, select: { warehouse: true, arrivalDate: true } });
  const lotNumber = await nextLotNumber(tx, receipt.warehouse, receipt.arrivalDate);
  const by = opts.actor
    ? (await tx.user.findUnique({ where: { id: opts.actor.id }, select: { displayName: true } }))?.displayName ?? "System"
    : "System";
  // The truck the Lot belongs to is already on the receipt (typed at the gate) — carried here, not retyped.
  const truck = (await tx.stageGateEntry.findUnique({ where: { receiptId: id }, select: { vehicleNo: true } }))?.vehicleNo?.trim()
    || (await tx.receipt.findUniqueOrThrow({ where: { id }, select: { vehicleNo: true } })).vehicleNo.trim();
  await writeStageFields(tx, id, "n-lot", {
    "Lot Number": lotNumber,
    ...(truck ? { "Truck reference": truck } : {}),
    "Assigned by (Warehouse Team)": by,
    "Date/time assigned": new Date().toISOString(),
  }, opts);
  return lotNumber;
}

/**
 * Mirrors setBranch(): records the decision, recomputes status server-side, appends a timeline
 * entry — the same three steps TrackingContext does client-side today, but as the source of truth.
 */
export async function setBranch(
  id: string,
  stageId: string,
  branchId: string,
  reason?: string,
  opts: WriteOpts = {}
) {
  await prisma.$transaction(async (tx) => {
    const { lotIssued } = await applyBranch(tx, id, stageId, branchId, reason, opts);

    const fresh = await loadReceiptRow(id, tx);
    const status = deriveStatus(toReceiptRecord(fresh!) as ReceiptRecord);
    await tx.timelineEntry.create({
      data: { receiptId: id, status, at: new Date().toISOString(), actorId: opts.actor?.id, note: lotIssued ? `Lot ${lotIssued} issued` : undefined },
    });
  });

  return served(id);
}

/**
 * Closes the bin allocation: stamps today's date and who finalised it (the stage's "Bin allocation date" and "Finalised by").
 * Needs a Lot, a Bin and the person's "Same day / Next day" first — after it the bin step can't change until an Admin
 * reopens it, so an unanswered one could never be answered. Can only be done once.
 */
export async function finaliseBin(id: string, actor: { id: string; displayName: string }) {
  await prisma.$transaction(async (tx) => {
    await assertRecordOpen(tx, id);
    const row = await loadReceiptRow(id, tx);
    if (!row) throw Object.assign(new Error("Receipt not found"), { code: "P2025" });
    const stages = assembleStageData(row as Record<string, unknown>);
    if (!(stages["n-lot"]?.["Lot Number"] ?? "").trim()) throw new ValidationError("A Bin can only be finalised once the truck has a Lot.");
    if (!(stages["n-bin"]?.["Bin Number"] ?? "").trim()) throw new ValidationError("Choose the Bin first, then finalise.");
    if (!(stages["n-bin"]?.[FINALISED_WHEN_LABEL] ?? "").trim()) throw new ValidationError("Choose whether the Bin is finalised the same day or the next day, then finalise.");
    if ((stages["n-bin"]?.["Bin allocation date"] ?? "").trim()) throw new ValidationError("The bin allocation is already finalised.");
    const allocationDate = new Date().toISOString().slice(0, 10);
    await writeStageFields(
      tx, id, "n-bin",
      {
        "Bin allocation date": allocationDate,
        "Finalised by": actor.displayName,
      },
      { actor: { id: actor.id, via: "direct" } },
    );
    await tx.timelineEntry.create({
      data: { receiptId: id, status: deriveStatus(toReceiptRecord(row) as ReceiptRecord), at: new Date().toISOString(), actorId: actor.id, note: `Bin ${stages["n-bin"]["Bin Number"]} finalised` },
    });
  });
  return served(id);
}

/**
 * Admin only (the route enforces it): reopens a locked record and/or a finalised bin so it can be corrected. The reason is
 * required and stays on the timeline, so a later reader sees who reopened it and why. The record locks again by itself the
 * next time its GRN is completed.
 */
export async function reopenRecord(id: string, actor: { id: string; displayName: string }, reason: string | undefined) {
  if (!reason?.trim()) throw new ValidationError("Say why the record is being reopened.");
  await prisma.$transaction(async (tx) => {
    const row = await loadReceiptRow(id, tx);
    if (!row) throw Object.assign(new Error("Receipt not found"), { code: "P2025" });
    const stages = assembleStageData(row as Record<string, unknown>);
    const finalised = (stages["n-bin"]?.["Bin allocation date"] ?? "").trim() !== "";
    if (!row.lockedAt && !finalised) throw new ValidationError("This record isn't locked or finalised, so there is nothing to reopen.");
    if (row.lockedAt) await tx.receipt.update({ where: { id }, data: { lockedAt: null, lockedById: null } });
    if (finalised) await writeStageFields(tx, id, "n-bin", Object.fromEntries(BIN_FINALISE_FIELDS.map((label) => [label, ""])), { actor: { id: actor.id, via: "direct" } });
    await tx.timelineEntry.create({
      data: { receiptId: id, status: deriveStatus(toReceiptRecord(row) as ReceiptRecord), at: new Date().toISOString(), actorId: actor.id, note: `Reopened by ${actor.displayName}: ${reason.trim()}` },
    });
  });
  return served(id);
}
