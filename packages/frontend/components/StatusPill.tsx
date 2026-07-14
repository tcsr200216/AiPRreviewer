import type { ReviewStatus } from "@/lib/api";

const CLASSES: Record<ReviewStatus, string> = {
  PENDING: "bg-neutral-900 text-neutral-400 border-neutral-800",
  IN_PROGRESS: "bg-sky-950 text-sky-300 border-sky-800",
  COMPLETED: "bg-emerald-950 text-emerald-300 border-emerald-800",
  FAILED: "bg-red-950 text-red-300 border-red-800",
};

const LABEL: Record<ReviewStatus, string> = {
  PENDING: "pending",
  IN_PROGRESS: "in progress",
  COMPLETED: "completed",
  FAILED: "failed",
};

export function StatusPill({ status }: { status: ReviewStatus }) {
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-medium rounded border ${CLASSES[status]}`}
    >
      {LABEL[status]}
    </span>
  );
}
