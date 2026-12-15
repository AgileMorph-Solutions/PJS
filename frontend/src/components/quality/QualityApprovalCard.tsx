import { useState } from "react";
import { QualityDecision } from "./QualityDecision";
import {
  DRYING_DECISION_LABELS, QUALITY_SUBMISSION_INFO, type QualitySubmissionView,
} from "@anagroci/contract/domain/qualityChecks";
import { binsAtSite } from "@anagroci/contract/domain/binNumber";
import { formatDateTime } from "@anagroci/contract/domain/dateFormat";
import { TRANSFER_CUT_LABELS } from "@anagroci/contract/domain/transferLot";
import { TransferCutFigures } from "../transfers/TransferCutTestInputs";
import { useTracking } from "../../state/TrackingContext";
import { Field } from "../ui/Input";
import { SearchSelect } from "../ui/SearchSelect";
import { QualitySectionTag } from "./QualitySectionTag";

/** How a submitted reading is named on the card: the drying form's keys without their before/after prefix. */
const LABELS: Record<string, string> = {
  Moisture: "Moisture (%)", NutCount: "Nut count", Kor: "KOR", GoodKernelG: "Good kernel (g)", ImmatureG: "Immature (g)", SpottedG: "Spotted (g)",
  RejectionG: "Rejection (g)", VoidG: "Void (g)", OilG: "Oil (g)", ShellG: "Shell (g)",
  moisture: "Moisture (%)", kor: "KOR", nutCount: "Nut count", destinationBin: "New Bin", btmNo: "BTM",
  ...TRANSFER_CUT_LABELS,
};
const labelOf = (k: string) => LABELS[k] ?? LABELS[k.replace(/^(input|output)/, "")] ?? k;

/**
 * A QFS Officer's drying or transfer lot check, for the Warehouse Incharge to approve or reject (26 Nov 2026). It says
 * which section it is from and what it is about, as the QFS Officer's list does. A drying that passed goes into a new Bin:
 * when the QFS Officer didn't name one, the Incharge chooses it here, since where the RCN goes is the warehouse's decision.
 */
export function QualityApprovalCard({ submission: q }: { submission: QualitySubmissionView }) {
  const { masters } = useTracking();
  const [bin, setBin] = useState("");
  const needsBin = q.kind === "drying_after" && q.values.decision === "pass";
  const bins = binsAtSite(masters.binInfo ?? [], masters.warehouses, masters.aliases, q.warehouse);

  const readings = Object.entries(q.values).filter(([k]) => k !== "decision");
  return (
    <div className="bg-white border border-warmstone-200 rounded-2xl shadow-xs p-5 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <QualitySectionTag section={q.section} />
        <span className="text-[13px] font-bold text-warmstone-900">{QUALITY_SUBMISSION_INFO[q.kind].title}</span>
        <span className="text-[12px] text-warmstone-500 ml-auto">{q.submittedBy} · {formatDateTime(q.submittedAt)}</span>
      </div>
      <p className="text-[13px] text-warmstone-800">{q.reference}</p>
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-2 text-[13px]">
        {readings.map(([k, v]) => (
          <div key={k}><dt className="text-[12px] text-warmstone-500">{labelOf(k)}</dt><dd className="font-semibold text-warmstone-900 tabular-nums">{v}</dd></div>
        ))}
        {q.values.decision && (
          <div className="col-span-2"><dt className="text-[12px] text-warmstone-500">Result</dt><dd className="font-semibold text-warmstone-900">{DRYING_DECISION_LABELS[q.values.decision as keyof typeof DRYING_DECISION_LABELS] ?? q.values.decision}</dd></div>
        )}
      </dl>
      {/* A transfer lot's cut test (14 Dec 2026): what the lot will carry once approved, worked out as the form showed it. */}
      {q.kind === "transfer_lot" && q.values.goodKernelG && <TransferCutFigures values={q.values} />}
      {needsBin && !q.values.destinationBin && (
        <div className="max-w-xs">
          <Field label="New Bin" hint="Where the dried RCN goes. Leave it if it was chosen when the RCN came back.">
            <SearchSelect id={`quality-bin-${q.id}`} value={bin} options={bins} placeholder="Choose the new Bin…" onChange={setBin} />
          </Field>
        </div>
      )}
      <QualityDecision id={q.id} approveBody={() => (bin ? { destinationBin: bin } : {})} />
    </div>
  );
}

