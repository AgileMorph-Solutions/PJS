import type { ReactNode } from "react";
import { CardTitle } from "../ui/Card";

/** One numbered step of a dispatch: the same whether it is being filled in (DispatchForm) or already sent (DispatchRecord). */
export function DispatchStep({ n, title, text, badge, done, children }: { /** Finished: a tick in place of the number. */ done?: boolean; n: number; title: string; text: string; badge?: ReactNode; children: ReactNode }) {
  return (
    <section className={`px-5 pt-4 pb-5 ${n > 1 ? "border-t border-warmstone-100" : ""}`}>
      <div className="mb-4 flex items-start gap-3">
        <span aria-hidden="true" className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-bold text-white ${done ? "bg-success-700" : "bg-brand-700"}`}>{done ? <span className="material-symbols-outlined text-[18px]">check</span> : n}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2"><CardTitle>Step {n} · {title}</CardTitle>{badge}</div>
          <p className="mt-0.5 text-[12px] text-warmstone-500">{text}</p>
        </div>
      </div>
      {children}
    </section>
  );
}
