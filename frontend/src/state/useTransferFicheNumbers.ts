/**
 * The numbers of a BKT's two fiches as they are typed (24 Dec 2026, user: enter it by hand when the fiche can't be scanned, and stop
 * on a number already used). Each box shows the recorded number until something is typed; what is typed is checked against every
 * other fiche number a moment after the last key. Nothing is saved from here: the dispatch form sends both with the truck, the
 * fiches card saves one at a time. The server refuses the same (backend services/ficheNumbers.ts).
 */
import { useEffect, useState } from "react";
import { normalizeFicheNumber } from "@anagroci/contract/domain/fiche";
import {
  duplicateFicheWarning, ficheNumberProblem, invalidFicheMessage, numberOnFiche, sameFicheNumber, SAME_FICHE_TWICE, sourceFicheMatch,
  type FicheNumberUse, type TransferDocumentKind,
} from "@anagroci/contract/domain/transferDocuments";
import type { FieldProblem } from "../components/ui/Input";
import { api } from "../repository/api";
import type { TransferDocumentsState } from "./useTransferDocuments";

const WAIT_MS = 400;

function useOneNumber(docs: TransferDocumentsState, transferId: string, kind: TransferDocumentKind) {
  const doc = docs.view?.documents.find((d) => d.kind === kind) ?? null;
  const recorded = doc?.ficheNumber ?? "";
  const [draft, setDraft] = useState<string | null>(null);
  const [found, setFound] = useState<{ number: string; uses: FicheNumberUse[] } | null>(null);
  const value = draft ?? recorded;
  const number = normalizeFicheNumber(value);
  const dirty = draft !== null && draft.trim() !== recorded && !sameFicheNumber(draft, recorded);

  useEffect(() => {
    if (!dirty || !number) return;
    let live = true;
    // A check that fails decides nothing: the server's own check stands when it is saved.
    const timer = setTimeout(() => void api.transferFicheUses(transferId, kind, number).then((uses) => { if (live) setFound({ number, uses }); }, () => undefined), WAIT_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [transferId, kind, number, dirty]);

  const uses = !dirty ? doc?.duplicates ?? [] : found?.number === number ? found.uses : [];
  // The number follows the fiche: one read off it takes the place of what was being typed.
  const follow = async (done: ReturnType<TransferDocumentsState["upload"]>) => {
    const now = await done;
    if (numberOnFiche(now?.documents.find((d) => d.kind === kind)?.document?.reading)) setDraft(null);
  };
  return {
    doc, value, number, dirty, uses, change: setDraft,
    upload: (file: File) => void follow(docs.upload(kind, file)),
    reread: () => void follow(docs.reread(kind)),
    retry: () => void follow(docs.retry(kind)),
  };
}

export function useTransferFicheNumbers(docs: TransferDocumentsState, transferId: string) {
  const source = useOneNumber(docs, transferId, "source");
  const transfer = useOneNumber(docs, transferId, "transfer");
  const judged = (kind: TransferDocumentKind, one: typeof source) => {
    // This BKT's own other fiche is judged by the two boxes as they stand, not by what was last saved for it.
    const elsewhere = one.uses.filter((u) => !(u.on === "transfer" && u.transferId === transferId));
    const wrong = ficheNumberProblem(one.value)
      ?? (kind === "transfer" && one.number && one.number === source.number ? SAME_FICHE_TWICE : null)
      ?? (one.number ? invalidFicheMessage(kind, one.number, elsewhere) : null);
    const match = kind === "source" && !wrong ? sourceFicheMatch(elsewhere) : null;
    const warning = wrong || match ? null : duplicateFicheWarning(one.number, elsewhere);
    const problem: FieldProblem | undefined = wrong ? { message: wrong, soft: false } : warning ? { message: warning, soft: true } : undefined;
    return { ...one, problem, match };
  };
  return { source: judged("source", source), transfer: judged("transfer", transfer) };
}

export type TransferFicheNumber = ReturnType<typeof useTransferFicheNumbers>["source"];
