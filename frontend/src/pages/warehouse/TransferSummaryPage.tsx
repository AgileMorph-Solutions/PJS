import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { transferSummary, type TransferGroupRow, type TransferOnRoad } from "@anagroci/contract/domain/transferSummary";
import { transferStateLabel } from "@anagroci/contract/domain/transfers";
import { formatDate, todayIso } from "@anagroci/contract/domain/dateFormat";
import type { TransferRequest } from "../../types/receipt";
import { useTransfers } from "../../state/TrackingContext";
import { useSite, useSwitchSite } from "../../state/SiteContext";
import { PageHeader } from "../../components/ui/PageHeader";
import { Tabs } from "../../components/ui/Tabs";
import { StatBlock } from "../../components/ui/StatBlock";
import { CollapsibleCard } from "../../components/ui/CollapsibleCard";
import { DataTable, type Column } from "../../components/ui/DataTable";
import { DateRangeInputs } from "../../components/ui/DateRangeInputs";
import { useDateRangeFilter } from "../../components/ui/useDateRangeFilter";
import { Pill } from "../../components/ui/Pill";
import { SiteSwitcher } from "../../components/SiteSwitcher";
import { TRANSFER_TONE, lineLabel } from "../../components/transfers/TransferPanel";
import { TruckSummary } from "../../components/transfers/TruckSummary";
import { dateCol, kgCol, numCol, textCol } from "../../components/production/columns";
import { formatKg, formatKgDiff, formatTonnes } from "../../components/production/batchUi";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthLabel = (key: string) => (key ? `${MONTHS[Number(key.slice(5, 7)) - 1] ?? ""} ${key.slice(0, 4)}` : "No date");
const plural = (n: number, word: string) => `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

/** received − sent: a shortage in red, extra in green, none plain. */
function Diff({ value, unit }: { value: number | null; unit: "kg" | "bags" }) {
  if (value === null) return <>-</>;
  const text = unit === "kg" ? formatKgDiff(value) : `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toLocaleString("en-US")}`;
  return <span className={`tabular-nums ${value < 0 ? "text-danger-700 font-semibold" : value > 0 ? "text-success-700" : ""}`}>{text}</span>;
}
const diffCol = <T,>(label: string, get: (r: T) => number | null, unit: "kg" | "bags"): Column<T> => ({
  label, align: "right", nowrap: true, filter: { value: get, kind: "number" }, render: (r) => <Diff value={get(r)} unit={unit} />,
});

/**
 * Transfers › Summary (14 Dec 2026, client: "how many sent, how many received, total transfers", in detail). Every figure is
 * added up from the BKTs (contract transferSummary): a truck on the road is sent but not yet received, never a shortage.
 * Truck by truck (15 Dec 2026, user): the same figures for each BKT, and one picked truck in full below its row.
 */
export function TransferSummaryPage() {
  const site = useSite();
  const switchSite = useSwitchSite();
  const { transfers, loading } = useTransfers(site.warehouseName);
  const dates = useDateRangeFilter(transfers, (t) => t.transferDate);
  const s = useMemo(() => transferSummary(dates.filtered, todayIso()), [dates.filtered]);
  const t = s.totals;
  const href = (x: TransferRequest) => `/${site.slug}/transfers/${encodeURIComponent(x.id)}`;
  const base = `/${site.slug}/transfers`;

  const groupColumns = (first: Column<TransferGroupRow>): Column<TransferGroupRow>[] => [
    first,
    numCol("BKTs", (r) => r.bkts),
    numCol("Sent", (r) => r.sent),
    numCol("Received", (r) => r.received),
    numCol("On the road", (r) => r.onRoad),
    numCol("Bags sent", (r) => r.bagsSent),
    numCol("Bags received", (r) => r.bagsReceived),
    diffCol("Bag difference", (r) => r.bagVariance, "bags"),
    kgCol("Net sent", (r) => r.kgSent),
    kgCol("Net received", (r) => r.kgReceived),
    diffCol("Kg difference", (r) => r.kgVariance, "kg"),
    numCol("With a difference", (r) => r.withDifference || null),
  ];
  const routeColumns = groupColumns(textCol("From → To", (r) => r.key, { strong: true }));
  const monthColumns = groupColumns({ ...textCol("Month", (r) => monthLabel(r.key), { strong: true }) });

  const bktCol: Column<TransferRequest> = {
    ...textCol("BKT", (x) => x.id, { mono: true }),
    render: (x) => <Link to={href(x)} className="font-mono font-medium text-brand-700 hover:text-brand-800">{x.id}</Link>,
  };
  const differenceColumns: Column<TransferRequest>[] = [
    bktCol,
    dateCol("Received", (x) => (x.receivedAt ?? "").slice(0, 10)),
    textCol("From → To", (x) => `${x.fromWarehouse} → ${x.toWarehouse}`),
    textCol("Truck", (x) => x.truckNo),
    numCol("Bags sent", (x) => x.variance.bagsDispatched),
    numCol("Bags received", (x) => x.variance.bagsReceived),
    diffCol("Bag difference", (x) => x.variance.bagVariance, "bags"),
    numCol("Damaged bags", (x) => x.damagedBags),
    kgCol("Net sent", (x) => x.variance.netDispatchedKg),
    kgCol("Net received", (x) => x.variance.netAtArrivalKg),
    diffCol("Kg difference", (x) => x.variance.weightVarianceKg, "kg"),
  ];
  const onRoadColumns: Column<TransferOnRoad>[] = [
    { ...bktCol, filter: { value: (o) => o.transfer.id }, render: (o) => bktCol.render(o.transfer) },
    dateCol("Dispatched", (o) => (o.transfer.dispatchedAt ?? "").slice(0, 10) || o.transfer.transferDate),
    numCol("Days on the road", (o) => o.days),
    textCol("From → To", (o) => `${o.transfer.fromWarehouse} → ${o.transfer.toWarehouse}`),
    textCol("Truck", (o) => o.transfer.truckNo),
    textCol("Driver", (o) => o.transfer.driver),
    numCol("Bags sent", (o) => o.transfer.variance.bagsDispatched),
    kgCol("Net sent", (o) => o.transfer.variance.netDispatchedKg),
    {
      label: "Status", nowrap: true,
      filter: { value: (o) => transferStateLabel(o.transfer, site.warehouseName), kind: "select" },
      render: (o) => <Pill tone={TRANSFER_TONE[o.transfer.state]} label={transferStateLabel(o.transfer, site.warehouseName)} />,
    },
  ];
  // Newest first; the picked truck stays picked while it is listed, otherwise the newest one is shown.
  const trucks = useMemo(() => [...dates.filtered].sort((a, b) => b.transferDate.localeCompare(a.transferDate) || b.id.localeCompare(a.id)), [dates.filtered]);
  const [pickedId, setPickedId] = useState<string | null>(null);
  const picked = trucks.find((x) => x.id === pickedId) ?? trucks[0];
  const statusLabel = (x: TransferRequest) => transferStateLabel(x, site.warehouseName);
  const truckColumns: Column<TransferRequest>[] = [
    dateCol("Date", (x) => x.transferDate),
    bktCol,
    textCol("Truck", (x) => x.truckNo),
    textCol("From → To", (x) => `${x.fromWarehouse} → ${x.toStore ?? x.toWarehouse}`),
    { label: "Status", nowrap: true, filter: { value: statusLabel, kind: "select" }, render: (x) => <Pill tone={TRANSFER_TONE[x.state]} label={statusLabel(x)} /> },
    textCol("Lots", (x) => x.lines.map(lineLabel).join(", "), { wrap: true }),
    numCol("Bags sent", (x) => x.variance.bagsDispatched),
    numCol("Bags received", (x) => x.variance.bagsReceived),
    kgCol("Net sent", (x) => x.variance.netDispatchedKg),
    kgCol("Net received", (x) => x.variance.netAtArrivalKg),
    diffCol("Kg difference", (x) => x.variance.weightVarianceKg, "kg"),
  ];

  const filtered = Boolean(dates.range.from || dates.range.to);
  return (
    <div className="space-y-5">
      <PageHeader
        kicker={`${site.label} · ${site.sublabel}`}
        title="Transfers"
        lede="How many trucks were sent and received, and how much was on them. A truck on the road counts as sent, not yet as received, and is never a shortage."
        actions={<SiteSwitcher value={site.slug} onChange={(x) => x && switchSite(x)} />}
      />
      <div>
        <Tabs items={[{ to: base, label: "Transfers", icon: "local_shipping", end: true }, { to: `${base}/summary`, label: "Summary", icon: "summarize" }]} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-[12px] text-warmstone-500">
            {loading ? "Loading the BKTs…" : `${filtered ? "BKTs dated in these dates" : "Every BKT"} · ${plural(t.bkts, "BKT")}`}
          </p>
          <DateRangeInputs value={dates.range} onChange={dates.setRange} />
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <StatBlock icon="receipt_long" label="Total transfers" value={String(t.bkts)} sub={t.waiting ? `${t.waiting} not dispatched yet` : "Every BKT made"} />
        <StatBlock icon="local_shipping" label="Sent" value={String(t.sent)} sub="Dispatched trucks" />
        <StatBlock icon="where_to_vote" label="Received" value={String(t.received)} sub={t.withDifference ? `${t.withDifference} with a difference` : "Arrived trucks"} tone={t.withDifference ? "danger" : "default"} />
        <StatBlock icon="route" label="On the road" value={String(t.onRoad)} sub={s.onRoad[0]?.days != null ? `Oldest: ${plural(s.onRoad[0].days, "day")}` : "Nothing on the road"} />
        <StatBlock icon="pending_actions" label="Not dispatched yet" value={String(t.waiting)} sub="BKT made, truck not sent" />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <StatBlock icon="inventory_2" label="Bags sent → received" value={`${t.bagsSent.toLocaleString("en-US")} → ${t.bagsReceived.toLocaleString("en-US")}`} sub={t.damagedBags ? `${plural(t.damagedBags, "damaged bag")} at arrival` : undefined} />
        <StatBlock icon="scale" label="Net sent → received" value={`${formatTonnes(t.kgSent)} → ${formatTonnes(t.kgReceived)}`} sub={`${formatKg(t.kgSent)} → ${formatKg(t.kgReceived)}`} />
        <StatBlock
          icon="difference"
          label="Difference on arrived trucks"
          value={`${formatKgDiff(t.kgVariance)} · ${t.bagVariance > 0 ? "+" : t.bagVariance < 0 ? "−" : ""}${plural(Math.abs(t.bagVariance), "bag")}`}
          sub={t.missingFigures ? `${plural(t.missingFigures, "truck")} with bags or kg not recorded, left out` : "Received − sent, same trucks only"}
          tone={t.kgVariance < 0 || t.bagVariance < 0 ? "danger" : "default"}
        />
      </div>

      <CollapsibleCard title="By route" meta="Each warehouse a truck left from, and where it went" defaultOpen>
        <div className="pt-3">
          <DataTable columns={routeColumns} rows={s.byRoute} keyFn={(r) => r.key} emptyTitle="No transfers yet" emptyHint="A BKT shows here once a truck is made on the Transfers tab." />
        </div>
      </CollapsibleCard>

      <CollapsibleCard title="By month" meta="By the BKT's date, newest month first" defaultOpen>
        <div className="pt-3">
          <DataTable columns={monthColumns} rows={s.byMonth} keyFn={(r) => r.key} emptyTitle="No transfers yet" pageSize={12} />
        </div>
      </CollapsibleCard>

      <CollapsibleCard title="Truck by truck" meta={`What each truck carried, sent and received, newest first; pick one to see it in full · ${plural(trucks.length, "truck")}`} defaultOpen>
        <div className="pt-3 space-y-5">
          <DataTable
            columns={truckColumns} rows={trucks} keyFn={(x) => x.id} onRowClick={(x) => setPickedId(x.id)} selectedKey={picked?.id ?? null}
            emptyTitle="No transfers yet" emptyHint="A BKT shows here once a truck is made on the Transfers tab." pageSize={10}
          />
          {picked && <TruckSummary t={picked} warehouse={site.warehouseName} href={href(picked)} />}
        </div>
      </CollapsibleCard>

      <CollapsibleCard title="Trucks with a difference" meta={`Arrived with bags or kg not matching what was sent, biggest shortage first · ${plural(s.differences.length, "truck")}`} defaultOpen>
        <div className="pt-3">
          <DataTable columns={differenceColumns} rows={s.differences} keyFn={(x) => x.id} rowHref={href} emptyTitle="No difference" emptyHint="Every truck that arrived matched what was sent." pageSize={10} />
        </div>
      </CollapsibleCard>

      <CollapsibleCard title="Trucks on the road" meta={`Dispatched, not received yet, longest on the road first · ${plural(s.onRoad.length, "truck")}`} defaultOpen>
        <div className="pt-3">
          <DataTable columns={onRoadColumns} rows={s.onRoad} keyFn={(o) => o.transfer.id} rowHref={(o) => href(o.transfer)} emptyTitle="Nothing on the road" emptyHint="Every dispatched truck has arrived." pageSize={10} />
        </div>
      </CollapsibleCard>

      {!loading && t.bkts === 0 && filtered && <p className="text-[12px] text-warmstone-500">No BKT is dated {formatDate(dates.range.from) || "…"} – {formatDate(dates.range.to) || "…"}.</p>}
    </div>
  );
}
