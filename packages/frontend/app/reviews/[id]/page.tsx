"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { api, type Finding, type FindingStatus, type ReviewDetail } from "@/lib/api";
import { EmptyState } from "@/components/EmptyState";
import { ErrorPanel } from "@/components/ErrorPanel";
import { FindingCard } from "@/components/FindingCard";
import { StatusPill } from "@/components/StatusPill";
import { relativeTime } from "@/lib/format";

type Tab = "APPROVED" | "REJECTED" | "ESCALATED";
const TABS: Tab[] = ["APPROVED", "REJECTED", "ESCALATED"];

export default function ReviewDetailPage({
  params,
}: {
  params: { id: string };
}) {
  const [review, setReview] = useState<ReviewDetail | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [tab, setTab] = useState<Tab>("APPROVED");

  useEffect(() => {
    api
      .getReview(params.id)
      .then((r) => setReview(r.review))
      .catch(setError);
  }, [params.id]);

  const grouped = useMemo(() => {
    const g: Record<Tab, Finding[]> = {
      APPROVED: [],
      REJECTED: [],
      ESCALATED: [],
    };
    for (const f of review?.findings ?? []) {
      if (f.status === "APPROVED" || f.status === "REJECTED" || f.status === "ESCALATED") {
        g[f.status].push(f);
      }
    }
    return g;
  }, [review]);

  function handleStatusChange(id: string, next: FindingStatus) {
    setReview((r) => {
      if (!r) return r;
      return {
        ...r,
        findings: r.findings.map((f) => (f.id === id ? { ...f, status: next } : f)),
      };
    });
  }

  if (error) return <ErrorPanel error={error} />;
  if (!review) return <p className="text-sm text-neutral-500">Loading…</p>;

  return (
    <div className="space-y-6">
      <div>
        <Link href="/" className="text-sm text-neutral-500 hover:text-neutral-300">
          ← Dashboard
        </Link>
        <div className="mt-2 flex items-baseline justify-between flex-wrap gap-2">
          <h1 className="text-2xl font-semibold tracking-tight">
            {review.repo.owner}/{review.repo.name}
            <span className="text-neutral-500 font-normal ml-2">
              PR #{review.prNumber}
            </span>
          </h1>
          <StatusPill status={review.status} />
        </div>
        <p className="text-sm text-neutral-400 mt-1 truncate">
          {review.prTitle}
        </p>
        <p className="text-xs text-neutral-500 mt-1">
          Reviewed {relativeTime(review.createdAt)}
          {review.prUrl ? (
            <>
              {" · "}
              <a
                href={review.prUrl}
                target="_blank"
                rel="noreferrer"
                className="text-sky-400 hover:text-sky-300"
              >
                open on GitHub
              </a>
            </>
          ) : null}
        </p>
      </div>

      <div className="border-b border-neutral-800 flex gap-6 text-sm">
        {TABS.map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`pb-2 border-b-2 -mb-px transition-colors ${
              tab === t
                ? "border-neutral-100 text-neutral-100"
                : "border-transparent text-neutral-500 hover:text-neutral-300"
            }`}
          >
            {t[0] + t.slice(1).toLowerCase()}
            <span className="ml-2 text-xs text-neutral-500">
              {grouped[t].length}
            </span>
          </button>
        ))}
      </div>

      {grouped[tab].length === 0 ? (
        <EmptyState
          title={`No ${tab.toLowerCase()} findings`}
          hint={
            tab === "APPROVED"
              ? "The fact-checker didn't approve anything in this review."
              : tab === "ESCALATED"
                ? "Nothing needed human judgment on this review."
                : "Nothing was rejected by the fact-checker."
          }
        />
      ) : (
        <div className="grid gap-3">
          {grouped[tab].map((f) => (
            <FindingCard key={f.id} finding={f} onStatusChange={handleStatusChange} />
          ))}
        </div>
      )}
    </div>
  );
}
