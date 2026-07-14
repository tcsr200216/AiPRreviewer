import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyGithubSignature } from "./verify-signature.js";

const secret = "test-secret";
const body = Buffer.from('{"hello":"world"}');
const goodSig =
  "sha256=" + createHmac("sha256", secret).update(body).digest("hex");

describe("verifyGithubSignature", () => {
  it("accepts a correctly-computed signature", () => {
    expect(verifyGithubSignature(body, goodSig, secret)).toBe(true);
  });

  it("rejects a mismatched signature", () => {
    const bad = "sha256=" + "0".repeat(64);
    expect(verifyGithubSignature(body, bad, secret)).toBe(false);
  });

  it("rejects when the header is missing", () => {
    expect(verifyGithubSignature(body, undefined, secret)).toBe(false);
  });

  it("rejects when the header has the wrong prefix", () => {
    const sha1 = "sha1=" + createHmac("sha1", secret).update(body).digest("hex");
    expect(verifyGithubSignature(body, sha1, secret)).toBe(false);
  });

  it("rejects when the body has been tampered with", () => {
    const tampered = Buffer.from('{"hello":"WORLD"}');
    expect(verifyGithubSignature(tampered, goodSig, secret)).toBe(false);
  });

  it("does not throw on truncated signatures", () => {
    expect(verifyGithubSignature(body, "sha256=abc", secret)).toBe(false);
  });
});
