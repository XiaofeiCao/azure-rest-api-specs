import * as fs from "node:fs";
import * as path from "node:path";
import { sanitizeStringValue } from "./sanitize-example.ts";

export interface DashboardOperation {
  operationId: string;
  method: string;
  pathTemplate: string;
  status: string;
  attempts?: number;
  lastHttpStatus?: number;
  wireSteps?: unknown[];
  blockerReason?: string;
}

export function wasAttempted(operation: DashboardOperation): boolean {
  if ((operation.attempts ?? 0) > 0 || (operation.wireSteps?.length ?? 0) > 0) return true;
  if (typeof operation.attempts === "number") return false;
  return (
    operation.lastHttpStatus !== undefined ||
    ["passed", "passed_with_mismatch", "failed_service_error"].includes(operation.status)
  );
}

export function summarizeOutcomes(operations: DashboardOperation[]) {
  const attempted = operations.filter(wasAttempted);
  const notRun = operations.filter((operation) => !wasAttempted(operation));
  const count = (items: DashboardOperation[], status: string) =>
    items.filter((operation) => operation.status === status).length;
  const passedClean = count(attempted, "passed");
  const passedWithMismatch = count(attempted, "passed_with_mismatch");
  const failed = count(attempted, "failed_service_error");
  const reasons = new Map<string, number>();
  for (const operation of notRun) {
    const reason = operation.blockerReason || operation.status || "Not recorded";
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  }
  return {
    discovered: operations.length,
    tested: attempted.length,
    passed: passedClean + passedWithMismatch,
    passedClean,
    passedWithMismatch,
    failed,
    attemptedOther: attempted.length - passedClean - passedWithMismatch - failed,
    skipped: notRun.length,
    notRun: {
      blocked: count(notRun, "blocked"),
      explicitSkipped: count(notRun, "skipped"),
      pending: count(notRun, "pending"),
      other: notRun.filter(
        (operation) => !["blocked", "skipped", "pending"].includes(operation.status),
      ).length,
      reasons: [...reasons].map(([reason, count]) => ({ reason, count })),
    },
    attemptBasis: operations.some((operation) => operation.attempts === undefined)
      ? "Attempts/wire evidence where recorded; legacy outcome status inferred when attempts are absent."
      : "Unique operations with recorded attempts or wire evidence; failures included.",
  };
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readOptional(file: string): JsonRecord | undefined {
  if (!fs.existsSync(file)) return undefined;
  const value: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!isRecord(value)) throw new Error(`Invalid report metadata: ${file}`);
  return value;
}

function nonnegative(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function tokenCount(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function timestamp(value: unknown): string | null {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null;
}

export function readRunMetrics(
  metrics: JsonRecord | undefined,
  manifest: JsonRecord | undefined,
  fallback?: { createdAt: string; updatedAt: string },
) {
  const startUtc = timestamp(metrics?.startUtc);
  const endUtc = timestamp(metrics?.endUtc);
  const recordedSeconds = nonnegative(metrics?.wallClockElapsedSeconds);
  const intervalStart =
    startUtc ?? timestamp(manifest?.createdAt) ?? timestamp(fallback?.createdAt);
  const intervalEnd = endUtc ?? timestamp(manifest?.finalizedAt) ?? timestamp(fallback?.updatedAt);
  const derivedSeconds =
    intervalStart && intervalEnd && Date.parse(intervalEnd) >= Date.parse(intervalStart)
      ? (Date.parse(intervalEnd) - Date.parse(intervalStart)) / 1000
      : null;
  const inputTokens = tokenCount(metrics?.modelInputTokens);
  const outputTokens = tokenCount(metrics?.modelOutputTokens);
  const cacheReadTokens = tokenCount(metrics?.modelCacheReadTokens);
  const hasTokenCounts = inputTokens !== null || outputTokens !== null || cacheReadTokens !== null;
  return {
    elapsedSeconds: recordedSeconds ?? derivedSeconds,
    startUtc: intervalStart,
    endUtc: intervalEnd,
    elapsedProvenance:
      recordedSeconds !== null
        ? "metrics.json: wallClockElapsedSeconds"
        : derivedSeconds !== null
          ? `Derived timestamp interval (${startUtc ? "metrics start" : timestamp(manifest?.createdAt) ? "run creation" : "ledger creation"} to ${endUtc ? "metrics end" : timestamp(manifest?.finalizedAt) ? "finalization" : "ledger last update"}), not measured execution time.`
          : "Not recorded",
    measurementScope:
      typeof metrics?.measurementScope === "string"
        ? sanitizeStringValue(metrics.measurementScope, {})
        : null,
    inputTokens,
    outputTokens,
    cacheReadTokens,
    tokenMeasurementScope:
      typeof metrics?.tokenMeasurementScope === "string"
        ? sanitizeStringValue(metrics.tokenMeasurementScope, {})
        : null,
    tokenMeasurementPartial:
      hasTokenCounts &&
      (metrics?.tokenMeasurementPartial === true || inputTokens === null || outputTokens === null),
    tokenProvenance:
      hasTokenCounts
        ? "metrics.json: run-attributed Copilot usage"
        : "Unavailable: no run-attributed Copilot token counts recorded.",
    tokenMeasurementReason:
      typeof metrics?.tokenMeasurementReason === "string"
        ? sanitizeStringValue(metrics.tokenMeasurementReason, {})
        : null,
  };
}

export interface DashboardComparison {
  available: boolean;
  reason?: string;
  baselineRunId?: string;
  selection?: string;
  sharedOperations?: number;
  addedOperations?: number;
  removedOperations?: number;
  baseline?: ReturnType<typeof summarizeOutcomes>;
  current?: ReturnType<typeof summarizeOutcomes>;
  deltas?: {
    tested: number;
    passed: number;
    failed: number;
    skipped: number;
    totalFindings: number | null;
  };
  findingsBasis?: string;
}

interface CompatibleRun {
  dir: string;
  manifest: JsonRecord;
}

function operationKey(operation: DashboardOperation): string {
  return JSON.stringify([operation.operationId, operation.method, operation.pathTemplate]);
}

function readOperations(value: unknown): DashboardOperation[] {
  if (!Array.isArray(value)) throw new Error("Baseline operation inventory is missing.");
  return value.map((operation: unknown) => {
    if (
      !isRecord(operation) ||
      typeof operation.operationId !== "string" ||
      typeof operation.method !== "string" ||
      typeof operation.pathTemplate !== "string" ||
      typeof operation.status !== "string"
    ) {
      throw new Error("Invalid baseline operation inventory.");
    }
    return {
      operationId: operation.operationId,
      method: operation.method,
      pathTemplate: operation.pathTemplate,
      status: operation.status,
      attempts: typeof operation.attempts === "number" ? operation.attempts : undefined,
      lastHttpStatus:
        typeof operation.lastHttpStatus === "number" ? operation.lastHttpStatus : undefined,
    };
  });
}

function comparisonWith(
  baseline: CompatibleRun,
  operations: DashboardOperation[],
  findings: Array<{ operationId: string }>,
  selection: string,
): DashboardComparison {
  const report = readOptional(path.join(baseline.dir, "blackbox-report.json"));
  const dag = report ?? readOptional(path.join(baseline.dir, "dag.json"));
  const previous = readOperations(dag?.operations);
  const previousKeys = new Set(previous.map(operationKey));
  const currentKeys = new Set(operations.map(operationKey));
  const sharedCurrent = operations.filter((operation) => previousKeys.has(operationKey(operation)));
  const sharedPrevious = previous.filter((operation) => currentKeys.has(operationKey(operation)));
  const sharedIds = new Set(sharedCurrent.map((operation) => operation.operationId));
  const before = summarizeOutcomes(sharedPrevious);
  const after = summarizeOutcomes(sharedCurrent);
  const previousFindings = Array.isArray(report?.discrepancies)
    ? report.discrepancies.filter(
        (finding: unknown) => isRecord(finding) && sharedIds.has(String(finding.operationId)),
      ).length
    : null;
  return {
    available: true,
    baselineRunId: String(baseline.manifest.runId),
    selection,
    sharedOperations: sharedCurrent.length,
    addedOperations: operations.length - sharedCurrent.length,
    removedOperations: previous.length - sharedPrevious.length,
    baseline: before,
    current: after,
    deltas: {
      tested: after.tested - before.tested,
      passed: after.passed - before.passed,
      failed: after.failed - before.failed,
      skipped: after.skipped - before.skipped,
      totalFindings:
        previousFindings === null
          ? null
          : findings.filter((finding) => sharedIds.has(finding.operationId)).length -
            previousFindings,
    },
    findingsBasis:
      "Finding count delta on shared operation IDs (not individual finding identity or resolution tracking).",
  };
}

export function loadDashboardMetadata(options: {
  reviewDir?: string;
  workDir?: string;
  providerNamespace: string;
  apiVersion: string;
  runId?: string;
  fallbackInterval?: { createdAt: string; updatedAt: string };
  recordedMetrics?: ReturnType<typeof readRunMetrics>;
  operations: DashboardOperation[];
  findings: Array<{ operationId: string }>;
}) {
  let reviewDir = options.reviewDir;
  if (!reviewDir && options.workDir) {
    const mapping = readOptional(path.join(options.workDir, "review-bundle.json"));
    reviewDir = typeof mapping?.reviewDir === "string" ? mapping.reviewDir : undefined;
  }
  const manifest = reviewDir ? readOptional(path.join(reviewDir, "manifest.json")) : undefined;
  const metrics =
    (reviewDir ? readOptional(path.join(reviewDir, "metrics.json")) : undefined) ??
    (options.workDir ? readOptional(path.join(options.workDir, "metrics.json")) : undefined);
  const runId = options.runId ?? (typeof manifest?.runId === "string" ? manifest.runId : undefined);
  let comparison: DashboardComparison = {
    available: false,
    reason: "No compatible finalized previous run recorded.",
  };
  if (reviewDir && fs.existsSync(path.dirname(reviewDir))) {
    const parent = path.dirname(reviewDir);
    const selected =
      readOptional(path.join(reviewDir, "baseline.json")) ??
      (isRecord(manifest?.baseline) ? manifest.baseline : undefined);
    const selectedId = typeof selected?.runId === "string" ? selected.runId : undefined;
    const currentCreated =
      timestamp(manifest?.createdAt) ?? timestamp(options.fallbackInterval?.createdAt);
    const candidates: CompatibleRun[] = [];
    for (const entry of fs.readdirSync(parent, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const dir = path.join(parent, entry.name);
      if (path.resolve(dir) === path.resolve(reviewDir)) continue;
      try {
        const candidate = readOptional(path.join(dir, "manifest.json"));
        if (
          !candidate ||
          candidate.outcome !== "finalized" ||
          typeof candidate.runId !== "string" ||
          candidate.runId === runId ||
          typeof candidate.providerNamespace !== "string" ||
          candidate.providerNamespace.toLowerCase() !== options.providerNamespace.toLowerCase() ||
          candidate.apiVersion !== options.apiVersion ||
          !timestamp(candidate.createdAt)
        )
          continue;
        if (
          candidate.runId !== selectedId &&
          (!currentCreated || Date.parse(String(candidate.createdAt)) >= Date.parse(currentCreated))
        )
          continue;
        candidates.push({ dir, manifest: candidate });
      } catch (error) {
        console.warn(
          `Skipping unreadable comparison bundle ${entry.name}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    candidates.sort(
      (a, b) => Date.parse(String(b.manifest.createdAt)) - Date.parse(String(a.manifest.createdAt)),
    );
    const candidate = selectedId
      ? candidates.find((candidate) => candidate.manifest.runId === selectedId)
      : candidates[0];
    if (candidate) {
      try {
        comparison = comparisonWith(
          candidate,
          options.operations,
          options.findings,
          selectedId
            ? "Selected baseline (same provider and API version)"
            : "Previous finalized same-provider/version sibling by creation time",
        );
      } catch (error) {
        comparison = {
          available: false,
          reason: `Comparison unavailable: ${error instanceof Error ? error.message : String(error)}`,
        };
      }
    } else if (selectedId) {
      comparison = {
        available: false,
        baselineRunId: selectedId,
        reason:
          "Selected baseline is not available as a compatible finalized sibling. No different run substituted.",
      };
    }
  }
  return {
    runId: runId ?? null,
    outcomes: summarizeOutcomes(options.operations),
    metrics:
      !metrics && options.recordedMetrics
        ? options.recordedMetrics
        : readRunMetrics(metrics, manifest, options.fallbackInterval),
    comparison,
  };
}
