import { z } from "zod";
import dotenv from "dotenv";

dotenv.config();

// dotenv turns "KEY=" into ""; treat empty optional strings as absent.
const optional = () =>
  z.preprocess((v) => (v === "" ? undefined : v), z.string().optional());
const optionalUrl = () =>
  z.preprocess((v) => (v === "" ? undefined : v), z.string().url().optional());

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(3001),
  DATABASE_URL: z.string().url(),
  ANTHROPIC_API_KEY: optional(),
  GITHUB_TOKEN: optional(),
  GITHUB_WEBHOOK_SECRET: optional(),
  BACKEND_PUBLIC_URL: optionalUrl(),
});

export type Env = z.infer<typeof EnvSchema>;

function loadEnv(): Env {
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  return parsed.data;
}

export const env = loadEnv();
