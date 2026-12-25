import { useRef, useState, type ReactNode } from "react";
import { formatDateTime } from "@anagroci/contract/domain/dateFormat";
import { numberOnFiche, TRANSFER_DOCUMENT_TEXT, type TransferDocumentKind } from "@anagroci/contract/domain/transferDocuments";
import { api } from "../../repository/api";
import type { TransferDocumentsState } from "../../state/useTransferDocuments";
import type { TransferFicheNumber } from "../../state/useTransferFicheNumbers";
import { ErrorNotice, FilePreview, Notice, UploadProgress } from "../receipt/FichePanel";
import { Button } from "../ui/Button";
import { Field, Input, type FieldProblem } from "../ui/Input";
import { Modal } from "../ui/Modal";
import { LockedField } from "./LockedField";

/**
 * One of a BKT's two CCA fiches, small enough to sit in a form (24 Dec 2026): its number, which an upload fills in and which can be
 * typed when the fiche can't be scanned, and its file as one line that opens on a click. Locked (`canEdit` false), only those two show:
 * what is wrong with a number or a reading is said where it can be put right.
 */
export function TransferFicheField({ transferId, kind, fiche, docs, canEdit, required, problem, action }: {
  transferId: string;
  kind: TransferDocumentKind;
  fiche: TransferFicheNumber;
  docs: TransferDocumentsState;
  canEdit: boolean;
  required?: boolean;
  /** What the form around it says is wrong (nothing entered), shown when the number itself has no problem. */
  problem?: FieldProblem;
  /** Beside the upload button, such as saving the number typed. */
  action?: ReactNode;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const text = TRANSFER_DOCUMENT_TEXT[kind];
  const file = fiche.doc?.document ?? null;
  const fileUrl = file ? api.transferDocumentFileUrl(transferId, kind, file.uploadedAt) : undefined;
  const busy = docs.busy[kind] ?? null;
  const progress = docs.progress[kind] ?? null;
  const error = docs.errors[kind] ?? null;
  const read = numberOnFiche(file?.reading);
  const shown = fiche.problem ?? problem;
  const readAgain = (label: string) => <Button variant="secondary" icon="refresh" onClick={fiche.reread}>{label}</Button>;

  return (
    <div className="min-w-0 space-y-2">
      {!canEdit ? <LockedField label={text.title} value={fiche.value} /> : <Field label={`${text.title}${required ? " *" : ""}`} problem={shown} hint={fiche.match ?? text.hint}>
        <Input
          id={`fiche-${kind}`} inputMode="numeric" autoComplete="off" placeholder="Fiche number"
          aria-invalid={shown?.soft === false} value={fiche.value} onChange={(e) => fiche.change(e.target.value)}
        />
      </Field>}

      <input
        ref={picker} type="file" accept="image/*,application/pdf" className="hidden" aria-label={`${text.title}: photo or PDF`}
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) fiche.upload(f); }}
      />
      {file && !progress && (
        <div className="flex items-center gap-2 rounded-xl border border-warmstone-200 bg-warmstone-50 px-3 py-2">
          <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-warmstone-500">description</span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13px] font-medium text-warmstone-800" title={file.fileName}>{file.fileName}</p>
            <p className="truncate text-[11px] text-warmstone-500">{formatDateTime(file.uploadedAt)}{file.uploadedBy ? ` · ${file.uploadedBy}` : ""}</p>
          </div>
          <button type="button" onClick={() => setOpen(true)} className="shrink-0 text-[12px] font-semibold text-brand-700 hover:text-brand-800">View</button>
        </div>
      )}
      {canEdit && !progress && (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" icon="upload" disabled={busy !== null} onClick={() => picker.current?.click()}>{file ? "Replace fiche" : "Upload fiche"}</Button>
          {action}
        </div>
      )}

      {progress && <UploadProgress progress={progress} />}
      {error && <ErrorNotice error={error} canRetry={canEdit} busy={busy !== null} onRetry={fiche.retry} onDismiss={() => docs.dismissError(kind)} />}
      {!canEdit && !file && <p className="text-[12px] text-warmstone-500">No photo or PDF uploaded.</p>}
      {canEdit && file && busy === null && !progress && (
        file.readError ? <Notice text={file.readError} action={readAgain("Read again")} />
          : !file.reading ? <Notice text="This fiche hasn't been read yet." action={readAgain("Read the fiche")} />
          : !file.reading.isCcaTransferFiche ? <Notice text="This isn't a CCA Fiche de Transfert, so no number was read. Check you uploaded the right document." />
          : !read ? <Notice text="The number couldn't be read. Type it in the box above." />
          : fiche.number !== read ? <Notice text={`The file says ${read}. Check which one is right.`} /> : null
      )}
      {open && file && (
        <Modal wide title={text.title} onClose={() => setOpen(false)}>
          <FilePreview url={fileUrl} mimeType={file.mimeType} fileName={file.fileName} />
        </Modal>
      )}
    </div>
  );
}
