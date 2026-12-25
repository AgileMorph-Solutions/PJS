import { Link } from "react-router-dom";
import { useCanEditDirectly } from "../../state/AuthContext";
import type { ReceiptRecord } from "../../types/receipt";
import type { ReceiptLinks } from "../../repository/api";
import { deriveStatus } from "../../domain/receiptStatus";
import { InfoCard, InfoRow } from "../ui/InfoCard";
import { fieldApplies } from "@anagroci/contract/domain/transferReception";
import type { ReactNode } from "react";
import { ReceiptStatusPill } from "../ReceiptStatusPill";
import { Pill } from "../ui/Pill";
import { normalizeSupplierName } from "@anagroci/contract/domain/supplierCode";
import { formatDate } from "@anagroci/contract/domain/dateFormat";
import { formatMoney } from "@anagroci/contract/domain/currency";
import { DRYING_PHASE_LABELS, dryingPhase } from "@anagroci/contract/domain/sunDrying";

const v = (r: ReceiptRecord, stage: string, label: string) => {
  const x = r.stageData[stage]?.[label];
  return x && x.trim() ? x.trim() : undefined;
};
const kg = (x?: string | number | null) => (x === undefined || x === null || x === "" ? undefined : `${Number(x).toLocaleString()} kg`);
const pct = (x?: string | number | null) => (x === undefined || x === null || x === "" ? undefined : `${x}%`);

/** What to say about drying, and in what tone — from the drying batch row when one exists, else from
 * the drying stage on the receipt itself, else "not sent". */
function dryingSummary(r: ReceiptRecord, links: ReceiptLinks | null) {
  const batch = links?.dryingBatches[links.dryingBatches.length - 1];
  const stage = r.stageData["n-drying"];
  const decision = r.branches["n-drying"];
  if (!batch && !stage && !decision) return { label: "Not sent to drying", tone: "system" as const, batch, stage };
  // An imported row's status is the sheet's own text; a sun-drying round's is one of the app's (contract domain/sunDrying.ts).
  const phase = dryingPhase(batch?.status);
  const done = phase === "passed" || /complete|done|finish/i.test(batch?.status ?? "") || Boolean(stage?.["Moisture % — after drying"]);
  const label = done ? "Drying completed"
    : phase === "quality_check" || phase === "redry" ? `${DRYING_PHASE_LABELS[phase]}${batch?.round ? ` (round ${batch.round})` : ""}`
    : `Drying in progress${batch?.round ? ` (round ${batch.round})` : ""}`;
  return { label, tone: done ? ("entry" as const) : ("decision" as const), batch, stage };
}

type Row = [label: string, value: ReactNode, strong?: "strong"];

interface OverviewCard { icon: string; title: string; rows: Row[]; /** Said in place of the rows until any is recorded. */ waiting: string; badge?: ReactNode; footer?: ReactNode }

const isRecorded = (c: OverviewCard) => c.rows.some(([, value]) => value !== undefined && value !== null && value !== "");

/**
 * Everything about this one Lot, gathered from the receipt's own stages and the other workbooks'
 * rows that carry its Lot number — so the page answers "where is it, what shape is it in, where has
 * it been" without a trip to another sidebar page.
 */
export function LotOverview({
  receipt,
  links,
  othersInBin,
  siteSlug,
  showPrice = true,
}: {
  receipt: ReceiptRecord;
  links: ReceiptLinks | null;
  othersInBin: ReceiptRecord[];
  siteSlug: string;
  /** False for a role the price and amount are hidden from (the Warehouse Incharge): the rows are left out, not shown empty. */
  showPrice?: boolean;
}) {
  const dry = dryingSummary(receipt, links);
  const qfs = receipt.branches["n-qfs"];
  const plan = receipt.deliveryPlanId;
  // The Bin's own page is in Masters, which only the Incharge and Admin have.
  const opensBin = useCanEditDirectly();

  const cards: OverviewCard[] = [
    {
      icon: "grid_view", title: "Lot & storage", waiting: "No Lot yet: it is issued after the quality check, then put in a Bin.",
      footer:
        receipt.binNo && othersInBin.length > 0 ? (
          <p className="text-[12px] text-warmstone-500">
            Also in Bin {receipt.binNo}:{" "}
            {othersInBin.slice(0, 4).map((o, i) => (
              <span key={o.id}>
                {i > 0 && ", "}
                <Link to={`/${siteSlug}/receipts/${o.id}`} className="font-semibold text-brand-700 hover:text-brand-800">
                  {o.lotNo || o.id}
                </Link>
              </span>
            ))}
            {othersInBin.length > 4 && ` +${othersInBin.length - 4} more`}
          </p>
        ) : undefined,
      rows: [
        ["Lot number", receipt.lotNo, "strong"],
        ["Bin", receipt.binNo && opensBin ? <Link to={`/masters/bins/${receipt.binNo}`} className="text-brand-700 hover:text-brand-800">{receipt.binNo}</Link> : receipt.binNo, "strong"],
        ["Bin allocated for", v(receipt, "n-bin", "Basis for allocation (moisture / quality / KOR / space)")],
        ["Lot issued", formatDate(v(receipt, "n-lot", "Date/time assigned"))],
      ],
    },
    {
      icon: "science", title: "Quality", waiting: "Filled in at the quality check.",
      badge: qfs ? <Pill tone={qfs === "pass" ? "entry" : "gap"} label={qfs === "pass" ? "Passed" : "Rejected"} /> : <Pill tone="decision" label="Pending" />,
      rows: [
        ["Sample moisture", pct(v(receipt, "n-qfs", "Sample moisture (%)"))],
        ["Sample nut count", v(receipt, "n-qfs", "Sample nut count")],
        ["Final moisture", pct(v(receipt, "n-qfs", "Final moisture (%)"))],
        ["Final nut count", v(receipt, "n-qfs", "Final nut count")],
        ["KOR", v(receipt, "n-qfs", "KOR")],
        ["Final KOR", v(receipt, "n-qfs", "FINAL KOR"), "strong"],
        ...(qfs === "fail" ? [["Reason", v(receipt, "n-reject", "Reason for rejection")] satisfies Row] : []),
      ],
    },
    {
      icon: "scale", title: "Weights & bags", waiting: "Filled in as the truck is weighed and unloaded.",
      rows: [
        ["Loaded truck", kg(v(receipt, "n-gross", "Loaded truck weight (kg)"))],
        ["Empty truck", kg(v(receipt, "n-gross", "Tare / empty truck weight (kg)"))],
        ["Gross", kg(v(receipt, "n-gross", "GROSS WT KGS"))],
        ["Net", kg(v(receipt, "n-netwt", "NET WT KGS")), "strong"],
        // A truck from the Unit warehouse has no supplier to pay, so no paid weight.
        ...(fieldApplies(receipt, "n-netwt", "PAID WT") ? [["Paid weight", kg(v(receipt, "n-netwt", "PAID WT"))] satisfies Row] : []),
        ["GRN quantity", kg(v(receipt, "n-grn", "GRN Weight (kept separate from Gross/Net/Paid)")), "strong"],
        ["Bags (good / damp / torn)", v(receipt, "n-unload", "SACS (bags)") ? `${v(receipt, "n-unload", "SACS (bags)")} (${v(receipt, "n-unload", "BON SACS (good bags)") ?? 0} / ${v(receipt, "n-unload", "HUMID SACS (damp bags)") ?? 0} / ${v(receipt, "n-unload", "Sacs déchirés (torn bags)") ?? 0})` : undefined],
        ...(showPrice ? [
          ["Price (per kg)", formatMoney(v(receipt, "n-grn", "PRICE")) || undefined] satisfies Row,
          ["GRN amount", formatMoney(v(receipt, "n-grn", "AMOUNT")) || undefined, "strong"] satisfies Row,
        ] : []),
      ],
    },
    {
      icon: "local_shipping", title: receipt.transfer ? "Arrival here" : "Supplier & delivery", waiting: "Filled in when the truck arrives.",
      rows: [
        ...(receipt.transfer ? [] : [
          ["Supplier", normalizeSupplierName(receipt.supplierName), "strong"] satisfies Row,
          ["Supplier code", receipt.lbaCode] satisfies Row,
        ]),
        ["Receipt ID", receipt.id],
        ["Warehouse", receipt.warehouse],
        ["Arrived", formatDate(receipt.arrivalDate)],
        ["Vehicle", receipt.vehicleNo],
        ["Origin", receipt.origin],
        ["Fiche", links?.fiche ?? v(receipt, "n-verify", "FICHE")],
        // A delivery plan is a supplier's: a truck from the Unit warehouse has none to arrive without.
        ...(receipt.transfer ? [] : [["Delivery plan", plan ? <Link to={`/${siteSlug}/delivery-plans`} className="text-brand-700 hover:text-brand-800">{plan}</Link> : "Arrived without a plan"] satisfies Row]),
      ],
    },
    {
      icon: "light_mode", title: "Drying", waiting: "Only filled in if this RCN is sent to drying.", badge: <Pill tone={dry.tone} label={dry.label} />,
      footer: dry.batch?.remarks ? <p className="text-[12px] text-warmstone-500">{dry.batch.remarks}</p> : undefined,
      rows: [
        ["Decision", v(receipt, "n-drying", "Decision (Direct to drying / Warehouse → Drying)")],
        ["Batch status", dry.batch?.status],
        ["Method", dry.batch?.dryType],
        ["Moisture before", pct(dry.batch?.inputMoisturePct ?? v(receipt, "n-drying", "Moisture % — before drying"))],
        ["Moisture after", pct(dry.batch?.outputMoisturePct ?? v(receipt, "n-drying", "Moisture % — after drying"))],
        ["Bags in → out", dry.batch && ((dry.batch.inputBags ?? dry.batch.issuedBags) != null || (dry.batch.outputBags ?? dry.batch.receivedBags) != null) ? `${dry.batch.inputBags ?? dry.batch.issuedBags ?? "-"} → ${dry.batch.outputBags ?? dry.batch.receivedBags ?? "-"}` : undefined],
        ["Bin in → out", dry.batch && (dry.batch.sourceBinNo || dry.batch.destinationBinNo) ? `${dry.batch.sourceBinNo || "-"} → ${dry.batch.destinationBinNo || "-"}` : undefined],
        ["Weight loss", kg(dry.batch?.dryingLossKg)],
      ],
    },
    {
      icon: "swap_horiz", title: "Movement", waiting: "Nothing yet: it shows here once this RCN moves on.", badge: <ReceiptStatusPill status={deriveStatus(receipt)} />,
      rows: [
        ["Dispatched", formatDate(links?.dispatches[0]?.chargeDate)],
        ["Dispatch no.", links?.dispatches[0]?.vyogeNumber],
        ["Received at factory", formatDate(links?.warehouseReceiving.find((w) => !/bouak/i.test(w.warehouseSite))?.arrivalDate)],
        ["Transfer to", links?.transfers[0]?.destinationWarehouse],
        ["Production BTM", links?.btmIntakes[0]?.btmNo],
        ["Issued to production", formatDate(links?.issuedToProduction[0]?.date)],
      ],
    },
  ];
  const recorded = cards.filter(isRecorded);
  const waiting = cards.filter((c) => !isRecorded(c));

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {recorded.map((c) => (
          <InfoCard key={c.title} icon={c.icon} title={c.title} badge={c.badge} footer={c.footer}>
            {c.rows.map(([label, value, strong]) => <InfoRow key={label} label={label} value={value} strong={Boolean(strong)} />)}
          </InfoCard>
        ))}
      </div>
      {/* What has nothing in it yet is one short list, not a card of dashes each. */}
      {waiting.length > 0 && (
        <section className="rounded-2xl border border-dashed border-warmstone-300 bg-warmstone-50/60 px-5 py-4">
          <h2 className="text-[15px] font-bold text-warmstone-900">Nothing recorded yet</h2>
          <ul className="mt-3 grid gap-x-8 gap-y-3 lg:grid-cols-2">
            {waiting.map((c) => (
              <li key={c.title} className="flex items-start gap-3">
                <span aria-hidden="true" className="material-symbols-outlined text-[20px] text-warmstone-400">{c.icon}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold text-warmstone-800">{c.title}</p>
                  <p className="text-[12px] text-warmstone-500">{c.waiting}</p>
                </div>
                {c.badge}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
