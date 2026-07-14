"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, type RepoSummary } from "@/lib/api";
import { EmptyState } from "@/components/EmptyState";
import { ErrorPanel } from "@/components/ErrorPanel";
import { StatusPill } from "@/components/StatusPill";
import { relativeTime } from "@/lib/format";

export default function DashboardPage() {
  const [repos, setRepos] = useState<RepoSummary[] | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    api
      .listRepos()
      .then((r) => setRepos(r.repos))
      .catch(setError);
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex items-baseline justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Dashboard</h1>
          <p className="text-sm text-neutral-400 mt-1">
            Repos being reviewed and their most recent PR results.
          </p>
        </div>
      </div>

      {error ? (
        <ErrorPanel error={error} />
      ) : repos === null ? (
        <p className="text-sm text-neutral-500">Loading…</p>
      ) : repos.length === 0 ? (
        <EmptyState
          title="No repos yet"
          hint={
            <>
              Point a GitHub webhook at{" "}
              <code>/api/webhook/github</code> on the backend, then open a PR to
              see it appear here.
            </>
          }
        />
      ) : (
        <ul className="grid gap-3">
          {repos.map((r) => (
            <RepoRow key={r.id} repo={r} />
          ))}
        </ul>
      )}
    </div>
  );
}

function RepoRow({ repo }: { repo: RepoSummary }) {
  const latest = repo.latestReview;
  return (
    <li className="border border-neutral-800 rounded-lg hover:border-neutral-700 transition-colors">
      <div className="p-4 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="flex items-center gap-3">
            <p className="text-base font-medium truncate">
              {repo.owner}/{repo.name}
            </p>
            <span className="text-xs text-neutral-500">
              {repo.reviewCount} review{repo.reviewCount === 1 ? "" : "s"}
            </span>
          </div>
          {latest ? (
            <p className="text-xs text-neutral-500 mt-1">
              Latest: PR #{latest.prNumber} — {latest._count.findings}{" "}
              finding{latest._count.findings === 1 ? "" : "s"} · updated{" "}
              {relativeTime(latest.createdAt)}
            </p>
          ) : (
            <p className="text-xs text-neutral-500 mt-1">No reviews yet</p>
          )}
        </div>
        <div className="flex items-center gap-3 shrink-0">
          {latest ? <StatusPill status={latest.status} /> : null}
          {latest ? (
            <Link
              href={`/reviews/${latest.id}`}
              className="text-sm text-sky-400 hover:text-sky-300"
            >
              Open →
            </Link>
          ) : null}
          <Link
            href={`/settings/${repo.id}`}
            className="text-sm text-neutral-500 hover:text-neutral-300"
          >
            Settings
          </Link>
        </div>
      </div>
    </li>
  );
}
