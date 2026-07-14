/**
 * Planner Agent
 *
 * First stage of the pipeline. Analyzes the raw diff to determine:
 * - Which file groups to create for workers
 * - What each worker should focus on
 * - Whether the diff is trivial enough to skip entirely (early-exit)
 *
 * Uses the cheapest model (Haiku) since planning doesn't need deep reasoning.
 */

import type { LLMClient } from "./llm-client.js";
import { MODEL_TIERS } from "./llm-client.js";
import type { PlannerOutput, ModelTier } from "@pr-review-agent/shared";
import { PlannerOutputSchema } from "@pr-review-agent/shared";

const PLANNER_SYSTEM_PROMPT = `You are a code review planner. Your job is to analyze a pull request diff and create a review plan.

You MUST respond by calling the "create_plan" tool with a structured review plan.

Rules:
1. Group related files together (e.g., a component and its test, a model and its migration).
2. Assign priority based on risk: security-sensitive files (auth, crypto, SQL) are HIGH, tests and docs are LOW.
3. If the diff is TRIVIAL (only whitespace, comments, README, or changelog changes), set skipReview=true.
4. Estimate complexity: trivial (< 10 lines, formatting only), simple (< 50 lines, single concern), moderate (50-200 lines or multiple concerns), complex (> 200 lines or cross-cutting).
5. Keep file groups to at most 5 files each — smaller groups get better review quality.
6. Focus areas should be specific: "check for SQL injection in query construction" not "review code".`;

const PLANNER_TOOL = {
  name: "create_plan",
  description:
    "Create a structured review plan for the PR diff. Call this tool with the plan.",
  inputSchema: PlannerOutputSchema,
};

export async function runPlanner(
  diff: string,
  llmClient: LLMClient,
  modelTier: ModelTier = "balanced"
): Promise<PlannerOutput> {
  const model = MODEL_TIERS[modelTier].planner;

  const result = await llmClient.call({
    model,
    systemPrompt: PLANNER_SYSTEM_PROMPT,
    messages: [
      {
        role: "user",
        content: `Analyze this PR diff and create a review plan:\n\n${diff}`,
      },
    ],
    tools: [PLANNER_TOOL],
    cacheSystemPrompt: true,
  });

  // Extract the tool call result
  const toolCall = result.toolCalls.find((tc) => tc.name === "create_plan");
  if (!toolCall) {
    throw new Error(
      "Planner did not call the create_plan tool. Raw response: " +
        result.content.slice(0, 200)
    );
  }

  // Validate against the schema
  const parsed = PlannerOutputSchema.safeParse(toolCall.input);
  if (!parsed.success) {
    throw new Error(
      `Planner output failed schema validation: ${parsed.error.message}`
    );
  }

  return parsed.data;
}
