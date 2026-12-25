import type { Column } from "../../components/ui/DataTable";
import type { ReceiptPlanInfo, ReceiptRecord } from "../../types/receipt";
import type { DownstreamStatus } from "../../repository/api";
import { ReceiptStatusPill } from "../../components/ReceiptStatusPill";
import { DownstreamStatusChips } from "../../components/DownstreamStatusChips";
import { ReceptionTypePill, RECEPTION_TYPE } from "../../components/receipt/PlanBadges";
import { deriveStatus, STATUS_LABELS } from "../../domain/receiptStatus";
import { normalizeSupplierName } from "@anagroci/contract/domain/supplierCode";
import { formatDate } from "@anagroci/contract/domain/dateFormat";
import { formatMoney } from "@anagroci/contract/domain/currency";
import { isWaitingForPrice } from "@anagroci/contract/domain/recordLock";
import { Pill } from "../../components/ui/Pill";

/** The real per-truck paperwork, straight from the OFFLOADINGS sheet's "Verify supplier documents"
 * / "Gate entry" stages — not top-level ReceiptRecord fields, so a small reader avoids repeating
 * the stageData path at every call site. */
const gateField = (r: ReceiptRecord, label: string) => r.stageData["n-gate"]?.[label] ?? "";
const verifyField = (r: ReceiptRecord, label: string) => r.stageData["n-verify"]?.[label] ?? "";
export const fiche = (r: ReceiptRecord) => verifyField(r, "FICHE");
/** The physical store (BKE-001/002/003 at Bouaké; ANAGROCI-01 at Yakro) — n-gate's "WH NO." column.
 * Distinct from ReceiptRecord.warehouse, which is always the SITE ("BOUAKE"/"YAKRO FACTORY"; see
 * backend/src/domain/imports/offloadings.ts — Receipt.warehouse is set from "WH LOCATION", never
 * "WH NO."). */
export const storeCode = (r: ReceiptRecord) => gateField(r, "WH NO.");

/** Two lines in one cell — the value, and a quieter companion under it. Merging related columns
 * (supplier + its LBA code, fiche + fiche code, vehicle + store, lot + bin) is what lets the whole
 * register fit a normal screen without sideways scrolling. */
const Stack = ({ main, sub, mono }: { main: string; sub?: string; mono?: boolean }) => (
  <div className="leading-snug">
    <div className={mono ? "font-mono text-[12.5px]" : "font-medium"}>{main || "-"}</div>
    {sub && <div className="font-mono text-[11px] text-warmstone-400">{sub}</div>}
  </div>
);

// Every column filters (26 Nov 2026, user): a checklist, searchable once it is long (ColumnFilterMenu), so even a column
// with a value per truck (Receipt ID, Fiche, Vehicle) can be narrowed to the ones wanted.
const idColumn: Column<ReceiptRecord> = { label: "Receipt ID", filter: { value: (r) => r.id, kind: "select" }, nowrap: true, render: (r) => <span className="font-mono text-[12.5px]">{r.id}</span> };
const arrivalColumn: Column<ReceiptRecord> = { label: "Arrived", filter: { value: (r) => r.arrivalDate, kind: "date" }, nowrap: true, render: (r) => formatDate(r.arrivalDate) || "-" };
const supplierColumn: Column<ReceiptRecord> = { label: "Supplier", filter: { value: (r) => normalizeSupplierName(r.supplierName), kind: "select" }, render: (r) => <Stack main={normalizeSupplierName(r.supplierName)} sub={r.lbaCode} /> };
/** A truck from the Unit warehouse has no supplier: where it came from, its BKT, and the lot it was sent as. */
const fromColumn: Column<ReceiptRecord> = {
  label: "From", filter: { value: (r) => (r.transfer ? `${r.transfer.fromWarehouse} · ${r.transfer.transferId}` : ""), kind: "select" },
  render: (r) => <Stack main={r.transfer ? `${r.transfer.fromWarehouse} · ${r.transfer.transferId}` : "-"} sub={r.transfer?.sentAs} />,
};
const ficheColumn: Column<ReceiptRecord> = {
  label: "Fiche", filter: { value: fiche, kind: "select" },
  nowrap: true,
  render: (r) => <Stack mono main={fiche(r)} sub={[verifyField(r, "FICHE CODE"), verifyField(r, "REF.")].filter(Boolean).join(" · ")} />,
};
const vehicleColumn = (withStore: boolean): Column<ReceiptRecord> => ({
  label: withStore ? "Vehicle / WH NO." : "Vehicle",
  filter: { value: (r) => [r.vehicleNo, withStore ? storeCode(r) : ""].filter(Boolean).join(" · "), kind: "select" },
  nowrap: true,
  render: (r) => <Stack main={r.vehicleNo} sub={withStore ? storeCode(r) : undefined} />,
});

/** The downstream chips' words, in their order: "Dispatched · Dried"; blank when nothing happened yet. */
const downstreamLabels = (s: DownstreamStatus | undefined) =>
  s ? ([["Dispatched", s.dispatched], ["Received", s.received], ["Dried", s.dried], ["Issued", s.issued]] as const).filter(([, on]) => on).map(([l]) => l).join(" · ") : "";

/** One column per site, built with the current downstream-status map — everything that used to be
 * its own sidebar page (Dispatch to Central, Receiving from Unit, Issue to Production) is visible
 * here instead. A factory rather than a static column list because the map is only known at render
 * time (see DownstreamStatusChips's own header). */
const downstreamColumn = (status: Map<string, DownstreamStatus>): Column<ReceiptRecord> => ({
  label: "Downstream",
  // What happened to the truck after it: the chips' words, so "Dried" finds every dried truck (alone or with others).
  filter: { value: (r) => downstreamLabels(status.get(r.id)), kind: "select" },
  render: (r) => <DownstreamStatusChips status={status.get(r.id)} />,
});

/** Planned / planned with exception / unplanned — only built when the viewer can read plan info (contract canReadWarehouseFeeds). */
const planColumn = (info: Map<string, ReceiptPlanInfo>): Column<ReceiptRecord> => ({
  label: "Plan", filter: { value: (r) => info.get(r.id) ? RECEPTION_TYPE[info.get(r.id)!.type].label : null, kind: "select" },
  nowrap: true,
  render: (r) => <ReceptionTypePill info={info.get(r.id)} />,
});

const price = (r: ReceiptRecord) => (r.stageData["n-grn"]?.PRICE ?? "").trim();
/** The price per kg, for whoever sets it (contract canSetPrice): which trucks still wait for one, without opening each. */
const priceColumn: Column<ReceiptRecord> = {
  label: "Price per kg", nowrap: true,
  filter: { value: (r) => (price(r) ? "Recorded" : isWaitingForPrice(r) ? "Waiting for price" : "Not due yet"), kind: "select" },
  render: (r) => (price(r) ? <span className="tabular-nums">{formatMoney(price(r))}</span> : isWaitingForPrice(r) ? <Pill tone="decision" label="Waiting for price" /> : "-"),
};

const sourceColumn: Column<ReceiptRecord> = {
  label: "Source", filter: { value: (r) => r.source, kind: "select" },
  render: (r) => (
    <span
      className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
        r.source === "imported" ? "bg-success-100 text-success-800" : "bg-ambernut-100 text-ambernut-800"
      }`}
    >
      {r.source === "imported" ? "imported" : "entered"}
    </span>
  ),
};

const tailColumns: Column<ReceiptRecord>[] = [
  { label: "Lot / Bin", filter: { value: (r) => [r.lotNo, r.binNo].filter(Boolean).join(" · "), kind: "select" }, nowrap: true, render: (r) => <Stack mono main={r.lotNo ?? ""} sub={r.binNo} /> },
  { label: "Status", filter: { value: (r) => STATUS_LABELS[deriveStatus(r)], kind: "select" }, nowrap: true, render: (r) => <ReceiptStatusPill status={deriveStatus(r)} /> },
];

/**
 * The one genuine per-site column difference in the Receipts table (see CLAUDE.md's "check this by
 * actually comparing which stage fields exist" rule — every OTHER stage field is identical across
 * both sites' receipts, since they share the same 16-stage `stages.ts` spec; that's why Stock and
 * Drying pages do NOT get their own columns.ts — there was nothing genuine to split there. This one
 * differs because of what's meaningful to show, not because the underlying field set differs):
 *
 * A site with several physical stores sharing its name on `r.warehouse` (e.g. a regional warehouse's
 * BKE-001/002/003) gets a "Store" column (from n-gate's "WH NO."), since it carries real information
 * there. A site with one store or none would show a constant, so it doesn't get the column. Which
 * sites have stores comes from the Warehouses master, not from a fixed site list.
 */
export function receiptColumns(withStore: boolean, downstreamStatus: Map<string, DownstreamStatus>, planInfo?: Map<string, ReceiptPlanInfo>, fromUnit = false, warehouseOf?: (warehouse: string) => string, withPrice = false): Column<ReceiptRecord>[] {
  // Downstream comes right after Status — it is the reason that column exists (everything Dispatch
  // to Central / Receiving from Unit / Issue to Production used to show on their own pages).
  // `fromUnit`: trucks from the Unit warehouse (24 Nov 2026), the same table but for what has no meaning without a supplier.
  return [
    idColumn,
    arrivalColumn,
    // `warehouseOf`: the All warehouses view, where each truck says which warehouse it is at.
    ...(warehouseOf ? [{ label: "Warehouse", nowrap: true, filter: { value: (r: ReceiptRecord) => warehouseOf(r.warehouse), kind: "select" as const }, render: (r: ReceiptRecord) => warehouseOf(r.warehouse) }] : []),
    fromUnit ? fromColumn : supplierColumn,
    ficheColumn,
    vehicleColumn(withStore),
    ...(planInfo && !fromUnit ? [planColumn(planInfo)] : []),
    ...tailColumns,
    ...(withPrice && !fromUnit ? [priceColumn] : []),
    downstreamColumn(downstreamStatus),
    sourceColumn,
  ];
}
