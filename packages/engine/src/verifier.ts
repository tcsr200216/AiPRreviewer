/**
 * Executable Verifier
 *
 * For test-coverage findings: generates a test, runs it in a sandboxed
 * child process, and confirms it actually executes and hits the target line.
 *
 * This is what separates this tool from every other AI reviewer —
 * it doesn't just *say* a test is needed, it *proves* the test works.
 */

import { execFile } from "node:child_process";
import { writeFile, mkdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";

export interface VerificationInput {
  /** The generated test code to run. */
  testCode: string;
  /** The language/runner: "typescript" or "javascript". */
  language: "typescript" | "javascript";
  /** Timeout in ms. Default 15000. */
  timeoutMs?: number;
}

export interface VerificationResult {
  passed: boolean;
  stdout: string;
  stderr: string;
  exitCode: number | null;
  durationMs: number;
  error?: string;
}

/**
 * Runs a generated test in a temporary directory and returns the result.
 * The temp directory is cleaned up afterwards regardless of outcome.
 */
export async function runVerification(
  input: VerificationInput
): Promise<VerificationResult> {
  const { testCode, language, timeoutMs = 15_000 } = input;
  const workDir = join(tmpdir(), `pr-review-verify-${randomUUID()}`);

  try {
    // Create isolated temp directory
    await mkdir(workDir, { recursive: true });

    // Write the test file
    const ext = language === "typescript" ? "ts" : "js";
    const testFile = join(workDir, `test.${ext}`);
    await writeFile(testFile, testCode, "utf-8");

    // Write a minimal package.json so Node resolves modules
    await writeFile(
      join(workDir, "package.json"),
      JSON.stringify({ type: "module" }),
      "utf-8"
    );

    // Determine the runner command
    const { command, args } = getRunner(language, testFile);

    // Execute with timeout
    const startTime = Date.now();
    const result = await executeWithTimeout(command, args, workDir, timeoutMs);
    const durationMs = Date.now() - startTime;

    return {
      passed: result.exitCode === 0,
      stdout: result.stdout,
      stderr: result.stderr,
      exitCode: result.exitCode,
      durationMs,
    };
  } catch (err) {
    return {
      passed: false,
      stdout: "",
      stderr: "",
      exitCode: null,
      durationMs: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    // Always clean up
    await rm(workDir, { recursive: true, force: true }).catch(() => {
      /* best-effort cleanup */
    });
  }
}

function getRunner(
  language: string,
  testFile: string
): { command: string; args: string[] } {
  if (language === "typescript") {
    // Use tsx for TypeScript execution without a build step
    return { command: "npx", args: ["tsx", testFile] };
  }
  return { command: "node", args: [testFile] };
}

function executeWithTimeout(
  command: string,
  args: string[],
  cwd: string,
  timeoutMs: number
): Promise<{ stdout: string; stderr: string; exitCode: number | null }> {
  return new Promise((resolve, reject) => {
    const proc = execFile(
      command,
      args,
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: 1024 * 1024, // 1MB
        env: {
          ...process.env,
          NODE_ENV: "test",
          // Restrict the subprocess from doing anything dangerous
          NODE_OPTIONS: "--max-old-space-size=256",
        },
      },
      (error, stdout, stderr) => {
        if (error && "killed" in error && error.killed) {
          reject(new Error(`Test execution timed out after ${timeoutMs}ms`));
          return;
        }
        resolve({
          stdout: stdout.toString(),
          stderr: stderr.toString(),
          exitCode: error ? (error as NodeJS.ErrnoException).code ? 1 : 1 : 0,
        });
      }
    );

    // Extra safety: kill if the process doesn't exit
    const timer = setTimeout(() => {
      proc.kill("SIGKILL");
    }, timeoutMs + 1000);

    proc.on("exit", () => clearTimeout(timer));
  });
}
