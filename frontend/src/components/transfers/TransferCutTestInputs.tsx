import {
  TRANSFER_CUT_GRAMS, TRANSFER_CUT_LABELS, TRANSFER_KOR_GRAMS, transferCutFigures, type FieldProblem, type TransferLotQualityDraft,
} from "@anagroci/contract/domain/transferLot";
import { Field, Input } from "../ui/Input";
import { FigureTiles } from "../ui/FigureTiles";

/**
 * A transfer lot's quality (14 Dec 2026): moisture, nut count and the cut test of a 1000 g sample, as the Bouaké dispatch
 * sheet records it, with KOR, SHOT, FOT and the two yields worked out below (contract transferCutFigures), never typed. The
 * QFS Officer's form and the Incharge's "Record weight" both use it, so the two read the same.
 */
export function TransferCutTestInputs({ values, onChange, problemOf, required, readOnly = false }: {
  values: TransferLotQualityDraft;
  onChange: (key: keyof TransferLotQualityDraft, value: string) => void;
  /** The problem to show under a box, if any (the caller decides when one shows). */
  problemOf: (key: string) => FieldProblem | undefined;
  /** Marks moisture, nut count and the three grams KOR needs with a star. */
  required: boolean;
  /** Shows the values without letting them be changed: a QFS Officer's check waiting for approval. */
  readOnly?: boolean;
}) {
  const star = (on: boolean) => (required && on ? " *" : "");
  const box = (key: keyof TransferLotQualityDraft, label: string, opts: { hint?: string; whole?: boolean; needed?: boolean } = {}) => (
    <Field key={key} label={`${label}${star(opts.needed ?? false)}`} hint={opts.hint} problem={problemOf(key)}>
      <Input
        numeric inputMode={opts.whole ? "numeric" : "decimal"} aria-invalid={Boolean(problemOf(key) && !problemOf(key)!.soft)}
        value={values[key] ?? ""} onChange={(e) => onChange(key, e.target.value)} readOnly={readOnly}
      />
    </Field>
  );
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {box("moisture", "Moisture (%)", { needed: true })}
        {box("nutCount", "Nut count", { hint: "Nuts in 1 kg.", whole: true, needed: true })}
      </div>
      <div className="rounded-xl border border-warmstone-200 p-4 space-y-3">
        <div>
          <h4 className="text-[13px] font-bold text-warmstone-900">Cut test</h4>
          <p className="text-[12px] text-warmstone-500">Cut a 1000 g sample and weigh each part in grams. KOR needs good kernel, immature and spotted.</p>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {TRANSFER_CUT_GRAMS.map((k) => box(k, TRANSFER_CUT_LABELS[k], { needed: (TRANSFER_KOR_GRAMS as readonly string[]).includes(k) }))}
        </div>
        <TransferCutFigures values={values} />
      </div>
    </div>
  );
}

/** KOR, SHOT, FOT and the two yields of a cut test, worked out (contract transferCutFigures): "-" until their grams are in. */
export function TransferCutFigures({ values }: { values: Parameters<typeof transferCutFigures>[0] }) {
  const f = transferCutFigures(values);
  const lbs = (n: number | null) => (n === null ? "-" : n.toFixed(2));
  const pct = (n: number | null) => (n === null ? "-" : `${n.toFixed(1)} %`);
  return (
    <div>
      <p className="text-[12px] font-semibold text-warmstone-700 mb-1.5">Worked out</p>
      <FigureTiles items={[
        ["KOR (lbs)", lbs(f.kor)], ["SHOT (lbs)", lbs(f.shot)], ["FOT (lbs)", lbs(f.fot)],
        ["Useful kernel yield %", pct(f.usefulYieldPct)], ["Total yield %", pct(f.totalYieldPct)],
      ]} />
    </div>
  );
}
