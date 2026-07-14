# PR Review Agent — System Design Document

## 1. What this is

A multi-agent code review tool that catches vulnerabilities and test-coverage
gaps in a PR, verifies its own suggestions before showing them to a human
(including *actually running* generated tests, not just trusting the model's
word), and is usable two ways: as an **MCP server** (so it works inside Claude
Desktop / Claude Code directly) and as a **standalone web dashboard** (for
people who don't use Claude Desktop but want the review results).

## 2. Goals / non-goals

**Goals**
- Correctly-architected, testable multi-agent pipeline (already built)
- Usable from Claude Desktop via MCP, with no separate UI required to start
- A minimal web dashboard for reviewing findings and approving/rejecting fixes
- Cheap to run (prompt caching, model tiering, batching — already scoped)

**Non-goals (for v1)**
- Not competing with CodeRabbit/Qodo on feature breadth
- Not multi-tenant SaaS yet — v1 is single-user / self-hosted
- Not handling arbitrarily large monorepos — scoped to diff + targeted
  blast-radius search, not full-repo scans

## 3. High-level architecture

```
                        ┌─────────────────────┐
                        │   Review Engine      │  (TypeScript, already built)
                        │  planner → workers    │
                        │  → fact-checker       │
                        │  → executable verify  │
                        └──────────┬───────────┘
                                   │
                 ┌─────────────────┼─────────────────┐
                 │                                     │
        ┌────────▼────────┐                  ┌────────▼────────┐
        │   MCP Server      │                  │   Backend API     │
        │  (stdio/HTTP)     │                  │  (Node/Express)    │
        │  tools:            │                  │  - GitHub webhook  │
        │  - review_diff      │                  │  - stores results  │
        │  - get_review        │                  │  - serves frontend │
        │  - apply_fix          │                  └────────┬────────┘
        └────────┬────────┘                              │
                 │                                    ┌────▼────┐
        ┌────────▼────────┐                          │ Postgres  │
        │  Claude Desktop /  │                          │ (findings, │
        │  Claude Code         │                          │  history)  │
        │  (uses it directly) │                          └────┬────┘
        └───────────────────┘                              │
                                                    ┌────────▼────────┐
                                                    │  Web Dashboard    │
                                                    │  (Next.js/React)  │
                                                    └──────────────────┘
```

Two front doors, one engine. The engine itself doesn't change based on which
front door is used — that's the point of keeping it a clean, separately
testable module.

## 4. Components and tech stack

| Component | Language / Tool | Why |
|---|---|---|
| Review engine | TypeScript (already built) | Planner/worker/fact-checker/verify — the core logic |
| LLM calls | `@anthropic-ai/sdk`, tool_use + zod schemas | Constrained generation, no free-text JSON parsing |
| MCP server | TypeScript, `@modelcontextprotocol/sdk` | Same SDK family you're already using on the job-tracker project — exposes engine functions as MCP tools |
| Backend API | Node.js + Express (or Next.js API routes) | Receives GitHub webhooks, stores results, serves the frontend |
| Database | PostgreSQL + Prisma (ORM) | Stores review history, findings, approval status |
| Frontend | Next.js + React + Tailwind CSS | Dashboard for viewing/approving findings |
| Testing | Vitest (unit, integration, executable-verification) | Already built and passing |
| CI | GitHub Actions | Lint → typecheck → test → build on every push |
| Containerization | Docker | Reproducible deploy for backend + MCP server |
| Hosting (v1) | Fly.io or Railway (small instance) | No need for Kubernetes at this scale |
| Secrets | `.env` locally, GitHub Actions secrets / Fly secrets in CI/prod | Never in source |

## 5. MCP server — tool definitions

This is what makes it usable directly inside Claude Desktop/Code, without the
web UI:

- **`review_diff(diff: string, options?)`** → runs the full pipeline, returns
  approved/rejected/escalated findings as structured JSON
- **`get_review_history(repo: string, limit?: number)`** → pulls past review
  results from Postgres, for "what did we flag last time" style questions
- **`apply_fix(findingId: string)`** → (later phase) actually writes the
  suggested patch to disk, gated behind explicit confirmation — this is a
  state-changing action, so per normal MCP practice it should never fire
  without the user approving it first

## 6. Frontend — pages and flow

**Dashboard (home)**
- List of connected repos, each showing: last review date, open findings
  count, pass/fail status of most recent PR

**PR review detail view**
- Three columns/tabs: **Approved** findings (with suggested fix/test shown
  inline, a one-click "apply" button), **Rejected** (fact-checker's reasoning
  shown, for transparency/trust), **Escalated** (needs human judgment,
  flagged prominently)
- Each finding shows: file, line, severity, issue description, and — for test
  coverage findings — a small badge showing it was *executed and confirmed*
  to hit the target line, not just suggested

**Settings**
- API key management, per-repo severity threshold (e.g., only block merge on
  "high" severity), model tier selection (cost vs. thoroughness tradeoff)

I can render an actual clickable mockup of this if useful — just say the
word and I'll generate it as an interactive preview.

## 7. End-to-end data flow (real PR scenario)

1. Developer opens a PR → GitHub webhook fires → hits your backend API
2. Backend pulls the diff, calls the review engine
3. Engine runs planner → workers → fact-checker → verification, using cached
   system prompts and the diff (prompt caching kicks in on repeated
   fact-checker calls within the same review)
4. Results stored in Postgres, linked to the PR
5. Backend posts a summary comment back to the PR (via GitHub API) with a
   link to the full dashboard view
6. Developer opens the dashboard, reviews approved/rejected/escalated
   findings, clicks "apply fix" on ones they want
7. Same results are queryable from Claude Desktop via the MCP server's
   `get_review_history` tool, if the developer prefers working from chat

## 8. Testing strategy (recap, already largely built)

1. **Unit** — orchestration logic against `MockLLMClient` (fast, free, no
   network)
2. **Integration** — executable verification against real fixtures (already
   passing, catches real bugs like the vitest-file-discovery issue found
   earlier)
3. **Contract tests for the MCP server** — verify each MCP tool's input/output
   schema matches what Claude Desktop expects
4. **E2E** — a real PR against a real test repo, run manually or nightly, not
   on every commit (costs real tokens)

## 9. CI/CD pipeline (GitHub Actions)

```
on: [push, pull_request]
jobs:
  lint-typecheck-test:
    - eslint
    - tsc --noEmit
    - vitest run (unit + integration, mocked/local — no API key needed)
  build:
    - docker build (backend + mcp-server images)
  deploy (main branch only):
    - push images, deploy to Fly.io
```

## 10. Suggested build order (roadmap)

| Phase | Deliverable |
|---|---|
| 1 (done) | Core engine: planner/worker/fact-checker/verify, tested |
| 2 | Swap prompt-based JSON for `tool_use` + zod schemas; wire in prompt caching, model tiering, early-exit |
| 3 | MCP server wrapping the engine — usable in Claude Desktop with zero UI |
| 4 | Backend API + Postgres + GitHub webhook — persistent history |
| 5 | Frontend dashboard |
| 6 | Docker + GitHub Actions CI + Fly.io deploy |
| 7 | (stretch) multi-tenant billing, if you decide to actually sell it |

Phase 3 is the highest-leverage next step — it makes the tool genuinely
usable (from inside Claude Desktop, which you already use daily) before you've
built any UI at all.
