import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

export interface ComboOption {
  value: string;
  label: string;
  /** Muted text after the label. Also searched. */
  detail?: string;
  /** "emphasis": the detail is the figure to read (a Bin's stock, what is left of a lot), shown in red so it stands out. */
  detailTone?: "emphasis";
  /** A number to read and compare down the list (a Bin's stock), right-aligned in its own column: `value` in bold, `note`
   * muted after it. Not searched. */
  figure?: { value: string; note?: string };
  /** A second line under the label, wrapped to the list's width: what the choice is doing now ("In use: …"). Not searched. */
  note?: string;
  /** "busy": the note is a state to notice before picking (a cooker in use), in amber. */
  noteTone?: "busy";
  /** Shown but can't be picked (MultiSelect greys it and says why through its detail). */
  disabled?: boolean;
}

type Position = { left: number; width: number; maxHeight: number; top?: number; bottom?: number };

const PANEL_HEIGHT = 256;
const GAP = 6;
const PANEL_ROOM = PANEL_HEIGHT + 2 * GAP; // Below this much space under the box, the panel opens upward if there's more room there.
const MIN_WIDTH = 240; // A narrow box (a grid cell) still gets a list its labels can be read in.

/** What can be seen of the page: on a phone, the part above the keyboard. */
function visibleArea() {
  const view = window.visualViewport;
  const top = view?.offsetTop ?? 0;
  return { top, bottom: top + (view?.height ?? window.innerHeight) };
}

function onScreen(box: HTMLElement): boolean {
  const r = box.getBoundingClientRect();
  const view = visibleArea();
  return r.top >= view.top && r.bottom <= view.bottom;
}

/**
 * Where the panel goes for a box as it stands now. What is on screen is the visual viewport: on a phone the keyboard covers the
 * bottom of the window without making the window smaller, so the space under the box ends at the keyboard.
 */
function placeUnder(box: HTMLElement): Position {
  const r = box.getBoundingClientRect();
  const view = visibleArea();
  const below = view.bottom - r.bottom;
  const above = r.top - view.top;
  const upward = below < PANEL_ROOM && above > below;
  const width = Math.min(Math.max(r.width, MIN_WIDTH), window.innerWidth - 2 * GAP);
  return {
    left: Math.max(GAP, Math.min(r.left, window.innerWidth - GAP - width)), width,
    maxHeight: Math.max(120, Math.min(PANEL_HEIGHT, (upward ? above : below) - 2 * GAP)),
    ...(upward ? { bottom: window.innerHeight - r.top + GAP } : { top: r.bottom + GAP }),
  };
}

/**
 * What MultiSelect and SearchSelect share: the typed search, the panel's place on screen and the keyboard.
 * The panel is positioned from the box (fixed), like ColumnFilterMenu's, because a card's overflow-hidden would
 * clip anything hanging below it. Each option's search text is lower-cased once per list, not on every key.
 */
export function useComboPanel<T extends ComboOption>(id: string, options: T[], onPick: (value: string) => void, opts: { openEmpty?: boolean } = {}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<Position | null>(null);
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLUListElement>(null);

  const haystack = useMemo(() => options.map((o) => `${o.label} ${o.detail ?? ""}`.toLowerCase()), [options]);
  const needle = query.trim().toLowerCase();
  const shown = useMemo(() => (needle ? options.filter((_, i) => haystack[i]!.includes(needle)) : options), [options, haystack, needle]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!panel.current?.contains(target) && !input.current?.contains(target)) setOpen(false);
    };
    // The panel follows its box when the page moves. It used to close instead, and on a phone the keyboard opening both
    // resizes and scrolls the page, so the list and what was being typed vanished at the first tap (24 Dec 2026).
    let frame = 0;
    const follow = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => { if (input.current) setPos(placeUnder(input.current)); });
    };
    // The keyboard can cover the box itself, and not every browser scrolls it back: typing must stay in sight.
    const resized = () => {
      if (input.current && !onScreen(input.current)) input.current.scrollIntoView({ block: "center" });
      follow();
    };
    const scrolled = (e: Event) => { if (!panel.current?.contains(e.target as Node)) follow(); };
    document.addEventListener("mousedown", away);
    window.addEventListener("scroll", scrolled, true);
    window.addEventListener("resize", resized);
    window.visualViewport?.addEventListener("resize", resized);
    window.visualViewport?.addEventListener("scroll", follow);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("mousedown", away);
      window.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("resize", resized);
      window.visualViewport?.removeEventListener("resize", resized);
      window.visualViewport?.removeEventListener("scroll", follow);
    };
  }, [open]);

  useEffect(() => {
    if (open) document.getElementById(`${id}-option-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, id]);

  function show(startAt = 0) {
    // An empty list has nothing to show, unless the panel offers to add to it (SearchSelect's onCreate).
    if (open || !input.current || (options.length === 0 && !opts.openEmpty)) return;
    setPos(placeUnder(input.current));
    setActive(startAt);
    setOpen(true);
  }

  function search(text: string) {
    setQuery(text);
    setActive(0);
    show();
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) return show();
      setActive((a) => (e.key === "ArrowDown" ? Math.min(a + 1, shown.length - 1) : Math.max(a - 1, 0)));
    } else if (e.key === "Enter") {
      e.preventDefault(); // Enter picks an option here; it must never submit the form around this box.
      if (open && shown[active] && !shown[active].disabled) onPick(shown[active].value);
    } else if (e.key === "Escape" && open) {
      setOpen(false);
      setQuery(""); // Backing out: what was typed isn't an answer.
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  }

  /** Props for the box itself. */
  const inputProps = {
    ref: input, id, role: "combobox" as const, autoComplete: "off", "aria-expanded": open, "aria-controls": `${id}-list`,
    "aria-autocomplete": "list" as const, "aria-activedescendant": open && shown[active] ? `${id}-option-${active}` : undefined, onKeyDown,
  };
  /** Props for one row of the panel. */
  const optionProps = (i: number, value: string) => ({
    id: `${id}-option-${i}`, role: "option" as const,
    // Keeps focus in the box, so typing carries on after a pick.
    onMouseDown: (e: { preventDefault: () => void }) => e.preventDefault(),
    onClick: () => { if (!options.find((o) => o.value === value)?.disabled) onPick(value); },
    onMouseEnter: () => setActive(i),
  });

  return { query, setQuery, open, setOpen, pos, active, shown, panel, input, show, search, inputProps, optionProps };
}
