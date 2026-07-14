/**
 * Pipeline Stage Definitions
 *
 * Each agent is a pipeline stage that reads/writes to PipelineContext.
 * No stage directly calls the LLM API — the pipeline runner owns execution,
 * and stages declare their dependencies explicitly.
 *
 * DAG structure:
 *
 *   ┌──────────┐
 *   │ planner  │
 *   └────┬─────┘
 *        │
 *   ┌────▼─────┐  (dynamic: N workers spawned based on planner output)
 *   │ workers  │  (parallel, all depend on planner)
 *   └────┬─────┘
 *        │
 *   ┌────▼────────┐
 *   │ fact-checker │  (depends on all workers)
 *   └────┬────────┘
 *        │
 *   ┌────▼────────┐
 *   │  classify   │  (depends on fact-checker)
 *   └────┬────────┘
 *        │
 *   ┌────▼────────┐
 *   │  verifier   │  (depends on classify)
 *   └─────────────┘
 */

import { createStage, type PipelineStage, type PipelineContext } from "./pipeline.js";
import type { LLMClient } from "./llm-client.js";
import { MODEL_TIERS } from "./llm-client.js";
import {
  PlannerOutputSchema,
  WorkerOutputSchema,
  FactCheckerOutputSchema,
  type PlannerOutput,
  type WorkerOutput,
  type Finding,
  type FactCheckerOutput,
  type ReviewedFinding,
  type ModelTier,
  type ReviewOptions,
} from "@pr-review-agent/shared";
import { runVerification } from "./verifier.js";
import { randomUUID } from "node:crypto";

// ─── Context Keys ───────────────────────────────────────────────────────────
// Typed keys for pipeline context — prevents typo bugs.

export const CTX = {
  DIFF: "diff",
  OPTIONS: "options",
  LLM_CLIENT: "llmClient",
  PLANNER_OUTPUT: "plannerOutput",
  WORKER_FINDINGS: "workerFindings",
  FACT_CHECKER_OUTPUT: "factCheckerOutput",
  APPROVED: "approved",
  REJECTED: "rejected",
  ESCALATED: "escalated",
} as const;

// ─── System Prompts ─────────────────────────────────────────────────────────

const PLANNER_SYSTEM_PROMPT = `You are a code review planner. Your job is to analyze a pull request diff and create a review plan.

You MUST respond by calling the "create_plan" tool with a structured review plan.

Rules:
1. Group related files together (e.g., a component and its test, a model and its migration).
2. Assign priority based on risk: security-sensitive files (auth, crypto, SQL) are HIGH, tests and docs are LOW.
3. If the diff is TRIVIAL (only whitespace, comments, README, or changelog changes), set skipReview=true.
4. Estimate complexity: trivial (< 10 lines, formatting only), simple (< 50 lines, single concern), moderate (50-200 lines or multiple concerns), complex (> 200 lines or cross-cutting).
5. Keep file groups to at most 5 files each — smaller groups get better review quality.
6. Focus areas should be specific: "check for SQL injection in query construction" not "review code".`;

const WORKER_SYSTEM_PROMPT = `You are a senior code reviewer. You review pull request diffs for security vulnerabilities, test coverage gaps, code quality issues, and performance problems.

You MUST respond by calling the "report_findings" tool with your findings.

Rules:
1. Only flag REAL issues — do not invent problems. Every finding must reference a specific file and line from the diff.
2. For vulnerabilities: be specific about the attack vector.
3. For test coverage: identify code paths that lack tests and explain what scenario is untested.
4. Assign severity honestly: critical (exploitable), high (security/significant bug), medium (code smell/minor bug), low (style/naming).
5. Set confidence based on how certain you are (0-1). If you're guessing, say so.
6. Suggest a concrete fix when possible — actual code, not vague advice.
7. If a file group has NO issues, return an empty findings array.`;

const FACT_CHECKER_SYSTEM_PROMPT = `You are a fact-checker for code review findings. Verify each finding against the original diff and decide whether to APPROVE, REJECT, or ESCALATE it.

You MUST respond by calling the "submit_verdicts" tool with your verdicts.

Rules:
1. APPROVE if: the file and line exist in the diff, the issue is real, severity is appropriate.
2. REJECT if: the finding references a file or line NOT in the diff (hallucination), or the issue is not real. Explain why.
3. ESCALATE if: you're not sure — requires human judgment.

Verify line numbers match actual diff content. Be skeptical of high-severity findings with low confidence.`;

// ─── Tool Schemas (for LLM tool_use calls) ──────────────────────────────────

const PLANNER_TOOL = {
  name: "create_plan",
  description: "Create a structured review plan for the PR diff.",
  inputSchema: PlannerOutputSchema,
};

const WORKER_TOOL = {
  name: "report_findings",
  description: "Report findings from reviewing the code diff.",
  inputSchema: WorkerOutputSchema,
};

const FACT_CHECKER_TOOL = {
  name: "submit_verdicts",
  description: "Submit verdicts on each finding.",
  inputSchema: FactCheckerOutputSchema,
};

// ─── Stage: Planner ─────────────────────────────────────────────────────────

export function createPlannerStage(): PipelineStage {
  return createStage({
    name: "planner",
    dependsOn: [],
    retryConfig: { maxRetries: 2, initialDelayMs: 1000, backoffMultiplier: 2, maxDelayMs: 10_000 },
    async execute(ctx: PipelineContext) {
      const diff = ctx.get<string>(CTX.DIFF);
      const options = ctx.get<ReviewOptions>(CTX.OPTIONS);
      const llmClient = ctx.get<LLMClient>(CTX.LLM_CLIENT);
      const model = MODEL_TIERS[options.modelTier].planner;

      const result = await llmClient.call({
        model,
        systemPrompt: PLANNER_SYSTEM_PROMPT,
        messages: [
          { role: "user", content: `Analyze this PR diff and create a review plan:\n\n${diff}` },
        ],
        tools: [PLANNER_TOOL],
        cacheSystemPrompt: true,
      });

      const toolCall = result.toolCalls.find((tc) => tc.name === "create_plan");
      if (!toolCall) {
        throw new Error("Planner did not call create_plan tool");
      }

      const parsed = PlannerOutputSchema.safeParse(toolCall.input);
      if (!parsed.success) {
        throw new Error(`Planner output validation failed: ${parsed.error.message}`);
      }

      ctx.set(CTX.PLANNER_OUTPUT, parsed.data);
    },
  });
}

// ─── Stage: Workers (dynamic, parallel) ─────────────────────────────────────

/**
 * Creates worker stages dynamically based on planner output.
 * Each worker is an independent stage — they all run in parallel.
 *
 * Note: Workers have no dependsOn because the planner runs in Phase 1
 * (a separate pipeline invocation). By the time workers are created,
 * the planner output is already in the context.
 */
export function createWorkerStages(
  ctx: PipelineContext
): PipelineStage[] {
  const plan = ctx.get<PlannerOutput>(CTX.PLANNER_OUTPUT);
  const options = ctx.get<ReviewOptions>(CTX.OPTIONS);

  return plan.fileGroups.slice(0, options.maxWorkers).map((group, index) =>
    createStage({
      name: `worker-${index}`,
      dependsOn: [], // No deps — planner already ran in Phase 1
      retryConfig: { maxRetries: 1, initialDelayMs: 500, backoffMultiplier: 2, maxDelayMs: 5_000 },
      async execute(workerCtx: PipelineContext) {
        const diff = workerCtx.get<string>(CTX.DIFF);
        const workerOptions = workerCtx.get<ReviewOptions>(CTX.OPTIONS);
        const llmClient = workerCtx.get<LLMClient>(CTX.LLM_CLIENT);
        const model = MODEL_TIERS[workerOptions.modelTier].worker;

        const userMessage = `Review this diff for the following files: ${group.files.join(", ")}
Focus areas: ${group.focusAreas.join(", ")}
Priority: ${group.priority}

Diff:
${diff}`;

        const result = await llmClient.call({
          model,
          systemPrompt: WORKER_SYSTEM_PROMPT,
          messages: [{ role: "user", content: userMessage }],
          tools: [WORKER_TOOL],
          cacheSystemPrompt: true,
        });

        const toolCall = result.toolCalls.find((tc) => tc.name === "report_findings");
        if (!toolCall) {
          throw new Error(`Worker-${index} did not call report_findings tool`);
        }

        const parsed = WorkerOutputSchema.safeParse(toolCall.input);
        if (!parsed.success) {
          throw new Error(`Worker-${index} output validation failed: ${parsed.error.message}`);
        }

        // Accumulate findings in context (thread-safe via sequential writes)
        const existing = workerCtx.getOrDefault<Finding[]>(CTX.WORKER_FINDINGS, []);
        workerCtx.set(CTX.WORKER_FINDINGS, [...existing, ...parsed.data.findings]);
      },
    })
  );
}

// ─── Stage: Fact-Checker ────────────────────────────────────────────────────

export function createFactCheckerStage(dependsOn: string[]): PipelineStage {
  return createStage({
    name: "fact-checker",
    dependsOn,
    retryConfig: { maxRetries: 2, initialDelayMs: 1000, backoffMultiplier: 2, maxDelayMs: 10_000 },
    shouldRun(ctx: PipelineContext) {
      const findings = ctx.getOrDefault<Finding[]>(CTX.WORKER_FINDINGS, []);
      return findings.length > 0;
    },
    async execute(ctx: PipelineContext) {
      const diff = ctx.get<string>(CTX.DIFF);
      const findings = ctx.get<Finding[]>(CTX.WORKER_FINDINGS);
      const options = ctx.get<ReviewOptions>(CTX.OPTIONS);
      const llmClient = ctx.get<LLMClient>(CTX.LLM_CLIENT);
      const model = MODEL_TIERS[options.modelTier].factChecker;

      if (findings.length === 0) {
        ctx.set(CTX.FACT_CHECKER_OUTPUT, {
          reviewedFindings: [],
          overallAssessment: "No findings to review.",
        } satisfies FactCheckerOutput);
        return;
      }

      const userMessage = `Here are the findings from the code review workers. Verify each one against the original diff.

## Findings to verify:
${JSON.stringify(findings, null, 2)}

## Original diff:
${diff}`;

      const result = await llmClient.call({
        model,
        systemPrompt: FACT_CHECKER_SYSTEM_PROMPT,
        messages: [{ role: "user", content: userMessage }],
        tools: [FACT_CHECKER_TOOL],
        cacheSystemPrompt: true,
      });

      const toolCall = result.toolCalls.find((tc) => tc.name === "submit_verdicts");
      if (!toolCall) {
        throw new Error("Fact-checker did not call submit_verdicts tool");
      }

      const parsed = FactCheckerOutputSchema.safeParse(toolCall.input);
      if (!parsed.success) {
        throw new Error(`Fact-checker output validation failed: ${parsed.error.message}`);
      }

      ctx.set(CTX.FACT_CHECKER_OUTPUT, parsed.data);
    },
  });
}

// ─── Stage: Classify ────────────────────────────────────────────────────────

export function createClassifyStage(dependsOn: string[]): PipelineStage {
  return createStage({
    name: "classify",
    dependsOn,
    retryConfig: { maxRetries: 0, initialDelayMs: 0, backoffMultiplier: 1, maxDelayMs: 0 },
    async execute(ctx: PipelineContext) {
      const options = ctx.get<ReviewOptions>(CTX.OPTIONS);
      const factCheckerOutput = ctx.getOrDefault<FactCheckerOutput>(
        CTX.FACT_CHECKER_OUTPUT,
        { reviewedFindings: [], overallAssessment: "No findings." }
      );

      const approved: ReviewedFinding[] = [];
      const rejected: ReviewedFinding[] = [];
      const escalated: ReviewedFinding[] = [];

      const severityOrder = ["low", "medium", "high", "critical"] as const;
      const thresholdIdx = severityOrder.indexOf(options.severityThreshold);

      for (const finding of factCheckerOutput.reviewedFindings) {
        const reviewedFinding: ReviewedFinding = {
          ...finding,
          id: randomUUID(),
          verified: false,
        };

        const findingSeverityIdx = severityOrder.indexOf(finding.severity);
        if (findingSeverityIdx < thresholdIdx) {
          rejected.push({
            ...reviewedFinding,
            status: "rejected",
            reasoning: `Below severity threshold (${options.severityThreshold})`,
          });
          continue;
        }

        switch (finding.status) {
          case "approved":
            approved.push(reviewedFinding);
            break;
          case "rejected":
            rejected.push(reviewedFinding);
            break;
          case "escalated":
            escalated.push(reviewedFinding);
            break;
          default:
            escalated.push(reviewedFinding);
        }
      }

      ctx.set(CTX.APPROVED, approved);
      ctx.set(CTX.REJECTED, rejected);
      ctx.set(CTX.ESCALATED, escalated);
    },
  });
}

// ─── Stage: Verifier ────────────────────────────────────────────────────────

export function createVerifierStage(dependsOn: string[]): PipelineStage {
  return createStage({
    name: "verifier",
    dependsOn,
    retryConfig: { maxRetries: 0, initialDelayMs: 0, backoffMultiplier: 1, maxDelayMs: 0 },
    shouldRun(ctx: PipelineContext) {
      const options = ctx.get<ReviewOptions>(CTX.OPTIONS);
      return !options.skipVerification;
    },
    async execute(ctx: PipelineContext) {
      const approved = ctx.get<ReviewedFinding[]>(CTX.APPROVED);

      for (const finding of approved) {
        if (finding.category === "test-coverage" && finding.suggestedFix) {
          try {
            const result = await runVerification({
              testCode: finding.suggestedFix,
              language: "typescript",
              timeoutMs: 15_000,
            });
            finding.verified = result.passed;
          } catch {
            finding.verified = false;
          }
        }
      }

      // Update context with verified findings
      ctx.set(CTX.APPROVED, approved);
    },
  });
}
