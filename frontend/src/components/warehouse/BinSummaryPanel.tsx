import { useMemo } from "react";
import { Link } from "react-router-dom";
import { binSummary, type BinFlow, type BinSupplierRow, type BinTruckRow } from "@anagroci/contract/domain/binSummary";
import type { BinHistoryEntry, LotInBin } from "@anagroci/contract/domain/productionBatch";
import { formatDate } from "@anagroci/contract/domain/dateFormat";
import type { ReceiptRecord } from "@anagroci/contract/types/receipt";
import { CollapsibleCard } from "../ui/CollapsibleCard";
import { DataTable, type Column } from "../ui/DataTable";
import { StatBlock } from "../ui/StatBlock";
import { ReceiptStatusPill } from "../ReceiptStatusPill";
import { deriveStatus, STATUS_LABELS } from "../../domain/receiptStatus";
import { dateCol, kgCol, numCol, pctCol, textCol } from "../production/columns";
import { formatKg, formatTonnes } from "../production/batchUi";

/** Why a Lot in the Bin adds no kg: shown rather than guessed (contract warehouseBinStock). */
export const LOT_STATE: Record<LotInBin["state"], string> = {
  in_bin: "",
  weight_not_recorded: "no GRN weight recorded",
  split_across_bins: "recorded across several Bins",
  weighed_with_other_lots: "weighed with other Lots on its truck",
};

interface Props {
  history: readonly BinHistoryEntry[];
  /** What the Bin holds now (warehouseBinStock): the one figure, never added up again here. */
  kgNow: number;
  /** The trucks' receipts this person can open, by id: for the link and the status. A Lot from another warehouse may have none. */
  receiptOf: (id: string) => ReceiptRecord | undefined;
  receiptHref: (id: string) => string;
}

const days = (first: string, last: string) => (first ? (first === last ? formatDate(first) : `${formatDate(first)} – ${formatDate(last)}`) : "");

/**
 * A Bin's summary (14 Dec 2026, client: "a bin summary showing quantity, suppliers, truck details"): what it holds, what
 * came in and went out by kind, who supplied it, and every truck that brought RCN. All worked out from the Bin's history.
 */
export function BinSummaryPanel({ history, kgNow, receiptOf, receiptHref }: Props) {
  const s = useMemo(() => binSummary(history), [history]);
  const trucks = new Set(s.trucks.map((t) => t.receiptId)).size;

  const flowColumns: Column<BinFlow>[] = [
    textCol("What happened", (f) => f.label, { strong: true }),
    textCol("In / out", (f) => (f.direction === "in" ? "Came in" : "Went out")),
    numCol("Entries", (f) => f.entries),
    {
      ...kgCol("Kg", (f) => f.kg),
      render: (f) => <span className={`tabular-nums ${f.direction === "in" ? "text-success-700" : "text-warmstone-800"}`}>{f.direction === "in" ? "+" : "−"}{formatKg(f.kg)}</span>,
    },
    numCol("No weight recorded", (f) => f.noWeight || null),
  ];

  const supplierColumns: Column<BinSupplierRow>[] = [
    textCol("Supplier", (r) => r.supplierName, { strong: true }),
    numCol("Trucks", (r) => r.trucks),
    numCol("Bags", (r) => r.bags),
    kgCol("Kg put in", (r) => r.kg, { zeroAsDash: true }),
    pctCol("Share of kg", (r) => r.sharePct, 1),
    numCol("No weight recorded", (r) => r.noWeight || null),
    dateCol("First truck", (r) => r.firstDate),
    dateCol("Last truck", (r) => r.lastDate),
  ];

  const status = (t: BinTruckRow) => {
    const r = receiptOf(t.receiptId);
    return r ? STATUS_LABELS[deriveStatus(r)] : "";
  };
  const truckColumns: Column<BinTruckRow>[] = [
    dateCol("Date", (t) => t.date),
    {
      ...textCol("Lot", (t) => t.lotNo || t.receiptId, { mono: true }),
      render: (t) => {
        const name = t.lotNo || t.receiptId || "-";
        return receiptOf(t.receiptId)
          ? <Link to={receiptHref(t.receiptId)} className="font-mono font-medium text-brand-700 hover:text-brand-800">{name}</Link>
          : <span className="font-mono">{name}</span>;
      },
    },
    textCol("Supplier", (t) => t.supplierName),
    textCol("Vehicle", (t) => t.vehicleNo),
    {
      ...textCol("Came from", (t) => (t.kind === "lot_arrived" ? `${t.fromWarehouse ?? ""} · ${t.ref ?? ""}` : "Supplier truck")),
      render: (t) => (t.kind === "lot_arrived" ? <>{t.fromWarehouse || "Another warehouse"}<span className="text-warmstone-500"> · {t.ref || "BKT"}</span></> : "Supplier truck"),
    },
    numCol("Bags", (t) => t.bags),
    {
      ...kgCol("Kg put in", (t) => t.kg),
      render: (t) => (t.kg !== undefined
        ? <span className="tabular-nums">{formatKg(t.kg)}{t.kgShared ? <span className="text-warmstone-500"> (share of its truck)</span> : null}{t.dried ? <span className="text-warmstone-500"> · dried</span> : null}</span>
        : <span className="text-warmstone-500">{t.state ? LOT_STATE[t.state] : "-"}</span>),
    },
    pctCol("Moisture", (t) => t.moisture, 1),
    numCol("KOR (lbs)", (t) => t.kor),
    {
      label: "Status",
      nowrap: true,
      filter: { value: status, kind: "select" },
      render: (t) => {
        const r = receiptOf(t.receiptId);
        return r ? <ReceiptStatusPill status={deriveStatus(r)} /> : "-";
      },
    },
  ];

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatBlock icon="inventory_2" label="In the Bin now" value={formatKg(kgNow)} sub={Math.abs(kgNow) >= 50 ? formatTonnes(kgNow) : undefined} tone={kgNow < 0 ? "danger" : "default"} />
        <StatBlock icon="move_to_inbox" label="Put in" value={formatKg(s.inKg)} sub={`${trucks} truck${trucks === 1 ? "" : "s"}${days(s.firstDate, s.lastDate) ? ` · ${days(s.firstDate, s.lastDate)}` : ""}`} />
        <StatBlock icon="outbox" label="Taken out" value={formatKg(s.outKg)} sub="Drying, transfers, moves and production" />
        <StatBlock icon="groups" label="Suppliers" value={String(s.suppliers.length)} sub={s.suppliers[0] ? `Most from ${s.suppliers[0].supplierName}` : undefined} />
      </div>

      <CollapsibleCard title="Quantity in and out" meta="Everything that came into this Bin or went out of it, added up by kind" defaultOpen>
        <div className="pt-3">
          <DataTable columns={flowColumns} rows={s.flows} keyFn={(f) => f.kind} emptyTitle="Nothing put in this Bin yet" emptyHint="A Lot is put in its Bin once its GRN is complete." />
        </div>
      </CollapsibleCard>

      <CollapsibleCard title="Suppliers" meta={`Who supplied the RCN put in this Bin, most kg first · ${s.suppliers.length} supplier${s.suppliers.length === 1 ? "" : "s"}`} defaultOpen>
        <div className="pt-3">
          <DataTable columns={supplierColumns} rows={s.suppliers} keyFn={(r) => r.supplierName} emptyTitle="No supplier yet" emptyHint="Suppliers show once a truck's Lot is put in this Bin." pageSize={10} />
        </div>
      </CollapsibleCard>

      <CollapsibleCard title="Trucks" meta={`Every truck whose Lot was put in this Bin, most recent first, even once it left · ${s.trucks.length} Lot${s.trucks.length === 1 ? "" : "s"}`} defaultOpen>
        <div className="pt-3">
          <DataTable columns={truckColumns} rows={s.trucks} keyFn={(t) => `${t.kind}-${t.receiptId}-${t.ref ?? ""}-${t.date}`} emptyTitle="No truck yet" emptyHint="A Lot is put in its Bin once its GRN is complete." pageSize={10} />
        </div>
      </CollapsibleCard>
    </div>
  );
}
