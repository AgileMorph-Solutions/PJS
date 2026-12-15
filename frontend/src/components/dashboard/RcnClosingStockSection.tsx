import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { ClosingBin, IssueBalanceView, LotDifference, TruckSendBalanceView, WaitingLot } from "@anagroci/contract/domain/rcnClosingStock";
import { formatDate } from "@anagroci/contract/domain/dateFormat";
import { api } from "../../repository/api";
import { useLoaded } from "../../state/useLoaded";
import { useActiveSite, useSites } from "../../state/SiteContext";
import { useTracking } from "../../state/TrackingContext";
import { ALL_SITES, siteSlugFor } from "../../config/sites";
import { SiteSwitcher } from "../SiteSwitcher";
import { KpiTile } from "../ui/KpiTile";
import { DataTable, type Column } from "../ui/DataTable";
import { formatKg, formatKgDiff } from "../production/batchUi";
import type { DateRange } from "./DateRangeFilter";

/**
 * The closing balance of RCN (client, 14 Dec 2026: "Presently Dashboard serving the purpose of all types of Inward but not
 * the Closing Stock Status"): what a warehouse holds now, Bin by Bin, and the stock left after every load issued to
 * production — a load leaves its Bin the day its BTM is issued. Worked out by the server (contract rcnClosingStock), never
 * typed. The Dashboard's date range narrows the issues listed, never the balances: each is the stock at that moment.
 *
 * A Unit warehouse issues nothing to production: its RCN goes to the factory on BKTs, so it shows the stock left after each
 * truck instead, and the lots weighed out of its Bins that are still waiting for one (15 Dec 2026: RCN leaves a Unit
 * warehouse when its truck does). "All warehouses" shows both.
 */
export function RcnClosingStockSection({ range }: { range: DateRange }) {
  const sites = useSites();
  const active = useActiveSite();
  const { masters } = useTracking();
  // Its own warehouse choice: the Dashboard spans every warehouse the person can see. Starts at the one they work in.
  const [slug, setSlug] = useState(() => (active?.all ? ALL_SITES.slug : active?.slug ?? sites[0]?.slug ?? ""));
  const site = sites.find((s) => s.slug === slug);
  // No one warehouse picked: "All warehouses" (the server answers a non-admin with their own all the same).
  const all = !site;
  const loaded = useLoaded(async () => [await api.rcnClosingStock(all ? undefined : site?.warehouseName)], [all, site?.warehouseName]);
  const stock = loaded.rows[0];
  const slugOf = (warehouse: string) => siteSlugFor(sites, masters, warehouse);

  const issues = useMemo(
    () => (stock?.issues ?? []).filter((i) => (!range.from || i.date >= range.from) && (!range.to || i.date <= range.to)),
    [stock, range.from, range.to],
  );
  const issuedInRange = issues.reduce((a, i) => a + i.issuedKg, 0);
  const sends = useMemo(
    () => (stock?.sends ?? []).filter((t) => (!range.from || t.date >= range.from) && (!range.to || t.date <= range.to)),
    [stock, range.from, range.to],
  );
  const sentInRange = sends.reduce((a, t) => a + t.sentKg, 0);
  const waitingKg = (stock?.waiting ?? []).reduce((a, w) => a + w.kg, 0);
  const differences = useMemo(
    () => (stock?.differences ?? []).filter((d) => (!range.from || d.date >= range.from) && (!range.to || d.date <= range.to)),
    [stock, range.from, range.to],
  );
  // The column is there only when a truck carried a lot's difference: almost never, and then it must be seen.
  const truckDifferences = sends.some((t) => t.differenceKg !== 0);
  const dated = Boolean(range.from || range.to);
  // What each table is for: a Unit warehouse sends trucks, the Central one issues to production; all warehouses do both.
  const unit = site?.type === "UNIT";
  const showsSends = all || unit || sends.length > 0;
  const showsIssues = all || !unit || issues.length > 0;

  const kg = (n: number) => <span className={`tabular-nums ${n < 0 ? "text-danger-700" : ""}`}>{formatKg(n)}</span>;
  const whereCol = <T extends { warehouse: string }>(): Column<T>[] =>
    (all ? [{ label: "Warehouse", nowrap: true, filter: { value: (r: T) => r.warehouse, kind: "select" as const }, render: (r: T) => r.warehouse }] : []);
  const binCols: Column<ClosingBin>[] = [
    ...whereCol<ClosingBin>(),
    { label: "Bin", nowrap: true, filter: { value: (b) => b.binCode, kind: "select" }, render: (b) => <span className="font-medium text-warmstone-900">{b.binCode}</span> },
    { label: "In the Bin now", align: "right", nowrap: true, filter: { value: (b) => b.kg, kind: "number" }, render: (b) => kg(b.kg) },
  ];
  const issueCols: Column<IssueBalanceView>[] = [
    { label: "Date", nowrap: true, filter: { value: (i) => i.date, kind: "date" }, render: (i) => formatDate(i.date) || "-" },
    ...whereCol<IssueBalanceView>(),
    { label: "BTM", nowrap: true, filter: { value: (i) => i.btmNo, kind: "select" }, render: (i) => i.btmNo ?? "-" },
    {
      label: "Production run", nowrap: true, filter: { value: (i) => i.runCode, kind: "select" },
      render: (i) => (i.runCode ? <Link to={`/production/runs/${encodeURIComponent(i.runCode)}`} className="font-medium text-brand-700 hover:text-brand-800">{i.runCode}</Link> : "-"),
    },
    { label: "From Bin", nowrap: true, filter: { value: (i) => i.binCode, kind: "select" }, render: (i) => i.binCode },
    { label: "Issued", align: "right", nowrap: true, filter: { value: (i) => i.issuedKg, kind: "number" }, render: (i) => kg(i.issuedKg) },
    { label: "Closing balance after it", align: "right", nowrap: true, filter: { value: (i) => i.balanceAfterKg, kind: "number" }, render: (i) => <b>{kg(i.balanceAfterKg)}</b> },
  ];

  const waitingCols: Column<WaitingLot>[] = [
    ...whereCol<WaitingLot>(),
    { label: "Lot", nowrap: true, filter: { value: (w) => w.lotNo, kind: "select" }, render: (w) => <span className="font-medium text-warmstone-900">{w.lotNo}</span> },
    { label: "Bags", align: "right", nowrap: true, filter: { value: (w) => w.bags, kind: "number" }, render: (w) => <span className="tabular-nums">{w.bags}</span> },
    { label: "Waiting", align: "right", nowrap: true, filter: { value: (w) => w.kg, kind: "number" }, render: (w) => kg(w.kg) },
  ];
  const sendCols: Column<TruckSendBalanceView>[] = [
    { label: "Date", nowrap: true, filter: { value: (t) => t.date, kind: "date" }, render: (t) => formatDate(t.date) || "-" },
    ...whereCol<TruckSendBalanceView>(),
    {
      // The truck and where it went under its BKT, so the balance column stays on screen beside the weighing difference.
      label: "BKT", nowrap: true, filter: { value: (t) => t.transferId, kind: "select" },
      render: (t) => (
        <div>
          <Link to={`/${slugOf(t.warehouse)}/transfers/${encodeURIComponent(t.transferId)}`} className="font-medium text-brand-700 hover:text-brand-800">{t.transferId}</Link>
          <div className="text-[12px] text-warmstone-500">{[t.truckNo, t.toWarehouse && `to ${t.toWarehouse}`].filter(Boolean).join(" · ") || "-"}</div>
        </div>
      ),
    },
    {
      label: "Loaded", nowrap: true, filter: { value: (t) => t.loaded.join(", ") },
      render: (t) => (t.loaded.length ? t.loaded.map((l) => <div key={l}>{l}</div>) : "-"),
    },
    { label: "Bags", align: "right", nowrap: true, filter: { value: (t) => t.bags, kind: "number" }, render: (t) => <span className="tabular-nums">{t.bags ?? "-"}</span> },
    { label: "Sent", align: "right", nowrap: true, filter: { value: (t) => t.sentKg, kind: "number" }, render: (t) => kg(t.sentKg) },
    ...(truckDifferences ? [{
      label: "Weighing difference", align: "right" as const, nowrap: true, filter: { value: (t: TruckSendBalanceView) => t.differenceKg, kind: "number" as const },
      render: (t: TruckSendBalanceView) => (t.differenceKg === 0 ? "-" : <span className={`tabular-nums ${t.differenceKg < 0 ? "text-danger-700" : ""}`}>{formatKgDiff(t.differenceKg)}</span>),
    }] : []),
    { label: "Closing balance after it", align: "right", nowrap: true, filter: { value: (t) => t.balanceAfterKg, kind: "number" }, render: (t) => <b>{kg(t.balanceAfterKg)}</b> },
  ];
  const differenceCols: Column<LotDifference>[] = [
    { label: "Date", nowrap: true, filter: { value: (d) => d.date, kind: "date" }, render: (d) => formatDate(d.date) || "-" },
    ...whereCol<LotDifference>(),
    { label: "Lot", nowrap: true, filter: { value: (d) => d.lotNo, kind: "select" }, render: (d) => <span className="font-medium text-warmstone-900">{d.lotNo}</span> },
    { label: "Weighed as one lot", align: "right", nowrap: true, render: (d) => kg(d.weighedKg) },
    { label: "Sent on trucks", align: "right", nowrap: true, render: (d) => kg(d.onTrucksKg) },
    { label: "Put back in Bins", align: "right", nowrap: true, render: (d) => kg(d.putBackKg) },
    {
      label: "Difference", align: "right", nowrap: true, filter: { value: (d) => d.differenceKg, kind: "number" },
      render: (d) => <b className={`tabular-nums ${d.differenceKg < 0 ? "text-danger-700" : ""}`}>{formatKgDiff(d.differenceKg)}</b>,
    },
    {
      label: "Last bags left", nowrap: true,
      render: (d) => (d.transferId
        ? <span>on <Link to={`/${slugOf(d.warehouse)}/transfers/${encodeURIComponent(d.transferId)}`} className="font-medium text-brand-700 hover:text-brand-800">{d.transferId}</Link></span>
        : "put back in a Bin"),
    },
  ];

  return (
    <div className="bg-white border border-warmstone-200 rounded-2xl p-5 shadow-xs space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-chart-primary">inventory</span>
            <h3 className="text-[17px] font-bold text-warmstone-900">RCN closing stock</h3>
          </div>
          <p className="text-[13px] text-warmstone-500 leading-relaxed max-w-2xl">
            {unit
              ? "What is in the warehouse now, Bin by Bin and in lots waiting for a truck, and the stock left after each truck sent to the factory. RCN leaves the warehouse the day its BKT is dispatched."
              : all
                ? "What is in the warehouses now, and the stock left after each truck sent to the factory and each load issued to production. RCN leaves a Unit warehouse the day its BKT is dispatched, and a Bin the day its BTM is issued."
                : "What is in the warehouse now, Bin by Bin, and the stock left after each load issued to production. A load leaves its Bin the day its BTM is issued."}
          </p>
        </div>
        <SiteSwitcher value={slug} onChange={(s) => s && setSlug(s)} />
      </div>

      {loaded.error && <p role="alert" className="text-[13px] text-danger-700">{loaded.error}</p>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiTile label="Closing stock now" value={stock ? formatKg(stock.totalKg) : "…"} tone={stock && stock.totalKg < 0 ? "gap" : "default"} />
        {unit ? (
          <KpiTile label="Waiting for a truck" value={stock ? formatKg(waitingKg) : "…"} />
        ) : (
          <KpiTile label="Bins holding RCN" value={stock ? stock.bins.filter((b) => b.kg > 0).length : "…"} />
        )}
        {showsSends && !all && <KpiTile label={dated ? "Trucks sent in these dates" : "Trucks sent to the factory"} value={stock ? sends.length : "…"} />}
        {showsSends && <KpiTile label={dated ? "Sent in these dates" : "Sent to the factory"} value={stock ? formatKg(sentInRange) : "…"} />}
        {showsIssues && !all && <KpiTile label={dated ? "Loads issued in these dates" : "Loads issued"} value={stock ? issues.length : "…"} />}
        {showsIssues && <KpiTile label={dated ? "Issued in these dates" : "Issued to production"} value={stock ? formatKg(issuedInRange) : "…"} />}
      </div>

      <section className="space-y-2">
        <h4 className="text-[13px] font-bold text-warmstone-900">Stock in each Bin</h4>
        <DataTable
          columns={binCols} rows={stock?.bins ?? []} keyFn={(b) => `${b.warehouse}:${b.binCode}`}
          rowHref={(b) => `/${slugOf(b.warehouse)}/warehouse-activities/${encodeURIComponent(b.binCode)}`}
          emptyTitle={loaded.loading ? "Loading…" : "No RCN in any Bin"} pageSize={10}
        />
      </section>

      {(unit || (stock?.waiting.length ?? 0) > 0) && (
        <section className="space-y-2">
          <h4 className="text-[13px] font-bold text-warmstone-900">Weighed into lots, waiting for a truck</h4>
          <DataTable
            columns={waitingCols} rows={stock?.waiting ?? []} keyFn={(w) => `${w.warehouse}:${w.lotId}`}
            emptyTitle={loaded.loading ? "Loading…" : "No lot waiting for a truck"}
            emptyHint={loaded.loading ? undefined : "A lot weighed out of its Bins shows here until its BKT is dispatched."}
            pageSize={10}
          />
        </section>
      )}

      {showsSends && (
        <section className="space-y-2">
          <h4 className="text-[13px] font-bold text-warmstone-900">Closing balance after each truck to the factory</h4>
          <DataTable
            columns={sendCols} rows={sends} keyFn={(t) => `${t.warehouse}:${t.transferId}`}
            emptyTitle={loaded.loading ? "Loading…" : "No truck sent to the factory yet"}
            emptyHint={loaded.loading ? undefined : "A BKT shows here once it is dispatched."}
            pageSize={10}
          />
        </section>
      )}

      {differences.length > 0 && (
        <section className="space-y-2">
          <h4 className="text-[13px] font-bold text-warmstone-900">Weighing differences</h4>
          <p className="text-[12px] text-warmstone-500 leading-relaxed max-w-3xl">
            A lot is weighed once as a whole, and each part again when it goes on a truck or back in a Bin. When all its bags have
            gone and the parts don't add up to the whole, the difference comes off the closing stock that day. It is a difference
            between the scales, not RCN sent to the factory: it shows on the truck's line as its own column, never in Sent.
          </p>
          <DataTable columns={differenceCols} rows={differences} keyFn={(d) => `${d.warehouse}:${d.lotId}`} pageSize={10} />
        </section>
      )}

      {showsIssues && (
        <section className="space-y-2">
          <h4 className="text-[13px] font-bold text-warmstone-900">Closing balance after each transfer to production</h4>
          <DataTable
            columns={issueCols} rows={issues} keyFn={(i) => i.loadId}
            emptyTitle={loaded.loading ? "Loading…" : "No load issued to production yet"}
            emptyHint={loaded.loading ? undefined : "A load shows here once its BTM is issued from a Bin."}
            pageSize={10}
          />
        </section>
      )}
    </div>
  );
}
