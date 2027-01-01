import { readFileSync, statSync } from "node:fs";
import { sanitizeStringValue } from "./sanitize-example.ts";

export interface DiscrepancyReview {
  disposition: "confirmed" | "expected behavior" | "needs investigation";
  rationale: string;
  sourceUrl: string;
  nextStep?: string;
}

interface FindingIdentity {
  operationId: string;
  ruleId: string;
  summary: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cleanText(value: unknown, limit: number): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= limit &&
    !/\/(?:subscriptions|resourcegroups)\/|\bBearer\s+\S+/i.test(value) &&
    sanitizeStringValue(value, {}) === value
  );
}

function findingKey(operationId: string, ruleId: string, summary: string): string {
  return JSON.stringify([operationId, ruleId, summary]);
}

export function applyDiscrepancyReview(
  file: string,
  runId: string,
  findings: ReadonlyArray<FindingIdentity>,
): Array<DiscrepancyReview | undefined> {
  const stat = statSync(file);
  if (!stat.isFile() || stat.size > 256 * 1024) {
    throw new Error("AI review must be a JSON file no larger than 256 KiB.");
  }
  const review: unknown = JSON.parse(readFileSync(file, "utf8"));
  if (
    !isRecord(review) ||
    review.schemaVersion !== 1 ||
    review.runId !== runId ||
    !Array.isArray(review.findings)
  ) {
    throw new Error("AI review schema or run ID does not match the report.");
  }
  const keys = findings.map((finding) =>
    findingKey(finding.operationId, finding.ruleId, finding.summary),
  );
  const counts = new Map<string, number>();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  const annotations = new Map<string, DiscrepancyReview>();
  for (const [index, item] of review.findings.entries()) {
    const invalid = () => new Error(`Invalid AI review finding at index ${index}.`);
    if (
      !isRecord(item) ||
      typeof item.operationId !== "string" ||
      typeof item.ruleId !== "string" ||
      typeof item.summary !== "string" ||
      (item.disposition !== "confirmed" &&
        item.disposition !== "expected behavior" &&
        item.disposition !== "needs investigation") ||
      !cleanText(item.rationale, 1200) ||
      !cleanText(item.sourceUrl, 2048) ||
      (item.nextStep !== undefined && !cleanText(item.nextStep, 600))
    )
      throw invalid();
    const source = URL.parse(item.sourceUrl);
    if (
      !source ||
      source.protocol !== "https:" ||
      source.username ||
      source.password ||
      source.search
    ) {
      throw invalid();
    }
    const key = findingKey(item.operationId, item.ruleId, item.summary);
    if (counts.get(key) !== 1 || annotations.has(key)) {
      throw new Error(
        `AI review finding at index ${index} does not uniquely match a finding in this run.`,
      );
    }
    annotations.set(key, {
      disposition: item.disposition,
      rationale: item.rationale,
      sourceUrl: source.href,
      nextStep: item.nextStep,
    });
  }
  return keys.map((key) => annotations.get(key));
}
