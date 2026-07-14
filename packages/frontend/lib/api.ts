/**
 * Typed fetch client for the PR Review Agent backend.
 *
 * All responses mirror the shape returned by packages/backend routes.
 * Types are inlined here (rather than imported from @pr-review-agent/shared)
 * to keep the frontend workspace decoupled — the API is the contract.
 */

const BACKEND_URL =
  process.env.NEXT_PUBLIC_BACKEND_URL ?? "http://localhost:3001";

// ─── Types ──────────────────────────────────────────────────────────────────

export type Severity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
export type Category =
  | "VULNERABILITY"
  | "TEST_COVERAGE"
  | "CODE_QUALITY"
  | "PERFORMANCE";
export type FindingStatus = "APPROVED" | "REJECTED" | "ESCALATED" | "PENDING";
export type ReviewStatus = "PENDING" | "IN_PROGRESS" | "COMPLETED" | "FAILED";

export interface RepoSummary {
  id: string;
  owner: string;
  name: string;
  reviewCount: number;
  latestReview: {
    id: string;
    prNumber: number;
    status: ReviewStatus;
    createdAt: string;
    _count: { findings: number };
  } | null;
  updatedAt: string;
}

export interface ReviewSummary {
  id: string;
  prNumber: number;
  prTitle: string;
  prUrl: string;
  status: ReviewStatus;
  createdAt: string;
  _count: { findings: number };
}

export interface Finding {
  id: string;
  reviewId: string;
  file: string;
  line: number;
  severity: Severity;
  category: Category;
  description: string;
  suggestedFix: string | null;
  confidence: number;
  status: FindingStatus;
  reasoning: string | null;
  verified: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ReviewDetail {
  id: string;
  repoId: string;
  prNumber: number;
  prTitle: string;
  prUrl: string;
  diff: string;
  status: ReviewStatus;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  updatedAt: string;
  repo: { owner: string; name: string };
  findings: Finding[];
}

export interface RepoSettings {
  id: string;
  repoId: string;
  severityThreshold: "low" | "medium" | "high" | "critical";
  modelTier: "fast" | "balanced" | "thorough";
  autoReview: boolean;
}

// ─── Client ─────────────────────────────────────────────────────────────────

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BACKEND_URL}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      ...(init?.headers ?? {}),
    },
    cache: "no-store",
  });
  if (!res.ok) {
    let detail = "";
    try {
      const body = (await res.json()) as { error?: string };
      detail = body?.error ?? "";
    } catch {
      /* body wasn't JSON */
    }
    throw new Error(
      `${init?.method ?? "GET"} ${path} failed (${res.status})${detail ? `: ${detail}` : ""}`
    );
  }
  return (await res.json()) as T;
}

export const api = {
  listRepos: () =>
    request<{ repos: RepoSummary[] }>("/api/repos"),

  listReviews: (owner: string, name: string, limit = 20) =>
    request<{ reviews: ReviewSummary[] }>(
      `/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/reviews?limit=${limit}`
    ),

  getReview: (id: string) =>
    request<{ review: ReviewDetail }>(`/api/reviews/${encodeURIComponent(id)}`),

  updateFinding: (id: string, status: FindingStatus) =>
    request<{ finding: Finding }>(
      `/api/findings/${encodeURIComponent(id)}`,
      { method: "PATCH", body: JSON.stringify({ status }) }
    ),

  getSettings: (repoId: string) =>
    request<{ settings: RepoSettings }>(
      `/api/settings/${encodeURIComponent(repoId)}`
    ),

  updateSettings: (repoId: string, body: Partial<Omit<RepoSettings, "id" | "repoId">>) =>
    request<{ settings: RepoSettings }>(
      `/api/settings/${encodeURIComponent(repoId)}`,
      { method: "PUT", body: JSON.stringify(body) }
    ),
};
