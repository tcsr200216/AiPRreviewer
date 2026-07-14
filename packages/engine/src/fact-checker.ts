/**
 * Fact-Checker Agent
 *
 * Cross-validates every finding from the workers against the original diff.
 * Catches hallucinations (references to non-existent lines), over-flagging,
 * and low-confidence guesses.
 *
 * This is the core trust layer — the reason this tool is better than
 * "model says there's a bug, trust it."
 */

import type { LLMClient } from "./llm-client.js";
import { MODEL_TIERS } from "./llm-client.js";
import type {
  Finding,
  FactCheckerOutput,
  ModelTier,
} from "@pr-review-agent/shared";
import { FactCheckerOutputSchema } from "@pr-review-agent/shared";

const FACT_CHECKER_SYSTEM_PROMPT = `You are a fact-checker for code review findings. Your job is to verify each finding against the original diff and decide whether to APPROVE, REJECT, or ESCALATE it.

You MUST respond by calling the "submit_verdicts" tool with your verdicts.

Rules for each finding:
1. APPROVE if: the file and line exist in the diff, the issue is real and correctly described, and the severity is appropriate.
2. REJECT if: the finding references a file or line NOT in the diff (hallucination), the issue is not actually a problem, or the description is factually wrong. Explain why in your reasoning.
3. ESCALATE if: you're not sure — the issue MIGHT be real but requires human judgment (e.g., business logic questions, architectural trade-offs).

Additional checks:
- Verify line numbers match actual diff content
- Check that "vulnerability" findings describe a real attack vector, not just "this could theoretically be bad"
- For test-coverage findings, verify the code path actually exists and is untested
- Be skeptical of high-severity findings with low confidence — consider downgrading or escalating

Your reasoning field is shown to developers, so be clear and specific. Don't just say "looks correct" — explain what you verified.`;

const FACT_CHECKER_TOOL = {
  name: "submit_verdicts",
  description:
    "Submit your verdicts on each finding. Call this with the reviewed findings.",
  inputSchema: FactCheckerOutputSchema,
};

export async function runFactChecker(
  findings: Finding[],
  originalDiff: string,
  llmClient: LLMClient,
  modelTier: ModelTier = "balanced"
): Promise<FactCheckerOutput> {
  const model = MODEL_TIERS[modelTier].factChecker;

  if (findings.length === 0) {
    return {
      reviewedFindings: [],
      overallAssessment: "No findings to review.",
    };
  }

  const userMessage = `Here are the findings from the code review workers. Verify each one against the original diff.

## Findings to verify:
${JSON.stringify(findings, null, 2)}

## Original diff:
${originalDiff}`;

  const result = await llmClient.call({
    model,
    systemPrompt: FACT_CHECKER_SYSTEM_PROMPT,
    messages: [{ role: "user", content: userMessage }],
    tools: [FACT_CHECKER_TOOL],
    // Cache the system prompt — it's the same across all fact-checker calls
    // within a review. Only the findings + diff change.
    cacheSystemPrompt: true,
  });

  const toolCall = result.toolCalls.find(
    (tc) => tc.name === "submit_verdicts"
  );
  if (!toolCall) {
    throw new Error(
      "Fact-checker did not call the submit_verdicts tool. Raw response: " +
        result.content.slice(0, 200)
    );
  }

  const parsed = FactCheckerOutputSchema.safeParse(toolCall.input);
  if (!parsed.success) {
    throw new Error(
      `Fact-checker output failed schema validation: ${parsed.error.message}`
    );
  }

  return parsed.data;
}
