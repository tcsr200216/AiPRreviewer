/**
 * PR Review Agent — MCP Server
 *
 * Exposes the review engine as MCP tools, making it directly usable
 * from Claude Desktop / Claude Code without any UI.
 *
 * Tools:
 * - review_diff: Run the full review pipeline on a diff
 * - get_review_history: Query past review results (stub until Phase 4)
 * - apply_fix: Apply a suggested fix to disk (stub until Phase 5)
 *
 * IMPORTANT: Never write to stdout — it's the MCP transport channel.
 * All logging goes to stderr.
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { AnthropicLLMClient, runReview } from "@pr-review-agent/engine";
import type { ReviewDiffRequest } from "@pr-review-agent/shared";

// ─── Logging (stderr only!) ─────────────────────────────────────────────────

function log(msg: string): void {
  process.stderr.write(`[pr-review-mcp] ${msg}\n`);
}

// ─── Server Setup ───────────────────────────────────────────────────────────

const server = new Server(
  {
    name: "pr-review-agent",
    version: "0.1.0",
  },
  {
    capabilities: {
      tools: {},
    },
  }
);

// ─── Tool Definitions ───────────────────────────────────────────────────────

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "review_diff",
      description:
        "Run the full PR review pipeline on a diff. Returns approved, rejected, and escalated findings as structured JSON. Each finding includes file, line, severity, description, and the fact-checker's reasoning.",
      inputSchema: {
        type: "object" as const,
        properties: {
          diff: {
            type: "string",
            description: "The raw diff content to review (unified diff format)",
          },
          options: {
            type: "object",
            description: "Optional review configuration",
            properties: {
              severityThreshold: {
                type: "string",
                enum: ["low", "medium", "high", "critical"],
                description:
                  "Minimum severity to include in results. Default: low",
              },
              modelTier: {
                type: "string",
                enum: ["fast", "balanced", "thorough"],
                description:
                  "Model quality tier. fast=Haiku, balanced=Haiku+Sonnet, thorough=Sonnet. Default: balanced",
              },
              skipVerification: {
                type: "boolean",
                description:
                  "Skip executable verification of test-coverage findings. Default: false",
              },
            },
          },
        },
        required: ["diff"],
      },
    },
    {
      name: "get_review_history",
      description:
        "Get past review results for a repository. Returns a list of previous reviews with their findings. (Requires backend + database — returns empty results until Phase 4 is built.)",
      inputSchema: {
        type: "object" as const,
        properties: {
          repo: {
            type: "string",
            description:
              "Repository identifier in owner/name format (e.g., 'octocat/hello-world')",
          },
          limit: {
            type: "number",
            description: "Maximum number of reviews to return. Default: 10",
          },
        },
        required: ["repo"],
      },
    },
    {
      name: "apply_fix",
      description:
        "Apply a suggested fix from a review finding. This is a state-changing action that writes to disk — it requires explicit user confirmation. (Stub until Phase 5.)",
      inputSchema: {
        type: "object" as const,
        properties: {
          findingId: {
            type: "string",
            description: "The ID of the finding whose fix to apply",
          },
        },
        required: ["findingId"],
      },
    },
  ],
}));

// ─── Tool Handlers ──────────────────────────────────────────────────────────

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  switch (name) {
    case "review_diff": {
      log("Starting review_diff...");
      try {
        const input = args as unknown as ReviewDiffRequest;

        if (!input.diff || input.diff.trim().length === 0) {
          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify({
                  error: "diff is required and cannot be empty",
                }),
              },
            ],
            isError: true,
          };
        }

        const llmClient = new AnthropicLLMClient();
        const result = await runReview(input.diff, llmClient, input.options);

        log(
          `Review complete: ${result.approved.length} approved, ${result.rejected.length} rejected, ${result.escalated.length} escalated`
        );

        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify(result, null, 2),
            },
          ],
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        log(`review_diff error: ${msg}`);
        return {
          content: [
            { type: "text" as const, text: JSON.stringify({ error: msg }) },
          ],
          isError: true,
        };
      }
    }

    case "get_review_history": {
      const backendUrl = process.env.BACKEND_URL;
      if (!backendUrl) {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                reviews: [],
                message:
                  "Set BACKEND_URL (e.g. http://localhost:3001) in the MCP server env to query review history.",
              }),
            },
          ],
        };
      }

      const { repo, limit } = (args ?? {}) as {
        repo?: string;
        limit?: number;
      };
      if (!repo || !repo.includes("/")) {
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({
                error: "repo must be in owner/name format (e.g. octocat/hello-world)",
              }),
            },
          ],
          isError: true,
        };
      }

      const [owner, name] = repo.split("/", 2);
      const limitParam = limit ? `?limit=${encodeURIComponent(String(limit))}` : "";
      const url = `${backendUrl.replace(/\/$/, "")}/api/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/reviews${limitParam}`;

      log(`get_review_history GET ${url}`);
      try {
        const res = await fetch(url);
        if (!res.ok) {
          return {
            content: [
              {
                type: "text" as const,
                text: JSON.stringify({
                  error: `Backend returned ${res.status}`,
                  url,
                }),
              },
            ],
            isError: true,
          };
        }
        const body = await res.json();
        return {
          content: [
            { type: "text" as const, text: JSON.stringify(body, null, 2) },
          ],
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return {
          content: [
            {
              type: "text" as const,
              text: JSON.stringify({ error: `Backend unreachable: ${msg}` }),
            },
          ],
          isError: true,
        };
      }
    }

    case "apply_fix": {
      log("apply_fix called (stub — requires Phase 5)");
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({
              applied: false,
              message:
                "Fix application requires the full backend (Phase 5). For now, copy the suggested fix from the review results manually.",
            }),
          },
        ],
      };
    }

    default:
      return {
        content: [
          {
            type: "text" as const,
            text: JSON.stringify({ error: `Unknown tool: ${name}` }),
          },
        ],
        isError: true,
      };
  }
});

// ─── Start ──────────────────────────────────────────────────────────────────

async function main(): Promise<void> {
  log("Starting PR Review Agent MCP server...");
  const transport = new StdioServerTransport();
  await server.connect(transport);
  log("MCP server connected and ready.");
}

main().catch((err) => {
  log(`Fatal error: ${err}`);
  process.exit(1);
});
