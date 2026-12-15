import type { ReactNode } from "react";
import { Navigate, matchPath, useLocation } from "react-router-dom";
import { PageHeader } from "./ui/PageHeader";
import { AllWarehousesNote } from "./AllWarehousesNote";
import { siteSlugFor } from "../config/sites";
import { useSite, useSites } from "../state/SiteContext";
import { useDeliveryPlans, useTracking, useTransfers } from "../state/TrackingContext";

/**
 * Wraps a page that works at one warehouse: a record's own page, or one that adds something. In the All warehouses
 * view a record still opens: at its own warehouse, so the All view's lists can link to it as any list does. A page that
 * adds something says it needs a warehouse picked first.
 */
export function OneWarehouseOnly({ children }: { children: ReactNode }) {
  const site = useSite();
  return site.all ? <OpenAtItsWarehouse /> : <>{children}</>;
}

function OpenAtItsWarehouse() {
  const { pathname } = useLocation();
  const m = matchPath("/:site/:section/:id/*", pathname) ?? matchPath("/:site/:section/:id", pathname);
  const section = m?.params.section;
  const id = m?.params.id;
  if (section === "receipts" && (id === "batch" || id === "new")) return <PickOne title="Viewing all warehouses: nothing can be added here" toAdd="add trucks" />;
  if (id && section === "receipts") return <ReceiptAt id={id} />;
  if (id && section === "delivery-plans") return <PlanAt id={id} />;
  if (id && section === "transfers") return <TransferAt id={id} />;
  if (id && section === "warehouse-activities") return <BinAt code={id} />;
  return <PickOne />;
}

/** The same URL with `/all` swapped for the warehouse's own segment; the record's page takes it from there. */
function AtWarehouse({ warehouse, loading = false }: { warehouse: string | null | undefined; loading?: boolean }) {
  const { pathname, search } = useLocation();
  const sites = useSites();
  const { masters } = useTracking();
  if (warehouse) {
    const rest = pathname.split("/").slice(2).join("/");
    return <Navigate to={`/${siteSlugFor(sites, masters, warehouse)}/${rest}${search}`} replace />;
  }
  if (loading) return <p className="text-[13px] text-warmstone-500">Opening…</p>;
  return <PickOne title="This record wasn't found at any warehouse" toAdd="look for it" />;
}

function ReceiptAt({ id }: { id: string }) {
  const { receipts } = useTracking();
  return <AtWarehouse warehouse={receipts.find((r) => r.id === id)?.warehouse} />;
}

function PlanAt({ id }: { id: string }) {
  const { plans, loading } = useDeliveryPlans();
  return <AtWarehouse warehouse={plans.find((p) => p.id === id)?.destinationWarehouse} loading={loading} />;
}

/** A BKT opens at the warehouse that sent it: its page there has both halves. */
function TransferAt({ id }: { id: string }) {
  const { transfers, loading } = useTransfers();
  return <AtWarehouse warehouse={transfers.find((t) => t.id === id)?.fromWarehouse} loading={loading} />;
}

function BinAt({ code }: { code: string }) {
  const { masters } = useTracking();
  return <AtWarehouse warehouse={masters.binInfo?.find((b) => b.code === code)?.store} />;
}

function PickOne({ title = "This page works one warehouse at a time", toAdd = "use it" }: { title?: string; toAdd?: string }) {
  return (
    <>
      <PageHeader kicker="All warehouses" title="Pick a warehouse" />
      <AllWarehousesNote title={title} toAdd={toAdd} />
    </>
  );
}
