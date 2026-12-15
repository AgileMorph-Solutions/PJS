import { canSeeFactory, type Role } from "../data/roles";

/**
 * What a production run is called, per team (user, 10 Dec 2026). For the warehouse team (Warehouse Incharge, QFS Officer)
 * a run is the RCN they pick from their bins and hand to production, so they see "RCN to production". The production
 * team and Admin, who carry the run through cooking and every stage after, keep "Production run". Same records, same IDs:
 * only the words change.
 */
export interface RunWords {
  /** Sidebar item, page title and breadcrumb of the list. */
  list: string;
  /** Eyebrow on one run's page. */
  one: string;
  /** The list's ID column. */
  idColumn: string;
  /** The list's start button and the start page's title. */
  start: string;
  /** The start page's save button. */
  startSubmit: string;
  /** The list's empty state. */
  empty: string;
  /** Why a bin can't be picked: it is in this run already. */
  inRun: (code: string) => string;
}

const PRODUCTION: RunWords = {
  list: "Production runs",
  one: "Production run",
  idColumn: "Production run ID",
  start: "Start a production run",
  startSubmit: "Start production run",
  empty: "No production run yet",
  inRun: (code) => `Already in production run ${code}`,
};

const WAREHOUSE: RunWords = {
  list: "RCN to production",
  one: "RCN to production",
  idColumn: "ID",
  start: "Send RCN to production",
  startSubmit: "Send to production",
  empty: "No RCN sent to production yet",
  inRun: (code) => `Already sent to production (${code})`,
};

export function runWordsFor(role: Role): RunWords {
  return canSeeFactory(role) ? PRODUCTION : WAREHOUSE;
}
