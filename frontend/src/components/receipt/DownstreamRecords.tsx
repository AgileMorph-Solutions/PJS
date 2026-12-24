import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Pill } from "../ui/Pill";
import { useCanAccessProduction } from "../../state/AuthContext";
import type { ReceiptLinks } from "../../repository/api";
import { formatDate } from "@anagroci/contract/domain/dateFormat";

const n = (x: number | null | undefined, unit = "") => (x === null || x === undefined ? "-" : `${x.toLocaleString()}${unit}`);
const t = (x: string | null | undefined) => (x && String(x).trim() ? x : "-");

function Section({
  icon,
  title,
  source,
  count,
  children,
}: {
  icon: string;
  title: string;
  /** Which workbook these rows come from — so nobody wonders where a number was found. */
  source: string;
  count: number;
  children: ReactNode;
}) {
  // Empty ones are named together at the end instead (NotYet).
  if (!count) return null;
  return (
    <section className="bg-white border border-warmstone-200 rounded-2xl shadow-xs overflow-hidden">
      <header className="flex items-center gap-2.5 px-5 py-3.5 border-b border-warmstone-100">
        <span className="material-symbols-outlined text-[20px] text-brand-700">{icon}</span>
        <h3 className="text-[15px] font-bold text-warmstone-900">{title}</h3>
        <span className="text-[12px] text-warmstone-500">from {source}</span>
        <span className="ml-auto px-2 py-0.5 rounded-full text-[11px] font-bold bg-brand-50 text-brand-800 border border-brand-200">
          {count}
        </span>
      </header>
      <div className="divide-y divide-warmstone-100">{children}</div>
    </section>
  );
}

function Fact({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] uppercase tracking-wide font-semibold text-warmstone-400">{label}</dt>
      <dd className="text-[13px] font-medium text-warmstone-800 tabular-nums truncate">{value}</dd>
    </div>
  );
}

function Row({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children: ReactNode }) {
  return (
    <div className="px-5 py-3.5">
      <div className="flex items-baseline justify-between gap-3 mb-2">
        <span className="text-[13px] font-bold text-warmstone-900">{title}</span>
        {sub && <span className="text-[12px] text-warmstone-500">{sub}</span>}
      </div>
      <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-5 gap-y-2.5">{children}</dl>
    </div>
  );
}

/** Every row from the other workbooks that carries this Lot (or this receipt's Fiche), shown in full
 * — the point of the page is that none of it needs a visit to another sidebar entry. What this
 * Lot has not reached yet is named in one line under them, so that stays plain without a card for each. */
export function DownstreamRecords({ links, loading }: { links: ReceiptLinks | null; loading: boolean }) {
  // A Unit warehouse user still sees where their Lot went, but not a link into Production's pages, which aren't theirs.
  const canSeeProduction = useCanAccessProduction();
  if (loading) return <p className="text-[13px] text-warmstone-400 animate-pulse px-1">Gathering this Lot's records…</p>;
  if (!links) return <p className="text-[13px] text-warmstone-500 px-1">Linked records couldn't be loaded.</p>;

  const notYet = [
    !(links.dryingBatches.length + links.dryingJobs.length) && "Drying",
    !links.dispatches.length && "Dispatch to the factory",
    !links.warehouseReceiving.length && "Received at the factory",
    !links.transfers.length && "Transfer receipts",
    !(links.btmIntakes.length + links.issuedToProduction.length) && "Production",
  ].filter((x): x is string => Boolean(x));

  return (
    <div className="space-y-4">
      <Section icon="light_mode" title="Drying" source="Drying Batch sheet" count={links.dryingBatches.length + links.dryingJobs.length}>
        {links.dryingBatches.map((b) => (
          <Row key={b.id} title={`Batch ${b.sn} · ${b.status ?? "-"}`} sub={formatDate(b.dryingDate)}>
            <Fact label="Method" value={t(b.dryType)} />
            <Fact label="Bin in → out" value={`${t(b.sourceBinNo)} → ${t(b.destinationBinNo)}`} />
            <Fact label="Bags in → out" value={`${n(b.inputBags)} → ${n(b.outputBags)}`} />
            <Fact label="Net in → out" value={`${n(b.issuedNetWeightKg)} → ${n(b.receivedNetWeightKg)}`} />
            <Fact label="Moisture" value={`${n(b.inputMoisturePct, "%")} → ${n(b.outputMoisturePct, "%")}`} />
            <Fact label="KOR" value={`${n(b.inputKor)} → ${n(b.outputKor)}`} />
            <Fact label="Weight loss" value={n(b.dryingLossKg, " kg")} />
            <Fact label="Site" value={t(b.warehouseSite)} />
          </Row>
        ))}
        {links.dryingJobs.map((d) => (
          <Row key={d.id} title={`Drying job ${d.id} · ${d.status}`} sub={formatDate(d.date)}>
            <Fact label="Method" value={t(d.dryType)} />
            <Fact label="Bin" value={t(d.bin)} />
            <Fact label="Destination" value={t(d.destination)} />
            <Fact label="Warehouse" value={t(d.warehouse)} />
          </Row>
        ))}
      </Section>

      <Section icon="local_shipping" title="Dispatch to the factory" source="Chargement sheet" count={links.dispatches.length}>
        {links.dispatches.map((d) => (
          <Row key={d.id} title={`Voyage ${t(d.vyogeNumber)}`} sub={formatDate(d.chargeDate)}>
            <Fact label="From" value={t(d.warehouseSite)} />
            <Fact label="Bin" value={t(d.bin)} />
            <Fact label="Truck" value={t(d.truckNo)} />
            <Fact label="Transporter" value={t(d.transporter)} />
            <Fact label="Driver" value={t(d.driver)} />
            <Fact label="Bags" value={n(d.totalBags)} />
            <Fact label="Net weight" value={n(d.netWeight, " kg")} />
          </Row>
        ))}
      </Section>

      <Section icon="factory" title="Received at the factory" source="Warehouse Receiving sheet" count={links.warehouseReceiving.length}>
        {links.warehouseReceiving.map((w) => (
          <Row key={w.id} title={`${w.warehouseSite} · SN ${w.sn}`} sub={formatDate(w.arrivalDate)}>
            <Fact label="Lot there" value={t(w.lotNo)} />
            <Fact label="Truck" value={t(w.truckNo)} />
            <Fact label="Bags received" value={n(w.totalRecd)} />
            <Fact label="Net weight" value={n(w.netWeight, " kg")} />
          </Row>
        ))}
      </Section>

      <Section icon="swap_horiz" title="Transfer receipts" source="Receiving at Factory report" count={links.transfers.length}>
        {links.transfers.map((x) => (
          <Row key={x.sn} title={`SN ${x.sn} · ${x.sourceWarehouse} → ${t(x.destinationWarehouse)}`} sub={formatDate(x.receivedDate)}>
            <Fact label="Truck" value={t(x.truckRegistration)} />
            <Fact label="Bin" value={t(x.binNo)} />
            <Fact label="Bags sent → received" value={`${n(x.bagsDispatched)} → ${n(x.bagsReceived)}`} />
            <Fact label="Net sent" value={n(x.netWeightDispatched, " kg")} />
            <Fact label="Production BTM" value={t(x.idTransfer)} />
          </Row>
        ))}
      </Section>

      <Section icon="precision_manufacturing" title="Production" source="Production workbooks" count={links.btmIntakes.length + links.issuedToProduction.length}>
        {links.btmIntakes.map((b) => (
          <Row key={b.btmNo} title={`BTM ${b.btmNo}`}>
            <Fact
              label="Production bin"
              value={canSeeProduction
                ? <Link to={`/production/btm/${encodeURIComponent(b.btmNo)}`} className="text-brand-700 hover:text-brand-800 font-semibold">{t(b.binNo)}</Link>
                : t(b.binNo)}
            />
          </Row>
        ))}
        {links.issuedToProduction.map((p) => (
          <Row key={p.id} title={`Issued · BTM ${t(p.btmNo)}`} sub={formatDate(p.date)}>
            <Fact label="Source bin" value={t(p.sourceBin)} />
            <Fact label="Dry bin" value={t(p.dryBin)} />
            <Fact label="Bin status" value={t(p.binStatus)} />
          </Row>
        ))}
      </Section>

      {notYet.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-dashed border-warmstone-300 bg-warmstone-50/60 px-5 py-4">
          <span className="mr-1 text-[13px] text-warmstone-500">No records yet for:</span>
          {notYet.map((x) => <Pill key={x} tone="system" label={x} />)}
        </div>
      )}
    </div>
  );
}
