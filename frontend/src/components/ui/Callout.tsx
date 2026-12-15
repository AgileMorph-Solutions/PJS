/**
 * A message in a box, read top to bottom (user, 10 Dec 2026: one long sentence was too hard to follow). The text's first
 * line is its title; lines starting "• " become a list; any other line is plain text under them.
 */
const TONES = {
  warning: { box: "border-ambernut-200 bg-ambernut-50", text: "text-ambernut-800", icon: "warning" },
  danger: { box: "border-danger-200 bg-danger-50", text: "text-danger-700", icon: "error" },
} as const;

export function Callout({ text, tone = "warning" }: { text: string; tone?: keyof typeof TONES }) {
  const t = TONES[tone];
  const [title, ...rest] = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const items = rest.filter((l) => l.startsWith("• ")).map((l) => l.slice(2));
  const after = rest.filter((l) => !l.startsWith("• "));
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 ${t.box} ${t.text}`}>
      <span aria-hidden="true" className="material-symbols-outlined text-[18px] shrink-0">{t.icon}</span>
      <div className="min-w-0 space-y-1">
        <p className="text-[13px] font-semibold">{title}</p>
        {items.length > 0 && (
          <ul className="list-disc pl-4 text-[12px] space-y-0.5">
            {items.map((l) => <li key={l}>{l}</li>)}
          </ul>
        )}
        {after.map((l) => <p key={l} className="text-[12px]">{l}</p>)}
      </div>
    </div>
  );
}
