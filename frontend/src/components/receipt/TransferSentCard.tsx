import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { sentVsReceived, type SentVsReceivedRow } from "@anagroci/contract/domain/transferReception";
import { TRANSFER_DOCUMENT_TEXT, type TransferDocumentsView } from "@anagroci/contract/domain/transferDocuments";
import { formatDate } from "@anagroci/contract/domain/dateFormat";
import type { ReceiptRecord, TransferOrigin } from "@anagroci/contract/types/receipt";
import { Card, CardTitle } from "../ui/Card";
import { FactGrid } from "../ui/FactGrid";
import { Pill } from "../ui/Pill";

const fmt = (x: number | null) => (x === null ? "-" : x.toLocaleString("en-US", { maximumFractionDigits: 2 }));

/** The icon each measure carries, so the tiles are told apart at a glance. */
const ICON: Record<string, string> = { Bags: "shopping_bag", "Net weight": "scale", Moisture: "water_drop", KOR: "science", "Nut count": "tag" };

function CardHead({ icon, title, text, badge }: { icon: string; title: string; text: string; badge?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start gap-3 px-5 pt-4 pb-3">
      <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
        <span className="material-symbols-outlined text-[18px]">{icon}</span>
      </span>
      <div className="min-w-0 flex-1">
        <CardTitle>{title}</CardTitle>
        <p className="mt-0.5 text-[12px] text-warmstone-500">{text}</p>
      </div>
      {badge}
    </div>
  );
}

/**
 * What was sent of this lot against what arrived (24 Nov 2026; as tiles, one per measure, 24 Dec 2026): sent on the left, received on
 * the right, and in words whether they agree. Worked out as the reception's steps are filled in (contract sentVsReceived).
 */
export function SentAndReceived({ receipt, transfer }: { receipt: Pick<ReceiptRecord, "stageData">; transfer: TransferOrigin }) {
  const rows = sentVsReceived({ ...receipt, transfer });
  const off = rows.filter((r) => r.off).length;
  const recorded = rows.filter((r) => r.received !== null).length;
  return (
    <Card>
      <CardHead
        icon="compare_arrows" title="Sent and received"
        text={recorded === 0 ? "Nothing measured here yet. The received side fills in as the steps are recorded."
          : recorded < rows.length ? `${recorded} of ${rows.length} measured here so far.` : "Everything has been measured here."}
        badge={recorded === 0 ? <Pill tone="system" label="Not received yet" /> : <Pill tone={off ? "gap" : "entry"} label={off ? (off === 1 ? "1 difference" : `${off} differences`) : recorded < rows.length ? "Matches so far" : "Matches"} />}
      />
      <ul className="grid gap-3 px-5 pb-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {rows.map((r) => <Measure key={r.label} row={r} from={transfer.fromWarehouse} />)}
      </ul>
    </Card>
  );
}

function Measure({ row: r, from }: { row: SentVsReceivedRow; from: string }) {
  const [tone, said] = r.received === null ? ["text-warmstone-500", "Waiting"]
    : r.diff === null ? ["text-warmstone-500", "Nothing sent to compare"]
    : r.diff === 0 ? ["text-success-700", "Matches"]
    : [r.off ? "text-danger-700" : "text-warmstone-700", `${r.diff > 0 ? "+" : "−"}${fmt(Math.abs(r.diff))} ${r.unit}${r.off ? "" : " · small difference"}`];
  const icon = r.received === null ? "schedule" : r.diff === 0 ? "check_circle" : r.off ? "error" : "info";
  return (
    <li className={`rounded-xl border p-4 ${r.off ? "border-danger-200 bg-danger-50" : "border-warmstone-200 bg-warmstone-50"}`}>
      <p className="flex items-center gap-1.5 text-[12px] font-semibold text-warmstone-700">
        <span aria-hidden="true" className="material-symbols-outlined text-[16px] text-warmstone-500">{ICON[r.label] ?? "straighten"}</span>
        {r.label} <span className="font-normal text-warmstone-500">({r.unit})</span>
      </p>
      <div className="mt-3 flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] text-warmstone-500" title={`Sent from ${from}`}>Sent</p>
          <p className="text-xl font-bold tracking-tight tabular-nums text-warmstone-900">{fmt(r.sent)}</p>
        </div>
        <span aria-hidden="true" className="material-symbols-outlined pb-1 text-[18px] text-warmstone-300">arrow_forward</span>
        <div className="min-w-0 flex-1 text-right">
          <p className="text-[11px] text-warmstone-500">Received</p>
          <p className={`text-xl font-bold tracking-tight tabular-nums ${r.received === null ? "text-warmstone-300" : r.off ? "text-danger-700" : "text-warmstone-900"}`}>{fmt(r.received)}</p>
        </div>
      </div>
      <p className={`mt-3 flex items-center gap-1 border-t border-warmstone-200 pt-2 text-[12px] font-semibold ${tone}`}>
        <span aria-hidden="true" className="material-symbols-outlined text-[16px]">{icon}</span>{said}
      </p>
    </li>
  );
}

/** The truck the lot came on, as the Unit warehouse sent it: everything it entered (24 Nov 2026; its fiches' numbers, 24 Dec 2026). */
export function SentTruckCard({ transfer: t, bktHref, docs }: { transfer: TransferOrigin; bktHref?: string; /** Null for someone the fiches aren't sent to: they are then left out. */ docs: TransferDocumentsView | null }) {
  return (
    <Card>
      <CardHead
        icon="local_shipping" title={`Sent from ${t.fromWarehouse}`} text={t.dispatchedAt ? `Left on ${formatDate(t.dispatchedAt)}. All of this was entered there.` : "All of this was entered there."}
        badge={bktHref && <Link to={bktHref} className="text-[13px] font-semibold text-brand-700 hover:text-brand-800">Open {t.transferId} →</Link>}
      />
      <div className="px-5 pt-1 pb-5">
        <FactGrid items={[
          ["BKT", t.transferId],
          ["Sent as", t.sentAs],
          ["Origin", t.origin],
          ["Truck", t.truckNo],
          ["Transporter", t.transporter],
          ["Driver", t.driver],
          ["Driver phone", t.driverPhone],
          ["Dispatched", t.dispatchedAt && formatDate(t.dispatchedAt)],
          ["Warehouse receipt no.", t.dispatchWhReceiptNo],
          ["Loaded weight (whole truck)", t.dispatchedGrossKg === null ? null : `${fmt(t.dispatchedGrossKg)} kg`],
          ...(docs?.documents ?? []).map((d): [string, ReactNode] => [TRANSFER_DOCUMENT_TEXT[d.kind].title, d.ficheNumber]),
          ["Remarks", t.remarks],
        ]} />
      </div>
    </Card>
  );
}
