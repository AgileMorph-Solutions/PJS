import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { ClosingBin, IssueBalanceView } from "@anagroci/contract/domain/rcnClosingStock";
import { formatDate } from "@anagroci/contract/domain/dateFormat";
import { api } from "../../repository/api";
import { useLoaded } from "../../state/useLoaded";
import { useActiveSite, useSites } from "../../state/SiteContext";
import { useTracking } from "../../state/TrackingContext";
import { ALL_SITES, siteSlugFor } from "../../config/sites";
import { SiteSwitcher } from "../SiteSwitcher";
import { KpiTile } from "../ui/KpiTile";
import { DataTable, type Column } from "../ui/DataTable";
import { formatKg } from "../production/batchUi";
import type { DateRange } from "./DateRangeFilter";

/**
 * The closing balance of RCN (client, 14 Dec 2026: "Presently Dashboard serving the purpose of all types of Inward but not
 * the Closing Stock Status"): what a warehouse holds now, Bin by Bin, and the stock left after every load issued to
 * production — a load leaves its Bin the day its BTM is issued. Worked out by the server (contract rcnClosingStock), never
 * typed. The Dashboard's date range narrows the issues listed, never the balances: each is the stock at that moment.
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

  return (
    <div className="bg-white border border-warmstone-200 rounded-2xl p-5 shadow-xs space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-chart-primary">inventory</span>
            <h3 className="text-[17px] font-bold text-warmstone-900">RCN closing stock</h3>
          </div>
          <p className="text-[13px] text-warmstone-500 leading-relaxed max-w-2xl">
            What is in the warehouse now, Bin by Bin, and the stock left after each load issued to production. A load leaves its Bin the day its BTM is issued.
          </p>
        </div>
        <SiteSwitcher value={slug} onChange={(s) => s && setSlug(s)} />
      </div>

      {loaded.error && <p role="alert" className="text-[13px] text-danger-700">{loaded.error}</p>}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiTile label="Closing stock now" value={stock ? formatKg(stock.totalKg) : "…"} tone={stock && stock.totalKg < 0 ? "gap" : "default"} />
        <KpiTile label="Bins holding RCN" value={stock ? stock.bins.filter((b) => b.kg > 0).length : "…"} />
        <KpiTile label={range.from || range.to ? "Loads issued in these dates" : "Loads issued"} value={stock ? issues.length : "…"} />
        <KpiTile label={range.from || range.to ? "Issued in these dates" : "Issued to production"} value={stock ? formatKg(issuedInRange) : "…"} />
      </div>

      <section className="space-y-2">
        <h4 className="text-[13px] font-bold text-warmstone-900">Stock in each Bin</h4>
        <DataTable
          columns={binCols} rows={stock?.bins ?? []} keyFn={(b) => `${b.warehouse}:${b.binCode}`}
          rowHref={(b) => `/${slugOf(b.warehouse)}/warehouse-activities/${encodeURIComponent(b.binCode)}`}
          emptyTitle={loaded.loading ? "Loading…" : "No RCN in any Bin"} pageSize={10}
        />
      </section>

      <section className="space-y-2">
        <h4 className="text-[13px] font-bold text-warmstone-900">Closing balance after each transfer to production</h4>
        <DataTable
          columns={issueCols} rows={issues} keyFn={(i) => i.loadId}
          emptyTitle={loaded.loading ? "Loading…" : "No load issued to production yet"}
          emptyHint={loaded.loading ? undefined : "A load shows here once its BTM is issued from a Bin."}
          pageSize={10}
        />
      </section>
    </div>
  );
}
