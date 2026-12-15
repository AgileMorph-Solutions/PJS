/**
 * Shown the moment a decision is pressed, in place of its buttons (14 Dec 2026, user: approval should be instant). The
 * request is still on its way: if it fails, the caller puts the buttons back with the error.
 */
export function DecidedNote({ decision }: { decision: "approved" | "rejected" }) {
  const approved = decision === "approved";
  return (
    <p role="status" className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-[13px] font-semibold ${approved ? "border-success-200 bg-success-50 text-success-800" : "border-danger-200 bg-danger-50 text-danger-800"}`}>
      <span aria-hidden="true" className="material-symbols-outlined text-[18px]">{approved ? "check_circle" : "cancel"}</span>
      {approved ? "Approved" : "Rejected"}
    </p>
  );
}
