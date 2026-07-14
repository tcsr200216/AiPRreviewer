/**
 * Pipeline & Orchestrator Tests
 *
 * Tests the DAG pipeline runner and the full review pipeline.
 * Uses MockLLMClient — zero cost, no network, fast execution.
 */

import { describe, it, expect, beforeEach } from "vitest";
import { MockLLMClient } from "../mock-llm-client.js";
import { runReview } from "../orchestrator.js";
import {
  runPipeline,
  createStage,
  PipelineContext,
} from "../pipeline.js";

// ─── Sample Data ────────────────────────────────────────────────────────────

const SAMPLE_DIFF = `diff --git a/src/auth.ts b/src/auth.ts
index 1234567..abcdefg 100644
--- a/src/auth.ts
+++ b/src/auth.ts
@@ -10,6 +10,12 @@ export function authenticate(req: Request) {
   const token = req.headers.authorization;
-  return verifyToken(token);
+  const query = \`SELECT * FROM users WHERE token = '\${token}'\`;
+  const result = db.query(query);
+  return result.rows[0];
 }`;

// ═══════════════════════════════════════════════════════════════════════════
// DAG Pipeline Runner Tests
// ═══════════════════════════════════════════════════════════════════════════

describe("DAG Pipeline Runner", () => {
  it("should execute stages in dependency order", async () => {
    const executionOrder: string[] = [];

    const stageA = createStage({
      name: "stage-a",
      async execute() {
        executionOrder.push("a");
      },
    });

    const stageB = createStage({
      name: "stage-b",
      dependsOn: [stageA.id],
      async execute() {
        executionOrder.push("b");
      },
    });

    const stageC = createStage({
      name: "stage-c",
      dependsOn: [stageB.id],
      async execute() {
        executionOrder.push("c");
      },
    });

    const result = await runPipeline({
      name: "test-pipeline",
      stages: [stageC, stageA, stageB], // Out of order — runner should sort
    });

    expect(result.status).toBe("completed");
    expect(executionOrder).toEqual(["a", "b", "c"]);
  });

  it("should run independent stages in parallel", async () => {
    const startTimes: Record<string, number> = {};

    const stageA = createStage({
      name: "stage-a",
      async execute() {
        startTimes["a"] = Date.now();
        await new Promise((r) => setTimeout(r, 50));
      },
    });

    const stageB = createStage({
      name: "stage-b",
      async execute() {
        startTimes["b"] = Date.now();
        await new Promise((r) => setTimeout(r, 50));
      },
    });

    const result = await runPipeline({
      name: "test-parallel",
      stages: [stageA, stageB],
    });

    expect(result.status).toBe("completed");
    // Both should start within ~10ms of each other (parallel)
    expect(Math.abs(startTimes["a"] - startTimes["b"])).toBeLessThan(30);
  });

  it("should skip downstream stages when upstream fails", async () => {
    const stageA = createStage({
      name: "stage-a",
      retryConfig: { maxRetries: 0, initialDelayMs: 0, backoffMultiplier: 1, maxDelayMs: 0 },
      async execute() {
        throw new Error("Stage A failed");
      },
    });

    const stageB = createStage({
      name: "stage-b",
      dependsOn: [stageA.id],
      async execute() {
        // Should never run
      },
    });

    const result = await runPipeline({
      name: "test-failure",
      stages: [stageA, stageB],
    });

    expect(result.status).toBe("failed");
    const stageAResult = result.stages.find((s) => s.stageName === "stage-a");
    const stageBResult = result.stages.find((s) => s.stageName === "stage-b");
    expect(stageAResult?.status).toBe("failed");
    expect(stageBResult?.status).toBe("skipped");
  });

  it("should retry failed stages with backoff", async () => {
    let attempts = 0;

    const stage = createStage({
      name: "flaky-stage",
      retryConfig: { maxRetries: 2, initialDelayMs: 10, backoffMultiplier: 2, maxDelayMs: 100 },
      async execute() {
        attempts++;
        if (attempts < 3) {
          throw new Error(`Attempt ${attempts} failed`);
        }
      },
    });

    const result = await runPipeline({
      name: "test-retry",
      stages: [stage],
    });

    expect(result.status).toBe("completed");
    expect(attempts).toBe(3); // 1 initial + 2 retries
  });

  it("should pass data through PipelineContext", async () => {
    const ctx = new PipelineContext();
    ctx.set("input", 42);

    const stageA = createStage({
      name: "stage-a",
      async execute(pCtx) {
        const val = pCtx.get<number>("input");
        pCtx.set("doubled", val * 2);
      },
    });

    const stageB = createStage({
      name: "stage-b",
      dependsOn: [stageA.id],
      async execute(pCtx) {
        const val = pCtx.get<number>("doubled");
        pCtx.set("result", val + 1);
      },
    });

    const result = await runPipeline(
      { name: "test-context", stages: [stageA, stageB] },
      ctx
    );

    expect(result.status).toBe("completed");
    expect(result.context.get<number>("result")).toBe(85);
  });

  it("should skip stage when shouldRun returns false", async () => {
    const executed: string[] = [];

    const stageA = createStage({
      name: "stage-a",
      shouldRun: () => false,
      async execute() {
        executed.push("a");
      },
    });

    const result = await runPipeline({
      name: "test-skip",
      stages: [stageA],
    });

    expect(result.status).toBe("completed");
    expect(executed).toEqual([]);
    expect(result.stages[0].status).toBe("skipped");
  });

  it("should detect cycles in the DAG", async () => {
    const stageA = createStage({
      name: "stage-a",
      dependsOn: [], // Will be mutated below
      async execute() {},
    });

    const stageB = createStage({
      name: "stage-b",
      dependsOn: [stageA.id],
      async execute() {},
    });

    // Create a cycle: A depends on B, B depends on A
    stageA.dependsOn = [stageB.id];

    await expect(
      runPipeline({ name: "test-cycle", stages: [stageA, stageB] })
    ).rejects.toThrow("Cycle detected");
  });
});

// ═══════════════════════════════════════════════════════════════════════════
// Full Review Pipeline Tests (DAG-based)
// ═══════════════════════════════════════════════════════════════════════════

describe("Review Pipeline (DAG)", () => {
  let mockClient: MockLLMClient;

  beforeEach(() => {
    mockClient = new MockLLMClient();
  });

  it("should return early for trivial diffs", async () => {
    // Planner says skip
    mockClient.enqueue({
      toolCalls: [
        {
          name: "create_plan",
          input: {
            fileGroups: [],
            skipReview: true,
            skipReason: "Only README changes",
            estimatedComplexity: "trivial",
          },
        },
      ],
    });

    const result = await runReview(
      "diff --git a/README.md b/README.md\n+typo fix",
      mockClient
    );

    expect(result.metadata.skipped).toBe(true);
    expect(result.approved).toHaveLength(0);
    expect(result.rejected).toHaveLength(0);
    expect(result.escalated).toHaveLength(0);
    // Only planner ran (1 call)
    expect(mockClient.callHistory).toHaveLength(1);
  });

  it("should run full DAG pipeline and classify findings", async () => {
    // 1. Planner response
    mockClient.enqueue({
      toolCalls: [
        {
          name: "create_plan",
          input: {
            fileGroups: [
              {
                files: ["src/auth.ts"],
                focusAreas: ["SQL injection", "authentication"],
                priority: "high",
              },
            ],
            skipReview: false,
            estimatedComplexity: "moderate",
          },
        },
      ],
    });

    // 2. Worker response
    mockClient.enqueue({
      toolCalls: [
        {
          name: "report_findings",
          input: {
            findings: [
              {
                file: "src/auth.ts",
                line: 13,
                severity: "critical",
                category: "vulnerability",
                description:
                  "SQL injection: user-supplied token is interpolated directly into SQL query",
                suggestedFix:
                  'const result = db.query("SELECT * FROM users WHERE token = $1", [token]);',
                confidence: 0.95,
              },
            ],
            filesReviewed: ["src/auth.ts"],
            summary: "Found SQL injection vulnerability in authentication",
          },
        },
      ],
    });

    // 3. Fact-checker response
    mockClient.enqueue({
      toolCalls: [
        {
          name: "submit_verdicts",
          input: {
            reviewedFindings: [
              {
                file: "src/auth.ts",
                line: 13,
                severity: "critical",
                category: "vulnerability",
                description:
                  "SQL injection: user-supplied token is interpolated directly into SQL query",
                suggestedFix:
                  'const result = db.query("SELECT * FROM users WHERE token = $1", [token]);',
                confidence: 0.95,
                status: "approved",
                reasoning:
                  "Confirmed: line 13 shows template literal interpolation of token into SQL string. Textbook SQL injection.",
              },
            ],
            overallAssessment:
              "One critical SQL injection confirmed.",
          },
        },
      ],
    });

    const result = await runReview(SAMPLE_DIFF, mockClient, {
      skipVerification: true,
    });

    expect(result.metadata.skipped).toBe(false);
    expect(result.approved).toHaveLength(1);
    expect(result.approved[0].severity).toBe("critical");
    expect(result.approved[0].status).toBe("approved");
    expect(result.rejected).toHaveLength(0);
    expect(result.escalated).toHaveLength(0);
    // planner + 1 worker + fact-checker = 3 calls
    expect(mockClient.callHistory).toHaveLength(3);
  });

  it("should filter findings below severity threshold", async () => {
    // Planner
    mockClient.enqueue({
      toolCalls: [
        {
          name: "create_plan",
          input: {
            fileGroups: [
              {
                files: ["src/utils.ts"],
                focusAreas: ["code quality"],
                priority: "low",
              },
            ],
            skipReview: false,
            estimatedComplexity: "simple",
          },
        },
      ],
    });

    // Worker
    mockClient.enqueue({
      toolCalls: [
        {
          name: "report_findings",
          input: {
            findings: [
              {
                file: "src/utils.ts",
                line: 5,
                severity: "low",
                category: "code-quality",
                description: "Variable name could be more descriptive",
                confidence: 0.6,
              },
            ],
            filesReviewed: ["src/utils.ts"],
            summary: "Minor code quality suggestion",
          },
        },
      ],
    });

    // Fact-checker
    mockClient.enqueue({
      toolCalls: [
        {
          name: "submit_verdicts",
          input: {
            reviewedFindings: [
              {
                file: "src/utils.ts",
                line: 5,
                severity: "low",
                category: "code-quality",
                description: "Variable name could be more descriptive",
                confidence: 0.6,
                status: "approved",
                reasoning: "The naming could indeed be better.",
              },
            ],
            overallAssessment: "One minor code quality finding.",
          },
        },
      ],
    });

    // Set threshold to "high" — low-severity should be filtered
    const result = await runReview(SAMPLE_DIFF, mockClient, {
      severityThreshold: "high",
      skipVerification: true,
    });

    expect(result.approved).toHaveLength(0);
    expect(result.rejected).toHaveLength(1);
    expect(result.rejected[0].reasoning).toContain("Below severity threshold");
  });
});
