import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { lineNetAtArrival, transferDestinationLabel } from "@anagroci/contract/domain/transfers";
import { normalizeSupplierName } from "@anagroci/contract/domain/supplierCode";
import type { TransferRequest } from "../../types/receipt";
import { formatKg } from "../production/batchUi";
import { DataTable, type Column } from "../ui/DataTable";
import { FigureTiles } from "../ui/FigureTiles";
import { lineLabel, n } from "./TransferPanel";

type Line = TransferRequest["lines"][number];
export type LotQualityKey = "moisture" | "kor" | "nutCount";

const figure = (x: number | null) => (x === null ? "-" : x.toLocaleString("en-US"));

/**
 * Step 3 of a dispatch (user, 24 Dec 2026): every lot on the truck with its Bins, bags, weight and quality, one row each so many lots
 * line up, and the truck's totals above. Once lots arrive, what each became at the receiving warehouse is on its row too. On a phone each lot is a block of its own instead of a row to scroll sideways.
 */
export function DispatchLots({ t, lotLink, qualityBox, receptionHref }: {
  t: TransferRequest;
  lotLink: (l: Line) => ReactNode;
  /** The box to type a line's quality in, for a line measured at dispatch; null for a lot, whose recorded quality is shown. */
  qualityBox?: (l: Line, key: LotQualityKey) => ReactNode | null;
  /** A lot's reception record, for the warehouse that received it. */
  receptionHref?: (receiptId: string) => string;
}) {
  const quality = (label: string, key: LotQualityKey, unit = ""): Column<Line> => ({
    label, align: "right", nowrap: true,
    render: (l) => qualityBox?.(l, key) ?? (l[key] === null ? "-" : `${figure(l[key])}${unit}`),
  });
  const sent = t.status !== "requested";
  const anySupplier = t.lines.some((l) => l.supplierName.trim());
  const columns: Column<Line>[] = [
    { label: "Lot", nowrap: true, render: (l) => <span className="font-semibold">{lotLink(l)}</span> },
    // A lot made out of Bins has no one supplier; only an older BKT's Lot line does.
    ...(anySupplier ? [{ label: "Supplier", render: (l: Line) => normalizeSupplierName(l.supplierName) || "-" }] : []),
    {
      // One Bin to a line: a lot made from several stays readable, and no code breaks in the middle.
      label: "From Bin", nowrap: true,
      render: (l) => {
        const bins = l.transferLotId ? l.transferLotBins : l.binCode ? [l.binCode] : [];
        return bins.length ? bins.map((b) => <span key={b} className="block">{b}</span>) : "-";
      },
    },
    { label: "Bags", align: "right", nowrap: true, render: (l) => n(l.bags) },
    { label: "Net weight", align: "right", nowrap: true, render: (l) => (l.netWeightKg === null ? "-" : formatKg(l.netWeightKg)) },
    quality("Moisture", "moisture", " %"),
    quality("KOR", "kor"),
    quality("Nut count", "nutCount"),
  ];
  // What arrived: only once any of it has, so a truck still to leave has no empty columns.
  const shares = lineNetAtArrival(t);
  const share = (l: Line) => shares[t.lines.indexOf(l)];
  if (t.lines.some((l) => l.receptionId || l.receivedBinCode || l.bagsReceived !== null || share(l))) {
    columns.push(
      { label: "Bags received", align: "right", nowrap: true, render: (l) => n(l.bagsReceived) },
      { label: shares.some((x) => x?.shared) ? "Net received (by bags)" : "Net received", align: "right", nowrap: true, render: (l) => (share(l) ? formatKg(share(l)!.kg) : "-") },
      {
        label: "Received as", nowrap: true,
        render: (l) => {
          if (!l.receptionId && !l.receivedBinCode) return "-";
          const name = l.receivedLotNo ?? l.receptionId;
          // Its Bin there goes under it, not in a column of its own: the row then fits without scrolling sideways.
          return (
            <>
              {l.receptionId && receptionHref ? <Link to={receptionHref(l.receptionId)} className="font-semibold text-brand-700 hover:text-brand-800">{name}</Link> : name}
              {l.receivedBinCode && <span className="block text-[12px] text-warmstone-500">in {l.receivedBinCode}</span>}
            </>
          );
        },
      },
    );
  }
  const [lot, ...rest] = columns;

  return (
    <div className="space-y-4">
      <FigureTiles items={[
        ["From", t.fromWarehouse],
        ["To", transferDestinationLabel(t)],
        ["Lots on the truck", String(t.lines.length)],
        [sent ? "Bags sent" : "Total bags", n(t.variance.bagsDispatched)],
        [sent ? "Net sent" : "Total net weight", t.variance.netDispatchedKg === null ? "-" : formatKg(t.variance.netDispatchedKg)],
      ]} />
      <div className="hidden md:block">
        <DataTable columns={columns} rows={t.lines} keyFn={(l) => String(l.id)} emptyTitle="Nothing on this truck" />
      </div>
      <ul className="space-y-3 md:hidden">
        {t.lines.map((l) => (
          <li key={l.id} className="rounded-xl border border-warmstone-200 p-4" aria-label={lineLabel(l)}>
            <p className="mb-2 text-[13px]">{lot!.render(l)}</p>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
              {rest.map((c) => (
                <div key={c.label} className="min-w-0">
                  <dt className="text-[11px] font-semibold text-warmstone-500">{c.label}</dt>
                  <dd className="text-[13px] font-medium text-warmstone-800 tabular-nums">{c.render(l)}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </div>
  );
}
