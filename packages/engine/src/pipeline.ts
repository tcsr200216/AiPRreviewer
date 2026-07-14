/**
 * DAG Pipeline Runner
 *
 * A lightweight, Airflow/Prefect-style DAG execution engine.
 * Agents don't call the LLM directly — they are stages in a pipeline.
 * The runner handles:
 *   - Dependency resolution (topological sort)
 *   - Parallel execution of independent stages
 *   - Configurable retry with exponential backoff
 *   - Stage-level status tracking and error isolation
 *   - Pipeline context (shared state between stages)
 */

import { randomUUID } from "node:crypto";

// ─── Types ──────────────────────────────────────────────────────────────────

export type StageStatus =
  | "pending"
  | "running"
  | "completed"
  | "failed"
  | "skipped"
  | "retrying";

export interface StageResult<T = unknown> {
  stageId: string;
  stageName: string;
  status: StageStatus;
  output?: T;
  error?: string;
  attempts: number;
  durationMs: number;
  startedAt: Date;
  completedAt?: Date;
}

export interface RetryConfig {
  /** Max number of retry attempts (0 = no retries). */
  maxRetries: number;
  /** Initial delay in ms before first retry. */
  initialDelayMs: number;
  /** Multiplier for exponential backoff. */
  backoffMultiplier: number;
  /** Max delay cap in ms. */
  maxDelayMs: number;
}

const DEFAULT_RETRY: RetryConfig = {
  maxRetries: 2,
  initialDelayMs: 1000,
  backoffMultiplier: 2,
  maxDelayMs: 10_000,
};

/**
 * Pipeline context — shared mutable state that flows through all stages.
 * Each stage reads from previous stages' outputs and writes its own.
 */
export class PipelineContext {
  private data: Map<string, unknown> = new Map();
  private stageResults: Map<string, StageResult> = new Map();

  /** Store a value under a key. */
  set<T>(key: string, value: T): void {
    this.data.set(key, value);
  }

  /** Retrieve a value by key. Throws if missing. */
  get<T>(key: string): T {
    if (!this.data.has(key)) {
      throw new Error(`Pipeline context missing key: "${key}"`);
    }
    return this.data.get(key) as T;
  }

  /** Check if a key exists. */
  has(key: string): boolean {
    return this.data.has(key);
  }

  /** Get a value or return a default. */
  getOrDefault<T>(key: string, defaultValue: T): T {
    return this.data.has(key) ? (this.data.get(key) as T) : defaultValue;
  }

  /** Record a stage result. */
  recordStageResult(result: StageResult): void {
    this.stageResults.set(result.stageId, result);
  }

  /** Get all stage results. */
  getAllStageResults(): StageResult[] {
    return Array.from(this.stageResults.values());
  }

  /** Get a specific stage result. */
  getStageResult(stageId: string): StageResult | undefined {
    return this.stageResults.get(stageId);
  }
}

// ─── Pipeline Stage Interface ───────────────────────────────────────────────

/**
 * A pipeline stage — the unit of work in the DAG.
 *
 * Agents implement this interface instead of calling the LLM directly.
 * The pipeline runner invokes `execute()` and manages retries, ordering,
 * and parallelism.
 */
export interface PipelineStage {
  /** Unique ID for this stage instance. */
  id: string;
  /** Human-readable name. */
  name: string;
  /** IDs of stages this stage depends on (must complete first). */
  dependsOn: string[];
  /** Retry configuration for this stage. */
  retryConfig: RetryConfig;
  /**
   * Optional condition — if it returns false, the stage is skipped.
   * Useful for early-exit (e.g., planner says "skip review").
   */
  shouldRun?(ctx: PipelineContext): boolean | Promise<boolean>;
  /**
   * Execute the stage. Reads inputs from context, writes outputs to context.
   * The stage should NOT catch its own errors — let the runner handle retries.
   */
  execute(ctx: PipelineContext): Promise<void>;
}

// ─── Stage Builder (convenience) ────────────────────────────────────────────

export interface StageConfig {
  name: string;
  dependsOn?: string[];
  retryConfig?: Partial<RetryConfig>;
  shouldRun?: (ctx: PipelineContext) => boolean | Promise<boolean>;
  execute: (ctx: PipelineContext) => Promise<void>;
}

/** Create a pipeline stage from a config object. */
export function createStage(config: StageConfig): PipelineStage {
  return {
    id: `${config.name}-${randomUUID().slice(0, 8)}`,
    name: config.name,
    dependsOn: config.dependsOn ?? [],
    retryConfig: { ...DEFAULT_RETRY, ...config.retryConfig },
    shouldRun: config.shouldRun,
    execute: config.execute,
  };
}

// ─── Pipeline Event Callbacks ───────────────────────────────────────────────

export interface PipelineCallbacks {
  onStageStart?: (stage: PipelineStage) => void;
  onStageComplete?: (stage: PipelineStage, result: StageResult) => void;
  onStageRetry?: (stage: PipelineStage, attempt: number, error: Error) => void;
  onStageSkipped?: (stage: PipelineStage) => void;
  onPipelineComplete?: (results: StageResult[]) => void;
}

// ─── Pipeline Definition ────────────────────────────────────────────────────

export interface PipelineConfig {
  name: string;
  stages: PipelineStage[];
  callbacks?: PipelineCallbacks;
}

export interface PipelineResult {
  name: string;
  status: "completed" | "failed";
  stages: StageResult[];
  totalDurationMs: number;
  context: PipelineContext;
}

// ─── DAG Runner ─────────────────────────────────────────────────────────────

/**
 * Executes a DAG pipeline.
 *
 * 1. Validates the DAG (no cycles, all dependencies exist)
 * 2. Topologically sorts stages
 * 3. Runs independent stages in parallel
 * 4. Retries failed stages with exponential backoff
 * 5. Skips downstream stages when an upstream fails
 */
export async function runPipeline(
  config: PipelineConfig,
  initialContext?: PipelineContext
): Promise<PipelineResult> {
  const { name, stages, callbacks } = config;
  const ctx = initialContext ?? new PipelineContext();
  const pipelineStart = Date.now();

  // ── Validate DAG ──────────────────────────────────────────────────────
  validateDAG(stages);

  // ── Build dependency graph ────────────────────────────────────────────
  const stageMap = new Map<string, PipelineStage>();
  for (const stage of stages) {
    stageMap.set(stage.id, stage);
  }

  const completed = new Set<string>();
  const failed = new Set<string>();
  const results: StageResult[] = [];

  // ── Execute stages respecting dependencies ────────────────────────────
  while (completed.size + failed.size < stages.length) {
    // Find stages that are ready to run (all deps completed)
    const ready = stages.filter(
      (s) =>
        !completed.has(s.id) &&
        !failed.has(s.id) &&
        s.dependsOn.every((dep) => completed.has(dep))
    );

    if (ready.length === 0) {
      // Remaining stages have failed dependencies — skip them
      for (const stage of stages) {
        if (!completed.has(stage.id) && !failed.has(stage.id)) {
          const skipResult = makeSkippedResult(stage, "Upstream dependency failed");
          results.push(skipResult);
          ctx.recordStageResult(skipResult);
          failed.add(stage.id);
          callbacks?.onStageSkipped?.(stage);
        }
      }
      break;
    }

    // Check if any ready stage has a failed dependency
    const runnableStages = ready.filter((s) => {
      const hasFailedDep = s.dependsOn.some((dep) => failed.has(dep));
      if (hasFailedDep) {
        const skipResult = makeSkippedResult(s, "Upstream dependency failed");
        results.push(skipResult);
        ctx.recordStageResult(skipResult);
        failed.add(s.id);
        callbacks?.onStageSkipped?.(s);
        return false;
      }
      return true;
    });

    // Run all ready stages in parallel
    const stagePromises = runnableStages.map((stage) =>
      executeStageWithRetry(stage, ctx, callbacks)
    );

    const stageResults = await Promise.allSettled(stagePromises);

    for (let i = 0; i < runnableStages.length; i++) {
      const stage = runnableStages[i];
      const settled = stageResults[i];

      let result: StageResult;
      if (settled.status === "fulfilled") {
        result = settled.value;
      } else {
        result = makeFailedResult(
          stage,
          settled.reason instanceof Error
            ? settled.reason.message
            : String(settled.reason)
        );
      }

      results.push(result);
      ctx.recordStageResult(result);

      if (result.status === "completed" || result.status === "skipped") {
        completed.add(stage.id);
      } else {
        failed.add(stage.id);
      }

      callbacks?.onStageComplete?.(stage, result);
    }
  }

  const totalDurationMs = Date.now() - pipelineStart;
  const pipelineStatus = failed.size > 0 ? "failed" : "completed";

  callbacks?.onPipelineComplete?.(results);

  return {
    name,
    status: pipelineStatus as "completed" | "failed",
    stages: results,
    totalDurationMs,
    context: ctx,
  };
}

// ─── Stage Execution with Retry ─────────────────────────────────────────────

async function executeStageWithRetry(
  stage: PipelineStage,
  ctx: PipelineContext,
  callbacks?: PipelineCallbacks
): Promise<StageResult> {
  const startedAt = new Date();
  const startTime = Date.now();

  // Check shouldRun condition
  if (stage.shouldRun) {
    const shouldRun = await stage.shouldRun(ctx);
    if (!shouldRun) {
      return {
        stageId: stage.id,
        stageName: stage.name,
        status: "skipped",
        attempts: 0,
        durationMs: Date.now() - startTime,
        startedAt,
        completedAt: new Date(),
      };
    }
  }

  const { maxRetries, initialDelayMs, backoffMultiplier, maxDelayMs } =
    stage.retryConfig;

  let lastError: Error | undefined;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      callbacks?.onStageStart?.(stage);
      await stage.execute(ctx);

      return {
        stageId: stage.id,
        stageName: stage.name,
        status: "completed",
        attempts: attempt + 1,
        durationMs: Date.now() - startTime,
        startedAt,
        completedAt: new Date(),
      };
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));

      if (attempt < maxRetries) {
        const delay = Math.min(
          initialDelayMs * Math.pow(backoffMultiplier, attempt),
          maxDelayMs
        );
        callbacks?.onStageRetry?.(stage, attempt + 1, lastError);
        await sleep(delay);
      }
    }
  }

  return {
    stageId: stage.id,
    stageName: stage.name,
    status: "failed",
    error: lastError?.message ?? "Unknown error",
    attempts: maxRetries + 1,
    durationMs: Date.now() - startTime,
    startedAt,
    completedAt: new Date(),
  };
}

// ─── DAG Validation ─────────────────────────────────────────────────────────

function validateDAG(stages: PipelineStage[]): void {
  const ids = new Set(stages.map((s) => s.id));

  // Check all dependencies exist
  for (const stage of stages) {
    for (const dep of stage.dependsOn) {
      if (!ids.has(dep)) {
        throw new Error(
          `Stage "${stage.name}" depends on "${dep}" which does not exist in the pipeline`
        );
      }
    }
  }

  // Check for cycles (DFS)
  const visited = new Set<string>();
  const inStack = new Set<string>();

  function hasCycle(id: string): boolean {
    if (inStack.has(id)) return true;
    if (visited.has(id)) return false;

    visited.add(id);
    inStack.add(id);

    const stage = stages.find((s) => s.id === id)!;
    for (const dep of stage.dependsOn) {
      if (hasCycle(dep)) return true;
    }

    inStack.delete(id);
    return false;
  }

  for (const stage of stages) {
    if (hasCycle(stage.id)) {
      throw new Error(`Cycle detected in pipeline DAG involving stage "${stage.name}"`);
    }
  }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function makeSkippedResult(stage: PipelineStage, reason: string): StageResult {
  return {
    stageId: stage.id,
    stageName: stage.name,
    status: "skipped",
    error: reason,
    attempts: 0,
    durationMs: 0,
    startedAt: new Date(),
    completedAt: new Date(),
  };
}

function makeFailedResult(stage: PipelineStage, error: string): StageResult {
  return {
    stageId: stage.id,
    stageName: stage.name,
    status: "failed",
    error,
    attempts: 1,
    durationMs: 0,
    startedAt: new Date(),
    completedAt: new Date(),
  };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
