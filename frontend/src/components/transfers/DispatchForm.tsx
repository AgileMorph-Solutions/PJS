import { useMemo, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ficheOriginHint } from "@anagroci/contract/domain/fiche";
import { TRANSFER_FICHE_MISSING } from "@anagroci/contract/domain/transferDocuments";
import { dispatchWeightProblem, driverPhoneProblem, expectedLoadedKg, normalizeName, normalizePhone, normalizeTruckNo, transferFieldProblem, transferStateLabel } from "@anagroci/contract/domain/transfers";
import { readNumber, transferNumberProblem } from "@anagroci/contract/domain/transferLot";
import type { DispatchPayload } from "../../repository/api";
import { useTracking } from "../../state/TrackingContext";
import type { TransferDocumentsState } from "../../state/useTransferDocuments";
import { useTransferFicheNumbers } from "../../state/useTransferFicheNumbers";
import type { TransferRequest } from "../../types/receipt";
import { ErrorNotice } from "../receipt/FichePanel";
import { Button } from "../ui/Button";
import { Card } from "../ui/Card";
import { Field, Input, ProblemText, type FieldProblem } from "../ui/Input";
import { Pill } from "../ui/Pill";
import { DispatchLots, type LotQualityKey } from "./DispatchLots";
import { DispatchStep } from "./DispatchStep";
import { lineLabel, TRANSFER_TONE, type ActionError } from "./TransferPanel";
import { TransferFicheField } from "./TransferFicheField";
import { TransferOriginField } from "./TransferOriginField";

type Line = TransferRequest["lines"][number];

/** The quality each line leaves with: all three are required to dispatch. */
const QUALITY = [
  { key: "moisture", label: "Moisture (%)", kind: "moisture" },
  { key: "kor", label: "KOR", kind: "kor" },
  { key: "nutCount", label: "Nut count", kind: "nutCount" },
] as const;

const hard = (message: string | null | undefined): FieldProblem | undefined => (message ? { message, soft: false } : undefined);

/**
 * Sending a truck, as one form with one button (user, 24 Dec 2026): step 1 its two CCA fiches and its origin, step 2 the truck,
 * step 3 every lot on it. The button can always be pressed; whatever is missing or wrong is then marked on its box, and nothing is sent until all of it is right.
 */
export function DispatchForm({ t, docs, saving, lotLink, qualityOf, error, onEdit, onDispatch }: {
  t: TransferRequest;
  docs: TransferDocumentsState;
  saving: boolean;
  lotLink: (l: Line) => ReactNode;
  /** Where each line's dispatch quality starts: a transfer lot's weighing, or a Lot's own quality check; blank for a Bin. */
  qualityOf: (line: Line) => { moisture: string; kor: string; nutCount: string };
  /** Why the last dispatch was refused: shown under its box, or beside the button. */
  error?: ActionError | null;
  /** Told when the person changes the form: the refusal was about what they had typed, so it is cleared. */
  onEdit?: () => void;
  onDispatch: (p: DispatchPayload) => Promise<boolean>;
}) {
  const { masters } = useTracking();
  const form = useRef<HTMLFormElement>(null);
  const [tried, setTried] = useState(false);

  // ── Step 1 ──
  const fiches = useTransferFicheNumbers(docs, t.id);
  const [pickedOrigin, setOrigin] = useState<string | null>(null);
  // As at reception, the source fiche says where the RCN came from: filled in when it names a town in Origins, until one is picked.
  const said = useMemo(() => ficheOriginHint(fiches.source.doc?.document?.reading, masters.origins), [fiches.source.doc, masters.origins]);
  const fromFiche = said?.match?.exact ? said.match.origin : "";
  const origin = pickedOrigin ?? (t.origin || fromFiche);
  const originHint = fromFiche && origin === fromFiche ? "From the source fiche. Change it if it is wrong."
    : said && !fromFiche ? `The source fiche says ${said.places[0]!.name}, which isn't in Masters › Origins.`
    : "Where this RCN comes from. The Central warehouse gets it filled in.";

  // ── Step 2 ──
  // The loaded weight starts as what the lots on the truck come to (net + 1 kg a bag); the scale's reading replaces it.
  const carried = t.lines.map((l) => ({ bags: l.bags, netWeightKg: l.netWeightKg }));
  const expectedGross = expectedLoadedKg(carried);
  const [d, setDraft] = useState({ truckNo: "", transporter: "", driver: "", driverPhone: "", gross: expectedGross === null ? "" : String(expectedGross), wr: "" });
  const set = (key: keyof typeof d, value: string) => { setDraft((x) => ({ ...x, [key]: value })); onEdit?.(); };
  const [quality, setQuality] = useState<Record<number, { moisture: string; kor: string; nutCount: string }>>(() => Object.fromEntries(t.lines.map((l) => [l.id, qualityOf(l)])));
  // A transfer lot leaves with the quality recorded on the lot (shown in step 3); only an older BKT's Bin or Lot is asked for its own.
  const measured = t.lines.filter((l) => !l.transferLotId);

  const needed = (value: string, message: string) => (tried && !value.trim() ? hard(message) : undefined);
  const gross = transferNumberProblem("truckWeightKg", d.gross) ?? undefined;
  const grossKg = gross && !gross.soft ? null : readNumber(d.gross);
  // Far from what the lots on the truck add up to: a warning, never a refusal (the scale is what was sent).
  const farOff = grossKg === null ? null : dispatchWeightProblem(grossKg, carried);
  const problems = {
    transferFiche: needed(fiches.transfer.value, TRANSFER_FICHE_MISSING),
    wr: hard(transferFieldProblem("receiptNo", d.wr)) ?? needed(d.wr, "Enter the warehouse receipt number."),
    truckNo: hard(error?.field === "truckNo" ? error.message : null) ?? needed(d.truckNo, "Enter the truck number."),
    transporter: hard(transferFieldProblem("name", d.transporter)) ?? needed(d.transporter, "Enter the transporter."),
    driver: needed(d.driver, "Enter the driver's name."),
    driverPhone: driverPhoneProblem(d.driverPhone) ?? needed(d.driverPhone, "Enter the driver's phone."),
    gross: gross ?? needed(d.gross, "Enter the loaded weight.") ?? (farOff ? { message: farOff, soft: true } : undefined),
  };
  const qualityProblem = (l: Line, q: (typeof QUALITY)[number]) => {
    const value = quality[l.id]?.[q.key] ?? "";
    return transferNumberProblem(q.kind, value) ?? needed(value, `Enter the ${q.label}.`);
  };

  const values = [fiches.transfer.value, d.wr, d.truckNo, d.transporter, d.driver, d.driverPhone, d.gross, ...measured.flatMap((l) => QUALITY.map((q) => quality[l.id]?.[q.key] ?? ""))];
  const wrong = [fiches.source.problem, fiches.transfer.problem, ...Object.values(problems), ...measured.flatMap((l) => QUALITY.map((q) => qualityProblem(l, q)))];
  // An upload on its way could still change a number, so the truck waits for it.
  const uploading = Object.values(docs.busy).some(Boolean);
  const blocked = values.some((v) => !v.trim()) || wrong.some((p) => p?.soft === false);

  function submit() {
    setTried(true);
    if (blocked) {
      // Once the boxes are marked, the first one is brought into view.
      // (A lot's boxes are there twice, for a phone and a wider screen: only the ones showing count.)
      setTimeout(() => [...(form.current?.querySelectorAll<HTMLElement>("[aria-invalid=true]") ?? [])].find((x) => x.offsetParent)?.focus(), 0);
      return;
    }
    void onDispatch({
      sourceFicheNo: fiches.source.value, transferFicheNo: fiches.transfer.value, origin,
      whReceiptNo: d.wr, truckNo: d.truckNo, transporter: d.transporter, driver: d.driver, driverPhone: d.driverPhone, dispatchedGrossKg: d.gross,
      lines: measured.map((l) => ({ lineId: l.id, ...quality[l.id] })),
    });
  }

  const box = (key: keyof typeof d, label: string, opts: { hint?: string; numeric?: boolean; placeholder?: string; tidy?: (v: string) => string } = {}) => {
    const problem = problems[key];
    return (
      <Field label={`${label} *`} hint={opts.hint} problem={problem}>
        <Input
          id={`dp-${key}`} numeric={opts.numeric} placeholder={opts.placeholder} aria-invalid={problem?.soft === false} value={d[key]}
          onChange={(e) => set(key, e.target.value)}
          onBlur={opts.tidy ? () => setDraft((x) => ({ ...x, [key]: opts.tidy!(x[key]) })) : undefined}
        />
      </Field>
    );
  };

  const qualityBox = (l: Line, key: LotQualityKey) => {
    if (l.transferLotId) return null;
    const q = QUALITY.find((x) => x.key === key)!;
    const problem = qualityProblem(l, q);
    return (
      <span className="block min-w-24 whitespace-normal text-left">
        <Input
          numeric aria-label={`${q.label}, ${lineLabel(l)}`} aria-invalid={problem?.soft === false} value={quality[l.id]?.[key] ?? ""}
          onChange={(e) => { setQuality({ ...quality, [l.id]: { ...quality[l.id]!, [key]: e.target.value } }); onEdit?.(); }}
        />
        {problem && <ProblemText problem={problem} />}
      </span>
    );
  };

  return (
    <Card highlight>
      <form ref={form} noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <DispatchStep n={1} title="Fiches and origin" text="Upload each fiche and its number is filled in, or type the number if it can't be scanned.">
          {docs.loadError ? (
            <ErrorNotice error={docs.loadError} canRetry busy={false} onRetry={docs.reload} onDismiss={docs.reload} />
          ) : !docs.view ? (
            <p role="status" className="text-[12px] text-warmstone-500">Loading the transfer fiches…</p>
          ) : (
            <div className="grid items-start gap-5 md:grid-cols-2 xl:grid-cols-3">
              <TransferFicheField transferId={t.id} kind="source" fiche={fiches.source} docs={docs} canEdit />
              <TransferFicheField transferId={t.id} kind="transfer" fiche={fiches.transfer} docs={docs} canEdit required problem={problems.transferFiche} />
              <TransferOriginField id="dp-origin" value={origin} onChange={(v) => { setOrigin(v); onEdit?.(); }} hint={originHint} />
            </div>
          )}
        </DispatchStep>

        <DispatchStep n={2} title="Truck information" text="Who drives it, and what the loaded truck weighs at your scale.">
          <div className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {box("truckNo", "Truck number", { hint: "One BKT is one truck.", placeholder: "1796GC01/3922BB04", tidy: normalizeTruckNo })}
            {box("transporter", "Transporter", { tidy: normalizeName })}
            {box("driver", "Driver", { tidy: normalizeName })}
            {box("driverPhone", "Driver phone", { hint: "10 digits, e.g. 0715347075.", numeric: true, tidy: (v) => (driverPhoneProblem(v)?.soft === false ? v : normalizePhone(v)) })}
            {box("wr", "Warehouse receipt no.", { hint: "The receipt this dispatch is recorded against.", numeric: true })}
            {box("gross", "Loaded weight (kg)", { hint: expectedGross === null ? "From your scale: RCN plus bags." : `The lots come to ${expectedGross.toLocaleString("en-US")} kg with bags. Change it to your scale's reading.`, numeric: true })}
          </div>
        </DispatchStep>

        <DispatchStep
          n={3} title="Lots on the truck" badge={<Pill tone={TRANSFER_TONE[t.state]} label={transferStateLabel(t, t.fromWarehouse)} />}
          text="Each lot leaves with the quality recorded on it, and it can't be changed here. If it changed, take the lot off this truck and send it to the QFS team to measure again (Transfers › Weigh and check each lot)."
        >
          <DispatchLots t={t} lotLink={lotLink} qualityBox={qualityBox} />
        </DispatchStep>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-warmstone-100 px-5 py-4">
          {error && error.field !== "truckNo" ? (
            <p role="alert" className="min-w-0 flex-1 text-[12px] text-danger-700">{error.message}{error.link && <> <OtherBkt link={error.link} /></>}</p>
          ) : error?.link ? (
            <p className="min-w-0 flex-1 text-[12px]"><OtherBkt link={error.link} /></p>
          ) : tried && blocked ? (
            <p role="alert" className="min-w-0 flex-1 text-[12px] text-danger-700">Not sent yet: put right what is marked in red above.</p>
          ) : null}
          <Button type="submit" icon="local_shipping" disabled={saving || uploading || !docs.view}>{saving ? "Dispatching…" : "Dispatch truck"}</Button>
        </div>
      </form>
    </Card>
  );
}

const OtherBkt = ({ link }: { link: { to: string; label: string } }) => (
  <Link to={link.to} className="font-semibold text-brand-700 underline hover:text-brand-800">{link.label}</Link>
);
