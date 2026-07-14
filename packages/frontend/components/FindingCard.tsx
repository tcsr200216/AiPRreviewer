"use client";

import { useState } from "react";
import { api, type Finding, type FindingStatus } from "@/lib/api";
import { SeverityBadge } from "./SeverityBadge";

/**
 * Renders a single reviewed finding with:
 *   - file:line + severity + category
 *   - fact-checker reasoning
 *   - collapsible suggested fix
 *   - action buttons to transition status (whatever isn't the current one)
 *
 * `onStatusChange` lets the parent tab remove the finding from its own list
 * so the UI stays in sync without a full page refetch.
 */
export function FindingCard({
  finding,
  onStatusChange,
}: {
  finding: Finding;
  onStatusChange: (id: string, next: FindingStatus) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [pending, setPending] = useState<FindingStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function transition(next: FindingStatus) {
    setPending(next);
    setError(null);
    try {
      await api.updateFinding(finding.id, next);
      onStatusChange(finding.id, next);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPending(null);
    }
  }

  const actions = TRANSITIONS[finding.status].map((next) => ({
    next,
    label: `Move to ${next.toLowerCase()}`,
  }));

  return (
    <article className="border border-neutral-800 rounded-lg overflow-hidden">
      <header className="p-4 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <SeverityBadge severity={finding.severity} />
            <span className="text-xs text-neutral-400">
              {finding.category.toLowerCase().replace("_", "-")}
            </span>
            {finding.verified ? (
              <span className="text-[11px] px-1.5 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-800">
                verified
              </span>
            ) : null}
            <span className="text-xs text-neutral-500">
              confidence {(finding.confidence * 100).toFixed(0)}%
            </span>
          </div>
          <p className="mt-2 font-mono text-sm text-neutral-300 truncate">
            {finding.file}
            <span className="text-neutral-500">:{finding.line}</span>
          </p>
          <p className="mt-2 text-sm text-neutral-100">{finding.description}</p>
        </div>
      </header>

      {finding.reasoning ? (
        <div className="px-4 pb-3 text-xs text-neutral-400 border-t border-neutral-900 pt-3">
          <span className="font-medium text-neutral-300">
            Fact-checker reasoning:
          </span>{" "}
          {finding.reasoning}
        </div>
      ) : null}

      {finding.suggestedFix ? (
        <div className="border-t border-neutral-900">
          <button
            type="button"
            onClick={() => setExpanded((x) => !x)}
            className="w-full text-left px-4 py-2 text-xs text-neutral-300 hover:bg-neutral-900"
          >
            {expanded ? "Hide" : "Show"} suggested fix
          </button>
          {expanded ? (
            <pre className="text-xs bg-neutral-950 p-4 border-t border-neutral-900 overflow-x-auto">
              <code>{finding.suggestedFix}</code>
            </pre>
          ) : null}
        </div>
      ) : null}

      <footer className="flex items-center justify-between gap-2 border-t border-neutral-900 px-4 py-2">
        <div className="text-xs text-red-400 truncate">{error}</div>
        <div className="flex items-center gap-2">
          {actions.map(({ next, label }) => (
            <button
              key={next}
              type="button"
              disabled={pending !== null}
              onClick={() => transition(next)}
              className="text-xs px-2 py-1 rounded border border-neutral-800 hover:border-neutral-600 hover:bg-neutral-900 disabled:opacity-50"
            >
              {pending === next ? "…" : label}
            </button>
          ))}
        </div>
      </footer>
    </article>
  );
}

const TRANSITIONS: Record<FindingStatus, FindingStatus[]> = {
  APPROVED: ["REJECTED", "ESCALATED"],
  REJECTED: ["APPROVED", "ESCALATED"],
  ESCALATED: ["APPROVED", "REJECTED"],
  PENDING: ["APPROVED", "REJECTED", "ESCALATED"],
};
