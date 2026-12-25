/**
 * Every truck with all its steps, read in one query (24 Dec 2026: opening any page took 10 s and more). Prisma's `include`
 * asks each of the ~20 step tables in turn with every receipt's id in the question: 2 to 7 s for a thousand trucks, against
 * about 0.2 s here. The rows have the shape RECEIPT_INCLUDE gives, so serialize.ts and stageStore.ts read either one, and
 * tests/receiptRows.test.ts holds the two to the same answer. One truck by its id still goes through RECEIPT_INCLUDE.
 */
import { STAGE_FIELD_MAP } from "@anagroci/contract/generated/stageFieldMap";
import { prisma } from "../db.js";
import { RECEIPT_INCLUDE } from "../stageStore.js";

type Row = Record<string, unknown>;

/** One child table: where its rows go on the receipt, the columns read, and their order where a receipt can have several. */
interface Child { relation: string; from: string; cols: readonly string[]; many: boolean; order?: string }

const CHILDREN: readonly Child[] = [
  { relation: "stageEntries", from: `"StageEntry"`, cols: ["stageId"], many: true },
  { relation: "branches", from: `"ReceiptBranch"`, cols: ["stageId", "branchId"], many: true },
  // Table and column names come from the generated stage map, never from a request.
  ...Object.values(STAGE_FIELD_MAP).map((s): Child => ({
    relation: s.relation, from: `"${s.model}"`, cols: s.fields.map((f) => f.col),
    many: s.cardinality === "many", order: s.cardinality === "many" ? "seq" : undefined,
  })),
];

const inScope = `($1::text[] is null or "receiptId" in (select id from "Receipt" where warehouse = any($1::text[])))`;
const childSql = (c: Child) =>
  `(select coalesce(json_agg(json_build_array("receiptId", ${c.cols.map((x) => `"${x}"`).join(", ")})${c.order ? ` order by "${c.order}"` : ""}), '[]'::json) from ${c.from} where ${inScope}) as "${c.relation}"`;
const TIMELINE_SQL =
  `(select coalesce(json_agg(json_build_array(t."receiptId", t.id, t.status, t.at, t.note, u."displayName") order by t.id), '[]'::json)
    from "TimelineEntry" t left join "User" u on u.id = t."actorId" where ${inScope}) as "timeline"`;
const SQL = `select ${[...CHILDREN.map(childSql), TIMELINE_SQL].join(",\n")}`;

/** Every receipt of these warehouses (all of them when left out), oldest first, as `findMany` with RECEIPT_INCLUDE returns them. */
export async function loadReceiptRows(site?: string[]): Promise<Row[]> {
  const [receipts, [children]] = await Promise.all([
    prisma.receipt.findMany({
      where: site ? { warehouse: { in: site } } : {},
      omit: { stageDataShadow: true },
      include: { locker: RECEIPT_INCLUDE.locker, transferLine: RECEIPT_INCLUDE.transferLine },
      orderBy: { createdAt: "asc" },
    }),
    prisma.$queryRawUnsafe<Record<string, unknown[][]>[]>(SQL, site ?? null),
  ]);

  const byId = new Map<string, Row>();
  for (const r of receipts) {
    const row: Row = { ...r, timeline: [] };
    for (const c of CHILDREN) row[c.relation] = c.many ? [] : null;
    byId.set(r.id, row);
  }
  for (const c of CHILDREN) {
    for (const [receiptId, ...values] of children![c.relation]!) {
      // A truck recorded between the two reads: it comes whole with the next one.
      const row = byId.get(receiptId as string);
      if (!row) continue;
      const child = Object.fromEntries(c.cols.map((col, i) => [col, values[i]]));
      if (c.many) (row[c.relation] as Row[]).push(child);
      else row[c.relation] = child;
    }
  }
  for (const [receiptId, id, status, at, note, actor] of children!.timeline!) {
    (byId.get(receiptId as string)?.timeline as Row[] | undefined)?.push({ id, status, at, note, actor: actor === null ? null : { displayName: actor } });
  }
  return [...byId.values()];
}
