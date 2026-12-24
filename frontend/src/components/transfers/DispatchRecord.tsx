import type { ReactNode } from "react";
import { formatDateTime } from "@anagroci/contract/domain/dateFormat";
import { transferStateLabel } from "@anagroci/contract/domain/transfers";
import type { TransferDocumentsState } from "../../state/useTransferDocuments";
import { useTransferFicheNumbers } from "../../state/useTransferFicheNumbers";
import type { TransferRequest } from "../../types/receipt";
import { formatKg } from "../production/batchUi";
import { ErrorNotice } from "../receipt/FichePanel";
import { Card } from "../ui/Card";
import { Pill } from "../ui/Pill";
import { DispatchLots } from "./DispatchLots";
import { DispatchStep } from "./DispatchStep";
import { LockedField } from "./LockedField";
import { TRANSFER_TONE } from "./TransferPanel";
import { TransferFicheField } from "./TransferFicheField";

/**
 * The dispatch form once the truck has left (user, 24 Dec 2026): the same three steps in the same places, locked, saying it is
 * dispatched, so the page doesn't turn into another one when the button is pressed. Corrections go through Edit BKT. Also what
 * anyone who can't send the truck sees before it leaves.
 */
export function DispatchRecord({ t, siteWarehouse, docs, showFiches, lotLink, receptionHref, canCorrect }: {
  t: TransferRequest;
  siteWarehouse: string;
  docs: TransferDocumentsState;
  /** The fiches are only sent to a Warehouse Incharge or Admin; nobody else is shown empty boxes for them. */
  showFiches: boolean;
  lotLink: (l: TransferRequest["lines"][number]) => ReactNode;
  receptionHref?: (receiptId: string) => string;
  /** Whether this person has Edit BKT, so the note can point to it. */
  canCorrect: boolean;
}) {
  const fiches = useTransferFicheNumbers(docs, t.id);
  const sent = t.status !== "requested";
  const pill = <Pill tone={TRANSFER_TONE[t.state]} label={transferStateLabel(t, siteWarehouse)} />;
  const when = [t.dispatchedAt && formatDateTime(t.dispatchedAt), t.dispatchedBy && `by ${t.dispatchedBy}`].filter(Boolean).join(" ");

  return (
    <Card>
      <div role="status" className={`flex flex-wrap items-center gap-3 border-b px-5 py-3 ${sent ? "border-success-200 bg-success-50" : "border-warmstone-100 bg-warmstone-50"}`}>
        <span aria-hidden="true" className={`material-symbols-outlined text-[20px] ${sent ? "text-success-700" : "text-warmstone-500"}`}>{sent ? "check_circle" : "schedule"}</span>
        <div className="min-w-0 flex-1">
          <p className={`text-[13px] font-bold ${sent ? "text-success-800" : "text-warmstone-900"}`}>{sent ? "Truck dispatched" : "Not dispatched yet"}</p>
          <p className="text-[12px] text-warmstone-700">
            {sent ? `${when ? `Sent ${when}. ` : ""}The form is locked${canCorrect ? "; to correct something, use Edit BKT" : ""}.` : `${t.fromWarehouse} fills this in when the truck leaves.`}
          </p>
        </div>
        {pill}
      </div>

      <DispatchStep n={1} done={sent} title={showFiches ? "Fiches and origin" : "Origin"} text="The papers the truck travels with, and where its RCN comes from.">
        {showFiches && docs.loadError && <ErrorNotice error={docs.loadError} canRetry busy={false} onRetry={docs.reload} onDismiss={docs.reload} />}
        <div className="grid items-start gap-5 md:grid-cols-2 xl:grid-cols-3">
          {showFiches && docs.view && <>
            <TransferFicheField transferId={t.id} kind="source" fiche={fiches.source} docs={docs} canEdit={false} />
            <TransferFicheField transferId={t.id} kind="transfer" fiche={fiches.transfer} docs={docs} canEdit={false} />
          </>}
          <LockedField label="Origin" value={t.origin} />
        </div>
      </DispatchStep>

      <DispatchStep n={2} done={sent} title="Truck information" text="Who drives it, and what the loaded truck weighed at the sending warehouse.">
        <div className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <LockedField label="Truck number" value={t.truckNo} />
          <LockedField label="Transporter" value={t.transporter} />
          <LockedField label="Driver" value={t.driver} />
          <LockedField label="Driver phone" value={t.driverPhone} />
          <LockedField label="Warehouse receipt no." value={t.dispatchWhReceiptNo} />
          <LockedField label="Loaded weight" value={t.dispatchedGrossKg === null ? null : formatKg(t.dispatchedGrossKg)} />
        </div>
      </DispatchStep>

      <DispatchStep n={3} done={sent} title="Lots on the truck" text={sent ? "What left, with the quality each lot was sent with." : "What is going on the truck, with the quality recorded on each lot."}>
        <DispatchLots t={t} lotLink={lotLink} receptionHref={receptionHref} />
      </DispatchStep>
    </Card>
  );
}
