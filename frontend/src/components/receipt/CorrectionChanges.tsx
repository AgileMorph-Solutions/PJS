import type { CorrectionChange } from "@anagroci/contract/domain/receptionCorrection";
import { valueProblem, type FieldIssue } from "@anagroci/contract/domain/fieldRules";
import { stageById } from "../../data/stages";
import { Value } from "./FieldHistory";

/**
 * A correction's changes as a small table: each field, what was recorded, what it is corrected to, and, when given, what is
 * recorded now if that differs (someone changed it after the correction was sent, so approving it would be refused).
 * Shared by Price Approval's card on the truck, the send dialog and the Warehouse Incharge's review. Given `issues` (contract
 * correctionIssues), each change shows what the reception's field rules say about it: red when the value can't be right and
 * can't be sent, amber when it is only unusual.
 */
export function CorrectionChanges({ changes, now, issues }: {
  changes: readonly CorrectionChange[];
  now?: Record<string, Record<string, string>>;
  issues?: readonly FieldIssue[];
}) {
  return (
    <table className="w-full text-[13px]">
      <thead>
        <tr className="text-left text-[11px] font-bold uppercase tracking-wider text-warmstone-500">
          <th className="py-1 pr-3">Field</th>
          <th className="py-1 pr-3">Recorded</th>
          <th className="py-1">Corrected to</th>
        </tr>
      </thead>
      <tbody>
        {changes.map((c) => {
          const field = stageById[c.stageId]?.fields.find((f) => f.n === c.label);
          const current = now ? (now[c.stageId]?.[c.label] ?? "").trim() : undefined;
          const moved = current !== undefined && current !== c.from.trim();
          const hard = valueProblem(c.stageId, c.label, c.to);
          const about = [...new Set((issues ?? [])
            .filter((i) => i.involves.some(([s, l]) => s === c.stageId && l === c.label))
            .map((i) => i.message))];
          return (
            <tr key={`${c.stageId}/${c.label}`} className="border-t border-warmstone-100 align-top">
              <td className="py-1.5 pr-3">
                <span className="block font-semibold text-warmstone-900">{c.label}</span>
                <span className="block text-[12px] text-warmstone-500">{stageById[c.stageId]?.title ?? c.stageId}</span>
              </td>
              <td className="py-1.5 pr-3">
                <Value value={c.from} format={field?.format} strike={c.from !== ""} />
                {moved && <span className="block text-[12px] text-danger-700">Now {current || "empty"}: changed since this was sent</span>}
              </td>
              <td className="py-1.5">
                <Value value={c.to} format={field?.format} />
                {about.map((m) => (
                  <span key={m} className={`block text-[12px] ${hard && !hard.soft && m === hard.message ? "text-danger-700" : "text-ambernut-800"}`}>{m}</span>
                ))}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
