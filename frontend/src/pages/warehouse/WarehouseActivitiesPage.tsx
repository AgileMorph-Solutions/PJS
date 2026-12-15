import { useState } from "react";
import { PageHeader } from "../../components/ui/PageHeader";
import { DataTable, type Column } from "../../components/ui/DataTable";
import { FilterBar } from "../../components/ui/FilterBar";
import { useTableSearch } from "../../components/ui/useTableSearch";
import { SiteSwitcher } from "../../components/SiteSwitcher";
import { Pill } from "../../components/ui/Pill";
import { useTracking } from "../../state/TrackingContext";
import { useSite, useSites, useSwitchSite } from "../../state/SiteContext";
import { useSiteBins } from "../../state/useBins";
import { useLoaded } from "../../state/useLoaded";
import { api } from "../../repository/api";
import type { SiteBinSummary } from "../../repository/api";
import { siteTypeOf } from "@anagroci/contract/domain/siteType";

/**
 * Warehouse activities — the warehouse's Bins. Once reception has put RCN in a Bin the Lots in it can't be told apart (Sameer,
 * 18 Nov 2026: "once the bin is created, lot is gone"), so what happens inside the warehouse is the Bin's: sun drying, the labour
 * activities (re-bagging, destacking, triage, moves), and the last step — a transfer to the Central warehouse from a Unit one,
 * production at a Central one. Every Bin of the warehouse is listed, empty ones too; opening one goes to its page.
 */
/** A Bin, and in All warehouses the warehouse whose list it came from. */
type SiteBin = SiteBinSummary & { site?: string; siteSlug?: string };

export function WarehouseActivitiesPage() {
  const site = useSite();
  const switchSite = useSwitchSite();
  const { masters } = useTracking();
  // This warehouse's own Bins, or — to find and fix them — the Bins of the master with no warehouse (23 Nov 2026).
  const [unassigned, setUnassigned] = useState(false);
  const sites = useSites();
  // All warehouses (14 Dec 2026): Bins are read one warehouse at a time, so each one's are read and listed together, each
  // saying its warehouse. The master's Bins with no warehouse are the same list whichever warehouse asks.
  const one = useSiteBins(site.all ? sites[0]?.warehouseName : site.warehouseName, !site.all || unassigned, unassigned);
  const every = useLoaded<SiteBin>(
    async () => (await Promise.all(sites.map(async (s) => (await api.listBins(s.warehouseName)).map((b) => ({ ...b, site: s.sublabel, siteSlug: s.slug }))))).flat(),
    [sites], { enabled: site.all && !unassigned },
  );
  const allView = site.all && !unassigned;
  const bins: SiteBin[] = allView ? every.rows : one.bins;
  const { loading, error } = allView ? every : one;
  const search = useTableSearch(bins, (b) => [b.binCode, b.store, b.site]);
  const central = siteTypeOf(masters.warehouses, masters.aliases, site.warehouseName) === "CENTRAL";

  const columns: Column<SiteBin>[] = [
    { label: "Bin", nowrap: true, render: (b) => <span className="font-medium text-warmstone-900">{b.binCode}</span> },
    {
      label: "Warehouse",
      // All warehouses: the warehouse whose list it came from, and its old store row when it has another one.
      filter: { value: (b) => (allView ? b.site : b.store) },
      nowrap: true,
      render: (b) => (allView ? [b.site, b.store !== b.site ? b.store : null].filter(Boolean).join(" · ") : b.store ? b.store : <Pill tone="gap" label="No warehouse" />),
    },
    {
      label: "Lots",
      align: "right",
      nowrap: true,
      filter: { value: (b) => b.lotCount, kind: "number" },
      render: (b) => <span className="tabular-nums">{b.lotCount}{b.lotsWithoutKg ? <span className="text-warmstone-500"> ({b.lotsWithoutKg} without kg)</span> : null}</span>,
    },
  ];

  return (
    <div className="space-y-5">
      <PageHeader
        kicker={`${site.label} · ${site.sublabel}`}
        title="Warehouse activities"
        lede={`What happens inside the warehouse is recorded on the Bin: once RCN is in a Bin, its Lots can't be told apart. Open a Bin to record sun drying, re-bagging, destacking, triage or a move, and to ${site.all ? "send it on a transfer (Unit) or to production (Central)" : central ? "send it to production" : "send it on a transfer"}.`}
        actions={<SiteSwitcher value={site.slug} onChange={(s) => s && switchSite(s)} />}
      />
      {error && <p role="alert" className="px-1 text-[13px] text-danger-700">{error}</p>}
      <FilterBar>
        <input placeholder="Search a Bin or warehouse…" value={search.q} onChange={(e) => search.setQ(e.target.value)} className="w-full sm:w-64" />
        <select aria-label="Show" value={unassigned ? "none" : "mine"} onChange={(e) => setUnassigned(e.target.value === "none")} className="w-full sm:w-56">
          <option value="mine">{site.all ? "Every warehouse's Bins" : "This warehouse's Bins"}</option>
          <option value="none">Bins with no warehouse</option>
        </select>
      </FilterBar>
      <DataTable
        columns={columns}
        rows={search.filtered}
        keyFn={(b) => `${b.siteSlug ?? ""}:${b.binCode}`}
        rowHref={(b) => `/${b.siteSlug ?? site.slug}/warehouse-activities/${encodeURIComponent(b.binCode)}`}
        emptyTitle={loading ? "Loading Bins…" : unassigned ? "Every Bin has a warehouse" : "No Bins at this warehouse yet"}
        emptyHint={loading ? undefined : unassigned ? undefined : "Bins are added in Masters › Bins. RCN is in a Bin once reception's GRN is complete."}
      />
    </div>
  );
}
