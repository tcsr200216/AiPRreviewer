import { AnthropicLLMClient, runReview } from "@pr-review-agent/engine";
import type { LLMClient } from "@pr-review-agent/engine";
import type {
  Category,
  ReviewedFinding,
  ReviewOptions,
  ReviewResult,
  Severity,
} from "@pr-review-agent/shared";
import type { Prisma } from "@prisma/client";
import {
  Category as PrismaCategory,
  FindingStatus as PrismaFindingStatus,
  ReviewStatus as PrismaReviewStatus,
  Severity as PrismaSeverity,
} from "@prisma/client";
import { prisma } from "../db.js";
import { env } from "../env.js";
import { log } from "../logger.js";

export interface PrPayload {
  owner: string;
  repo: string;
  prNumber: number;
  prTitle: string;
  prUrl: string;
  diff: string;
}

export const SEVERITY_MAP: Record<Severity, PrismaSeverity> = {
  low: PrismaSeverity.LOW,
  medium: PrismaSeverity.MEDIUM,
  high: PrismaSeverity.HIGH,
  critical: PrismaSeverity.CRITICAL,
};

export const CATEGORY_MAP: Record<Category, PrismaCategory> = {
  vulnerability: PrismaCategory.VULNERABILITY,
  "test-coverage": PrismaCategory.TEST_COVERAGE,
  "code-quality": PrismaCategory.CODE_QUALITY,
  performance: PrismaCategory.PERFORMANCE,
};

export function toPrismaFinding(
  f: ReviewedFinding,
  status: PrismaFindingStatus
): Prisma.FindingCreateWithoutReviewInput {
  return {
    file: f.file,
    line: f.line,
    severity: SEVERITY_MAP[f.severity],
    category: CATEGORY_MAP[f.category],
    description: f.description,
    suggestedFix: f.suggestedFix ?? null,
    confidence: f.confidence,
    status,
    reasoning: f.reasoning,
    verified: f.verified ?? false,
  };
}

/**
 * Get-or-create the Repo row for (owner, name).
 * Also seeds RepoSettings on first sight so downstream reads never see a null.
 */
export async function upsertRepo(
  owner: string,
  name: string
): Promise<{ id: string }> {
  return prisma.repo.upsert({
    where: { owner_name: { owner, name } },
    update: {},
    create: {
      owner,
      name,
      settings: { create: {} },
    },
    select: { id: true },
  });
}

/**
 * Runs the review engine on a PR diff and persists the outcome.
 * Returns the Review row id so callers can post a summary link.
 */
export async function reviewAndPersist(
  payload: PrPayload,
  opts?: {
    llmClient?: LLMClient;
    reviewOptions?: Partial<ReviewOptions>;
  }
): Promise<{ reviewId: string; result: ReviewResult }> {
  const { owner, repo, prNumber, prTitle, prUrl, diff } = payload;

  const repoRow = await upsertRepo(owner, repo);

  const review = await prisma.review.create({
    data: {
      repoId: repoRow.id,
      prNumber,
      prTitle,
      prUrl,
      diff,
      status: PrismaReviewStatus.IN_PROGRESS,
    },
    select: { id: true },
  });

  log.info("review started", { reviewId: review.id, owner, repo, prNumber });

  try {
    const llmClient =
      opts?.llmClient ?? new AnthropicLLMClient(env.ANTHROPIC_API_KEY);
    const result = await runReview(diff, llmClient, opts?.reviewOptions);

    const findingsData: Prisma.FindingCreateWithoutReviewInput[] = [
      ...result.approved.map((f) => toPrismaFinding(f, PrismaFindingStatus.APPROVED)),
      ...result.rejected.map((f) => toPrismaFinding(f, PrismaFindingStatus.REJECTED)),
      ...result.escalated.map((f) => toPrismaFinding(f, PrismaFindingStatus.ESCALATED)),
    ];

    await prisma.review.update({
      where: { id: review.id },
      data: {
        status: PrismaReviewStatus.COMPLETED,
        metadata: result.metadata as unknown as Prisma.InputJsonValue,
        findings: { create: findingsData },
      },
    });

    log.info("review completed", {
      reviewId: review.id,
      approved: result.approved.length,
      rejected: result.rejected.length,
      escalated: result.escalated.length,
      durationMs: result.metadata.durationMs,
    });

    return { reviewId: review.id, result };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.error("review failed", { reviewId: review.id, message });
    await prisma.review.update({
      where: { id: review.id },
      data: {
        status: PrismaReviewStatus.FAILED,
        metadata: { error: message } as unknown as Prisma.InputJsonValue,
      },
    });
    throw err;
  }
}
