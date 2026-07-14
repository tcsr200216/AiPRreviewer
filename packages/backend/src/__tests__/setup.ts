// Populate required env before env.ts loads. dotenv.config() in env.ts is a
// no-op when the vars are already set, so this wins even though env is loaded
// at module-init time in most files.
process.env.NODE_ENV = "test";
process.env.DATABASE_URL =
  process.env.DATABASE_URL ?? "postgresql://user:password@localhost:5432/pr_review_agent_test";
process.env.GITHUB_WEBHOOK_SECRET =
  process.env.GITHUB_WEBHOOK_SECRET ?? "test-secret";
process.env.PORT = process.env.PORT ?? "3999";
