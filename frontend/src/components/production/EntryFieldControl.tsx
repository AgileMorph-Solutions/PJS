import { Input } from "../ui/Input";
import { TimeInput } from "../ui/TimeInput";
import { DurationInput } from "../ui/DurationInput";
import { SearchSelect, type SearchSelectOption } from "../ui/SearchSelect";
import { siloLabel, type SiloSize } from "@anagroci/contract/domain/calibration";
import { LINE_DAY_HOURS, LINE_SIZES, SHELLING_LINES, type EntryField } from "@anagroci/contract/domain/lotEntries";

const cutsText = (line: string): string | undefined => {
  const sizes = LINE_SIZES[line];
  return sizes ? `cuts ${sizes.map((s) => SIZE_CODE(s)).join(" or ")}` : undefined;
};
const SIZE_CODE = (s: SiloSize) => siloLabel(s).split(" ")[0];

/** The sizes, those the chosen line usually cuts first (file 23), each marked so. */
function sizeOptions(sizes: SiloSize[], line: string | undefined): SearchSelectOption[] {
  const usual = LINE_SIZES[(line ?? "").trim()] ?? [];
  const ordered = [...usual.filter((s) => sizes.includes(s)), ...sizes.filter((s) => !usual.includes(s))];
  return ordered.map((s) => ({ value: s, label: siloLabel(s), detail: usual.includes(s) ? "usual for this line" : undefined }));
}

/** A factory's numbered machines as options: "Borma 1" to "Borma 14". `note` says what is in one now. */
export const numberedOptions = ({ count, word }: { count: number; word: string }, note?: (n: string) => Pick<SearchSelectOption, "note" | "noteTone">): SearchSelectOption[] =>
  Array.from({ length: count }, (_, i) => ({ value: String(i + 1), label: `${word[0]!.toUpperCase()}${word.slice(1)} ${i + 1}`, ...note?.(String(i + 1)) }));

/**
 * One field of a Lot record, drawn by its type: a size, a line or a list as the searchable dropdown, a time, a number,
 * text. `line` is the record's line, so a size list puts that line's usual sizes first.
 */
export function FieldControl({ field, sizes, choices, value, line, onChange, timeAllowed }: {
  field: EntryField; sizes: SiloSize[]; choices?: readonly (string | SearchSelectOption)[]; value: string; line?: string; onChange: (v: string) => void;
  /** For a time: which times can be picked (a Stop not later than the clock). */
  timeAllowed?: (v: string) => boolean;
}) {
  const change = (e: { target: { value: string } }) => onChange(e.target.value);
  const select = (options: readonly (string | SearchSelectOption)[], placeholder?: string) => (
    <SearchSelect id={`entry-${field.key}`} value={value} options={options} onChange={onChange} clearable={!field.required} aria-label={field.label} placeholder={placeholder} />
  );
  const pickMachine = field.machines && `Choose a ${field.machines.word}…`;
  if (choices) return select(choices, pickMachine);
  if (field.machines) return select(numberedOptions(field.machines), pickMachine);
  if (field.type === "size") return select(sizeOptions(sizes, line), "Choose a size…");
  if (field.type === "line") return select(SHELLING_LINES.map((l) => ({ value: l, label: `Line ${l}`, detail: cutsText(l) })), "Choose a line…");
  if (field.type === "select") return select(field.options!);
  if (field.type === "time") return <TimeInput id={`entry-${field.key}`} value={value} onChange={onChange} clearable={!field.required} aria-label={field.label} allowed={timeAllowed} />;
  if (field.type === "duration") return <DurationInput id={`entry-${field.key}`} value={value} onChange={onChange} maxHours={LINE_DAY_HOURS} aria-label={field.label} />;
  return <Input numeric={field.type === "number"} value={value} onChange={change} />;
}
