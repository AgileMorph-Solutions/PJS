import { Select } from "./Input";

interface Props {
  id?: string;
  /** "HH:MM" (hours and minutes of time taken, not a time of day), or "". */
  value: string;
  /** Always a whole "HH:MM", or "" when both lists are emptied. */
  onChange: (value: string) => void;
  /** The most hours the hours list offers. */
  maxHours: number;
  "aria-label"?: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * How long something lasted, picked as hours and minutes from two lists, never typed (time is picked, 15 Dec 2026).
 * Not TimeInput: a breakdown of 1 h 54 min is no "1:54 AM" (user, 17 Dec 2026). Picking one list fills the other with 0.
 */
export function DurationInput({ id, value, onChange, maxHours, "aria-label": ariaLabel }: Props) {
  const m = /^(\d{2}):(\d{2})$/.exec(value.trim());
  const [h, min] = m ? [String(Number(m[1])), String(Number(m[2]))] : ["", ""];
  const set = (hours: string, minutes: string) =>
    onChange(hours === "" && minutes === "" ? "" : `${pad(Number(hours || 0))}:${pad(Number(minutes || 0))}`);
  const label = ariaLabel ?? "Duration";
  return (
    <div className="grid grid-cols-2 gap-2">
      <div className="flex items-center gap-1.5">
        <Select id={id} aria-label={`${label}, hours`} value={h} onChange={(e) => set(e.target.value, min)}>
          <option value="">-</option>
          {Array.from({ length: maxHours + 1 }, (_, i) => <option key={i} value={String(i)}>{i}</option>)}
        </Select>
        <span className="text-[12px] text-warmstone-500">h</span>
      </div>
      <div className="flex items-center gap-1.5">
        <Select aria-label={`${label}, minutes`} value={min} onChange={(e) => set(h, e.target.value)}>
          <option value="">-</option>
          {Array.from({ length: 60 }, (_, i) => <option key={i} value={String(i)}>{i}</option>)}
        </Select>
        <span className="text-[12px] text-warmstone-500">min</span>
      </div>
    </div>
  );
}
