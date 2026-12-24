import { useRef } from "react";
import { formatDateTime } from "@anagroci/contract/domain/dateFormat";
import { duplicateFicheWarning, TRANSFER_DOCUMENT_TEXT, type TransferDocumentKind, type TransferDocumentView } from "@anagroci/contract/domain/transferDocuments";
import { Card, CardTitle } from "../ui/Card";
import { Button } from "../ui/Button";
import { ErrorNotice, FilePreview, Notice, UploadProgress } from "../receipt/FichePanel";
import type { FicheBusy, FicheError, FicheProgress } from "../../state/useFiche";
import type { TransferDocumentsState } from "../../state/useTransferDocuments";

/**
 * A BKT's two CCA fiches side by side (23 Dec 2026): the source / reference fiche and the new transfer fiche, the same two on the
 * BKT page and on every reception of the truck. Each shows its file, the fiche number read off it, and a warning when that
 * number is recorded anywhere else. Nothing here fills a form.
 */
export function TransferDocumentsCard({ docs, fileUrl, canEdit }: {
  docs: TransferDocumentsState;
  fileUrl: (kind: TransferDocumentKind, version: string) => string;
  /** Upload, replace and read again. False shows what is kept only. */
  canEdit: boolean;
}) {
  return (
    <Card>
      <div className="px-5 pt-4 pb-3 border-b border-warmstone-100">
        <CardTitle>Transfer fiches</CardTitle>
        <p className="text-[12px] text-warmstone-500 mt-0.5">Kept once for this truck: either warehouse can upload them, and both see the same two.</p>
      </div>
      <div className="px-5 pt-4 pb-5">
        {docs.loadError ? (
          <ErrorNotice error={docs.loadError} canRetry busy={false} onRetry={docs.reload} onDismiss={docs.reload} />
        ) : !docs.view ? (
          <p role="status" className="text-[12px] text-warmstone-500">Loading the transfer fiches…</p>
        ) : (
          <div className="grid gap-5 md:grid-cols-2">
            {docs.view.documents.map((d) => (
              <DocumentSlot
                key={d.kind} doc={d} canEdit={canEdit}
                fileUrl={d.document ? fileUrl(d.kind, d.document.uploadedAt) : undefined}
                busy={docs.busy[d.kind] ?? null} progress={docs.progress[d.kind] ?? null} error={docs.errors[d.kind] ?? null}
                onUpload={(f) => void docs.upload(d.kind, f)} onReread={() => void docs.reread(d.kind)}
                onRetry={() => docs.retry(d.kind)} onDismissError={() => docs.dismissError(d.kind)}
              />
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}

function DocumentSlot({ doc, fileUrl, canEdit, busy, progress, error, onUpload, onReread, onRetry, onDismissError }: {
  doc: TransferDocumentView; fileUrl?: string; canEdit: boolean;
  busy: FicheBusy; progress: FicheProgress | null; error: FicheError | null;
  onUpload: (file: File) => void; onReread: () => void; onRetry: () => void; onDismissError: () => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const text = TRANSFER_DOCUMENT_TEXT[doc.kind];
  const file = doc.document;
  const reading = file?.reading ?? null;
  const duplicate = duplicateFicheWarning(doc.ficheNumber, doc.duplicates);
  const pick = () => input.current?.click();

  return (
    <div className="min-w-0 space-y-3">
      <input
        ref={input} type="file" accept="image/*,application/pdf" className="hidden"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) onUpload(f); }}
      />
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h4 className="text-[13px] font-bold text-warmstone-900">{text.title}</h4>
          <p className="text-[12px] text-warmstone-500 mt-0.5">
            {file ? `${file.fileName} · ${formatDateTime(file.uploadedAt)}${file.uploadedBy ? ` · ${file.uploadedBy}` : ""}` : text.hint}
          </p>
        </div>
        {canEdit && busy === null && (
          <Button variant="secondary" icon="upload" onClick={pick}>{file ? "Replace fiche" : "Upload fiche"}</Button>
        )}
      </div>

      {error && <ErrorNotice error={error} canRetry={canEdit} busy={busy !== null} onRetry={onRetry} onDismiss={onDismissError} />}
      {progress && <UploadProgress progress={progress} />}

      {!file ? (
        !progress && (
          <div className="flex items-center gap-3 p-4 border border-dashed border-warmstone-300 rounded-2xl bg-warmstone-50/60">
            <span aria-hidden="true" className="material-symbols-outlined text-[28px] text-warmstone-400">document_scanner</span>
            <p className="text-[12px] text-warmstone-500">{canEdit ? "Not uploaded yet. A photo or a PDF scan." : "Not uploaded yet."}</p>
          </div>
        )
      ) : (
        <>
          {busy === "read" ? (
            <p role="status" className="flex items-center gap-2 text-[13px] text-warmstone-700">
              <span aria-hidden="true" className="material-symbols-outlined text-[18px] animate-spin">progress_activity</span>
              Reading the fiche…
            </p>
          ) : file.readError ? (
            <Notice text={file.readError} action={canEdit ? <Button variant="secondary" icon="refresh" onClick={onReread}>Read again</Button> : null} />
          ) : !reading ? (
            <Notice text="This fiche hasn't been read yet." action={canEdit ? <Button variant="secondary" icon="refresh" onClick={onReread}>Read the fiche</Button> : null} />
          ) : !reading.isCcaTransferFiche ? (
            <Notice text="This isn't a CCA Fiche de Transfert, so no number was read. Check you uploaded the right document." />
          ) : (
            <p className="text-[13px] text-warmstone-800">
              Fiche number <span className="font-medium text-warmstone-900 tabular-nums">{doc.ficheNumber || "-"}</span>
              {!doc.ficheNumber && <span className="text-warmstone-500"> · couldn't be read</span>}
            </p>
          )}
          {duplicate && busy === null && (
            <p role="status" className="flex items-start gap-1.5 text-[12px] font-semibold text-ambernut-700">
              <span aria-hidden="true" className="material-symbols-outlined text-[16px]">warning</span>{duplicate}
            </p>
          )}
          <FilePreview url={fileUrl} mimeType={file.mimeType} fileName={file.fileName} />
        </>
      )}
    </div>
  );
}
