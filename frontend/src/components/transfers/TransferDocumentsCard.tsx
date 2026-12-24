import { useState } from "react";
import type { TransferDocumentKind } from "@anagroci/contract/domain/transferDocuments";
import { Button } from "../ui/Button";
import { Card, CardTitle } from "../ui/Card";
import type { FieldProblem } from "../ui/Input";
import { ErrorNotice } from "../receipt/FichePanel";
import type { TransferDocumentsState } from "../../state/useTransferDocuments";
import { useTransferFicheNumbers } from "../../state/useTransferFicheNumbers";
import { TransferFicheField } from "./TransferFicheField";

/**
 * A BKT's two CCA fiches once the truck has left (23 Dec 2026): the same two under Edit BKT and on every reception of the truck,
 * where either warehouse can add or correct one. Before that they are step 1 of the dispatch form (DispatchForm).
 */
export function TransferDocumentsCard({ transferId, docs, canEdit }: {
  transferId: string;
  docs: TransferDocumentsState;
  /** Upload, replace, type the number. False shows what is kept only. */
  canEdit: boolean;
}) {
  const fiches = useTransferFicheNumbers(docs, transferId);
  const [saving, setSaving] = useState<TransferDocumentKind | null>(null);
  // Said under its box until the number is changed: which number was refused, and why.
  const [refused, setRefused] = useState<{ kind: TransferDocumentKind; value: string; message: string } | null>(null);

  async function save(kind: TransferDocumentKind) {
    const { value } = fiches[kind];
    setSaving(kind); setRefused(null);
    try { await docs.saveNumber(kind, value); } catch (e) { setRefused({ kind, value, message: e instanceof Error ? e.message : String(e) }); } finally { setSaving(null); }
  }

  const field = (kind: TransferDocumentKind) => {
    const fiche = fiches[kind];
    const problem: FieldProblem | undefined = refused?.kind === kind && refused.value === fiche.value ? { message: refused.message, soft: false } : undefined;
    return (
      <TransferFicheField
        transferId={transferId} kind={kind} fiche={fiche} docs={docs} canEdit={canEdit} problem={problem}
        action={fiche.dirty && <Button icon="save" disabled={saving !== null || fiche.problem?.soft === false} onClick={() => void save(kind)}>{saving === kind ? "Saving…" : "Save number"}</Button>}
      />
    );
  };

  return (
    <Card>
      <div className="px-5 pt-4 pb-3 border-b border-warmstone-100">
        <CardTitle>Transfer fiches</CardTitle>
        <p className="text-[12px] text-warmstone-500 mt-0.5">Kept once for this truck: both warehouses see the same two.</p>
      </div>
      <div className="px-5 pt-4 pb-5">
        {docs.loadError ? (
          <ErrorNotice error={docs.loadError} canRetry busy={false} onRetry={docs.reload} onDismiss={docs.reload} />
        ) : !docs.view ? (
          <p role="status" className="text-[12px] text-warmstone-500">Loading the transfer fiches…</p>
        ) : (
          <div className="grid gap-5 md:grid-cols-2">{field("source")}{field("transfer")}</div>
        )}
      </div>
    </Card>
  );
}
