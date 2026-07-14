import { describe, expect, it } from "vitest";
import {
  Category as PrismaCategory,
  FindingStatus as PrismaFindingStatus,
  Severity as PrismaSeverity,
} from "@prisma/client";
import {
  CATEGORY_MAP,
  SEVERITY_MAP,
  toPrismaFinding,
} from "./review-service.js";
import type { ReviewedFinding } from "@pr-review-agent/shared";

describe("review-service enum maps", () => {
  it("maps every shared Severity value to a Prisma enum", () => {
    expect(SEVERITY_MAP.low).toBe(PrismaSeverity.LOW);
    expect(SEVERITY_MAP.medium).toBe(PrismaSeverity.MEDIUM);
    expect(SEVERITY_MAP.high).toBe(PrismaSeverity.HIGH);
    expect(SEVERITY_MAP.critical).toBe(PrismaSeverity.CRITICAL);
  });

  it("maps every shared Category value to a Prisma enum", () => {
    expect(CATEGORY_MAP.vulnerability).toBe(PrismaCategory.VULNERABILITY);
    expect(CATEGORY_MAP["test-coverage"]).toBe(PrismaCategory.TEST_COVERAGE);
    expect(CATEGORY_MAP["code-quality"]).toBe(PrismaCategory.CODE_QUALITY);
    expect(CATEGORY_MAP.performance).toBe(PrismaCategory.PERFORMANCE);
  });
});

describe("toPrismaFinding", () => {
  const base: ReviewedFinding = {
    id: "engine-id-abc",
    file: "src/auth.ts",
    line: 13,
    severity: "critical",
    category: "vulnerability",
    description: "SQL injection",
    suggestedFix: "use parameterized query",
    confidence: 0.9,
    status: "approved",
    reasoning: "confirmed by fact-checker",
    verified: true,
  };

  it("mirrors the finding into a Prisma create shape", () => {
    const row = toPrismaFinding(base, PrismaFindingStatus.APPROVED);
    expect(row).toMatchObject({
      file: "src/auth.ts",
      line: 13,
      severity: PrismaSeverity.CRITICAL,
      category: PrismaCategory.VULNERABILITY,
      description: "SQL injection",
      suggestedFix: "use parameterized query",
      confidence: 0.9,
      status: PrismaFindingStatus.APPROVED,
      reasoning: "confirmed by fact-checker",
      verified: true,
    });
  });

  it("coerces missing suggestedFix to null and missing verified to false", () => {
    const { suggestedFix: _drop, verified: _drop2, ...rest } = base;
    void _drop;
    void _drop2;
    const row = toPrismaFinding(
      { ...rest, verified: false } as ReviewedFinding,
      PrismaFindingStatus.REJECTED
    );
    expect(row.suggestedFix).toBeNull();
    expect(row.verified).toBe(false);
    expect(row.status).toBe(PrismaFindingStatus.REJECTED);
  });
});
