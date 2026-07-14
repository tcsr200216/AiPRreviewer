/**
 * Mock LLM Client
 *
 * Returns canned responses for testing. Zero cost, no network calls.
 * Configurable per-call via the response queue or default responses.
 */

import type { LLMClient, LLMCallOptions, LLMCallResult } from "./llm-client.js";

export interface MockResponse {
  content?: string;
  toolCalls?: Array<{ name: string; input: unknown }>;
}

export class MockLLMClient implements LLMClient {
  /** Ordered queue of responses — shifted on each call. */
  private responseQueue: MockResponse[] = [];

  /** All calls made, for assertion purposes. */
  public callHistory: LLMCallOptions[] = [];

  /** Default response when queue is empty. */
  public defaultResponse: MockResponse = {
    content: "Mock response",
    toolCalls: [],
  };

  /** Push one or more canned responses onto the queue. */
  enqueue(...responses: MockResponse[]): void {
    this.responseQueue.push(...responses);
  }

  /** Reset call history and response queue. */
  reset(): void {
    this.callHistory = [];
    this.responseQueue = [];
  }

  async call(options: LLMCallOptions): Promise<LLMCallResult> {
    this.callHistory.push(options);

    const mock = this.responseQueue.shift() ?? this.defaultResponse;

    return {
      content: mock.content ?? "",
      toolCalls: mock.toolCalls ?? [],
      usage: {
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
      },
      stopReason: mock.toolCalls?.length ? "tool_use" : "end_turn",
    };
  }
}
