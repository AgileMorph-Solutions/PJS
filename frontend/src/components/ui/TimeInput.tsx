import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { inputClass } from "./Input";

interface Props {
  id?: string;
  /** "HH:MM" on the 24-hour clock, or "". */
  value: string;
  /** Always a whole time, "HH:MM" on the 24-hour clock, or "" when cleared. */
  onChange: (value: string) => void;
  onBlur?: () => void;
  /** A red edge, for a value the form refuses. */
  invalid?: boolean;
  /** Offers a × to empty it (a Stop left blank while the load cooks). */
  clearable?: boolean;
  placeholder?: string;
  "aria-label"?: string;
  /** Whether a whole "HH:MM" may be picked (a Stop not later than the clock): one that may not is greyed out and can't be clicked. */
  allowed?: (value: string) => boolean;
}

const HOURS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0"));
const PERIODS = ["AM", "PM"] as const;
type Period = (typeof PERIODS)[number];
type Parts = { hour: number; minute: string; period: Period };

const pad = (n: number) => String(n).padStart(2, "0");

/** "19:43" as the picker shows it: hour 7, minute "43", PM. Null for "" or anything that isn't a time. */
function split(value: string): Parts | null {
  const m = /^(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const h = Number(m[1]);
  return { hour: h % 12 === 0 ? 12 : h % 12, minute: m[2]!, period: h >= 12 ? "PM" : "AM" };
}
const join = ({ hour, minute, period }: Parts) => `${pad((hour % 12) + (period === "PM" ? 12 : 0))}:${minute}`;
const nowParts = (): Parts => split(`${pad(new Date().getHours())}:${pad(new Date().getMinutes())}`)!;

const PANEL_WIDTH = 264;
const PANEL_ROOM = 300; // the panel's height and gap: with less room under the box, it opens upward if there's more there.
type Position = { left: number; top?: number; bottom?: number };

/**
 * A time of day, picked and never typed (user, 15 Dec 2026). Closed, it is one box like every other field ("7:38 PM");
 * open, a panel with three columns, hour, minute and AM/PM, each picked with a click, and Now. The value stays "HH:MM" on
 * the 24-hour clock, as everything else in the app reads it. The panel is placed from the box (fixed), as SearchSelect's
 * list is, so a card or modal can't clip it.
 */
export function TimeInput({ id, value, onChange, onBlur, invalid, clearable, placeholder = "Choose a time", "aria-label": ariaLabel, allowed }: Props) {
  const parts = split(value);
  const [pos, setPos] = useState<Position | null>(null);
  const box = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const open = pos !== null;

  function show() {
    const r = box.current!.getBoundingClientRect();
    const below = window.innerHeight - r.bottom;
    const upward = below < PANEL_ROOM && r.top > below;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - PANEL_WIDTH - 8));
    setPos({ left, ...(upward ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 }) });
  }
  function close() {
    if (!open) return;
    setPos(null);
    onBlur?.();
  }

  // Closes on a click elsewhere, a page scroll (it is placed once) or a resize; scrolling its own columns doesn't count.
  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => { if (!panel.current?.contains(e.target as Node) && !box.current?.contains(e.target as Node)) close(); };
    const scrolled = (e: Event) => { if (!panel.current?.contains(e.target as Node)) close(); };
    document.addEventListener("mousedown", away);
    window.addEventListener("scroll", scrolled, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", away);
      window.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("resize", close);
    };
  });

  // Opened, each column starts at what is picked, in the middle of the column.
  useLayoutEffect(() => {
    if (!open) return;
    panel.current?.querySelectorAll<HTMLElement>("[data-picked=true]").forEach((el) => {
      const col = el.parentElement!;
      col.scrollTop = el.offsetTop - col.clientHeight / 2 + el.clientHeight / 2;
    });
  }, [open]);

  // An empty time takes the rest from the clock now, so one click on a minute gives a whole time.
  const base = () => parts ?? nowParts();
  const pick = (change: Partial<Parts>) => onChange(join({ ...base(), ...change }));
  // An hour (or AM/PM) can be picked when some time in it can; a minute when the whole time it makes can.
  const can = (change: Partial<Parts>) => {
    if (!allowed) return true;
    const p = { ...base(), ...change };
    const hours = change.hour !== undefined || change.minute !== undefined ? [p.hour] : HOURS;
    const minutes = change.minute !== undefined ? [p.minute] : MINUTES;
    return hours.some((hour) => minutes.some((minute) => allowed(join({ ...p, hour, minute }))));
  };

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape" && open) { e.preventDefault(); close(); }
  }

  const column = <T extends string | number>(label: string, items: readonly T[], picked: T | undefined, text: (v: T) => string, onPick: (v: T) => void, ok: (v: T) => boolean) => (
    <div role="listbox" aria-label={label} className="relative h-56 overflow-y-auto overscroll-contain py-1 flex-1">
      {items.map((v) => {
        const on = v === picked;
        const off = !ok(v);
        return (
          <button
            key={v} type="button" role="option" aria-selected={on} aria-disabled={off || undefined} disabled={off} data-picked={on} onClick={() => onPick(v)}
            className={`block w-full px-2 py-1.5 rounded-lg text-center text-[13px] tabular-nums transition-colors ${on ? "bg-brand-700 text-white font-bold" : "text-warmstone-800 hover:bg-warmstone-100"} disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-transparent`}
          >
            {text(v)}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="relative" onKeyDown={onKeyDown}>
      <button
        ref={box} id={id} type="button" aria-label={ariaLabel} aria-haspopup="dialog" aria-expanded={open}
        onClick={() => (open ? close() : show())}
        className={`${inputClass} text-left tabular-nums cursor-pointer ${clearable && parts ? "pr-16" : "pr-9"} ${parts ? "" : "text-warmstone-400"} ${invalid ? "border-danger-700 ring-1 ring-danger-700" : ""}`}
      >
        {parts ? `${parts.hour}:${parts.minute} ${parts.period}` : placeholder}
      </button>
      {clearable && parts && (
        <button
          type="button" aria-label={`Clear ${(ariaLabel ?? "the time").toLowerCase()}`} tabIndex={-1}
          onClick={(e) => { e.preventDefault(); setPos(null); onChange(""); }}
          className="absolute right-8 top-1/2 -translate-y-1/2 p-0.5 rounded-lg text-warmstone-400 hover:bg-warmstone-100 hover:text-warmstone-700 transition-colors"
        >
          <span aria-hidden="true" className="material-symbols-outlined text-[16px] block">close</span>
        </button>
      )}
      <span aria-hidden="true" className="material-symbols-outlined absolute right-3 top-1/2 -translate-y-1/2 text-[18px] text-warmstone-400 pointer-events-none">schedule</span>

      {pos && (
        <div
          ref={panel} role="dialog" aria-label={ariaLabel ?? "Choose a time"} style={{ ...pos, width: PANEL_WIDTH }}
          // Inside a <label> (every Field), a click in the panel also "clicks" the label, which would toggle the box again.
          onClick={(e) => e.preventDefault()}
          className="fixed z-40 rounded-xl border border-warmstone-200 bg-white shadow-lg"
        >
          <div className="grid grid-cols-3 px-2 pt-2 text-center text-[11px] font-bold uppercase tracking-wider text-warmstone-500">
            <span>Hour</span><span>Minute</span><span>AM / PM</span>
          </div>
          <div className="flex gap-1 px-2">
            {column("Hour", HOURS, parts?.hour, String, (hour) => pick({ hour }), (hour) => can({ hour }))}
            {column("Minute", MINUTES, parts?.minute, String, (minute) => pick({ minute }), (minute) => can({ minute }))}
            {column("AM or PM", PERIODS, parts?.period, String, (period) => pick({ period }), (period) => can({ period }))}
          </div>
          <div className="flex items-center justify-between gap-2 px-3 py-2 border-t border-warmstone-100">
            <button type="button" onClick={() => onChange(join(nowParts()))} className="px-2 py-1 rounded-lg text-[12px] font-semibold text-brand-700 hover:bg-warmstone-100 transition-colors">
              Now
            </button>
            <button type="button" onClick={close} className="px-3 py-1 rounded-lg text-[12px] font-bold text-white bg-brand-700 hover:bg-brand-800 transition-colors">
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
