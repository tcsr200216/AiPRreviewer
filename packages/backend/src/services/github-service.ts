import { Octokit } from "@octokit/rest";
import { env } from "../env.js";

let cached: Octokit | null = null;

export function getOctokit(): Octokit {
  if (cached) return cached;
  cached = new Octokit({ auth: env.GITHUB_TOKEN });
  return cached;
}

/**
 * Fetches a PR's unified diff via the diff media type.
 * Octokit typing returns `data` as the parsed PR object, but requesting
 * `application/vnd.github.v3.diff` makes GitHub return a raw diff string.
 */
export async function fetchPrDiff(
  owner: string,
  repo: string,
  prNumber: number
): Promise<string> {
  const octokit = getOctokit();
  const res = await octokit.request(
    "GET /repos/{owner}/{repo}/pulls/{pull_number}",
    {
      owner,
      repo,
      pull_number: prNumber,
      headers: { accept: "application/vnd.github.v3.diff" },
    }
  );
  return res.data as unknown as string;
}

export interface SummaryComment {
  approved: number;
  rejected: number;
  escalated: number;
  reviewId: string;
  dashboardUrl?: string;
}

export async function postPrSummaryComment(
  owner: string,
  repo: string,
  prNumber: number,
  summary: SummaryComment
): Promise<void> {
  if (!env.GITHUB_TOKEN) return;
  const dashboardLine = summary.dashboardUrl
    ? `\n\n[Open full review →](${summary.dashboardUrl})`
    : "";
  const body =
    `**PR Review Agent** completed a review.\n\n` +
    `- Approved: **${summary.approved}**\n` +
    `- Rejected: **${summary.rejected}**\n` +
    `- Escalated: **${summary.escalated}**\n\n` +
    `Review ID: \`${summary.reviewId}\`${dashboardLine}`;
  const octokit = getOctokit();
  await octokit.rest.issues.createComment({
    owner,
    repo,
    issue_number: prNumber,
    body,
  });
}
