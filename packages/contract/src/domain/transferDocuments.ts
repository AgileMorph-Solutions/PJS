/**
 * The two CCA fiches a truck from the Unit warehouse to the Central one travels with (user, 23 Dec 2026): the source /
 * reference fiche the RCN first came in on, and the new transfer fiche made for this truck. Both are kept once, on the BKT:
 * the Unit warehouse uploads them when it dispatches, and the Central warehouse sees the same two on each reception of the
 * truck, where it may upload one the Unit warehouse didn't, or replace it.
 *
 * Each is read like a truck's fiche (domain/fiche.ts) for its number, and every fiche number is checked against every other
 * one the app holds: supplier trucks' FICHE and both fiches of every other BKT (user, 23 Dec 2026: "every fiche number").
 * A repeat is refused and not saved (user, 24 Dec 2026: "if someone enters duplicate fiche it should not save"), except the one
 * repeat that is expected: a BKT's source fiche is the very paper its RCN first came in on, so its number is normally on that
 * supplier's truck too, and on another BKT that carries the rest of the same Lot (blockingFicheUses).
 *
 * The number is recorded on its own, beside the file (user, 24 Dec 2026): an upload fills it from what was read, and it can be
 * typed when the fiche can't be scanned or was misread. The reading stays what the reader saw, never what counts.
 */
import type { FicheDocumentRecord, FicheReading } from "./fiche.js";
import { normalizeFicheNumber } from "./fiche.js";

export const TRANSFER_DOCUMENT_KINDS = ["source", "transfer"] as const;
export type TransferDocumentKind = (typeof TRANSFER_DOCUMENT_KINDS)[number];

export const isTransferDocumentKind = (k: unknown): k is TransferDocumentKind => TRANSFER_DOCUMENT_KINDS.includes(k as TransferDocumentKind);

export const TRANSFER_DOCUMENT_TEXT: Readonly<Record<TransferDocumentKind, { title: string; hint: string }>> = {
  source: { title: "Source / reference fiche", hint: "The CCA fiche the RCN first came in with." },
  transfer: { title: "New transfer fiche", hint: "The CCA fiche made for this truck, from the Unit warehouse to the Central one." },
};

/** Another place the same fiche number is recorded: a truck's FICHE, or one of a BKT's two fiches. */
export type FicheNumberUse =
  | { on: "truck"; receiptId: string; warehouse: string }
  | { on: "transfer"; transferId: string; kind: TransferDocumentKind };

/** One of a BKT's two fiches as the API sends it: the file's details, the number read off it, and where else that number is. */
export interface TransferDocumentView {
  kind: TransferDocumentKind;
  document: FicheDocumentRecord | null;
  /** The number recorded for it, read off the file or typed; as the workbooks write it (no leading zeros). "" when there is none. */
  ficheNumber: string;
  duplicates: FicheNumberUse[];
}

/** GET /api/transfers/:id/documents — always both kinds, in TRANSFER_DOCUMENT_KINDS order. */
export interface TransferDocumentsView {
  transferId: string;
  documents: TransferDocumentView[];
}

/**
 * The key two fiche numbers are compared on: digits without the printed leading zeros ("00076601" = "76601"), else the text
 * itself, case and spaces aside, so an odd value typed by hand is still compared with itself.
 */
export function ficheKey(raw: string | null | undefined): string {
  return normalizeFicheNumber(raw) || (raw ?? "").replace(/\s+/g, "").toLowerCase();
}

export const sameFicheNumber = (a: string | null | undefined, b: string | null | undefined): boolean => {
  const k = ficheKey(a);
  return k !== "" && k === ficheKey(b);
};

const describeUse = (u: FicheNumberUse) =>
  u.on === "truck" ? `truck ${u.receiptId} (${u.warehouse})` : `${u.transferId}'s ${TRANSFER_DOCUMENT_TEXT[u.kind].title.toLowerCase()}`;

const listUses = (uses: readonly FicheNumberUse[]) => {
  const shown = uses.slice(0, 3).map(describeUse);
  return shown.join(", ") + (uses.length > shown.length ? ` and ${uses.length - shown.length} more` : "");
};

/** The number a reading gives, "" when the file isn't a fiche or its number couldn't be read. */
export const numberOnFiche = (reading: FicheReading | null | undefined): string =>
  reading?.isCcaTransferFiche ? normalizeFicheNumber(reading.ficheNumber) : "";

/** Why a typed fiche number can't be one, or null (blank is not a problem here: whether it is needed is the form's question). */
export function ficheNumberProblem(raw: string | null | undefined): string | null {
  return (raw ?? "").trim() && !normalizeFicheNumber(raw) ? "Numbers only: the red number printed at the top right of the fiche." : null;
}

/** One truck's two fiches are two papers. Said while both are still being typed; the server's check finds the same clash once saved. */
export const SAME_FICHE_TWICE = "Invalid fiche: this is the source fiche's number. The new transfer fiche is another paper, with its own number.";

/** A truck doesn't leave without the number of the fiche made for it (user, 24 Dec 2026); it can always be typed. */
export const TRANSFER_FICHE_MISSING = "Enter the number of the new transfer fiche, or upload the fiche.";

/**
 * A source fiche found on exactly one supplier truck is what should happen (it is that truck's paper), so it is confirmed rather
 * than warned about. Null when it is on none, or on more than one.
 */
export function sourceFicheMatch(uses: readonly FicheNumberUse[]): string | null {
  const [only] = uses;
  return uses.length === 1 && only!.on === "truck" ? `The fiche of truck ${only!.receiptId} (${only!.warehouse}).` : null;
}

/** The warning shown beside a fiche number that is recorded elsewhere too; null when it isn't. */
export function duplicateFicheWarning(number: string, uses: readonly FicheNumberUse[]): string | null {
  return uses.length ? `Fiche ${number} is already on ${listUses(uses)}. Check the number.` : null;
}

/** Where a fiche number is being entered: a truck's FICHE, or one of a BKT's two fiches. */
export type FicheEntry = "truck" | TransferDocumentKind;

/**
 * The uses that make a number a duplicate here. A truck and the BKT its Lot later left on share one source fiche by design, so
 * that pair never refuses either way round; every other repeat does.
 */
export function blockingFicheUses(entry: FicheEntry, uses: readonly FicheNumberUse[]): FicheNumberUse[] {
  if (entry === "truck") return uses.filter((u) => !(u.on === "transfer" && u.kind === "source"));
  if (entry === "source") return uses.filter((u) => u.on === "transfer" && u.kind === "transfer");
  return [...uses];
}

/** Why this fiche number is refused, or null when it may be saved. The server's refusal and the field's message are this one sentence. */
export function invalidFicheMessage(entry: FicheEntry, number: string, uses: readonly FicheNumberUse[]): string | null {
  const blocking = blockingFicheUses(entry, uses);
  return blocking.length ? `Invalid fiche: ${number.trim()} is already on ${listUses(blocking)}. It wasn't saved. Check the number.` : null;
}
