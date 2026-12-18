import type { WorkbookSheetPlan } from "../repository/api";
import { usePagination } from "./ui/usePagination";
import { Pagination } from "./ui/Pagination";

/**
 * An upload's problems or warnings, grouped so the same fix is read once (user, 17 Dec 2026: one line per row, each
 * repeating the sheet name, was too hard to read). A message's first sentence says what is wrong ("BIN-05 isn't in
 * Masters › Bins"); the rest says what to do ("Add it there first, then upload again."). Rows with the same "what to
 * do" are one group; within it, rows with the same "what is wrong" are one line with their row numbers. Every issue is
 * listed, a page at a time, never cut off.
 */
type Tone = "danger" | "warning";

const TONES = {
  danger: { box: "border-danger-200", head: "bg-danger-50 text-danger-700", icon: "block", dot: "bg-danger-700" },
  warning: { box: "border-ambernut-200", head: "bg-ambernut-50 text-ambernut-800", icon: "warning", dot: "bg-ambernut-700" },
} as const;

const PAGE_SIZE = 10;

interface Item { what: string; rows: number[] }
interface Group { sheet: string; fix: string; items: Item[]; rows: number; first: number }

function split(message: string): { what: string; fix: string } {
  const at = message.search(/\.\s/);
  if (at < 0) return { what: message.replace(/\.$/, ""), fix: "" };
  return { what: message.slice(0, at), fix: message.slice(at + 1).trim() };
}

function groupIssues(sheets: WorkbookSheetPlan[], pick: (s: WorkbookSheetPlan) => { row: number; message: string }[]): Group[] {
  const groups = new Map<string, Group>();
  for (const s of sheets) {
    for (const issue of pick(s)) {
      const { what, fix } = split(issue.message);
      const key = `${s.name}\u0000${fix || what}`;
      const g = groups.get(key) ?? { sheet: s.name, fix, items: [], rows: 0, first: issue.row };
      groups.set(key, g);
      const item = g.items.find((i) => i.what === what) ?? (g.items.push({ what, rows: [] }), g.items[g.items.length - 1]!);
      item.rows.push(issue.row);
      g.rows++;
    }
  }
  // Groups that hit many rows first (one fix clears them all), then in the file's own row order.
  return [...groups.values()].sort((a, b) => b.rows - a.rows || a.first - b.first);
}

/** 41, 42, 43, 47 → "41–43, 47". */
function rowRanges(rows: number[]): string {
  const sorted = [...new Set(rows)].sort((a, b) => a - b);
  const parts: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const start = sorted[i]!;
    while (sorted[i + 1] === sorted[i]! + 1) i++;
    parts.push(start === sorted[i] ? `${start}` : `${start}–${sorted[i]}`);
  }
  return parts.join(", ");
}

export function UploadIssueList({ tone, title, sub, sheets, pick }: {
  tone: Tone;
  title: string;
  sub: string;
  sheets: WorkbookSheetPlan[];
  pick: (s: WorkbookSheetPlan) => { row: number; message: string }[];
}) {
  const t = TONES[tone];
  const groups = groupIssues(sheets, pick);
  const paging = usePagination(groups, PAGE_SIZE);
  const manySheets = new Set(groups.map((g) => g.sheet)).size > 1;
  return (
    <section className={`rounded-xl border bg-white overflow-hidden ${t.box}`}>
      <header className={`flex items-start gap-2 px-4 py-3 ${t.head}`}>
        <span aria-hidden="true" className="material-symbols-outlined text-[18px] shrink-0">{t.icon}</span>
        <div className="min-w-0">
          <h3 className="text-[13px] font-bold">{title}</h3>
          <p className="text-[12px]">{sub}</p>
        </div>
      </header>
      <ul className="divide-y divide-warmstone-100">
        {paging.pageRows.map((g) => (
          <li key={`${g.sheet}-${g.fix}-${g.items[0]!.what}`} className="px-4 py-2.5 space-y-1 transition-colors hover:bg-warmstone-50">
            {manySheets && <p className="text-[11px] font-bold uppercase tracking-wider text-warmstone-500">{g.sheet}</p>}
            {g.items.map((i) => (
              <div key={i.what} className="flex items-start gap-3">
                <span aria-hidden="true" className={`mt-1.5 size-1.5 shrink-0 rounded-full ${t.dot}`} />
                <p className="min-w-0 flex-1 text-[13px] text-warmstone-900">{i.what}</p>
                <span className="shrink-0 rounded-full bg-warmstone-100 px-2 py-0.5 text-[11px] font-medium text-warmstone-700 tabular-nums">
                  {i.rows.length === 1 ? "Row" : "Rows"} {rowRanges(i.rows)}
                </span>
              </div>
            ))}
            {g.fix && (
              <p className="flex items-start gap-1 pl-3.5 text-[12px] text-warmstone-500">
                <span aria-hidden="true" className="material-symbols-outlined text-[16px]">subdirectory_arrow_right</span>
                {g.fix}
              </p>
            )}
          </li>
        ))}
      </ul>
      <Pagination state={paging} />
    </section>
  );
}
