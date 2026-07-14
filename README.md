# PR Review Agent

A self-verifying, multi-agent code review tool that catches vulnerabilities and test-coverage gaps in PRs — and **proves its findings are real** before showing them to a human.

## The Problem

Existing AI code reviewers (CodeRabbit, Qodo, Copilot) have a **trust problem**:
- They hallucinate findings (referencing lines that don't exist)
- They suggest tests but never run them
- They're black boxes with no reasoning trail

## How This Is Different

| Problem | Our Solution |
|---|---|
| Hallucinated findings | **Fact-checker agent** cross-validates every finding against the original diff |
| Suggested-but-never-run tests | **Executable verifier** actually runs generated tests in a sandbox |
| Black box decisions | Every finding shows its status with **transparent reasoning** |
| Single interface | **Two front doors**: MCP server (Claude Desktop/Code) + web dashboard |

## Architecture

```
diff → Planner → Workers (parallel) → Fact-Checker → Verifier → Results
         │            │                     │              │
       (Haiku)     (Sonnet)             (Sonnet)    (child_process)
```

## Project Structure

```
packages/
├── shared/       # Types & Zod schemas (shared across all packages)
├── engine/       # Core review pipeline (planner, workers, fact-checker, verifier)
├── mcp-server/   # MCP server for Claude Desktop/Code
├── backend/      # Express API + Prisma + GitHub webhooks
└── frontend/     # Next.js dashboard (repos, review detail, settings)
```

## Quick Start

```bash
# Install dependencies
npm install

# Run tests (no API key needed — uses mocked LLM client)
npm test

# Build all packages
npm run build
```

## Backend (Phase 3)

```bash
# 1. Boot Postgres locally
docker compose -f docker-compose.dev.yml up -d db

# 2. Copy the env template into the backend workspace (that's where Prisma
#    and dotenv look).
cp .env.example packages/backend/.env
# Required for real reviews: ANTHROPIC_API_KEY
# Required for webhook verification: GITHUB_WEBHOOK_SECRET
# Required for fetching PR diffs & posting comments: GITHUB_TOKEN

# 3. Sync the schema to the running Postgres
npm run db:push --workspace=@pr-review-agent/backend

# 4. Start the API (dev mode with tsx watch)
npm run dev --workspace=@pr-review-agent/backend
# → http://localhost:3001/health
```

### Exposing the webhook locally

GitHub needs a public URL to deliver `pull_request` events. Use
[smee.io](https://smee.io) (or an equivalent tunnel):

```bash
npx smee -u https://smee.io/<your-channel> -t http://localhost:3001/api/webhook/github
```

Configure the webhook in GitHub → repo → Settings → Webhooks:

- **Payload URL:** the smee.io URL above
- **Content type:** `application/json`
- **Secret:** the same value as `GITHUB_WEBHOOK_SECRET`
- **Events:** `Pull requests` only

## Frontend dashboard (Phase 4)

```bash
cp packages/frontend/.env.local.example packages/frontend/.env.local
# Adjust NEXT_PUBLIC_BACKEND_URL if your backend runs somewhere other than :3001

npm run dev --workspace=@pr-review-agent/frontend
# → http://localhost:3000
```

Pages:

- `/` — dashboard: repos + latest review status
- `/reviews/[id]` — Approved / Rejected / Escalated tabs with severity, reasoning,
  suggested fix, and per-finding status transitions (PATCH `/api/findings/:id`)
- `/settings/[repoId]` — severity threshold, model tier, auto-review toggle

The frontend is a pure API client — start the backend on `:3001` before opening
the dashboard, or the pages will surface a "Backend request failed" panel.

### REST API surface

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | Liveness probe |
| `POST` | `/api/webhook/github` | GitHub PR webhook receiver (HMAC-verified) |
| `GET` | `/api/repos` | List known repos + latest review |
| `GET` | `/api/repos/:owner/:name/reviews` | Reviews for a repo |
| `GET` | `/api/reviews/:id` | Review detail with all findings |
| `PATCH` | `/api/findings/:id` | Update a finding's status |
| `GET` `PUT` | `/api/settings/:repoId` | Read/write per-repo settings |

## MCP Server (Claude Desktop)

After building, add to your Claude Desktop config:

```json
{
  "mcpServers": {
    "pr-review-agent": {
      "command": "node",
      "args": ["/path/to/prreviwer/packages/mcp-server/dist/index.js"],
      "env": {
        "ANTHROPIC_API_KEY": "your-key"
      }
    }
  }
}
```

Then ask Claude: *"Review this diff for security issues"* and paste a diff.

## Phase Roadmap

| Phase | Status | Deliverable |
|-------|--------|-------------|
| 1 | ✅ | Core engine with tool_use + Zod schemas |
| 2 | ✅ | MCP server (usable in Claude Desktop) |
| 3 | ✅ | Backend API + Postgres + GitHub webhooks |
| 4 | ✅ | Frontend dashboard (Next.js) |
| 5 | 🔲 | Docker + CI/CD + deployment |

## License

MIT
