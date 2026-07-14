/**
 * Pipeline Orchestrator
 *
 * Builds and executes the review DAG pipeline.
 * Agents do NOT call the LLM API directly — they are stages in a DAG.
 * The pipeline runner handles ordering, parallelism, retries, and error isolation.
 *
 * Pipeline DAG:
 *
 *   planner ──→ worker-0 ──┐
 *            ──→ worker-1 ──┤
 *            ──→ worker-N ──┤──→ fact-checker ──→ classify ──→ verifier
 *                           │
 *                (parallel)
 */

import type { LLMClient } from "./llm-client.js";
import {
  runPipeline,
  PipelineContext,
  type PipelineResult,
  type PipelineStage,
} from "./pipeline.js";
import {
  CTX,
  createPlannerStage,
  createWorkerStages,
  createFactCheckerStage,
  createClassifyStage,
  createVerifierStage,
} from "./stages.js";
import type {
  ReviewResult,
  ReviewOptions,
  ReviewedFinding,
  PlannerOutput,
  ModelTier,
} from "@pr-review-agent/shared";
import { ReviewOptionsSchema } from "@pr-review-agent/shared";

// ─── Cost Estimation ────────────────────────────────────────────────────────

const COST_PER_1K_TOKENS = {
  "claude-haiku-4-20250414": { input: 0.001, output: 0.005 },
  "claude-sonnet-4-20250514": { input: 0.003, output: 0.015 },
} as const;

function estimateCost(
  inputTokens: number,
  outputTokens: number,
  model: string
): number {
  const rates =
    COST_PER_1K_TOKENS[model as keyof typeof COST_PER_1K_TOKENS] ??
    COST_PER_1K_TOKENS["claude-sonnet-4-20250514"];
  return (inputTokens / 1000) * rates.input + (outputTokens / 1000) * rates.output;
}

// ─── Pipeline Builder & Runner ──────────────────────────────────────────────

/**
 * Builds and runs the review pipeline as a DAG.
 *
 * The pipeline is built in two phases:
 * 1. Phase 1: Run planner to determine the review plan
 * 2. Phase 2: Dynamically create worker stages based on planner output,
 *    then run workers → fact-checker → classify → verifier
 *
 * This two-phase approach is needed because the number of worker stages
 * is determined at runtime by the planner's output.
 */
export async function runReview(
  diff: string,
  llmClient: LLMClient,
  rawOptions?: Partial<ReviewOptions>
): Promise<ReviewResult> {
  const startTime = Date.now();

  // Validate and apply defaults
  const options = ReviewOptionsSchema.parse(rawOptions ?? {});

  // ── Set up shared pipeline context ────────────────────────────────────
  const ctx = new PipelineContext();
  ctx.set(CTX.DIFF, diff);
  ctx.set(CTX.OPTIONS, options);
  ctx.set(CTX.LLM_CLIENT, llmClient);

  // ── Phase 1: Run planner ──────────────────────────────────────────────
  const plannerStage = createPlannerStage();

  const plannerResult = await runPipeline(
    {
      name: "review-pipeline-phase1-planner",
      stages: [plannerStage],
      callbacks: {
        onStageStart: (stage) =>
          logStage("START", stage.name),
        onStageComplete: (stage, result) =>
          logStage(result.status.toUpperCase(), stage.name, result.durationMs),
        onStageRetry: (stage, attempt, error) =>
          logStage("RETRY", stage.name, undefined, `attempt=${attempt} error=${error.message}`),
      },
    },
    ctx
  );

  if (plannerResult.status === "failed") {
    return makeFailedResult(startTime, options.modelTier, "Planner stage failed");
  }

  // ── Check early-exit ──────────────────────────────────────────────────
  const plan = ctx.get<PlannerOutput>(CTX.PLANNER_OUTPUT);
  if (plan.skipReview) {
    return {
      approved: [],
      rejected: [],
      escalated: [],
      metadata: {
        totalFindings: 0,
        totalTokensUsed: 0,
        estimatedCostUsd: 0,
        durationMs: Date.now() - startTime,
        modelTier: options.modelTier,
        skipped: true,
        skipReason: plan.skipReason ?? "Diff deemed trivial by planner",
      },
    };
  }

  // ── Phase 2: Build dynamic DAG and execute ────────────────────────────
  // Workers are created dynamically based on planner output
  const workerStages = createWorkerStages(ctx);
  const workerIds = workerStages.map((w) => w.id);

  // Fact-checker depends on ALL workers completing
  const factCheckerStage = createFactCheckerStage(workerIds);

  // Classify depends on fact-checker
  const classifyStage = createClassifyStage([factCheckerStage.id]);

  // Verifier depends on classify
  const verifierStage = createVerifierStage([classifyStage.id]);

  // Assemble the full DAG for Phase 2
  const phase2Stages: PipelineStage[] = [
    ...workerStages,
    factCheckerStage,
    classifyStage,
    verifierStage,
  ];

  const phase2Result = await runPipeline(
    {
      name: "review-pipeline-phase2-review",
      stages: phase2Stages,
      callbacks: {
        onStageStart: (stage) =>
          logStage("START", stage.name),
        onStageComplete: (stage, result) =>
          logStage(result.status.toUpperCase(), stage.name, result.durationMs),
        onStageRetry: (stage, attempt, error) =>
          logStage("RETRY", stage.name, undefined, `attempt=${attempt} error=${error.message}`),
        onStageSkipped: (stage) =>
          logStage("SKIPPED", stage.name),
        onPipelineComplete: (results) => {
          const completed = results.filter((r) => r.status === "completed").length;
          const failed = results.filter((r) => r.status === "failed").length;
          const skipped = results.filter((r) => r.status === "skipped").length;
          logStage("PIPELINE", "phase2", undefined, `completed=${completed} failed=${failed} skipped=${skipped}`);
        },
      },
    },
    ctx // Reuse same context — carries planner output, diff, options, etc.
  );

  // ── Assemble final result ─────────────────────────────────────────────
  const approved = ctx.getOrDefault<ReviewedFinding[]>(CTX.APPROVED, []);
  const rejected = ctx.getOrDefault<ReviewedFinding[]>(CTX.REJECTED, []);
  const escalated = ctx.getOrDefault<ReviewedFinding[]>(CTX.ESCALATED, []);

  const durationMs = Date.now() - startTime;

  // Aggregate stage metadata
  const allStageResults = [
    ...plannerResult.stages,
    ...phase2Result.stages,
  ];

  return {
    approved,
    rejected,
    escalated,
    metadata: {
      totalFindings: approved.length + rejected.length + escalated.length,
      totalTokensUsed: 0, // TODO: accumulate from LLM call results
      estimatedCostUsd: 0,
      durationMs,
      modelTier: options.modelTier,
      skipped: false,
    },
  };
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function makeFailedResult(
  startTime: number,
  modelTier: ModelTier,
  reason: string
): ReviewResult {
  return {
    approved: [],
    rejected: [],
    escalated: [],
    metadata: {
      totalFindings: 0,
      totalTokensUsed: 0,
      estimatedCostUsd: 0,
      durationMs: Date.now() - startTime,
      modelTier,
      skipped: false,
    },
  };
}

function logStage(
  status: string,
  name: string,
  durationMs?: number,
  extra?: string
): void {
  const dur = durationMs !== undefined ? ` (${durationMs}ms)` : "";
  const ext = extra ? ` ${extra}` : "";
  // Use stderr to avoid corrupting MCP stdio transport
  process.stderr.write(`[pipeline] ${status} ${name}${dur}${ext}\n`);
}
