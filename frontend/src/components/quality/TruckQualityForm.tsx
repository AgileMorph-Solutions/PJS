import { useEffect, useState } from "react";
import type { ReceiptRecord } from "../../types/receipt";
import { formatDate } from "@anagroci/contract/domain/dateFormat";
import { normalizeSupplierName } from "@anagroci/contract/domain/supplierCode";
import { useTracking } from "../../state/TrackingContext";
import { useMe } from "../../state/AuthContext";
import { canSeeField } from "@anagroci/contract/data/roles";
import { dispatchedNotes, hiddenOnRecord, stageDifferences } from "@anagroci/contract/domain/transferReception";
import { submissionNotes, useSubmissionDraft } from "../receipt/useSubmissionDraft";
import { TransferDifferences } from "../receipt/TransferDifferences";
import { useFieldRules } from "../receipt/useFieldRules";
import { StageForm } from "../StageForm";
import { stageById } from "../../data/stages";
import { api } from "../../repository/api";
import { Button } from "../ui/Button";

const QFS_STAGE = "n-qfs";

/** What the QFS Officer needs to know of the truck, read off it: never typed here. */
function truckFacts(r: ReceiptRecord): [string, string][] {
  const sd = r.stageData;
  const v = (stage: string, label: string) => (sd[stage]?.[label] ?? "").trim();
  return ([
    ["Truck", r.id],
    ["Lot", sd["n-lot"]?.["Lot Number"] || r.lotNo || ""],
    ["Arrived", formatDate(r.arrivalDate)],
    ["Vehicle", r.vehicleNo || v("n-gate", "VEHICLE NO.")],
    ["Supplier", normalizeSupplierName(r.supplierName)],
    ["Origin", r.origin ?? v("n-verify", "ORIGIN")],
    ["From", r.transfer ? `${r.transfer.sentAs} on ${r.transfer.transferId}` : ""],
    ["Gross (kg)", v("n-gross", "GROSS WT KGS")],
    ["Bags", v("n-unload", "SACS (bags)")],
    ["Unloaded", formatDate(v("n-unload", "DATE OF OFFLOADING"))],
  ] as [string, string][]).filter(([, value]) => value);
}

/**
 * A truck's quality check, filled in on the Quality checks page (14 Dec 2026, user: the QFS Officer opens no truck page). It is
 * the truck page's Quality analysis card as the QFS Officer sees it there, field for field (user, 14 Dec: "the forms are diff"):
 * the whole step, sample and final readings together, the role's own fields open to type, the rest read-only, sent the same way
 * for the Warehouse Incharge's approval (useSubmissionDraft). A truck from the Unit warehouse shows what was dispatched under the
 * reading it is compared with, and the differences below, as on the truck page (contract transferReception).
 */
export function TruckQualityForm({ receiptId, onSent, onCancel }: { receiptId: string; onSent: () => void; onCancel: () => void }) {
  const { receipts, refresh } = useTracking();
  const role = useMe().role;
  // The truck is already loaded with the app's receipts, so the form opens at once; one not among them is read on its own.
  const known = receipts.find((r) => r.id === receiptId);
  const [fetched, setFetched] = useState<ReceiptRecord | undefined>();
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    if (known) return;
    api.getReceipt(receiptId).then(setFetched).catch((e) => setLoadError(e instanceof Error ? e.message : String(e)));
  }, [known, receiptId]);
  const receipt = known ?? fetched;
  const draft = useSubmissionDraft(receipt, role, true);
  // The truck page's field rules, on what is being typed: the usual ranges from the 2026 workbooks, 0–1,000 g per cut-test
  // weight, a final reading far from the sample. They only warn: every value can be sent (contract domain/fieldRules.ts).
  const rules = useFieldRules(receipt, () => {});

  if (!receipt) return <p className="text-[13px] text-warmstone-500">{loadError ?? "Opening the truck…"}</p>;
  const stage = stageById[QFS_STAGE]!;
  const typed = draft.typed.filter((t) => t.stageId === QFS_STAGE);
  const hidden = [...stage.fields.filter((f) => !canSeeField(role, QFS_STAGE, f.n)).map((f) => f.n), ...hiddenOnRecord(receipt, QFS_STAGE)];
  const notes = {
    ...(receipt.transfer ? dispatchedNotes(receipt.transfer, QFS_STAGE) : {}),
    ...submissionNotes(draft, QFS_STAGE, stage.fields.map((f) => f.n)),
  };
  // Compared with what is being typed, so a reading far from the Unit warehouse's shows before it is sent.
  const differences = receipt.transfer ? stageDifferences({ ...receipt, stageData: { ...receipt.stageData, ...draft.values }, transfer: receipt.transfer }, QFS_STAGE) : [];
  const form = (
    <>
      <StageForm
        stage={stage}
        values={draft.values[QFS_STAGE] ?? {}}
        derived={draft.derived[QFS_STAGE]}
        onFieldChange={(label, value) => draft.setField(QFS_STAGE, label, value)}
        readOnly
        editable={draft.existing ? [] : draft.editableIn(QFS_STAGE)}
        issues={rules.issuesOfValues(draft.values, QFS_STAGE)}
        notes={Object.keys(notes).length ? notes : undefined}
        hidden={hidden}
      />
      {receipt.transfer && <TransferDifferences rows={differences} from={receipt.transfer.fromWarehouse} />}
    </>
  );

  return (
    <div className="rounded-xl border border-brand-200 bg-brand-50/40 p-4 space-y-4">
      <dl className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-x-5 gap-y-2">
        {truckFacts(receipt).map(([label, value]) => (
          <div key={label}>
            <dt className="text-[11px] font-bold uppercase tracking-wider text-warmstone-500">{label}</dt>
            <dd className="text-[13px] text-warmstone-900 tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      {draft.existing ? (
        <>
        <p className="text-[13px] text-warmstone-800">
          {draft.existing.status === "rejected"
            ? `Your last form for this truck was rejected${draft.existing.rejectReason ? `: ${draft.existing.rejectReason}` : ""}. The Warehouse Incharge enters it now.`
            : "Your form for this truck is waiting for the Warehouse Incharge's approval."}
        </p>
        {form}
        </>
      ) : (
        <>
          {form}
          {draft.error && <p role="alert" className="text-[12px] text-danger-700">{draft.error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={onCancel}>Close</Button>
            <Button icon="send" disabled={draft.busy || typed.length === 0} onClick={() => void draft.submit(async () => { onSent(); void refresh(); })}>
              {draft.busy ? "Sending…" : "Send for approval"}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
