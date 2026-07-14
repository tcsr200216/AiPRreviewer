/**
 * @pr-review-agent/shared
 *
 * Shared types, enums, and Zod schemas used across all packages.
 * This is the single source of truth for data shapes flowing through
 * the review pipeline.
 */

import { z } from "zod";

// ─── Enums ──────────────────────────────────────────────────────────────────

export const Severity = z.enum(["low", "medium", "high", "critical"]);
export type Severity = z.infer<typeof Severity>;

export const Category = z.enum([
  "vulnerability",
  "test-coverage",
  "code-quality",
  "performance",
]);
export type Category = z.infer<typeof Category>;

export const FindingStatus = z.enum([
  "approved",
  "rejected",
  "escalated",
  "pending",
]);
export type FindingStatus = z.infer<typeof FindingStatus>;

export const ReviewStatus = z.enum([
  "pending",
  "in_progress",
  "completed",
  "failed",
]);
export type ReviewStatus = z.infer<typeof ReviewStatus>;

export const ModelTier = z.enum(["fast", "balanced", "thorough"]);
export type ModelTier = z.infer<typeof ModelTier>;

// ─── Core Schemas ───────────────────────────────────────────────────────────

/** A single finding identified by a worker agent. */
export const FindingSchema = z.object({
  file: z.string().describe("File path relative to repo root"),
  line: z.number().int().positive().describe("Line number in the file"),
  severity: Severity,
  category: Category,
  description: z.string().describe("Clear explanation of the issue"),
  suggestedFix: z
    .string()
    .optional()
    .describe("Code or description of the fix"),
  confidence: z
    .number()
    .min(0)
    .max(1)
    .describe("Model's confidence in this finding (0-1)"),
});
export type Finding = z.infer<typeof FindingSchema>;

/** A finding after fact-checking, with status and reasoning. */
export const ReviewedFindingSchema = FindingSchema.extend({
  id: z.string().describe("Unique finding identifier"),
  status: FindingStatus,
  reasoning: z
    .string()
    .describe("Fact-checker's explanation for the status decision"),
  verified: z
    .boolean()
    .default(false)
    .describe("Whether the finding was verified by executable test"),
});
export type ReviewedFinding = z.infer<typeof ReviewedFindingSchema>;

// ─── Agent Output Schemas ───────────────────────────────────────────────────

/** Planner agent output — determines review strategy. */
export const PlannerOutputSchema = z.object({
  fileGroups: z
    .array(
      z.object({
        files: z.array(z.string()).describe("Files in this group"),
        focusAreas: z
          .array(z.string())
          .describe("What to look for in these files"),
        priority: z.enum(["high", "medium", "low"]),
      })
    )
    .describe("Groups of files to assign to workers"),
  skipReview: z
    .boolean()
    .describe("True if the diff is trivial and can be skipped entirely"),
  skipReason: z
    .string()
    .optional()
    .describe("Why the review was skipped (if applicable)"),
  estimatedComplexity: z.enum(["trivial", "simple", "moderate", "complex"]),
});
export type PlannerOutput = z.infer<typeof PlannerOutputSchema>;

/** Worker agent output — findings for a file group. */
export const WorkerOutputSchema = z.object({
  findings: z.array(FindingSchema),
  filesReviewed: z.array(z.string()),
  summary: z.string().describe("Brief summary of what was found"),
});
export type WorkerOutput = z.infer<typeof WorkerOutputSchema>;

/** Fact-checker agent output — verdict on each finding. */
export const FactCheckerOutputSchema = z.object({
  reviewedFindings: z.array(
    FindingSchema.extend({
      status: FindingStatus,
      reasoning: z.string(),
    })
  ),
  overallAssessment: z
    .string()
    .describe("Summary of the fact-checking pass"),
});
export type FactCheckerOutput = z.infer<typeof FactCheckerOutputSchema>;

// ─── Pipeline Types ─────────────────────────────────────────────────────────

/** Options for configuring a review run. */
export const ReviewOptionsSchema = z.object({
  severityThreshold: Severity.default("low"),
  modelTier: ModelTier.default("balanced"),
  skipVerification: z.boolean().default(false),
  maxWorkers: z.number().int().min(1).max(10).default(5),
});
export type ReviewOptions = z.infer<typeof ReviewOptionsSchema>;

/** Final output of the review pipeline. */
export interface ReviewResult {
  approved: ReviewedFinding[];
  rejected: ReviewedFinding[];
  escalated: ReviewedFinding[];
  metadata: {
    totalFindings: number;
    totalTokensUsed: number;
    estimatedCostUsd: number;
    durationMs: number;
    modelTier: ModelTier;
    skipped: boolean;
    skipReason?: string;
  };
}

// ─── API Types ──────────────────────────────────────────────────────────────

/** Shape of a review_diff MCP tool request. */
export interface ReviewDiffRequest {
  diff: string;
  options?: Partial<ReviewOptions>;
}

/** Shape of a get_review_history MCP tool request. */
export interface ReviewHistoryRequest {
  repo: string;
  limit?: number;
}
