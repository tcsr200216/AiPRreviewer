/**
 * Worker Agent
 *
 * Reviews a group of files from the planner's output. Each worker instance
 * handles one file group and produces findings.
 *
 * Uses Sonnet (balanced tier) for quality — workers need to reason about
 * vulnerabilities and test coverage gaps accurately.
 */

import type { LLMClient } from "./llm-client.js";
import { MODEL_TIERS } from "./llm-client.js";
import type { WorkerOutput, ModelTier } from "@pr-review-agent/shared";
import { WorkerOutputSchema } from "@pr-review-agent/shared";

const WORKER_SYSTEM_PROMPT = `You are a senior code reviewer. You review pull request diffs for security vulnerabilities, test coverage gaps, code quality issues, and performance problems.

You MUST respond by calling the "report_findings" tool with your findings.

Rules:
1. Only flag REAL issues — do not invent problems. Every finding must reference a specific file and line from the diff.
2. For vulnerabilities: be specific about the attack vector (e.g., "unsanitized user input flows to SQL query on line 42").
3. For test coverage: identify code paths that lack tests and explain what scenario is untested.
4. Assign severity honestly:
   - critical: exploitable vulnerability, data loss risk
   - high: security concern, significant bug
   - medium: code smell, minor bug, missing edge-case test
   - low: style, naming, minor improvement
5. Set confidence based on how certain you are (0-1). If you're guessing, say so.
6. Suggest a concrete fix when possible — actual code, not vague advice.
7. If a file group has NO issues, return an empty findings array. Don't manufacture problems.`;

const WORKER_TOOL = {
  name: "report_findings",
  description:
    "Report the findings from reviewing the code diff. Call this with all issues found.",
  inputSchema: WorkerOutputSchema,
};

export interface WorkerInput {
  diff: string;
  files: string[];
  focusAreas: string[];
  priority: string;
}

export async function runWorker(
  input: WorkerInput,
  llmClient: LLMClient,
  modelTier: ModelTier = "balanced"
): Promise<WorkerOutput> {
  const model = MODEL_TIERS[modelTier].worker;

  const userMessage = `Review this diff for the following files: ${input.files.join(", ")}

Focus areas: ${input.focusAreas.join(", ")}
Priority: ${input.priority}

Diff:
${input.diff}`;

  const result = await llmClient.call({
    model,
    systemPrompt: WORKER_SYSTEM_PROMPT,
    messages: [{ role: "user", content: userMessage }],
    tools: [WORKER_TOOL],
    cacheSystemPrompt: true,
  });

  const toolCall = result.toolCalls.find((tc) => tc.name === "report_findings");
  if (!toolCall) {
    throw new Error(
      "Worker did not call the report_findings tool. Raw response: " +
        result.content.slice(0, 200)
    );
  }

  const parsed = WorkerOutputSchema.safeParse(toolCall.input);
  if (!parsed.success) {
    throw new Error(
      `Worker output failed schema validation: ${parsed.error.message}`
    );
  }

  return parsed.data;
}
