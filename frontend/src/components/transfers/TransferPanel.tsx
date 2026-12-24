import type { ComponentProps, ReactNode } from "react";
import { Link } from "react-router-dom";
import type { TransferState } from "@anagroci/contract/domain/transfers";
import { buttonClass } from "../ui/Button";
import type { TransferDocumentsState } from "../../state/useTransferDocuments";
import { DispatchForm } from "./DispatchForm";
import { DispatchRecord } from "./DispatchRecord";
import type { TransferRequest } from "../../types/receipt";

export const TRANSFER_TONE: Record<TransferState, string> = { requested: "decision", in_transit: "term", receiving: "decision", closed: "entry", discrepancy: "gap" };

export const n = (x: number | null, signed = false) => (x === null ? "-" : `${signed && x > 0 ? "+" : ""}${x.toLocaleString()}`);

/** A refusal from the server, shown beside the button that caused it — with a link when it is about another record. */
export interface ActionError { message: string; link?: { to: string; label: string }; /** The box it is about, when one is. */ field?: "truckNo" }

type Line = TransferRequest["lines"][number];

/** How a line reads: the transfer lot on it; on an older BKT, "Bin BKE-002-BIN-012" or the Lot number. */
export const lineLabel = (l: Line) => l.transferLotNo ?? (l.receiptId ? (l.lotNumber ?? l.receiptId) : `Bin ${l.binCode ?? "-"}`);

/**
 * What is on a BKT line: a transfer lot (since 24 Nov 2026), or on an older BKT a Bin or a Lot — a link when this site can open
 * its receipt, plain text otherwise.
 */
export function TransferLotLink({ line, siteSlug, canOpen }: { line: Line; siteSlug: string; canOpen: boolean }) {
  const label = lineLabel(line);
  return canOpen && line.receiptId
    ? <Link to={`/${siteSlug}/receipts/${line.receiptId}`} className="text-[12px] font-medium text-brand-700 hover:text-brand-800">{label}</Link>
    : <span className="text-[12px] text-warmstone-800">{label}</span>;
}

/**
 * One BKT in full, as the three steps of its dispatch: the form while this warehouse still has to send it, the same steps locked
 * once it has left. What arrives is recorded on the receiving warehouse's Reception page (From Unit warehouse), where each lot on the
 * truck becomes a lot of its own; `receiveHref` points there.
 */
export function TransferPanel({
  t, siteWarehouse, canEdit, canSend, saving, docs, canCorrect, lotLink, onDispatch, qualityOf, receiveHref, receptionHref, error, onEdit,
}: {
  /** False at a Central warehouse: RCN never leaves it on a BKT, so a BKT left over from before that rule can't be sent. */
  canSend: boolean;
  t: TransferRequest;
  siteWarehouse: string;
  canEdit: boolean;
  /** Its two CCA fiches; asked for (and shown) only for someone who can edit, like the routes behind them. */
  docs: TransferDocumentsState;
  /** Whether this person may correct the BKT (its Edit BKT button). */
  canCorrect: boolean;
  lotLink: (l: Line) => ReactNode;
  /** The Reception page that records this truck's arrival, for the receiving warehouse while it is on the road. */
  receiveHref?: string;
  /** A lot's reception record, for the warehouse that received it. */
  receptionHref?: (receiptId: string) => string;
} & Pick<ComponentProps<typeof DispatchForm>, "saving" | "qualityOf" | "error" | "onEdit" | "onDispatch">) {
  const sending = canEdit && canSend && t.status === "requested" && t.fromWarehouse === siteWarehouse;
  const receiving = canEdit && t.status === "dispatched" && t.toWarehouse === siteWarehouse && receiveHref;
  const started = t.lines.some((l) => l.receptionId);
  return (
    <div className="space-y-4">
      {sending && (
        <DispatchForm t={t} docs={docs} saving={saving} lotLink={lotLink} qualityOf={qualityOf} error={error} onEdit={onEdit} onDispatch={onDispatch} />
      )}
      {receiving && (
        <div className="bg-white border-2 border-brand-700 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[13px] text-warmstone-800">
            {started
              ? "This truck is being received on the Reception page: each lot on it has its own reception record there."
              : "This truck is on its way here. Receive it on the Reception page, like any truck: each lot on it gets its own reception record."}
          </p>
          <Link to={receiveHref} className={buttonClass("primary")}>
            <span aria-hidden="true" className="material-symbols-outlined text-[18px]">inventory_2</span>
            {started ? "Go to Reception" : "Receive this truck"}
          </Link>
        </div>
      )}
      {!sending && (
        <DispatchRecord t={t} siteWarehouse={siteWarehouse} docs={docs} showFiches={canEdit} lotLink={lotLink} receptionHref={receptionHref} canCorrect={canCorrect} />
      )}
    </div>
  );
}
