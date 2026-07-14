/**
 * LLM Client Abstraction
 *
 * Defines the interface for LLM interactions and provides the real
 * Anthropic implementation. The interface exists so tests can swap in
 * MockLLMClient without touching any agent code.
 */

import Anthropic from "@anthropic-ai/sdk";
import type { z } from "zod";

// ─── Interface ──────────────────────────────────────────────────────────────

export interface LLMMessage {
  role: "user" | "assistant";
  content: string;
}

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: z.ZodType;
}

export interface LLMCallOptions {
  model?: string;
  systemPrompt: string;
  messages: LLMMessage[];
  tools?: ToolDefinition[];
  maxTokens?: number;
  /** Enable prompt caching on the system prompt. */
  cacheSystemPrompt?: boolean;
}

export interface LLMCallResult {
  content: string;
  toolCalls: Array<{
    name: string;
    input: unknown;
  }>;
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens?: number;
    cacheCreationTokens?: number;
  };
  stopReason: string;
}

export interface LLMClient {
  call(options: LLMCallOptions): Promise<LLMCallResult>;
}

// ─── Model Tiers ────────────────────────────────────────────────────────────

export const MODEL_TIERS = {
  fast: {
    planner: "claude-haiku-4-20250414",
    worker: "claude-haiku-4-20250414",
    factChecker: "claude-haiku-4-20250414",
  },
  balanced: {
    planner: "claude-haiku-4-20250414",
    worker: "claude-sonnet-4-20250514",
    factChecker: "claude-sonnet-4-20250514",
  },
  thorough: {
    planner: "claude-sonnet-4-20250514",
    worker: "claude-sonnet-4-20250514",
    factChecker: "claude-sonnet-4-20250514",
  },
} as const;

// ─── Anthropic Implementation ───────────────────────────────────────────────

/**
 * Real LLM client that calls the Anthropic API.
 * Uses tool_use for structured outputs and supports prompt caching.
 */
export class AnthropicLLMClient implements LLMClient {
  private client: Anthropic;

  constructor(apiKey?: string) {
    this.client = new Anthropic({
      apiKey: apiKey ?? process.env.ANTHROPIC_API_KEY,
    });
  }

  async call(options: LLMCallOptions): Promise<LLMCallResult> {
    const {
      model = "claude-sonnet-4-20250514",
      systemPrompt,
      messages,
      tools,
      maxTokens = 4096,
    } = options;

    // Build system prompt with optional caching
    const system: Anthropic.MessageCreateParams["system"] =
      options.cacheSystemPrompt
        ? [
            {
              type: "text" as const,
              text: systemPrompt,
              cache_control: { type: "ephemeral" as const },
            },
          ]
        : systemPrompt;

    // Build tools array for the API
    const apiTools: Anthropic.Tool[] | undefined = tools?.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: zodToJsonSchema(t.inputSchema) as Anthropic.Tool.InputSchema,
    }));

    const response = await this.client.messages.create({
      model,
      max_tokens: maxTokens,
      system,
      messages: messages.map((m) => ({
        role: m.role,
        content: m.content,
      })),
      ...(apiTools && apiTools.length > 0
        ? { tools: apiTools, tool_choice: { type: "auto" as const } }
        : {}),
    });

    // Extract text and tool-use blocks
    const textBlocks = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text);

    const toolCalls = response.content
      .filter((b): b is Anthropic.ToolUseBlock => b.type === "tool_use")
      .map((b) => ({ name: b.name, input: b.input }));

    return {
      content: textBlocks.join("\n"),
      toolCalls,
      usage: {
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
        cacheReadTokens: (response.usage as unknown as Record<string, number>)
          .cache_read_input_tokens,
        cacheCreationTokens: (response.usage as unknown as Record<string, number>)
          .cache_creation_input_tokens,
      },
      stopReason: response.stop_reason ?? "unknown",
    };
  }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Minimal Zod-to-JSON-Schema converter for tool definitions.
 * Handles the subset of Zod types we actually use in our schemas.
 */
function zodToJsonSchema(schema: z.ZodType): Record<string, unknown> {
  // Use zod's built-in JSON schema generation if available,
  // otherwise fall back to a basic conversion.
  if ("_def" in schema) {
    const def = (schema as unknown as { _def: Record<string, unknown> })._def;
    const typeName = def.typeName as string;

    switch (typeName) {
      case "ZodString":
        return { type: "string" };
      case "ZodNumber":
        return { type: "number" };
      case "ZodBoolean":
        return { type: "boolean" };
      case "ZodEnum":
        return {
          type: "string",
          enum: (def.values as string[]),
        };
      case "ZodArray":
        return {
          type: "array",
          items: zodToJsonSchema(def.type as z.ZodType),
        };
      case "ZodObject": {
        const shape = (def.shape as () => Record<string, z.ZodType>)();
        const properties: Record<string, unknown> = {};
        const required: string[] = [];
        for (const [key, value] of Object.entries(shape)) {
          properties[key] = zodToJsonSchema(value);
          if (!isOptional(value)) {
            required.push(key);
          }
        }
        return {
          type: "object",
          properties,
          ...(required.length > 0 ? { required } : {}),
        };
      }
      case "ZodOptional":
        return zodToJsonSchema(def.innerType as z.ZodType);
      case "ZodDefault":
        return zodToJsonSchema(def.innerType as z.ZodType);
      default:
        return { type: "string" };
    }
  }
  return { type: "string" };
}

function isOptional(schema: z.ZodType): boolean {
  const def = (schema as unknown as { _def: Record<string, unknown> })._def;
  return (def.typeName as string) === "ZodOptional";
}
