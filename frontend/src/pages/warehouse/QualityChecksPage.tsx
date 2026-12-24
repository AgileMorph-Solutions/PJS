import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  APPROVER_LABEL, QUALITY_SECTIONS, type QualityCheckItem, type QualityCheckLink, type QualityChecksView, type QualitySection,
} from "@anagroci/contract/domain/qualityChecks";
import { formatDate, formatDateTime } from "@anagroci/contract/domain/dateFormat";
import { PageHeader } from "../../components/ui/PageHeader";
import { EmptyState } from "../../components/ui/EmptyState";
import { IconButton } from "../../components/ui/IconButton";
import { Pill } from "../../components/ui/Pill";
import { Button, buttonClass } from "../../components/ui/Button";
import { QualitySectionTag } from "../../components/quality/QualitySectionTag";
import { QualityCheckForm } from "../../components/quality/QualityCheckForm";
import { MoistureCheckForm } from "../../components/production/MoistureCheckForm";
import { useLoaded } from "../../state/useLoaded";
import { useSite, useSites } from "../../state/SiteContext";
import { useTracking } from "../../state/TrackingContext";
import { siteSlugFor, type SiteConfig } from "../../config/sites";
import { AllWarehousesNote } from "../../components/AllWarehousesNote";
import { api } from "../../repository/api";
import { useMe } from "../../state/AuthContext";
import { useLiveVersion } from "../../state/LiveUpdates";
import { QUALITY_CHECK_TAKERS, canOpenProductionPages, canRunProduction, seesOnlyQualityChecks } from "@anagroci/contract/data/roles";
import { TruckQualityForm } from "../../components/quality/TruckQualityForm";
import { ProductionCheckForm } from "../../components/quality/ProductionCheckForm";

const STATE_PILL = {
  to_do: { tone: "decision", label: "To do" },
  waiting_approval: { tone: "system", label: "Waiting for approval" },
  rejected: { tone: "gap", label: "Rejected" },
  cancelled: { tone: "system", label: "Cancelled" },
} as const;

/** All warehouses (14 Dec 2026): the list is worked out per warehouse, so each one's is read and put together. */
async function allSitesChecks(sites: SiteConfig[]): Promise<QualityChecksView> {
  const views = await Promise.all(sites.map((s) => api.qualityChecks(s.warehouseName)));
  const sections = new Set(views.flatMap((v) => v.sections));
  return {
    warehouse: "", siteType: null,
    sections: (Object.keys(QUALITY_SECTIONS) as QualitySection[]).filter((s) => sections.has(s)),
    items: views.flatMap((v) => v.items),
  };
}

const GROUPS: { state: QualityCheckItem["state"]; title: string; empty: string }[] = [
  { state: "rejected", title: "Rejected", empty: "" },
  { state: "cancelled", title: "Cancelled by the Warehouse Incharge", empty: "" },
  { state: "to_do", title: "To do", empty: "Nothing to check right now." },
  { state: "waiting_approval", title: "Waiting for approval", empty: "Nothing waiting for approval." },
];

/**
 * The QFS Officer's quality checks (26 Nov 2026, user): every check at their warehouse in one list, each named by the section it
 * comes from (Reception, Unloading, Drying, Transfer lot, Triage, Production…) and the record it is about, with what is still
 * to be measured. A check of a truck or a production run opens on that page; a drying or transfer lot check is filled
 * here and sent for the Warehouse Incharge's approval. The list is read off the records (services/qualityChecks.ts), never kept.
 *
 * It reads itself again on every live update (state/LiveUpdates.tsx): a drying form the Incharge opens shows here at once,
 * and goes away when they close it (27 Nov 2026, user).
 *
 * 14 Dec 2026, user: the QFS Officer works on this page only. Every check's form opens here, the truck's and production's
 * included, with what it is about; they get no link to a truck or a run. The list is kept between visits (useLoaded's
 * cacheKey) so coming back shows it at once, and a check sent moves to "Waiting for approval" before the list is read again.
 */
export function QualityChecksPage() {
  const site = useSite();
  const me = useMe();
  const [saved, setSaved] = useState(0);
  const live = useLiveVersion();
  const sites = useSites();
  const { masters } = useTracking();
  const loaded = useLoaded(
    async () => [site.all ? await allSitesChecks(sites) : await api.qualityChecks(site.warehouseName)],
    [site.all, site.warehouseName, sites], { reloadOn: `${saved}:${live}`, cacheKey: `quality-checks:${me.id}:${site.slug}` },
  );
  /** Where a check's record opens: this warehouse, or in All warehouses the check's own. */
  const slugOf = (item: QualityCheckItem) => (site.all ? siteSlugFor(sites, masters, item.warehouse) : site.slug);
  const view = loaded.rows[0];
  const [section, setSection] = useState<QualitySection | "all">("all");
  const [open, setOpen] = useState<string | null>(null);
  // The QFS Officer (and Admin) take the checks here; the Warehouse Incharge reads the list and approves in Approvals.
  const role = me.role;
  // Checks this person just sent: shown as waiting for approval at once, until the list read again says so itself.
  const [sentNow, setSentNow] = useState<Set<string>>(new Set());
  // A list read after the send says where each check stands (the send is saved before it is read): from then on it is followed.
  useEffect(() => setSentNow(new Set()), [view]);
  // All warehouses is for reading (14 Dec 2026): a check is filled in, or approved, at its own warehouse.
  const mayTake = QUALITY_CHECK_TAKERS.includes(role);
  const canTake = mayTake && !site.all;
  const canApprove = (role === "warehouse_incharge" || role === "admin") && !site.all;

  const items = (view?.items ?? []).map((i) => (sentNow.has(i.key) && i.state !== "waiting_approval" ? { ...i, state: "waiting_approval" as const, missing: [] } : i));
  // The check being filled in went away under the person (the Incharge closed the drying form that asked): say so
  // rather than closing the form without a word.
  const [gone, setGone] = useState<string | null>(null);
  useEffect(() => {
    if (!open || !view || sentNow.has(open)) return;
    const still = view.items.find((i) => i.key === open);
    if (still && (still.state === "to_do" || (still.state === "rejected" && still.link.kind === "load"))) return;
    setGone(still?.state === "waiting_approval" ? "That check was sent already, and is waiting for approval."
      : open.startsWith("request-") ? "The Warehouse Incharge cancelled that drying form, so the check is no longer needed."
      : open.startsWith("load-") ? "The Warehouse Incharge took back that request, so the check is no longer needed."
      : open.startsWith("transfer_lot-") ? "The Warehouse Incharge took that lot back from the QFS team, or recorded its quality, so the check is no longer needed."
      : "That check isn't needed any more: the Warehouse Incharge has entered it.");
    setOpen(null);
  }, [view, open]);
  const shown = section === "all" ? items : items.filter((i) => i.section === section);
  const count = (s: QualitySection | "all") => (s === "all" ? items : items.filter((i) => i.section === s)).filter((i) => i.state !== "waiting_approval").length;

  return (
    <div className="space-y-6">
      <PageHeader
        kicker={`Quality · ${site.sublabel}`}
        title="Quality checks"
        lede={canTake
          ? "Every quality check at this warehouse, by the section it comes from. Each one you send waits for approval before it counts."
          : role === "branch_manager"
            ? "Every quality check at this warehouse, by the section it comes from: what the QFS Officer still has to measure, and what is waiting for approval."
            : "Every quality check at this warehouse, by the section it comes from: what the QFS Officer still has to measure, and what is waiting for your approval."}
      />

      {site.all && mayTake && <AllWarehousesNote toAdd="fill in or approve a check" />}

      {gone && (
        <div role="status" className="flex items-start gap-3 rounded-xl border border-warmstone-200 bg-warmstone-100 px-3 py-2">
          <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-warmstone-500">info</span>
          <span className="flex-1 text-[13px] text-warmstone-800">{gone}</span>
          <IconButton icon="close" label="Dismiss" onClick={() => setGone(null)} />
        </div>
      )}
      {loaded.error && <p role="alert" className="text-[13px] text-danger-700 bg-danger-100 rounded-lg px-3 py-2">{loaded.error}</p>}

      {view && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filter by section">
          {(["all", ...view.sections] as const).map((s) => (
            <button
              key={s} type="button" onClick={() => setSection(s)} aria-pressed={section === s}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border text-[12px] font-semibold transition-colors ${
                section === s ? "bg-brand-700 border-brand-700 text-white" : "bg-white border-warmstone-200 text-warmstone-700 hover:bg-warmstone-50"
              }`}
            >
              {s !== "all" && <span aria-hidden="true" className="material-symbols-outlined text-[16px]">{QUALITY_SECTIONS[s].icon}</span>}
              {s === "all" ? "All sections" : QUALITY_SECTIONS[s].label}
              <span className="tabular-nums">{count(s)}</span>
            </button>
          ))}
        </div>
      )}

      {loaded.loading && !view && <p className="text-[13px] text-warmstone-500">Loading…</p>}

      {view && GROUPS.map((g) => {
        const rows = shown.filter((i) => i.state === g.state);
        if ((g.state === "rejected" || g.state === "cancelled") && rows.length === 0) return null;
        return (
          <section key={g.state} className="space-y-3">
            <h2 className="text-[11px] font-bold uppercase tracking-wider text-warmstone-500 px-1">{g.title} · {rows.length}</h2>
            {rows.length === 0 && <EmptyState title={g.empty} />}
            {rows.map((item) => (
              <CheckRow
                key={item.key} item={item} siteSlug={slugOf(item)} showWarehouse={site.all} canTake={canTake} canApprove={canApprove}
                linksOut={!seesOnlyQualityChecks(role)}
                open={open === item.key} onOpen={() => setOpen(open === item.key ? null : item.key)}
                onSent={() => { setSentNow((s) => new Set(s).add(item.key)); setOpen(null); setGone(null); setSaved((n) => n + 1); }}
                onSaved={() => setSaved((n) => n + 1)}
              />
            ))}
          </section>
        );
      })}
    </div>
  );
}

/**
 * The page to open for a check, and what its button says. A check filled in here (drying, transfer lot) opens, for the
 * Warehouse Incharge or an Admin, the page its record lives on, where they can also enter it directly: those pages are
 * theirs, so the QFS Officer, who fills it in here, gets no link to them.
 */
function openOf(link: QualityCheckLink, siteSlug: string, editsDirectly: boolean, opensProduction: boolean): { href: string; label: string } | null {
  if (link.kind === "receipt") return { href: `/${siteSlug}/receipts/${encodeURIComponent(link.receiptId)}`, label: "Open the truck" };
  if (!opensProduction && (link.kind === "load" || link.kind === "run")) return null;
  if (link.kind === "load") return { href: `/production/runs/${encodeURIComponent(link.runCode)}/loads/${encodeURIComponent(link.loadId)}?step=${link.point === "issue" ? "issue" : "moisture"}`, label: "Open the load" };
  if (link.kind === "run") return link.loadId
    ? { href: `/production/runs/${encodeURIComponent(link.runCode)}/loads/${encodeURIComponent(link.loadId)}`, label: "Open the load" }
    : { href: `/production/runs/${encodeURIComponent(link.runCode)}?stage=${encodeURIComponent(link.stage)}`, label: "Open the run" };
  if (!editsDirectly || !link.place) return null;
  const place = link.place;
  if (place.kind === "receipt") return { href: `/${siteSlug}/receipts/${encodeURIComponent(place.receiptId)}`, label: "Open the truck" };
  if (place.kind === "bin") return { href: `/${siteSlug}/warehouse-activities/${encodeURIComponent(place.binCode)}/activities`, label: `Open Bin ${place.binCode}` };
  return { href: `/${siteSlug}/transfers`, label: "Open Transfers" };
}

function CheckRow({ item, siteSlug, showWarehouse = false, canTake, canApprove, linksOut, open, onOpen, onSent, onSaved }: {
  item: QualityCheckItem; siteSlug: string; showWarehouse?: boolean; canTake: boolean; canApprove: boolean;
  /** Offer the page the record lives on: not to a quality-only role, whose forms all open here (14 Dec 2026). */
  linksOut: boolean;
  open: boolean; onOpen: () => void; onSent: () => void;
  /** A sample saved with "Save and add another": the list reads itself again, the form stays open for the next one. */
  onSaved: () => void;
}) {
  // An Admin's (or the Production Incharge's) own production check counts as saved; a QFS Officer's waits for approval.
  const me = useMe();
  const canApproveProduction = canRunProduction(me.role);
  const target = linksOut ? openOf(item.link, siteSlug, canApprove, canOpenProductionPages(me.role, me.warehouseType)) : null;
  const info = QUALITY_SECTIONS[item.section];
  // Every check still to take opens its form here: a truck's readings, a drying round, a transfer lot, a production load (again
  // after a rejection), and production's silo and QC-4 to QC-8 checks.
  const link = item.link;
  const formHere = canTake && (
    (item.state === "to_do" && (link.kind === "form" || (link.kind === "receipt" && Boolean(link.check)) || (link.kind === "run" && Boolean(link.check))))
    || (link.kind === "load" && (item.state === "to_do" || item.state === "rejected")));
  // Waiting for this person's decision: the Warehouse Incharge decides the warehouse's checks (production's are the
  // Production Incharge's), in Approvals.
  const approveHere = canApprove && item.state === "waiting_approval" && info.approver === "warehouse_incharge";
  return (
    <div className="bg-white border border-warmstone-200 rounded-2xl shadow-xs p-5 space-y-3">
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex-1 min-w-[16rem] space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <QualitySectionTag section={item.section} />
            {/* "To do" is the QFS Officer's: to anyone else it says whose it is. */}
            <Pill tone={STATE_PILL[item.state].tone} label={item.state === "to_do" && !canTake ? "Waiting for QFS" : STATE_PILL[item.state].label} />
            {item.live && <Pill tone="term" label={item.link.kind === "load" ? "Asked by the Warehouse Incharge" : "Drying form open now"} />}
          </div>
          <h3 className="text-[13px] font-bold text-warmstone-900">{item.title}</h3>
          <p className="text-[13px] text-warmstone-800">{item.reference}</p>
          {item.context && <p className="text-[12px] text-warmstone-500 tabular-nums">{item.context}</p>}
          {item.missing.length > 0 && <p className="text-[12px] text-warmstone-700">Still to measure: <span className="font-semibold">{item.missing.join(", ")}</span></p>}
          {item.note && <p className={`text-[12px] ${item.state === "cancelled" ? "text-warmstone-700" : "text-danger-700"}`}>{item.state === "cancelled" ? item.note : `Reason: ${item.note}`}</p>}
          {item.live && item.state === "to_do" && (
            <p className="text-[12px] text-warmstone-700">
              {item.live.by ?? "The Warehouse Incharge"} {item.link.kind === "load" ? "asked for this check" : "opened the drying form"} at {formatDateTime(item.live.since)} and is waiting for it.
            </p>
          )}
          <p className="text-[11px] text-warmstone-500">
            {showWarehouse ? `${item.warehouse} · ` : ""}From {info.where} · approved by the {APPROVER_LABEL[info.approver]}{item.since ? ` · ${item.state === "to_do" ? "due since" : "sent"} ${formatDate(item.since)}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {formHere && <Button variant={open ? "secondary" : "primary"} icon="science" onClick={onOpen}>{open ? "Close" : "Fill in the check"}</Button>}
          {approveHere && (
            <Link to="/approvals" className={buttonClass("primary")}>
              <span aria-hidden="true" className="material-symbols-outlined text-[18px]">approval</span>
              Approve in Approvals
            </Link>
          )}
          {target && (
            <Link to={target.href} className={buttonClass(item.state === "to_do" && canTake ? "primary" : "secondary")}>
              {target.label}
              <span aria-hidden="true" className="material-symbols-outlined text-[18px]">arrow_forward</span>
            </Link>
          )}
        </div>
      </div>
      {open && item.link.kind === "form" && (
        <QualityCheckForm kind={item.link.submissionKind} targetId={item.link.targetId} requestId={item.link.requestId} facts={item.facts} onSent={onSent} onCancel={onOpen} />
      )}
      {open && item.link.kind === "load" && (
        <div className="rounded-xl border border-brand-200 bg-brand-50/40 p-4">
          <MoistureCheckForm receiptId={item.link.loadId} point={item.link.point} direct={canTake && canApprove} onSaved={onSent} onCancel={onOpen} />
        </div>
      )}
      {open && link.kind === "receipt" && link.check && <TruckQualityForm receiptId={link.receiptId} onSent={onSent} onCancel={onOpen} />}
      {open && link.kind === "run" && link.check && <ProductionCheckForm runCode={link.runCode} check={link.check} direct={canApproveProduction} onSent={onSent} onSaved={onSaved} onCancel={onOpen} />}
    </div>
  );
}
