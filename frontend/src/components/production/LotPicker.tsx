import { Field, Select } from "../ui/Input";
import { LOT_STATUS_LABELS } from "@anagroci/contract/domain/cooking";
import type { LotView } from "@anagroci/contract/types/lots";

/**
 * Which Lot a stage's records go on, shown even with one Lot so it is always plain whose they are (user, 17 Dec 2026).
 * Each Lot with the production bin it was cooked from, its kg at this stage and where it stands.
 */
export function LotPicker({ lots, value, onChange, kg }: { lots: LotView[]; value: string; onChange: (code: string) => void; kg: (l: LotView) => string }) {
  return (
    <div className="max-w-md">
      <Field label="Which Lot are you working on?">
        <Select value={value} onChange={(e) => onChange(e.target.value)}>
          {lots.map((l) => (
            <option key={l.code} value={l.code}>
              {[l.code, l.factoryBin && `Bin ${l.factoryBin}`, kg(l), LOT_STATUS_LABELS[l.status]].filter(Boolean).join(" · ")}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}
