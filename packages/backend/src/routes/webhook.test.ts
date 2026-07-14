import { createHmac } from "node:crypto";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// Prevent side effects: mock the review service so no engine or Prisma runs.
vi.mock("../services/review-service.js", () => ({
  reviewAndPersist: vi.fn().mockResolvedValue({
    reviewId: "test-review",
    result: {
      approved: [],
      rejected: [],
      escalated: [],
      metadata: { totalFindings: 0 },
    },
  }),
}));
vi.mock("../services/github-service.js", () => ({
  fetchPrDiff: vi.fn().mockResolvedValue(""),
  postPrSummaryComment: vi.fn().mockResolvedValue(undefined),
}));

const { buildApp } = await import("../index.js");

const app = buildApp();
let server: ReturnType<typeof app.listen>;
let baseUrl = "";
const secret = process.env.GITHUB_WEBHOOK_SECRET!;

beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  baseUrl = `http://127.0.0.1:${port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

function sign(body: string): string {
  return "sha256=" + createHmac("sha256", secret).update(body).digest("hex");
}

describe("POST /api/webhook/github", () => {
  it("rejects requests without a valid signature", async () => {
    const body = JSON.stringify({ hello: "world" });
    const res = await fetch(`${baseUrl}/api/webhook/github`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    });
    expect(res.status).toBe(401);
  });

  it("ignores non-PR events with 202", async () => {
    const body = JSON.stringify({ zen: "keep it simple" });
    const res = await fetch(`${baseUrl}/api/webhook/github`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-github-event": "ping",
        "x-hub-signature-256": sign(body),
      },
      body,
    });
    expect(res.status).toBe(202);
    const json = (await res.json()) as { ignored?: boolean };
    expect(json.ignored).toBe(true);
  });

  it("ignores PR events whose action we don't handle", async () => {
    const payload = { action: "labeled", pull_request: {}, repository: {} };
    const body = JSON.stringify(payload);
    const res = await fetch(`${baseUrl}/api/webhook/github`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-github-event": "pull_request",
        "x-hub-signature-256": sign(body),
      },
      body,
    });
    expect(res.status).toBe(202);
    const json = (await res.json()) as { ignored?: boolean };
    expect(json.ignored).toBe(true);
  });

  it("accepts a valid pull_request.opened event", async () => {
    const payload = {
      action: "opened",
      pull_request: {
        number: 42,
        title: "Fix SQL injection",
        html_url: "https://github.com/octocat/hello/pull/42",
      },
      repository: {
        name: "hello",
        owner: { login: "octocat" },
      },
    };
    const body = JSON.stringify(payload);
    const res = await fetch(`${baseUrl}/api/webhook/github`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-github-event": "pull_request",
        "x-hub-signature-256": sign(body),
      },
      body,
    });
    expect(res.status).toBe(202);
    const json = (await res.json()) as {
      accepted?: boolean;
      owner?: string;
      repo?: string;
      prNumber?: number;
    };
    expect(json.accepted).toBe(true);
    expect(json.owner).toBe("octocat");
    expect(json.repo).toBe("hello");
    expect(json.prNumber).toBe(42);
  });
});
