import { useState, type SyntheticEvent } from "react";
import type { ReceiptRecord } from "../../types/receipt";
import type { Stage } from "../../types/stage";
import { isStageBlank, missingStageFields } from "../../domain/receiptStatus";
import { decisionBranchesFor, stageForSite } from "../../domain/decisions";
import { productionReadinessGaps, productionReadinessNotice } from "@anagroci/contract/domain/productionBatch";
import { derivedRuleFor, followingTotals, prefillSuggestions } from "@anagroci/contract/domain/receiptMath";
import { planPrefill } from "@anagroci/contract/domain/deliveryPlan";
import { LOCKED_DECISIONS, LOCKED_STAGES } from "@anagroci/contract/domain/recordLock";
import { FICHE_STAGE } from "@anagroci/contract/domain/fiche";
import { YARD_DRYING_STAGE } from "@anagroci/contract/domain/warehouseActivityStages";
import { passBlocked } from "@anagroci/contract/domain/phaseGate";
import { FINALISED_WHEN_LABEL } from "@anagroci/contract/domain/binFinalise";
import { dryingPhase } from "@anagroci/contract/domain/sunDrying";
import { canSeeField, canSetPrice } from "@anagroci/contract/data/roles";
import { dispatchedNotes, hiddenOnRecord, stageDifferences, TRANSFER_STAGE_TITLES } from "@anagroci/contract/domain/transferReception";
import { TransferDifferences } from "./TransferDifferences";
import { api } from "../../repository/api";
import { StageForm } from "../StageForm";
import { DecisionBranch } from "../DecisionBranch";
import { Pill } from "../ui/Pill";
import { Button } from "../ui/Button";
import { DryingPanel } from "./DryingPanel";
import { FichePanel } from "./FichePanel";
import { TransferDocumentsCard } from "../transfers/TransferDocumentsCard";
import { usePriceField } from "./usePriceField";
import { StageAuthor } from "./StageAuthor";
import { binFieldWarning } from "./binPicker";
import { originFieldProps } from "./originPicker";
import { arrivalFieldChoices } from "./arrivalPickers";
import { otherActivityChoices, stockFieldChoices, warehouseFieldChoices } from "./warehousePicker";
import type { StageCardsContext } from "./useStageCards";

interface Props {
  receipt: ReceiptRecord;
  ctx: StageCardsContext;
  /** The stage as stages.ts has it; the receipt's own site may reword it (Send to production? at a Central warehouse). */
  stage: Stage;
  done: boolean;
  isActive: boolean;
  open: boolean;
  onToggle: (e: SyntheticEvent<HTMLDetailsElement>) => void;
  /** Shown for the record only, never edited here: what a Lot recorded per Lot before warehouse activities moved to Bins. */
  readOnly?: boolean;
}

/**
 * One stage of a truck's record as an open/close card: its form, its decision, and the few stages with a panel of their
 * own (the fiche, drying, the price, finalising the Bin). The reception record and the Warehouse activities page both
 * draw their stages with it, so a stage looks and behaves the same wherever it is filled in.
 */
export function StageCard({ receipt, ctx, stage: rawStage, done, isActive, open, onToggle, readOnly = false }: Props) {
  const { tracking, me, canEdit: mayEdit, rules, derived: savedDerived, links, refetchLinks, dryTypes, binOptions, storeNames, fiche, transferDocs, ficheField, plan, siteType, changesByStage, straightToProduction, draft } = ctx;
  const { setBranch, flushStage, masters, refresh, refreshMasters } = tracking;
  const canEdit = mayEdit && !readOnly;
  const [finaliseBusy, setFinaliseBusy] = useState(false);
  const [finaliseError, setFinaliseError] = useState<string | null>(null);

  // A truck from the Unit warehouse: the same steps, the documents step named for what it checks there (no supplier).
  const forSite = stageForSite(rawStage, siteType);
  const stage = receipt.transfer
    ? { ...forSite, title: TRANSFER_STAGE_TITLES[forSite.id] ?? forSite.title }
    : forSite;
  // What the Unit warehouse dispatched, under the field it is compared with, and the step's differences below the form.
  const transferNotes = receipt.transfer ? dispatchedNotes(receipt.transfer, stage.id) : undefined;
  const differences = receipt.transfer ? stageDifferences({ ...receipt, transfer: receipt.transfer }, stage.id) : [];
  const branchOptions = decisionBranchesFor(stage.id, siteType);
  const chosen = receipt.branches[stage.id];
  // A QFS Officer types their form's fields here, and Price Approval a correction, into a draft sent for approval, never saved
  // one by one: the card reads the draft (or what was sent) over the truck's values, and what is calculated follows it.
  const mine = !canEdit && draft.covers(stage.id);
  const values = mine ? draft.values[stage.id] ?? {} : rules.valuesOf(stage.id);
  const derived = mine ? draft.derived : savedDerived;
  // The form shows the fiche number being typed; everything else about the step goes by what is recorded.
  const holdsFiche = canEdit && stage.id === FICHE_STAGE;
  const formValues = holdsFiche ? { ...values, FICHE: ficheField.value } : values;
  const saveStep = () => (holdsFiche ? ficheField.commit() : Promise.resolve()).then(() => flushStage(receipt.id, stage.id));
  // Why Pass can't be chosen yet: from the truck for the Incharge, from what the QFS Officer has typed for them — the same
  // message, so the person measuring sees what the decision still waits for, and it clears as they fill it in (23 Nov 2026).
  const passReason = mine ? passBlocked(draft.values) : rules.passBlocked;
  // The yard drying card is the drying panel, not these fields: an older "No" left it present but empty, never "not filled in".
  const blank = done && stage.id !== YARD_DRYING_STAGE && isStageBlank(values);
  // What this person is shown of the step: the same list the form gets, so the tick only waits for fields they can see.
  const hiddenFields = [...stage.fields.filter((f) => !canSeeField(me.role, stage.id, f.n)).map((f) => f.n), ...hiddenOnRecord(receipt, stage.id)];
  // A step is ticked only once every field on it is filled (Nov 2026), not the moment one value lands in it. The yard
  // drying card is its own panel of drying batches, not these fields, so it keeps its own done.
  const missing = done && !blank && stage.id !== YARD_DRYING_STAGE
    ? missingStageFields(stage.id, stage.fields.filter((f) => !hiddenFields.includes(f.n)), values, derived[stage.id], chosen)
    : [];
  const incomplete = missing.length > 0;
  const gate = rules.gateOf(stage.id);
  const lockedMessage = canEdit && !gate.open ? gate.message : undefined;
  // Price Approval fills the GRN's PRICE box itself, saved on its own (usePriceField); an Admin edits it like any field.
  const price = usePriceField(receipt, stage.id === "n-grn" && canSetPrice(me.role) && !canEdit && !mine, gate.open ? undefined : gate.message, refresh);
  // The field rules judge what is on screen: a draft (a QFS Officer's form, Price Approval's correction) or a price being
  // typed is checked as typed, with the truck's other values, as the reception's own fields are (25 Dec 2026, user).
  const typed: Record<string, Record<string, string>> | undefined = mine ? draft.values : price.active ? { "n-grn": { PRICE: price.value } } : undefined;
  const issues = typed
    ? rules.issuesOfValues(Object.fromEntries([...new Set([...Object.keys(receipt.stageData), ...Object.keys(typed)])]
      .map((s) => [s, { ...receipt.stageData[s], ...typed[s] }])), stage.id)
    : rules.issuesOf(stage.id);
  const readinessGaps = stage.id === "n-xferdec" && siteType === "CENTRAL" ? productionReadinessGaps(receipt, links?.dryingBatches) : [];
  const binFinalised = (receipt.stageData["n-bin"]?.["Bin allocation date"] ?? "").trim() !== "";
  // Bin Number is a dropdown of this site's Bins: one Bin per Lot, and a Bin that already holds Lots stays in the list.
  const binWarning = stage.id === "n-bin" ? binFieldWarning(receipt.stageData["n-bin"]?.["Bin Number"], binOptions, storeNames) : undefined;
  const onFieldChange = (fieldName: string, value: string) => {
    if (mine) return draft.setField(stage.id, fieldName, value);
    if (price.active) return fieldName === "PRICE" ? price.change(value) : undefined;
    // Held until its number is known to be free (useFicheField), then saved like the rest.
    if (stage.id === FICHE_STAGE && fieldName === "FICHE") return ficheField.change(value);
    rules.change(stage.id, fieldName, value);
    // A count changed: the bag totals that follow it change with it, in the same save, so they move as it is typed. A change
    // to a total itself doesn't refill it, so it can be emptied and retyped (the server refills an empty one on save).
    if (derivedRuleFor(stage.id, fieldName)?.editable) return;
    const before = receipt.stageData;
    const after = { ...before, [stage.id]: { ...before[stage.id], [fieldName]: value } };
    for (const [label, v] of Object.entries(followingTotals(before, after)[stage.id] ?? {})) rules.change(stage.id, label, v);
  };
  // The draft's own notes: what a QFS Officer's sent values wait for and whom to ask about a recorded one, or beside a
  // corrected field what is recorded now. Everything else reads as everyone sees it.
  const sentNotes = mine ? draft.notesFor(stage.id, stage.fields.map((f) => f.n)) : undefined;
  const yardBin = [...(links?.dryingBatches ?? [])].filter((b) => b.source === "entered" && dryingPhase(b.status) === "passed" && b.destinationBinNo).sort((a, b) => a.sn - b.sn).at(-1)?.destinationBinNo ?? undefined;

  const transferFiche = receipt.transfer ? transferDocs.view?.documents.find((d) => d.kind === "transfer")?.ficheNumber : undefined;
  // What is already known elsewhere — the plan the truck arrived against, the net weight, the Lot — offered
  // beside the empty field. Nothing is written until the person takes it.
  const suggestions = {
    ...prefillSuggestions(receipt.stageData, stage.id),
    ...planPrefill(plan, receipt.stageData, stage.id),
    // Last, so the paper the truck actually arrived with wins over what the plan expected.
    ...(stage.id === FICHE_STAGE ? fiche.view?.suggestions : {}),
    // A truck from the Unit warehouse: its FICHE is the BKT's new transfer fiche, offered once it has been read.
    ...(stage.id === FICHE_STAGE && transferFiche ? { FICHE: { value: transferFiche, from: "the new transfer fiche" } } : {}),
    ...(stage.id === "n-bin" && receipt.lotNo && !(values["Linked Lot Number(s)"] ?? "").trim()
      ? { "Linked Lot Number(s)": { value: receipt.lotNo, from: "this receipt's Lot" } }
      : {}),
    // A truck dried straight off the truck on the yard gets its Bin when the dried RCN is re-bagged: that Bin is offered.
    ...(stage.id === "n-bin" && yardBin && !(values["Bin Number"] ?? "").trim()
      ? { "Bin Number": { value: yardBin, from: "where its drying on the yard put it" } }
      : {}),
  };

  return (
    <details
      id={`stage-${stage.id}`}
      open={open}
      onToggle={onToggle}
      className={`bg-white rounded-2xl overflow-hidden transition-all ${
        isActive ? "border-2 border-brand-700 shadow-md shadow-brand-700/10" : "border border-warmstone-200 shadow-xs"
      }`}
    >
      <summary
        className={`list-none cursor-pointer p-4.5 flex flex-wrap sm:flex-nowrap items-center gap-3.5 transition-colors ${
          isActive ? "bg-gradient-to-r from-brand-50 via-white to-white" : "hover:bg-warmstone-50"
        }`}
      >
        <span
          className={`w-8 h-8 shrink-0 rounded-full flex items-center justify-center font-bold text-sm ${
            blank || incomplete
              ? "bg-ambernut-100 text-ambernut-700 border border-ambernut-200"
              : done
                ? "bg-success-100 text-success-700 border border-success-200"
                : isActive
                  ? "bg-brand-700 text-white ring-4 ring-brand-100"
                  : "bg-warmstone-100 text-warmstone-400"
          }`}
        >
          {blank ? (
            <span className="material-symbols-outlined text-[18px]">warning</span>
          ) : incomplete ? (
            <span className="material-symbols-outlined text-[18px]">pending</span>
          ) : done ? (
            <span className="material-symbols-outlined text-[18px]">check</span>
          ) : (
            (stage.num ?? "•")
          )}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-bold text-warmstone-900">{stage.title}</span>
            {isActive && (
              <span className="px-2.5 py-0.5 rounded-full bg-brand-700 text-white text-[11px] font-bold">In progress</span>
            )}
            {lockedMessage && <Pill tone="system" label={`Locked · finish ${gate.waitingFor} first`} />}
            {blank && (
              <span className="px-2.5 py-0.5 rounded-full bg-ambernut-100 text-ambernut-800 text-[11px] font-bold">
                Reached, not filled in
              </span>
            )}
            {incomplete && (
              <span title={`Still to fill: ${missing.join(", ")}`} className="px-2.5 py-0.5 rounded-full bg-ambernut-100 text-ambernut-800 text-[11px] font-bold">
                Incomplete · missing {missing.length <= 2 ? missing.join(", ") : `${missing.slice(0, 2).join(", ")} and ${missing.length - 2} more`}
              </span>
            )}
            {stage.kind === "decision" && chosen && (
              <span className="px-2 py-0.5 rounded-full bg-success-100 text-success-800 text-[11px] font-semibold">
                {branchOptions?.find((b) => b.id === chosen)?.label ?? chosen}
              </span>
            )}
          </div>
          <p className="text-[12px] text-warmstone-500 mt-0.5">{stage.phase}</p>
        </div>
        <StageAuthor changes={changesByStage.get(stage.id) ?? []} values={values} />
      </summary>
      <div className="px-5 pb-5 pt-1 border-t border-warmstone-100 bg-warmstone-50/60">
        <div className="pt-4">
          {stage.id === "n-drying" && lockedMessage ? (
            <p role="status" className="flex items-start gap-2 rounded-xl border border-warmstone-200 bg-warmstone-100 px-3 py-2 text-[13px] text-warmstone-800">
              <span className="material-symbols-outlined text-[18px] text-warmstone-500">lock</span>
              {lockedMessage}
            </p>
          ) : stage.id === "n-drying" ? (
            <DryingPanel
              scope={{ kind: "truck", receipt }}
              batches={[...(links?.dryingBatches ?? [])].sort((a, b) => a.sn - b.sn)}
              dryTypes={dryTypes}
              bins={binOptions}
              onBinsOpen={refreshMasters}
              canEdit={canEdit}
              onChanged={() => { void refresh(); refetchLinks(); }}
            />
          ) : (
            <>
            {/* A truck from the Unit warehouse travels with its BKT's two fiches (23 Dec 2026), kept on the BKT; a fiche put on
                the reception itself before then still shows below. */}
            {stage.id === FICHE_STAGE && receipt.transfer && canEdit && (
              <div className="mb-4">
                <TransferDocumentsCard
                  key={receipt.transfer.transferId} transferId={receipt.transfer.transferId} docs={transferDocs} canEdit={canEdit}
                />
              </div>
            )}
            {stage.id === FICHE_STAGE && (!receipt.transfer || fiche.view?.document) && (
              <FichePanel
                view={fiche.view}
                fileUrl={fiche.view?.document ? api.ficheFileUrl(receipt.id, fiche.view.document.uploadedAt) : undefined}
                busy={fiche.busy}
                progress={fiche.progress}
                loaded={fiche.loaded}
                error={fiche.error}
                onRetry={fiche.retry}
                onDismissError={fiche.dismissError}
                canEdit={canEdit && !receipt.lockedAt && !lockedMessage}
                values={values}
                // What was typed but not yet sent is saved first, so what the fiche replaces is what the person really had.
                onUpload={(file) => void saveStep().then(() => fiche.upload(file))}
                onReread={() => void fiche.reread()}
                onUse={(picked) => {
                  for (const [label, s] of Object.entries(picked)) onFieldChange(label, s.value);
                  void flushStage(receipt.id, stage.id);
                }}
                // The person accepted a town that isn't in Origins: the master's own checks (a second spelling is refused) decide.
                onAddOrigin={async (name) => {
                  const added = (await api.createOrigin(name)) as { name: string };
                  onFieldChange("ORIGIN", added.name);
                  await flushStage(receipt.id, stage.id);
                  // The full refresh, not refreshMasters: that one skips a re-read made moments ago, and the new town must show.
                  // The fiche is read again too: whether its place is in Origins is worked out from the master, now changed.
                  await Promise.all([refresh(), fiche.refreshView()]);
                }}
              />
            )}
            <StageForm
              stage={stage}
              values={price.active ? { ...formValues, PRICE: price.value } : formValues}
              derived={derived[stage.id]}
              suggestions={suggestions}
              choices={{ ...(stage.id === "n-bin" ? { "Bin Number": binOptions } : {}), ...warehouseFieldChoices(stage.id, masters.warehouses), ...stockFieldChoices(stage.id, receipt.warehouse, masters), ...otherActivityChoices(stage.id, binOptions, masters.warehouses), ...arrivalFieldChoices(stage.id, values, masters), ...originFieldProps(stage.id, values, masters.origins).choices }}
              onChoicesOpen={refreshMasters}
              issues={issues}
              lockedMessage={lockedMessage}
              warnings={stage.id === "n-bin"
                ? (binWarning ? { "Bin Number": binWarning } : undefined)
                : holdsFiche && ficheField.warning
                  ? { ...originFieldProps(stage.id, values, masters.origins).warnings, FICHE: ficheField.warning }
                  : originFieldProps(stage.id, values, masters.origins).warnings}
              errors={holdsFiche && ficheField.error ? { FICHE: ficheField.error } : price.error ? { PRICE: price.error } : undefined}
              onFieldChange={onFieldChange}
              onFieldBlur={mine ? undefined : price.active ? () => void price.commit() : () => void saveStep()}
              readOnly={!canEdit || (Boolean(receipt.lockedAt) && LOCKED_STAGES.has(stage.id)) || (stage.id === "n-bin" && (binFinalised || !receipt.lotNo))}
              editable={mine ? draft.editableIn(stage.id) : price.editable ? ["PRICE"] : undefined}
              notes={transferNotes || sentNotes || price.note ? { ...transferNotes, ...sentNotes, ...(price.note ? { PRICE: price.note } : {}) } : undefined}
              hidden={hiddenFields}
            />
            {receipt.transfer && <TransferDifferences rows={differences} from={receipt.transfer.fromWarehouse} />}
            </>
          )}
          {stage.id === "n-bin" && straightToProduction && !(values["Bin Number"] ?? "").trim() && (
            <p role="status" className="mb-3 flex items-start gap-2 rounded-xl border border-warmstone-200 bg-warmstone-100 px-3 py-2 text-[13px] text-warmstone-800">
              <span className="material-symbols-outlined text-[18px] text-warmstone-500">precision_manufacturing</span>
              No Bin: this truck was sent straight to production from the drying yard. Its GRN can be completed without one.
            </p>
          )}
          {/* The server refuses a Bin before a Lot (assertLotBeforeBin), and a refused save reloads over the pick —
              so the field is locked until the Lot exists, and says why instead of silently emptying. */}
          {stage.id === "n-bin" && canEdit && !receipt.lotNo && (
            <p className="mt-3 text-[12px] text-ambernut-700 font-semibold">
              A Bin can only be allocated once this truck has a Lot Number. The Lot is issued when the truck passes the quality check (QFS).
            </p>
          )}
          {stage.id === "n-bin" && canEdit && !binFinalised && !receipt.lockedAt && Boolean(receipt.lotNo && receipt.stageData["n-bin"]?.["Bin Number"]) && (
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button
                icon="task_alt"
                disabled={finaliseBusy || !(receipt.stageData["n-bin"]?.[FINALISED_WHEN_LABEL] ?? "").trim()}
                onClick={() => {
                  setFinaliseBusy(true); setFinaliseError(null);
                  // The step's own edits (the Same day / Next day just picked) reach the server before Finalise reads them.
                  flushStage(receipt.id, stage.id)
                    .then(() => api.finaliseBin(receipt.id)).then(() => refresh())
                    .catch((e) => setFinaliseError(e instanceof Error ? e.message : String(e))).finally(() => setFinaliseBusy(false));
                }}
              >
                Finalise bin allocation
              </Button>
              <span className="text-[12px] text-warmstone-500">
                {(receipt.stageData["n-bin"]?.[FINALISED_WHEN_LABEL] ?? "").trim()
                  ? "Stamps today's date and your name. After this the bin step is closed until an Admin reopens it."
                  : "Choose Same day or Next day above first."}
              </span>
              {/* Shown here, by the button: the page's lock banner only appears once the Bin IS finalised. */}
              {finaliseError && <span role="alert" className="w-full text-[12px] text-danger-700">{finaliseError}</span>}
            </div>
          )}
          {branchOptions && stage.id !== "n-drying" && (
            <div className="mt-4">
              <DecisionBranch
                branches={branchOptions} chosen={chosen} onChoose={(b) => setBranch(receipt.id, stage.id, b)}
                readOnly={!canEdit || Boolean(lockedMessage) || (Boolean(receipt.lockedAt) && LOCKED_DECISIONS.has(stage.id))}
                unavailable={
                  stage.id === "n-xferdec" && readinessGaps.length ? ["production"]
                    : stage.id === "n-qfs" && passReason ? ["pass"] : undefined
                }
                notice={
                  stage.id === "n-xferdec" && canEdit ? productionReadinessNotice(readinessGaps)
                    : stage.id === "n-qfs" && (mine || (canEdit && !lockedMessage)) ? passReason : undefined
                }
              />
            </div>
          )}
        </div>
      </div>
    </details>
  );
}
