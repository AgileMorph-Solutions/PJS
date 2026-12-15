import { Link } from "react-router-dom";
import { lineNetAtArrival, transferStateLabel } from "@anagroci/contract/domain/transfers";
import { formatDate } from "@anagroci/contract/domain/dateFormat";
import type { TransferRequest } from "../../types/receipt";
import { InfoCard, InfoRow } from "../ui/InfoCard";
import { Pill } from "../ui/Pill";
import { DataTable, type Column } from "../ui/DataTable";
import { formatKg, formatKgDiff } from "../production/batchUi";
import { TRANSFER_TONE, lineLabel } from "./TransferPanel";

type Line = TransferRequest["lines"][number];
interface ContentRow { line: Line; atArrival: { kg: number; shared: boolean } | undefined }

const kg = (x: number | null | undefined) => (x === null || x === undefined ? undefined : formatKg(x));
const count = (x: number | null | undefined) => (x === null || x === undefined ? undefined : x.toLocaleString("en-US"));
const signed = (x: number) => `${x > 0 ? "+" : x < 0 ? "−" : ""}${Math.abs(x).toLocaleString("en-US")}`;
/** received − sent: a shortage in red, extra in green. */
const Diff = ({ text, value }: { text: string; value: number }) => (
  <span className={value < 0 ? "text-danger-700" : value > 0 ? "text-success-700" : ""}>{text}</span>
);

/**
 * One truck at a glance (15 Dec 2026, user: "a summary of one truck: what it contains, what was dispatched, how much was
 * received"). Everything comes from the BKT itself: its variance (contract transferVariance) and each lot's share of the net
 * weighed on arrival (lineNetAtArrival), so it reads the same as the BKT's own page.
 */
export function TruckSummary({ t, warehouse, href }: { t: TransferRequest; warehouse: string; href: string }) {
  const v = t.variance;
  const arrived = t.status === "received";
  const shares = lineNetAtArrival(t);
  const rows: ContentRow[] = t.lines.map((line, i) => ({ line, atArrival: shares[i] }));
  const anyShared = rows.some((r) => r.atArrival?.shared);
  const single = t.lines.length === 1;
  // The truck's net sent is its own loaded weight (gross − 1 kg a bag) when it was weighed; the lots' nets are their weighings.
  const lotsNet = t.lines.every((l) => l.netWeightKg !== null) ? Math.round(t.lines.reduce((a, l) => a + l.netWeightKg!, 0) * 100) / 100 : null;
  const netsDiffer = lotsNet !== null && v.netDispatchedKg !== null && lotsNet !== v.netDispatchedKg;

  const columns: Column<ContentRow>[] = [
    { label: "Lot", nowrap: true, render: (r) => <span className="font-medium text-warmstone-900">{lineLabel(r.line)}</span> },
    {
      label: "From Bin", nowrap: true,
      render: (r) => (r.line.transferLotId ? r.line.transferLotBins.join(" + ") : r.line.binCode) || "-",
    },
    { label: "Bags sent", align: "right", nowrap: true, render: (r) => count(r.line.bags) ?? "-" },
    { label: "Lot's net", align: "right", nowrap: true, render: (r) => kg(r.line.netWeightKg) ?? "-" },
    {
      label: "Quality sent", nowrap: true,
      render: (r) => [r.line.moisture !== null && `${r.line.moisture} %`, r.line.kor !== null && `KOR ${r.line.kor}`, r.line.nutCount !== null && `${r.line.nutCount} nuts`].filter(Boolean).join(" · ") || "-",
    },
    // A truck with one lot counted its bags once, for the truck: they are that lot's.
    { label: "Bags received", align: "right", nowrap: true, render: (r) => count(r.line.bagsReceived ?? (single && arrived ? v.bagsReceived : null)) ?? "-" },
    { label: anyShared ? "Net received (by bags)" : "Net received", align: "right", nowrap: true, render: (r) => kg(r.atArrival?.kg) ?? "-" },
    {
      label: "Received as", nowrap: true,
      render: (r) => [r.line.receivedLotNo, r.line.receivedBinCode && `in ${r.line.receivedBinCode}`].filter(Boolean).join(" · ") || "-",
    },
  ];

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-[15px] font-bold text-warmstone-900">{t.id}{t.truckNo ? ` · ${t.truckNo}` : ""}</h3>
        <Pill tone={TRANSFER_TONE[t.state]} label={transferStateLabel(t, warehouse)} />
        <span className="text-[12px] text-warmstone-500">{t.fromWarehouse} → {t.toStore ?? t.toWarehouse}</span>
        <Link to={href} className="ml-auto text-[13px] font-semibold text-brand-700 hover:text-brand-800">Open {t.id} →</Link>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <InfoCard icon="local_shipping" title="Dispatched">
          <InfoRow label="Date" value={formatDate((t.dispatchedAt ?? "").slice(0, 10)) || undefined} />
          <InfoRow label="Driver" value={[t.driver, t.driverPhone].filter(Boolean).join(" · ")} />
          <InfoRow label="Transporter" value={t.transporter} />
          <InfoRow label="Warehouse receipt no." value={t.dispatchWhReceiptNo} />
          <InfoRow label="Bags" value={count(v.bagsDispatched)} />
          <InfoRow label="Gross loaded" value={kg(t.dispatchedGrossKg)} />
          <InfoRow label="Net sent" value={kg(v.netDispatchedKg)} strong />
        </InfoCard>
        <InfoCard icon="where_to_vote" title="Received" badge={arrived ? undefined : <Pill tone="term" label="Not arrived yet" />}>
          <InfoRow label="Date" value={arrived ? formatDate((t.receivedAt ?? "").slice(0, 10)) || undefined : undefined} />
          <InfoRow label="Bags counted" value={arrived ? count(v.bagsReceived) : undefined} />
          <InfoRow label="Damaged bags" value={arrived ? count(t.damagedBags) : undefined} />
          <InfoRow label="Gross on arrival" value={arrived ? kg(t.receivedGrossKg) : undefined} />
          <InfoRow label="Quality on arrival" value={arrived ? [t.moistureReceived !== null && `${t.moistureReceived} % moisture`, t.korReceived !== null && `KOR ${t.korReceived}`, t.nutCountReceived !== null && `${t.nutCountReceived} nuts`].filter(Boolean).join(" · ") : undefined} />
          <InfoRow label="Warehouse receipt no." value={arrived ? t.receiveWhReceiptNo : undefined} />
          <InfoRow label="Net received" value={kg(v.netAtArrivalKg)} strong />
        </InfoCard>
        <InfoCard icon="difference" title="Difference" badge={arrived ? undefined : <Pill tone="term" label="Once it arrives" />}>
          <InfoRow label="Bags" value={v.bagVariance === null ? undefined : <Diff text={signed(v.bagVariance)} value={v.bagVariance} />} />
          <InfoRow label="Net kg" value={v.weightVarianceKg === null ? undefined : <Diff text={formatKgDiff(v.weightVarianceKg)} value={v.weightVarianceKg} />} strong />
          <InfoRow
            label="Of what was sent"
            value={v.weightVarianceKg === null || !v.netDispatchedKg ? undefined : <Diff text={`${signed(Math.round((v.weightVarianceKg / v.netDispatchedKg) * 10000) / 100)} %`} value={v.weightVarianceKg} />}
          />
          <InfoRow label="Comment" value={t.receivedComment} />
        </InfoCard>
      </div>

      <div className="space-y-2">
        <h4 className="text-[13px] font-bold text-warmstone-900">What was on it · {t.lines.length === 1 ? "1 lot" : `${t.lines.length} lots`}</h4>
        <DataTable columns={columns} rows={rows} keyFn={(r) => String(r.line.id)} emptyTitle="Nothing on this truck" />
        {netsDiffer && (
          <p className="text-[12px] text-warmstone-500">
            Net sent ({formatKg(v.netDispatchedKg!)}) is the truck's own loaded weight less 1 kg a bag; the lots' nets ({formatKg(lotsNet!)}) are
            their weighings when they were made.
          </p>
        )}
        {anyShared && (
          <p className="text-[12px] text-warmstone-500">The truck is weighed once on arrival: each lot's net received is its share of that weight by its bags.</p>
        )}
      </div>
    </div>
  );
}
