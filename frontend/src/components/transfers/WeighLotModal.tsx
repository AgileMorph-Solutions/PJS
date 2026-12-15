import { useState, type FormEvent } from "react";
import {
  TRANSFER_CUT_GRAMS, binDrawProblem, hasTypedKor, lotNetKg, lotWeighingProblems, readNumber, shareByBags, SUGGESTED_KG_PER_BAG, suggestedScaleWeightKg,
  type FieldProblem, type LotWeighingDraft,
} from "@anagroci/contract/domain/transferLot";
import { TransferCutTestInputs } from "./TransferCutTestInputs";
import type { TransferLot } from "@anagroci/contract/types/receipt";
import type { QualitySubmissionView } from "@anagroci/contract/domain/qualityChecks";
import { formatDateTime } from "@anagroci/contract/domain/dateFormat";
import { QualityDecision } from "../quality/QualityDecision";
import { formatKg } from "../production/batchUi";
import { Button } from "../ui/Button";
import { Field, Input, ProblemText } from "../ui/Input";
import { Modal } from "../ui/Modal";

const asText = (x: number | null) => (x === null ? "" : String(x));

/**
 * "Record weight" for a lot: what the scale read once its bags were weighed together, and its moisture, nut count and cut test
 * (KOR worked out from it, 14 Dec 2026).
 * The net and each Bin's share by bags are shown as worked out, never typed. A Bin going below what its stock shows is a
 * warning only; a value that can't be right is red and stops the save (contract lotWeighingProblems).
 */
export function WeighLotModal({ lot, binKg, saving, pending: waiting, onSave, onSendToQfs, onTakeBack, onDecided, onClose }: {
  lot: TransferLot;
  /** Stock each Bin shows now, by code; a Bin not in it isn't known yet. The lot's own share is already out of it when it was weighed before. */
  binKg: ReadonlyMap<string, number>;
  saving: boolean;
  onSave: (d: LotWeighingDraft) => Promise<boolean>;
  /** Sends the quality to the QFS team, saving a weight typed here first (blank: none to save). */
  onSendToQfs: (grossWeightKg: string) => Promise<boolean>;
  /** Takes the lot back from the QFS team (its request, by id), so the quality can be filled in here. */
  onTakeBack: (requestId: number) => Promise<boolean>;
  /** The QFS Officer's quality for this lot, sent and waiting for approval: shown filled in, approved or rejected here. */
  pending?: QualitySubmissionView;
  /** After the QFS Officer's quality is approved or rejected here: the lots are read again. */
  onDecided: () => void | Promise<unknown>;
  onClose: () => void;
}) {
  const [d, setD] = useState<LotWeighingDraft>({
    grossWeightKg: asText(lot.grossWeightKg), moisture: asText(lot.moisture), nutCount: asText(lot.nutCount),
    ...Object.fromEntries(TRANSFER_CUT_GRAMS.map((k) => [k, asText(lot.cutTest[k])])),
  });
  const [tried, setTried] = useState(false);
  // Once Approve or Reject is pressed, the check stays on screen until the window closes: the live update that takes it off
  // the waiting list can come before the server's answer, and the window must not fall back to the lot as it was before.
  const [deciding, setDeciding] = useState<QualitySubmissionView | null>(null);
  const pending = waiting ?? deciding ?? undefined;
  // The QFS Officer's quality, sent for approval (14 Dec 2026, user): it fills the form the moment it arrives (the approvals
  // list follows the live updates), read-only, since what is approved is what they sent. Approve or Reject is right below it;
  // the window's own save then keeps the weight only, never these values, so they reach the lot through the approval alone.
  const qfs = pending ? Object.fromEntries(Object.entries(pending.values).filter(([k]) => k !== "kor")) : null;
  const shownQuality = qfs ? { ...d, moisture: "", nutCount: "", ...Object.fromEntries(TRANSFER_CUT_GRAMS.map((k) => [k, ""])), ...qfs } : d;
  // A lot from before the cut test keeps its typed KOR while no grams are given, so its weight can still be corrected.
  const typedKor = hasTypedKor(lot);
  const problems = lotWeighingProblems(shownQuality as LotWeighingDraft, lot.bags, typedKor);
  const shown = (key: string): FieldProblem | undefined => (tried || String((shownQuality as LotWeighingDraft)[key as keyof LotWeighingDraft] ?? "").trim() || key === "shellG" ? problems[key] : undefined);
  const blocked = Object.values(problems).some((p) => !p.soft);

  const gross = problems.grossWeightKg?.soft === false ? null : readNumber(d.grossWeightKg);
  const net = lotNetKg(gross, lot.bags);
  const shares = shareByBags(net, lot.bins.map((b) => b.bags));
  // A re-weighing replaces the earlier one: that share is already off the Bin's stock, so it is put back before comparing.
  // Undefined while the Bin's stock hasn't loaded: then nothing is compared, rather than a Bin read as empty.
  const available = (code: string, i: number) => (binKg.has(code) ? binKg.get(code)! + (lot.bins[i]?.netKg ?? 0) : undefined);

  // A full bag weighs about 81 kg on the scale (80 kg of RCN and its 1 kg bag): offered, never forced (user, 24 Nov 2026).
  const suggested = suggestedScaleWeightKg(lot.bags);

  // Where the lot's quality stands (14 Dec 2026, user: "handle all cases"), one state at a time:
  // - left:     on a truck or put back: its quality left with it, nothing to send or decide.
  // - approve:  the QFS Officer's check waits for this person: their values, read-only, with Approve and Reject.
  // - with_qfs: sent to the QFS team, nothing back yet: a red "Sent to QFS team" button that takes it back. The boxes are
  //             read-only meanwhile, so the quality comes from one person: take it back to fill it in here.
  // - recorded: the lot has its quality (approved, or recorded here): corrected here, or sent to the QFS team to measure
  //             again, which empties it first (user, 14 Dec 2026: a wrong quality must never be a dead end).
  // - open:     no quality yet: fill it in here, or "Send to QFS team".
  // A rejected check leaves the lot sent: it is with_qfs again, for the QFS Officer to measure again.
  const hasQuality = lot.moisture !== null || lot.kor !== null || lot.nutCount !== null;
  const qualityState = lot.pieces.length > 0 || lot.returns.length > 0 ? "left"
    : pending ? "approve"
    : lot.qualityAsked ? "with_qfs"
    : hasQuality ? "recorded"
    : "open";
  async function takeBack() {
    if (!lot.qualityAsked) return;
    if (!window.confirm(`Take ${lot.lotNo} back from the QFS team? It leaves their Quality checks list, and you can fill in its quality here.`)) return;
    await onTakeBack(lot.qualityAsked.id);
  }
  const recordedText = [
    lot.moisture !== null && `moisture ${lot.moisture} %`, lot.nutCount !== null && `nut count ${lot.nutCount}`, lot.kor !== null && `KOR ${lot.kor}`,
  ].filter(Boolean).join(", ");
  // Every quality box emptied on a lot that has its quality: a save keeps what is recorded (a blank box is "not given", never
  // "erase"), so the window says so, and how to have it measured again.
  const qualityKeys = ["moisture", "nutCount", ...TRANSFER_CUT_GRAMS] as const;
  const emptied = qualityState === "recorded" && qualityKeys.every((k) => !String(d[k as keyof LotWeighingDraft] ?? "").trim());
  async function sendToQfs() {
    const typedWeight = d.grossWeightKg.trim();
    if (typedWeight && problems.grossWeightKg && !problems.grossWeightKg.soft) { setTried(true); return; }
    if (qualityState === "recorded" && !window.confirm(`Send ${lot.lotNo} to the QFS team to measure again? Its recorded quality (${recordedText || "its cut test"}) is cleared, and the lot waits for the QFS Officer's, approved, before it loads.`)) return;
    // The weight already saved isn't weighed again: only a new or changed one is sent.
    if (await onSendToQfs(typedWeight === asText(lot.grossWeightKg) ? "" : typedWeight)) onClose();
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTried(true);
    if (!blocked && (await onSave(qualityState === "approve" || qualityState === "with_qfs" ? { grossWeightKg: d.grossWeightKg, moisture: "", nutCount: "" } : d))) onClose();
  }

  const section = "space-y-3 pt-5 first:pt-0 border-t border-warmstone-100 first:border-t-0";
  const eyebrow = "text-[11px] font-bold uppercase tracking-wider text-warmstone-500";

  return (
    <Modal title={`Weight & quality · ${lot.lotNo}`} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-5" noValidate>
        <section className={section}>
          <div>
            <h3 className={eyebrow}>Weight</h3>
            <p className="text-[12px] text-warmstone-500 tabular-nums">{lot.bags.toLocaleString("en-US")} bags, weighed together.</p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
            <div>
              <Field label="Weight on the scale (kg) *" problem={shown("grossWeightKg")}>
                <Input
                  numeric aria-invalid={Boolean(shown("grossWeightKg"))} placeholder={String(suggested)}
                  value={d.grossWeightKg} onChange={(e) => setD({ ...d, grossWeightKg: e.target.value })}
                />
              </Field>
              {!shown("grossWeightKg") && (
                <p className="mt-1 text-[12px] text-warmstone-500 tabular-nums">
                  Suggested: <span className="font-semibold text-warmstone-800">{suggested.toLocaleString("en-US")} kg</span>{" "}
                  ({lot.bags.toLocaleString("en-US")} bags × {SUGGESTED_KG_PER_BAG} kg, the bag included){" · "}
                  <button type="button" className="font-semibold text-brand-700 hover:text-brand-800" onClick={() => setD({ ...d, grossWeightKg: String(suggested) })}>Use it</button>
                </p>
              )}
            </div>
            <div className="rounded-xl bg-warmstone-50 border border-warmstone-200 px-4 py-3">
              <span className="block text-[11px] font-semibold text-warmstone-500">Net weight (worked out)</span>
              <span className="block text-xl font-bold tracking-tight tabular-nums text-warmstone-900">{net === null ? "-" : formatKg(net)}</span>
            </div>
          </div>
        </section>

        <section className={section}>
          <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className={eyebrow}>Quality</h3>
            {/* The QFS Officer's to measure (26 Nov 2026): left blank, they send it from Quality checks, and the lot loads once it's approved. */}
            <p className="text-[12px] text-warmstone-500">
              {qualityState === "approve" && pending ? (
                <>Measured by <span className="font-semibold text-warmstone-800">{pending.submittedBy ?? "the QFS Officer"}</span> on {formatDateTime(pending.submittedAt)},
                waiting for your approval. Approve it and the lot has its quality; reject it and the QFS Officer measures again (or take it back after rejecting, to fill it in yourself).</>
              ) : qualityState === "with_qfs" && lot.qualityAsked ? (
                <>Sent to the QFS team by <span className="font-semibold text-warmstone-800">{lot.qualityAsked.by ?? "the Warehouse Incharge"}</span> on {formatDateTime(lot.qualityAsked.since)}.
                The QFS Officer measures it and sends it to you for approval. Take it back to fill it in yourself.</>
              ) : qualityState === "recorded" ? "Recorded. Correct it here, or send it to the QFS team to measure it again."
              : qualityState === "left" ? "The lot is on a truck or put back: its quality left with it."
              : "Fill it in here, or send it to the QFS team: the QFS Officer measures it and sends it to you for approval. A weight typed above is saved. The lot goes on a truck once it has its quality."}
            </p>
            {emptied && (
              <p role="status" className="mt-1 rounded-lg bg-ambernut-50 border border-ambernut-200 px-3 py-2 text-[12px] text-warmstone-800">
                You emptied the quality boxes. Saving keeps the recorded quality ({recordedText || "its cut test"}). To have it measured again, use Send to QFS team.
              </p>
            )}
            {typedKor && <p className="text-[12px] text-warmstone-500">This lot's KOR ({lot.kor}) was typed before the cut test. It stays until the grams are entered.</p>}
          </div>
          {(qualityState === "open" || qualityState === "recorded") && (
            <Button variant="secondary" icon="send" disabled={saving} onClick={() => void sendToQfs()}>
              {qualityState === "recorded" ? "Send to QFS team to measure again" : "Send to QFS team"}
            </Button>
          )}
          {qualityState === "with_qfs" && (
            <Button variant="danger" icon="undo" disabled={saving} title="Take it back from the QFS team" onClick={() => void takeBack()}>Sent to QFS team · Take back</Button>
          )}
          </div>
          <TransferCutTestInputs values={shownQuality} onChange={(k, v) => setD({ ...d, [k]: v })} problemOf={shown} required={false} readOnly={qualityState === "approve" || qualityState === "with_qfs"} />
          {pending && (
            <div className="rounded-xl border border-ambernut-200 bg-ambernut-50 p-4">
              <QualityDecision key={pending.id} id={pending.id} approveLabel="Approve the quality" onPress={() => setDeciding(pending)} onDecided={onDecided} />
            </div>
          )}
        </section>

        <section className={section}>
          <h3 className={eyebrow}>Taken from the Bins</h3>
          <div className="rounded-xl border border-warmstone-200 overflow-hidden">
            <table className="w-full text-[13px] tabular-nums">
              <thead className="bg-warmstone-50 text-[11px] font-bold uppercase tracking-wider text-warmstone-500">
                <tr>
                  <th className="px-3 py-2 text-left">Bin</th>
                  <th className="px-3 py-2 text-right">Bags</th>
                  <th className="px-3 py-2 text-right">Net share</th>
                  <th className="px-3 py-2 text-right">In the Bin now</th>
                </tr>
              </thead>
              <tbody>
                {lot.bins.map((b, i) => {
                  const inBin = available(b.binCode, i);
                  const warn = inBin === undefined ? undefined : binDrawProblem(inBin, shares[i] ?? null);
                  return (
                    <tr key={b.binCode} className="border-t border-warmstone-100 align-top text-warmstone-800">
                      <td className="px-3 py-2">
                        <span className="font-medium">{b.binCode}</span>
                        {warn && <ProblemText problem={warn} />}
                      </td>
                      <td className="px-3 py-2 text-right">{b.bags.toLocaleString("en-US")}</td>
                      <td className="px-3 py-2 text-right">{shares[i] === null || shares[i] === undefined ? "-" : formatKg(shares[i]!)}</td>
                      <td className="px-3 py-2 text-right text-warmstone-500">{inBin === undefined ? "-" : formatKg(Math.max(inBin, 0))}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        <div className="flex justify-end gap-3 pt-4 border-t border-warmstone-100">
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" icon="scale" disabled={saving || (tried && blocked)}>{pending ? "Save the weight" : "Save weight & quality"}</Button>
        </div>
      </form>
    </Modal>
  );
}
