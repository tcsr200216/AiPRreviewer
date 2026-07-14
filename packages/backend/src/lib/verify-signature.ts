import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Verifies GitHub's `x-hub-signature-256` header against the raw request body.
 * Uses a constant-time comparison so an attacker can't feed timing side-channels.
 * Returns false rather than throwing so callers can respond 401.
 */
export function verifyGithubSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  secret: string
): boolean {
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) return false;

  const expected =
    "sha256=" + createHmac("sha256", secret).update(rawBody).digest("hex");

  const received = Buffer.from(signatureHeader, "utf8");
  const expectedBuf = Buffer.from(expected, "utf8");

  if (received.length !== expectedBuf.length) return false;
  return timingSafeEqual(received, expectedBuf);
}
