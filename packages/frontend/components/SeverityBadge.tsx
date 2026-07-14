import type { Severity } from "@/lib/api";

const CLASSES: Record<Severity, string> = {
  LOW: "bg-emerald-950 text-emerald-300 border-emerald-800",
  MEDIUM: "bg-amber-950 text-amber-300 border-amber-800",
  HIGH: "bg-orange-950 text-orange-300 border-orange-800",
  CRITICAL: "bg-red-950 text-red-300 border-red-800",
};

export function SeverityBadge({ severity }: { severity: Severity }) {
  return (
    <span
      className={`inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium uppercase tracking-wide rounded border ${CLASSES[severity]}`}
    >
      {severity}
    </span>
  );
}
