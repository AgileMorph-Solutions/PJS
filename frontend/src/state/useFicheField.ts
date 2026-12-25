/**
 * A truck's FICHE as it is typed (24 Dec 2026, user: a duplicate fiche must not save). The number is held here until it has been
 * checked against every other fiche number: a free one is saved, a duplicate stays in the box marked invalid and is never sent.
 * Every other field still saves as it is typed. The server refuses the same (backend services/ficheNumbers.ts).
 *
 * A number that is only expected to be elsewhere (this truck's paper is the source fiche of a BKT) is saved, with a warning.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { duplicateFicheWarning, invalidFicheMessage, sameFicheNumber, type FicheNumberUse } from "@anagroci/contract/domain/transferDocuments";
import { api } from "../repository/api";

const WAIT_MS = 500;

export function useFicheField(receiptId: string | undefined, stored: string | undefined, enabled: boolean, save: (receiptId: string, value: string) => void) {
  const [draft, setDraft] = useState<string | null>(null);
  const [found, setFound] = useState<{ number: string; uses: FicheNumberUse[] } | null>(null);
  const number = (draft ?? stored ?? "").trim();

  /** Typed, and neither saved nor refused yet. */
  const pending = useRef<{ receiptId: string; value: string } | null>(null);
  const latest = useRef(number);
  latest.current = number;
  const saveNow = useRef(save);
  saveNow.current = save;

  const check = useCallback(async () => {
    if (!receiptId || !enabled || !number) return;
    // A check that fails decides nothing: the number is sent, and the server's own check stands.
    const uses = await api.ficheUses(receiptId, number).catch(() => null);
    if (latest.current !== number) return; // typed on since
    setFound(uses && { number, uses });
    const typed = pending.current;
    if (!typed || typed.receiptId !== receiptId) return;
    pending.current = null;
    if (uses && invalidFicheMessage("truck", number, uses)) return;
    saveNow.current(receiptId, typed.value);
    setDraft(null);
  }, [receiptId, enabled, number]);

  // A moment after the last key, so the check follows the field without one request per key.
  useEffect(() => {
    const timer = setTimeout(() => void check(), WAIT_MS);
    return () => clearTimeout(timer);
  }, [check]);

  // Leaving the truck before the check came back: what was typed is sent rather than lost, and the server checks it.
  useEffect(() => () => {
    if (pending.current) saveNow.current(pending.current.receiptId, pending.current.value);
    pending.current = null;
    setDraft(null);
    setFound(null);
  }, [receiptId]);

  function change(value: string) {
    if (!receiptId) return;
    if (!value.trim() || sameFicheNumber(value, stored)) {
      pending.current = null;
      setDraft(null);
      saveNow.current(receiptId, value);
      return;
    }
    pending.current = { receiptId, value };
    setDraft(value);
  }

  const uses = found?.number === number ? found.uses : [];
  const error = draft === null ? null : invalidFicheMessage("truck", number, uses);
  return {
    /** What the box shows: the number being typed, else the one recorded. */
    value: draft ?? stored ?? "",
    change,
    /** Checks (and saves) what was typed now, on leaving the box or before something reads the record. */
    commit: check,
    /** Why the number typed is refused; it isn't saved. */
    error,
    warning: error ? null : duplicateFicheWarning(number, uses),
  };
}

export type FicheField = ReturnType<typeof useFicheField>;
