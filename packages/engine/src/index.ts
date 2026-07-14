/**
 * @pr-review-agent/engine
 *
 * Public API for the review engine.
 */

// Core pipeline
export { runReview } from "./orchestrator.js";

// DAG Pipeline runner
export {
  runPipeline,
  createStage,
  PipelineContext,
} from "./pipeline.js";
export type {
  PipelineStage,
  PipelineConfig,
  PipelineResult,
  PipelineCallbacks,
  StageResult,
  StageStatus,
  RetryConfig,
  StageConfig,
} from "./pipeline.js";

// Pipeline stages (for custom DAG construction)
export {
  CTX,
  createPlannerStage,
  createWorkerStages,
  createFactCheckerStage,
  createClassifyStage,
  createVerifierStage,
} from "./stages.js";

// Verifier (standalone use)
export { runVerification } from "./verifier.js";
export type { VerificationInput, VerificationResult } from "./verifier.js";

// LLM client
export type { LLMClient, LLMCallOptions, LLMCallResult } from "./llm-client.js";
export { AnthropicLLMClient, MODEL_TIERS } from "./llm-client.js";
export { MockLLMClient } from "./mock-llm-client.js";
export type { MockResponse } from "./mock-llm-client.js";
