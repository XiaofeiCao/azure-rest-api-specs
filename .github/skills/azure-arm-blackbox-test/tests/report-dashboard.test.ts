import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { Script } from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import {
  publishLatestReviewHtml,
  refreshReviewHtml,
  type PortalDataBundle,
  type PortalOperationEntry,
  type PortalServiceEntry,
} from "../scripts/render-html-report.ts";
import {
  loadDashboardMetadata,
  readRunMetrics,
  summarizeOutcomes,
} from "../scripts/report-dashboard.ts";
import { REPORT_PORTAL_APP_JS } from "../scripts/report-portal-app-template.ts";

const temporaryDirs: string[] = [];
afterEach(() => {
  for (const dir of temporaryDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arm-report-test-"));
  temporaryDirs.push(dir);
  return dir;
}

function writeJson(file: string, value: unknown) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(value));
}

function operation(operationId: string, status = "pending", attempts = 0): PortalOperationEntry {
  return {
    operationId,
    status,
    attempts,
    method: "GET",
    pathTemplate: `/${operationId}`,
    phase: "read",
    resourceType: "Microsoft.Test/items",
    scope: "resource-group",
    isLroDeclared: false,
    isPageable: false,
    discrepancyCount: 0,
    wireSteps: [],
    examples: [],
  };
}

function service(): PortalServiceEntry {
  return {
    serviceId: "microsoft.test::2026-01-01::current",
    serviceName: "test",
    providerNamespace: "Microsoft.Test",
    apiVersion: "2026-01-01",
    availableApiVersions: ["2026-01-01"],
    armBaseUrl: "https://management.azure.com",
    specRelativeDir: "specification/test",
    testedAt: "2026-02-02T00:01:00Z",
    apiCoverage: {
      totalOperations: 1,
      testedOperations: 0,
      coveragePercent: 0,
      passedClean: 0,
      passedWithMismatch: 0,
      failedServiceError: 1,
      blocked: 0,
      pending: 0,
    },
    discrepancySummary: { total: 0, blocking: 0, warning: 0, info: 0, byRule: {}, byCategory: {} },
    generatedExamplesCount: 1,
    oavCompleteExamplesCount: 0,
    discrepancies: [],
    operations: [
      {
        ...operation("A", "failed_service_error", 1),
        examples: [
          {
            name: "payload",
            content: {
              parameters: { body: { message: "</script><b>sanitized payload</b>" } },
              responses: { "400": { body: { error: "example" } } },
            },
            observedStatusCodes: ["400"],
            missingDeclaredStatusCodes: [],
            oavComplete: false,
            oavIssues: [],
          },
        ],
      },
    ],
  };
}

describe("offline report dashboard", () => {
  it("counts unique attempted failures without crediting blocked, skipped or pending operations", () => {
    const summary = summarizeOutcomes([
      operation("clean", "passed", 2),
      operation("mismatch", "passed_with_mismatch", 1),
      operation("failure", "failed_service_error", 3),
      { ...operation("blocked", "blocked"), blockerReason: "Policy preflight" },
      operation("skipped", "skipped"),
      operation("pending"),
    ]);
    expect(summary).toMatchObject({
      discovered: 6,
      tested: 3,
      passed: 2,
      passedClean: 1,
      passedWithMismatch: 1,
      failed: 1,
      skipped: 3,
      notRun: { blocked: 1, explicitSkipped: 1, pending: 1, other: 0 },
    });
    expect(summary.notRun.reasons).toContainEqual({ reason: "Policy preflight", count: 1 });
    expect(summarizeOutcomes([operation("preflight")])).toMatchObject({
      tested: 0,
      passed: 0,
      skipped: 1,
    });
    const legacy = { ...operation("legacy", "failed_service_error"), attempts: undefined };
    expect(summarizeOutcomes([legacy])).toMatchObject({ tested: 1, failed: 1 });
  });

  it("labels derived intervals and leaves absent or invalid tokens unavailable rather than zero", () => {
    expect(readRunMetrics(undefined, undefined)).toMatchObject({
      elapsedSeconds: null,
      inputTokens: null,
      outputTokens: null,
      tokenMeasurementPartial: false,
    });
    const interval = readRunMetrics(undefined, {
      createdAt: "2026-01-01T00:00:00Z",
      finalizedAt: "2026-01-01T00:02:00Z",
    });
    expect(interval.elapsedSeconds).toBe(120);
    expect(interval.elapsedProvenance).toContain("Derived timestamp interval");
    const measured = readRunMetrics(
      {
        wallClockElapsedSeconds: 30,
        modelInputTokens: 100,
        modelOutputTokens: null,
        tokenMeasurementReason: "Output count unavailable",
        measurementScope: "Lifecycle only",
      },
      undefined,
    );
    expect(measured).toMatchObject({
      elapsedSeconds: 30,
      inputTokens: 100,
      outputTokens: null,
      measurementScope: "Lifecycle only",
      tokenMeasurementPartial: true,
    });
    expect(measured.elapsedProvenance).toContain("metrics.json");
    expect(
      readRunMetrics(
        { modelInputTokens: -1, modelOutputTokens: "0", modelCacheReadTokens: 1.5 },
        undefined,
      ),
    ).toMatchObject({
      inputTokens: null,
      outputTokens: null,
      cacheReadTokens: null,
    });
    expect(
      readRunMetrics(
        {
          measurementScope: "AccountKey=private-value;",
          tokenMeasurementScope: "AccountKey=private-value;",
          tokenMeasurementReason: "https://example.test/?sig=private-value",
        },
        undefined,
      ),
    ).toMatchObject({
      measurementScope: "AccountKey=<redacted>;",
      tokenMeasurementScope: "AccountKey=<redacted>;",
      tokenMeasurementReason: "https://example.test/?sig=<redacted>",
    });
  });

  it("prefers the selected compatible baseline and compares only shared routes, not versions", () => {
    const root = tempDir();
    const current = path.join(root, "current");
    const writeRun = (name: string, createdAt: string, apiVersion = "2026-01-01") => {
      const dir = path.join(root, name);
      writeJson(path.join(dir, "manifest.json"), {
        outcome: "finalized",
        runId: name,
        createdAt,
        providerNamespace: "Microsoft.Test",
        apiVersion,
      });
      writeJson(path.join(dir, "blackbox-report.json"), {
        operations: [
          operation("A", "passed", 1),
          operation("B", "failed_service_error", 1),
          operation("removed", "passed", 1),
        ],
        discrepancies: [{ operationId: "A" }, { operationId: "A" }],
      });
    };
    writeRun("previous", "2026-01-01T00:00:00Z");
    writeRun("newer", "2026-01-02T00:00:00Z");
    writeRun("wrong-version", "2026-02-01T00:00:00Z", "2026-02-01");
    writeJson(path.join(current, "manifest.json"), {
      outcome: "finalized",
      runId: "current",
      createdAt: "2026-02-02T00:00:00Z",
    });
    writeJson(path.join(current, "baseline.json"), { runId: "previous" });
    const options = {
      reviewDir: current,
      providerNamespace: "Microsoft.Test",
      apiVersion: "2026-01-01",
      operations: [
        operation("A", "failed_service_error", 1),
        { ...operation("B"), pathTemplate: "/new-route" },
        operation("new"),
      ],
      findings: [{ operationId: "A" }],
    };
    expect(loadDashboardMetadata(options).comparison).toMatchObject({
      available: true,
      baselineRunId: "previous",
      sharedOperations: 1,
      addedOperations: 2,
      removedOperations: 2,
      deltas: { tested: 0, passed: -1, failed: 1, skipped: 0, totalFindings: -1 },
    });
    fs.unlinkSync(path.join(current, "baseline.json"));
    expect(loadDashboardMetadata(options).comparison.baselineRunId).toBe("newer");
    writeJson(path.join(current, "baseline.json"), { runId: "wrong-version" });
    expect(loadDashboardMetadata(options).comparison).toMatchObject({
      available: false,
      baselineRunId: "wrong-version",
    });
  });

  it("refreshes late metrics from sanitized data into a new file-safe multi-service preview", () => {
    const root = tempDir();
    const review = path.join(root, "review");
    const manifestFile = path.join(review, "manifest.json");
    const manifest = {
      outcome: "finalized",
      runId: "current",
      providerNamespace: "Microsoft.Test",
      apiVersion: "2026-01-01",
      createdAt: "2026-02-02T00:00:00Z",
      finalizedAt: "2026-02-02T00:01:00Z",
      cleanupStatus: "deleted",
      pendingOperations: 0,
    };
    writeJson(manifestFile, manifest);
    const primary = service();
    const finding = {
      serviceId: primary.serviceId,
      providerNamespace: primary.providerNamespace,
      apiVersion: primary.apiVersion,
      operationId: "A",
      ruleId: "TEST-RULE",
      category: "Gaps in API Design" as const,
      severity: "warning" as const,
      summary: "A response omitted a property.",
      specExpectation: "Return the property.",
      actualWireBehavior: "The property was omitted.",
      evidence: {},
    };
    primary.discrepancies.push(finding);
    primary.discrepancySummary.total = primary.discrepancySummary.warning = 1;
    const bundle: PortalDataBundle = {
      schemaVersion: "1.0",
      generatedAt: primary.testedAt,
      portfolioSummary: {
        totalServices: 2,
        totalOperations: 2,
        testedOperations: 0,
        apiCoveragePercent: 0,
        totalDiscrepancies: 1,
        blockingDiscrepancies: 0,
        warningDiscrepancies: 1,
        totalGeneratedExamples: 2,
        oavCompleteExamples: 0,
      },
      services: [
        primary,
        {
          ...service(),
          serviceId: "microsoft.other::2026-01-01::other",
          providerNamespace: "Microsoft.Other",
        },
      ],
    };
    // Legacy estimates are deliberately discarded while example parameters remain intact.
    Reflect.set(primary, "parameterCoverage", { percent: 99 });
    Reflect.set(primary.operations[0], "parameterStats", { percent: 99 });
    Reflect.set(primary.operations[0], "parameters", [{ name: "obsolete" }]);
    const dataFile = path.join(review, "report-html", "assets", "portal-data.json");
    writeJson(dataFile, bundle);
    const original = fs.readFileSync(dataFile, "utf8");
    const first = refreshReviewHtml(review, path.join(root, "first"));
    expect(first.bundle.services[0].dashboard?.metrics.inputTokens).toBeNull();
    expect(first.bundle.services[0].discrepancies[0].aiReview).toBeUndefined();
    expect(first.bundle.services[0].runStatus).toEqual({
      phase: "reviewing",
      remainingReview: 1,
    });
    expect(first.bundle.services[1].runStatus).toBeUndefined();
    const stablePage = publishLatestReviewHtml(review).htmlIndexPath;
    const withoutReview = fs.readFileSync(stablePage, "utf8");
    expect(withoutReview).toContain('"phase": "reviewing"');
    const annotation = {
      disposition: "expected behavior",
      rationale: "The contract documents a write-only field.",
      sourceUrl: "https://example.test/spec#L20",
      nextStep: "Check write-only metadata.",
    };
    const entry = {
      operationId: finding.operationId,
      ruleId: finding.ruleId,
      summary: finding.summary,
      ...annotation,
    };
    const aiReview = path.join(review, "discrepancy-review.json");
    writeJson(aiReview, { schemaVersion: 1, runId: "other", findings: [entry] });
    expect(() => refreshReviewHtml(review, path.join(root, "wrong-run"))).toThrow("run ID");
    expect(() => publishLatestReviewHtml(review)).toThrow("run ID");
    expect(fs.readFileSync(stablePage, "utf8")).toBe(withoutReview);
    writeJson(aiReview, {
      schemaVersion: 1,
      runId: "current",
      findings: [{ ...entry, summary: "Stale summary." }],
    });
    expect(() => refreshReviewHtml(review, path.join(root, "wrong-finding"))).toThrow(
      "does not uniquely match",
    );
    writeJson(aiReview, {
      schemaVersion: 1,
      runId: "current",
      findings: [{ ...entry, sourceUrl: "javascript:alert(1)" }],
    });
    expect(() => refreshReviewHtml(review, path.join(root, "unsafe-source"))).toThrow(
      "Invalid AI review finding",
    );
    writeJson(aiReview, { schemaVersion: 1, runId: "current", findings: [entry] });
    // These are written after finalization, not fetched by the browser at file:// runtime.
    writeJson(path.join(review, "metrics.json"), {
      wallClockElapsedSeconds: 55,
      modelInputTokens: 321,
      modelOutputTokens: 12,
      modelCacheReadTokens: 123,
      tokenMeasurementScope: "Discovery only",
      tokenMeasurementPartial: true,
      accessToken: "DO_NOT_COPY_THIS",
    });
    const second = refreshReviewHtml(review, path.join(root, "second"));
    expect(publishLatestReviewHtml(review).htmlIndexPath).toBe(stablePage);
    const withReview = fs.readFileSync(stablePage, "utf8");
    expect(withReview).toContain('"phase": "completed"');
    expect(withReview).toContain(annotation.rationale);
    expect(withoutReview).not.toContain(annotation.rationale);
    expect(withReview).not.toContain('src="./assets/');
    expect(second.bundle.services[0].discrepancies).toEqual([{ ...finding, aiReview: annotation }]);
    expect(second.bundle.services[0].discrepancySummary).toEqual(primary.discrepancySummary);
    expect(second.bundle.portfolioSummary.totalDiscrepancies).toBe(1);
    expect(second.bundle.services.length).toBe(2);
    expect(second.bundle.services[0].dashboard).toMatchObject({
      outcomes: { tested: 1, failed: 1 },
      metrics: {
        elapsedSeconds: 55,
        inputTokens: 321,
        outputTokens: 12,
        cacheReadTokens: 123,
        tokenMeasurementScope: "Discovery only",
        tokenMeasurementPartial: true,
      },
    });
    expect(second.bundle.services[1].dashboard?.metrics.inputTokens).toBeNull();
    expect(second.bundle.services[0].apiCoverage.testedOperations).toBe(0);
    const embedded = fs.readFileSync(second.dataJsPath, "utf8");
    expect(embedded).not.toContain("DO_NOT_COPY_THIS");
    expect(embedded).not.toContain("</script>");
    expect(embedded).not.toContain("parameterStats");
    expect(embedded).not.toContain("parameterCoverage");
    expect(embedded).toContain("sanitized payload");
    expect(second.bundle.services[0].operations[0].examples).toEqual(
      primary.operations[0].examples,
    );
    expect(fs.readFileSync(dataFile, "utf8")).toBe(original);
    expect(() => refreshReviewHtml(review, second.htmlDir)).toThrow("new output directory");
    expect(() => refreshReviewHtml(review, path.join(review, "new-view"))).toThrow("outside");
    const html = fs.readFileSync(second.htmlIndexPath, "utf8");
    expect(html).toContain('id="tab-overview"');
    expect(html).toContain('id="tab-operations" class="tab-panel hidden"');
    expect(html).not.toContain("Parameter Coverage");
    expect(() => new Script(REPORT_PORTAL_APP_JS)).not.toThrow();
    primary.dashboard = second.bundle.services[0].dashboard;
    writeJson(dataFile, bundle);
    fs.unlinkSync(path.join(review, "metrics.json"));
    expect(
      refreshReviewHtml(review, path.join(root, "third")).bundle.services[0].dashboard?.metrics,
    ).toMatchObject({ elapsedSeconds: 55, inputTokens: 321, outputTokens: 12 });

    for (const incomplete of [{ pendingOperations: 1 }, { shardCleanupStatuses: ["active"] }]) {
      writeJson(manifestFile, { ...manifest, ...incomplete });
      publishLatestReviewHtml(review);
      const page = fs.readFileSync(stablePage, "utf8");
      expect(page).toContain('"phase": "incomplete"');
      expect(page).toContain(annotation.rationale);
    }
    writeJson(manifestFile, manifest);
    const extraFinding = { ...finding, summary: "Another discrepancy." };
    primary.discrepancies.push(extraFinding);
    writeJson(dataFile, bundle);
    publishLatestReviewHtml(review);
    const partialReview = fs.readFileSync(stablePage, "utf8");
    expect(partialReview).toContain('"phase": "reviewing"');
    expect(partialReview).toContain('"remainingReview": 1');
    expect(partialReview).toContain(annotation.rationale);

    fs.unlinkSync(aiReview);
    primary.discrepancies.length = 0;
    writeJson(dataFile, bundle);
    publishLatestReviewHtml(review);
    const noFindings = fs.readFileSync(stablePage, "utf8");
    expect(noFindings).toContain('"phase": "completed"');
  });
});
