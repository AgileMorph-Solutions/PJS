import { useState, type FormEvent } from "react";
import { correctionChanges } from "@anagroci/contract/domain/receptionCorrection";
import { formatDateTime } from "@anagroci/contract/domain/dateFormat";
import { Card, CardTitle } from "../ui/Card";
import { Button } from "../ui/Button";
import { Field, inputClass } from "../ui/Input";
import { Modal } from "../ui/Modal";
import { Pill } from "../ui/Pill";
import { CorrectionChanges } from "./CorrectionChanges";
import type { CorrectionDraft } from "./useCorrectionDraft";

const STATUS: Record<string, { label: string; tone: string }> = {
  submitted: { label: "Waiting for approval", tone: "decision" },
  approved: { label: "Approved", tone: "entry" },
  rejected: { label: "Rejected", tone: "gap" },
};

/**
 * Price Approval's way to correct a truck's reception details (25 Dec 2026), above its stage cards: start a correction, change
 * the values in the cards below, then send them with the reason to the Warehouse Incharge, who approves or rejects. Shows the
 * correction waiting, or how the last one was decided.
 */
export function CorrectionCard({ correction }: { correction: CorrectionDraft }) {
  const [sending, setSending] = useState(false);
  const { editing, changes, issues, stops, waiting, latest, busy, error, approver } = correction;
  if (!correction.enabled) return null;
  const decided = !waiting && latest && latest.status !== "submitted" ? latest : undefined;
  const status = waiting ? STATUS.submitted : decided ? STATUS[decided.status] : undefined;

  return (
    <Card highlight={editing}>
      <div className="flex flex-wrap items-center gap-3 px-5 pt-4 pb-3">
        <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-brand-700">edit_note</span>
        <div className="min-w-0 flex-1"><CardTitle>Correct reception details</CardTitle></div>
        {status && <Pill tone={status.tone} label={status.label} />}
      </div>

      <div className="px-5 pb-5 space-y-4">
        {waiting ? (
          <>
            <p role="status" className="text-[13px] text-warmstone-800">
              Sent {formatDateTime(waiting.submittedAt)} to {approver}. Nothing on the truck changes until it is approved.
            </p>
            <CorrectionChanges changes={correctionChanges(waiting.previousValues ?? {}, waiting.values)} />
            {waiting.message && <p className="text-[13px] text-warmstone-800"><span className="font-semibold">Your reason:</span> {waiting.message}</p>}
          </>
        ) : editing ? (
          <>
            <p className="text-[13px] text-warmstone-800">
              Change the recorded values in the steps below: arrival, documents, weighing, unloading, net weight and GRN. An empty field can't be filled in here: the Warehouse Incharge enters it. The price is set on its own, in the GRN step.
            </p>
            {changes.length > 0
              ? <CorrectionChanges changes={changes} issues={issues} />
              : <p className="text-[12px] text-warmstone-500">Nothing changed yet.</p>}
            {stops.length > 0 && (
              <p role="alert" className="text-[12px] text-danger-700">Fix the values in red before sending: they can't be right.</p>
            )}
            <div className="flex flex-wrap items-center justify-end gap-2">
              <p className="min-w-0 flex-1 text-[12px] text-warmstone-500">Goes to {approver} for approval.</p>
              <Button variant="secondary" onClick={correction.cancel}>Discard correction</Button>
              <Button icon="send" disabled={!changes.length || stops.length > 0} onClick={() => setSending(true)}>
                Send for approval{changes.length ? ` (${changes.length})` : ""}
              </Button>
            </div>
          </>
        ) : (
          <>
            {decided && (
              <p role="status" className={`text-[13px] ${decided.status === "rejected" ? "text-danger-700" : "text-success-700"}`}>
                Your last correction was {decided.status}{decided.reviewedBy ? ` by ${decided.reviewedBy}` : ""}
                {decided.reviewedAt ? ` on ${formatDateTime(decided.reviewedAt)}` : ""}{decided.rejectReason ? `: ${decided.rejectReason}` : "."}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <p className="min-w-0 flex-1 text-[12px] text-warmstone-500">
                Found a wrong value on this truck's reception? Correct it here: {approver} approves it before it changes, and the change is kept with your reason.
              </p>
              <Button variant="secondary" icon="edit" onClick={correction.start}>Correct reception details</Button>
            </div>
          </>
        )}
        {error && !sending && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
      </div>

      {sending && <SendCorrectionModal correction={correction} busy={busy} error={error} onClose={() => setSending(false)} />}
    </Card>
  );
}

function SendCorrectionModal({ correction, busy, error, onClose }: { correction: CorrectionDraft; busy: boolean; error: string | null; onClose: () => void }) {
  const [message, setMessage] = useState("");
  const [tried, setTried] = useState(false);
  const missing = !message.trim();

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (!missing && (await correction.send(message))) onClose();
  }

  return (
    <Modal title="Send correction for approval" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4" noValidate>
        <CorrectionChanges changes={correction.changes} issues={correction.issues} />
        <Field
          label="Why is this correction needed? *"
          hint={`Read by ${correction.approver} before approving. It is kept with the change, in the truck's history.`}
          problem={tried && missing ? { message: "Write the reason for the correction.", soft: false } : undefined}
        >
          <textarea
            rows={3} value={message} onChange={(e) => setMessage(e.target.value)} aria-invalid={tried && missing}
            placeholder="For example: the weighbridge ticket shows a different loaded weight" className={inputClass}
          />
        </Field>
        {error && <p role="alert" className="text-[12px] text-danger-700">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Keep editing</Button>
          <Button type="submit" icon="send" disabled={busy}>{busy ? "Sending…" : `Send to the ${correction.warehouse} Warehouse Incharge`}</Button>
        </div>
      </form>
    </Modal>
  );
}
