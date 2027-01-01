import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { classifyApiQualityCategory } from "./analyze-behavior.ts";
import { applyDiscrepancyReview, type DiscrepancyReview } from "./discrepancy-review.ts";
import {
  buildSanitizedRequestParameters,
  evaluateExampleOavCompleteness,
  sanitizeResponseBodyForStatus,
  type XMsExampleDocument,
} from "./generate-examples.ts";
import {
  GENERATED_EXAMPLES_DIRNAME,
  loadAllProbeTraces,
  loadLedger,
  writeFileAtomicallySync,
} from "./ledger-store.ts";
import type { BlackboxSummaryReport } from "./render-report.ts";
import { loadDashboardMetadata } from "./report-dashboard.ts";
import { DASHBOARD_AUTO_REFRESH, PROGRESS_DASHBOARD_FILE } from "./render-progress.ts";
import { REPORT_PORTAL_APP_JS } from "./report-portal-app-template.ts";
import type { resolveScenarioWorkflows } from "./scenario-workflows.ts";
import { buildOperationSanitizeContext, sanitizePayload } from "./sanitize-example.ts";
import type {
  ApiQualityCategory,
  TypeSpecSourceReference,
  TypeSpecSourceSnippet,
} from "./types.ts";

export const LOCAL_HTML_REPORT_DIRNAME = "report-html";

export interface PortalWireStepSummary {
  step: string;
  method: string;
  status: number;
  durationMs: number;
  sanitizedUrl: string;
}

export interface PortalOperationEntry {
  operationId: string;
  method: string;
  pathTemplate: string;
  phase: string;
  resourceType: string;
  scope: string;
  isLroDeclared: boolean;
  isPageable: boolean;
  status: string;
  attempts: number;
  lastHttpStatus?: number;
  observedLro?: {
    detected: boolean;
    pollCount: number;
    pollingHeaderUsed?: string;
    terminalProvisioningState?: string;
  };
  sourceLabel?: string;
  githubSourceUrl?: string;
  discrepancyCount: number;
  blockerReason?: string;
  wireSteps: PortalWireStepSummary[];
  requestBodyParameter?: string;
  referenceExamples?: Array<{ name: string; file?: string }>;
  sentRequests?: Array<{
    name: string;
    sequence?: number;
    status: number;
    succeeded?: boolean;
    parameters: Record<string, unknown>;
    responses?: Array<{ step: string; status: number; body?: unknown }>;
  }>;
  examples: Array<{
    name: string;
    content: unknown;
    observedStatusCodes: string[];
    missingDeclaredStatusCodes: string[];
    oavComplete: boolean;
    oavIssues: string[];
  }>;
}

export interface PortalDiscrepancySourceRef {
  role: TypeSpecSourceReference["role"];
  symbol: string;
  sourceLabel?: string;
  githubSourceUrl?: string;
  snippet?: TypeSpecSourceSnippet;
}

export interface PortalDiscrepancyEntry {
  aiReview?: DiscrepancyReview;
  serviceId: string;
  providerNamespace: string;
  apiVersion: string;
  ruleId: string;
  category: ApiQualityCategory;
  severity: "blocking" | "warning" | "info";
  operationId: string;
  sourceLabel?: string;
  githubSourceUrl?: string;
  sourceRefs?: PortalDiscrepancySourceRef[];
  summary: string;
  specExpectation: string;
  actualWireBehavior: string;
  evidence: Record<string, unknown>;
}

export interface PortalServiceEntry {
  serviceId: string;
  serviceName: string;
  providerNamespace: string;
  apiVersion: string;
  availableApiVersions: string[];
  armBaseUrl: string;
  specRelativeDir: string;
  githubSpecUrl?: string;
  testedAt: string;
  region?: string;
  rgCleanupStatus?: string;
  apiCoverage: BlackboxSummaryReport["coverageSummary"];
  discrepancySummary: BlackboxSummaryReport["discrepancySummary"];
  generatedExamplesCount: number;
  oavCompleteExamplesCount: number;
  discrepancies: PortalDiscrepancyEntry[];
  operations: PortalOperationEntry[];
  scenarios?: ReturnType<typeof resolveScenarioWorkflows>;
  dashboard?: ReturnType<typeof loadDashboardMetadata>;
  runStatus?: {
    phase: "planning" | "running" | "reviewing" | "completed" | "incomplete";
    remainingReview?: number;
  };
}

export interface PortalDataBundle {
  schemaVersion: "1.0";
  generatedAt: string;
  portfolioSummary: {
    totalServices: number;
    totalOperations: number;
    testedOperations: number;
    apiCoveragePercent: number;
    totalDiscrepancies: number;
    blockingDiscrepancies: number;
    warningDiscrepancies: number;
    totalGeneratedExamples: number;
    oavCompleteExamples: number;
  };
  services: PortalServiceEntry[];
}

function pct(num: number, den: number): number {
  return den === 0 ? 100 : Number(((num / den) * 100).toFixed(1));
}

function relativizeLocalFilePath(rawFile: string, typespecProjectDir: string): string {
  const norm = rawFile.replace(/\\/g, "/");
  const specIdx = norm.indexOf("/specification/");
  if (specIdx >= 0) {
    return norm.slice(specIdx + 1);
  }
  const normProject = typespecProjectDir.replace(/\\/g, "/").replace(/\/+$/, "");
  if (normProject && norm.toLowerCase().startsWith(`${normProject.toLowerCase()}/`)) {
    return norm.slice(normProject.length + 1);
  }
  if (/^[a-zA-Z]:\//.test(norm) || norm.startsWith("/")) {
    return path.posix.basename(norm);
  }
  return norm;
}

function sanitizeEvidenceLocalPaths(value: unknown, typespecProjectDir: string): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sanitizeEvidenceLocalPaths(item, typespecProjectDir));
  }
  if (!value || typeof value !== "object") {
    return value;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (k === "file" && typeof v === "string") {
      out[k] = relativizeLocalFilePath(v, typespecProjectDir);
    } else {
      out[k] = sanitizeEvidenceLocalPaths(v, typespecProjectDir);
    }
  }
  return out;
}

function normalizeSourceInfo(
  rawFile: string | undefined,
  line: number | undefined,
): { sourceLabel?: string; githubSourceUrl?: string } {
  if (!rawFile || !line) {
    return {};
  }
  const norm = rawFile.replace(/\\/g, "/");
  const specIdx = norm.indexOf("/specification/");
  if (specIdx >= 0) {
    const relFromRepo = norm.slice(specIdx + 1);
    const shortName = path.posix.basename(relFromRepo);
    return {
      sourceLabel: `${shortName}:${line}`,
      githubSourceUrl: `https://github.com/Azure/azure-rest-api-specs/blob/main/${relFromRepo}#L${line}`,
    };
  }
  const nmIdx = norm.lastIndexOf("/node_modules/@");
  if (nmIdx >= 0) {
    const pkgRel = norm.slice(nmIdx + "/node_modules/".length);
    return {
      sourceLabel: `${pkgRel}:${line}`,
    };
  }
  return {
    sourceLabel: `${path.posix.basename(norm)}:${line}`,
  };
}

function serializeSafeJsonForInlineScript(data: unknown): string {
  return JSON.stringify(data, null, 2)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function aggregateServiceRunForHtml(
  runDir: string,
  precomputedReport?: BlackboxSummaryReport,
  scenarios?: ReturnType<typeof resolveScenarioWorkflows>,
): PortalServiceEntry {
  const ledger = loadLedger(runDir);
  const report: BlackboxSummaryReport =
    precomputedReport ??
    (JSON.parse(
      fs.readFileSync(path.join(runDir, "blackbox-report.json"), "utf8"),
    ) as BlackboxSummaryReport);

  const traces = loadAllProbeTraces(runDir);
  const examplesDir = path.join(runDir, GENERATED_EXAMPLES_DIRNAME, ledger.apiVersion);
  const exampleFiles = fs.existsSync(examplesDir)
    ? fs
        .readdirSync(examplesDir)
        .filter((f) => f.endsWith(".json"))
        .sort()
    : [];

  let oavCompleteExamplesCount = 0;
  const examplesByOp = new Map<string, PortalOperationEntry["examples"]>();
  for (const file of exampleFiles) {
    const parsed = JSON.parse(
      fs.readFileSync(path.join(examplesDir, file), "utf8"),
    ) as Partial<XMsExampleDocument>;
    const opId = parsed.operationId ?? file.replace(/\.json$/, "");
    const contract = ledger.operations[opId];
    const opCtx = buildOperationSanitizeContext(ledger, contract);
    const oavCheck = evaluateExampleOavCompleteness(contract, {
      responses: parsed.responses ?? {},
    });
    if (oavCheck.oavComplete) {
      oavCompleteExamplesCount++;
    }
    const list = examplesByOp.get(opId) ?? [];
    list.push({
      name: file.replace(/\.json$/, ""),
      content: sanitizePayload(parsed, opCtx),
      observedStatusCodes: oavCheck.observedStatusCodes,
      missingDeclaredStatusCodes: oavCheck.missingDeclaredStatusCodes,
      oavComplete: oavCheck.oavComplete,
      oavIssues: oavCheck.oavIssues,
    });
    examplesByOp.set(opId, list);
  }

  const normProjectDir = ledger.typespecProjectDir.replace(/\\/g, "/");
  const specIdx = normProjectDir.indexOf("/specification/");
  const specRelativeDir =
    specIdx >= 0 ? normProjectDir.slice(specIdx + 1) : path.basename(normProjectDir);
  const githubSpecUrl =
    specIdx >= 0
      ? `https://github.com/Azure/azure-rest-api-specs/tree/main/${specRelativeDir}`
      : undefined;
  const runDiscriminator =
    ledger.runId ??
    crypto
      .createHash("sha256")
      .update(path.resolve(runDir).toLowerCase())
      .digest("hex")
      .slice(0, 8);
  const serviceId = `${ledger.providerNamespace.toLowerCase()}::${ledger.apiVersion}::${runDiscriminator}`;

  const operations: PortalOperationEntry[] = [];
  for (const opId of ledger.executionOrder) {
    const contract = ledger.operations[opId];
    const cov = ledger.coverage[opId];
    const opCtx = buildOperationSanitizeContext(ledger, contract);
    const opTraces = traces.filter((t) => t.operationId === opId);
    const positiveOrAttemptedTraces = opTraces.filter((t) => !t.expectError);
    const latestPositiveTrace =
      positiveOrAttemptedTraces[positiveOrAttemptedTraces.length - 1] ??
      opTraces[opTraces.length - 1];
    const sourceInfo = normalizeSourceInfo(
      contract.sourceLocation?.file,
      contract.sourceLocation?.line,
    );

    const wireSteps: PortalWireStepSummary[] = (latestPositiveTrace?.exchanges ?? []).map((ex) => {
      const sanitizedFullUrl = String(sanitizePayload(ex.request.url, opCtx));
      let displayUrl = sanitizedFullUrl;
      try {
        const u = new URL(sanitizedFullUrl);
        displayUrl = `${u.pathname}${u.search}`.replace(/%3Credacted%3E/gi, "<redacted>");
      } catch {
        // Keep sanitized URL string if non-standard.
      }
      return {
        step: ex.step,
        method: ex.request.method,
        status: ex.response.status,
        durationMs: ex.durationMs,
        sanitizedUrl: displayUrl,
      };
    });

    operations.push({
      operationId: opId,
      method: contract.method,
      pathTemplate: contract.pathTemplate,
      phase: contract.phase,
      resourceType: contract.resourceType,
      scope: contract.scope,
      isLroDeclared: contract.isLroDeclared,
      isPageable: Boolean(contract.pageable),
      status: cov.status,
      attempts: cov.attempts,
      lastHttpStatus: cov.lastHttpStatus,
      observedLro: latestPositiveTrace
        ? {
            detected: latestPositiveTrace.observedLro.detected,
            pollCount: latestPositiveTrace.observedLro.pollCount,
            pollingHeaderUsed: latestPositiveTrace.observedLro.pollingHeaderUsed,
            terminalProvisioningState: latestPositiveTrace.observedLro.terminalProvisioningState,
          }
        : undefined,
      sourceLabel: sourceInfo.sourceLabel,
      githubSourceUrl: sourceInfo.githubSourceUrl,
      discrepancyCount: cov.discrepancyCount,
      blockerReason: cov.blockerReason
        ? String(sanitizePayload(cov.blockerReason, opCtx))
        : undefined,
      wireSteps,
      requestBodyParameter: contract.parameters.find((parameter) => parameter.in === "body")?.name,
      referenceExamples: (contract.existingExampleNames ?? []).map((name, index) => {
        const file = contract.existingExamplePaths?.[index];
        return {
          name,
          file: file ? relativizeLocalFilePath(file, ledger.typespecProjectDir) : undefined,
        };
      }),
      sentRequests: opTraces.flatMap((trace) => {
        const initial = trace.exchanges[0];
        return initial
          ? [
              {
                name: `Probe ${trace.sequence}: ${String(sanitizePayload(trace.scenario, opCtx))}`,
                sequence: trace.sequence,
                status: initial.response.status,
                succeeded: trace.probeSucceeded,
                parameters: buildSanitizedRequestParameters(contract, initial, opCtx),
                responses: [
                  initial,
                  ...(trace.exchanges.length > 1 ? trace.exchanges.slice(-1) : []),
                ].map(({ step, response }) => ({
                  step,
                  status: response.status,
                  body: sanitizeResponseBodyForStatus(
                    contract,
                    String(response.status),
                    response.body,
                    opCtx,
                  ),
                })),
              },
            ]
          : [];
      }),
      examples: examplesByOp.get(opId) ?? [],
    });
  }

  const discrepancies: PortalDiscrepancyEntry[] = report.discrepancies.map((d) => {
    const contract = ledger.operations[d.operationId];
    const opCtx = buildOperationSanitizeContext(ledger, contract);
    const loc = d.sourceLocation ?? contract?.sourceLocation;
    const sourceInfo = normalizeSourceInfo(loc?.file, loc?.line);
    const sourceRefs: PortalDiscrepancySourceRef[] = (d.relatedLocations ?? []).map((ref) => {
      const refInfo = normalizeSourceInfo(ref.location.file, ref.location.line);
      return {
        role: ref.role,
        symbol: ref.symbol,
        sourceLabel: refInfo.sourceLabel,
        githubSourceUrl: refInfo.githubSourceUrl,
        ...(ref.snippet ? { snippet: ref.snippet } : {}),
      };
    });
    if (sourceRefs.length === 0 && sourceInfo.sourceLabel) {
      sourceRefs.push({
        role: "operation",
        symbol: d.operationId,
        sourceLabel: sourceInfo.sourceLabel,
        githubSourceUrl: sourceInfo.githubSourceUrl,
      });
    }
    return {
      serviceId,
      providerNamespace: ledger.providerNamespace,
      apiVersion: ledger.apiVersion,
      ruleId: d.ruleId,
      category: d.category ?? classifyApiQualityCategory(d),
      severity: d.severity,
      operationId: d.operationId,
      sourceLabel: sourceInfo.sourceLabel,
      githubSourceUrl: sourceInfo.githubSourceUrl,
      ...(sourceRefs.length > 0 ? { sourceRefs } : {}),
      summary: String(sanitizePayload(d.summary, opCtx)),
      specExpectation: String(sanitizePayload(d.specExpectation, opCtx)),
      actualWireBehavior: String(sanitizePayload(d.actualWireBehavior, opCtx)),
      evidence: sanitizeEvidenceLocalPaths(
        sanitizePayload(d.evidence, opCtx),
        ledger.typespecProjectDir,
      ) as Record<string, unknown>,
    };
  });

  return {
    serviceId,
    serviceName: ledger.serviceName,
    scenarios,
    providerNamespace: ledger.providerNamespace,
    apiVersion: ledger.apiVersion,
    availableApiVersions: ledger.availableApiVersions,
    armBaseUrl: ledger.armBaseUrl,
    specRelativeDir,
    ...(githubSpecUrl ? { githubSpecUrl } : {}),
    testedAt: report.generatedAt,
    region: ledger.disposableResourceGroup?.location ?? ledger.location,
    rgCleanupStatus: ledger.disposableResourceGroup?.cleanupStatus ?? "not_created",
    apiCoverage: report.coverageSummary,
    discrepancySummary: report.discrepancySummary,
    generatedExamplesCount: exampleFiles.length,
    oavCompleteExamplesCount,
    discrepancies,
    operations,
    dashboard: loadDashboardMetadata({
      workDir: runDir,
      providerNamespace: ledger.providerNamespace,
      apiVersion: ledger.apiVersion,
      runId: ledger.runId,
      fallbackInterval: { createdAt: ledger.createdAt, updatedAt: ledger.updatedAt },
      operations,
      findings: discrepancies,
    }),
  };
}

export function renderLocalHtmlReportBundle(options: {
  workDir: string;
  precomputedPrimaryReport?: BlackboxSummaryReport;
  extraWorkDirs?: string[];
  outputDir?: string;
  scenarios?: ReturnType<typeof resolveScenarioWorkflows>;
}): {
  htmlDir: string;
  htmlIndexPath: string;
  dataJsonPath: string;
  dataJsPath: string;
  bundle: PortalDataBundle;
} {
  const htmlDir = options.outputDir ?? path.join(options.workDir, LOCAL_HTML_REPORT_DIRNAME);
  const services: PortalServiceEntry[] = [
    aggregateServiceRunForHtml(
      options.workDir,
      options.precomputedPrimaryReport,
      options.scenarios,
    ),
  ];
  const seenDirs = new Set<string>([path.resolve(options.workDir).toLowerCase()]);
  for (const extra of options.extraWorkDirs ?? []) {
    const resolved = path.resolve(extra).toLowerCase();
    if (seenDirs.has(resolved)) {
      continue;
    }
    seenDirs.add(resolved);
    services.push(aggregateServiceRunForHtml(extra));
  }
  services.sort((a, b) => a.providerNamespace.localeCompare(b.providerNamespace));

  const totalOperations = services.reduce((acc, s) => acc + s.apiCoverage.totalOperations, 0);
  const testedOperations = services.reduce((acc, s) => acc + s.apiCoverage.testedOperations, 0);
  const totalDiscrepancies = services.reduce((acc, s) => acc + s.discrepancySummary.total, 0);
  const blockingDiscrepancies = services.reduce((acc, s) => acc + s.discrepancySummary.blocking, 0);
  const warningDiscrepancies = services.reduce((acc, s) => acc + s.discrepancySummary.warning, 0);
  const totalGeneratedExamples = services.reduce((acc, s) => acc + s.generatedExamplesCount, 0);
  const oavCompleteExamples = services.reduce(
    (acc, s) => acc + (s.oavCompleteExamplesCount ?? 0),
    0,
  );

  const bundle: PortalDataBundle = {
    schemaVersion: "1.0",
    generatedAt: new Date().toISOString(),
    portfolioSummary: {
      totalServices: services.length,
      totalOperations,
      testedOperations,
      apiCoveragePercent: pct(testedOperations, totalOperations),
      totalDiscrepancies,
      blockingDiscrepancies,
      warningDiscrepancies,
      totalGeneratedExamples,
      oavCompleteExamples,
    },
    services,
  };

  return writePortalBundle(htmlDir, bundle);
}

const portalAssets = path.resolve(import.meta.dirname, "../assets/report-portal");

function portalDataScript(bundle: PortalDataBundle): string {
  return `window.__ARM_BLACKBOX_PORTAL_DATA__ = ${serializeSafeJsonForInlineScript(bundle)};\n`;
}

function writeFinalDashboard(reviewDir: string, bundle: PortalDataBundle) {
  const template = fs.readFileSync(path.join(portalAssets, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(portalAssets, "styles.css"), "utf8");
  const inline = (script: string) =>
    `<script>${script.replace(/<\/script/gi, "<\\/script")}</script>`;
  // Publish one complete page atomically so reloads cannot load mismatched data or assets.
  const html = template
    .replace('<link rel="stylesheet" href="./assets/styles.css" />', () => `<style>${css}</style>`)
    .replace(
      '<p class="muted" id="generatedAtLabel"></p>',
      '$&\n              <p class="muted">This page reloads every minute while visible, except when a detail drawer is open.</p>',
    )
    .replace('<script src="./assets/portal-data.js"></script>', () =>
      inline(portalDataScript(bundle)),
    )
    .replace(
      '<script src="./assets/app.js"></script>',
      () => `${inline(REPORT_PORTAL_APP_JS)}\n    ${DASHBOARD_AUTO_REFRESH}`,
    );
  const htmlIndexPath = path.join(reviewDir, PROGRESS_DASHBOARD_FILE);
  writeFileAtomicallySync(htmlIndexPath, html);
  return { htmlDir: reviewDir, htmlIndexPath };
}

function writePortalBundle(htmlDir: string, bundle: PortalDataBundle) {
  const assetsOutDir = path.join(htmlDir, "assets");
  fs.mkdirSync(assetsOutDir, { recursive: true });
  fs.copyFileSync(path.join(portalAssets, "index.html"), path.join(htmlDir, "index.html"));
  fs.copyFileSync(path.join(portalAssets, "styles.css"), path.join(assetsOutDir, "styles.css"));
  fs.writeFileSync(path.join(assetsOutDir, "app.js"), REPORT_PORTAL_APP_JS, "utf8");
  const dataJsonPath = path.join(assetsOutDir, "portal-data.json");
  const dataJsPath = path.join(assetsOutDir, "portal-data.js");
  fs.writeFileSync(dataJsonPath, `${JSON.stringify(bundle, null, 2)}\n`, "utf8");
  fs.writeFileSync(dataJsPath, portalDataScript(bundle), "utf8");

  return {
    htmlDir,
    htmlIndexPath: path.join(htmlDir, "index.html"),
    dataJsonPath,
    dataJsPath,
    bundle,
  };
}

// Refresh from the sanitized portal data, never from a private ledger or raw traces.
export function refreshReviewHtml(reviewDir: string, outputDir: string, aiReviewFile?: string) {
  const source = fs.realpathSync(reviewDir);
  const output = path.resolve(outputDir);
  if (fs.existsSync(output)) throw new Error("Report refresh requires a new output directory.");
  let ancestor = path.dirname(output);
  while (!fs.existsSync(ancestor)) ancestor = path.dirname(ancestor);
  const resolvedOutput = path.join(fs.realpathSync(ancestor), path.relative(ancestor, output));
  const relative = path.relative(source, resolvedOutput);
  if (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))
  ) {
    throw new Error("Report refresh output must be outside the original review bundle.");
  }
  const bundle = loadRefreshedPortalData(source, aiReviewFile);
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.mkdirSync(output);
  return writePortalBundle(output, bundle);
}

export function publishLatestReviewHtml(reviewDir: string, aiReviewFile?: string) {
  const source = fs.realpathSync(reviewDir);
  return writeFinalDashboard(source, loadRefreshedPortalData(source, aiReviewFile));
}

function readPortalData(source: string): PortalDataBundle {
  const parsed: unknown = JSON.parse(
    fs.readFileSync(
      path.join(source, LOCAL_HTML_REPORT_DIRNAME, "assets", "portal-data.json"),
      "utf8",
    ),
  );
  if (
    !parsed ||
    typeof parsed !== "object" ||
    !("services" in parsed) ||
    !Array.isArray(parsed.services) ||
    parsed.services.length === 0 ||
    !parsed.services.every(
      (service: unknown) =>
        service !== null &&
        typeof service === "object" &&
        "operations" in service &&
        Array.isArray(service.operations) &&
        "discrepancies" in service &&
        Array.isArray(service.discrepancies),
    )
  ) {
    throw new Error("Invalid sanitized report portal data.");
  }
  return parsed as PortalDataBundle;
}

function loadRefreshedPortalData(source: string, aiReviewFile?: string) {
  const manifest: unknown = JSON.parse(fs.readFileSync(path.join(source, "manifest.json"), "utf8"));
  if (
    !manifest ||
    typeof manifest !== "object" ||
    !("outcome" in manifest) ||
    manifest.outcome !== "finalized"
  ) {
    throw new Error("Report refresh requires a finalized review bundle.");
  }
  const bundle = readPortalData(source);
  const defaultReview = path.join(source, "discrepancy-review.json");
  const reviewFile = aiReviewFile ?? (fs.existsSync(defaultReview) ? defaultReview : undefined);
  let primaryService: PortalServiceEntry | undefined;
  let remainingReview = 0;
  for (const service of bundle.services) {
    // Drop legacy coverage estimates without touching sanitized payload examples.
    Reflect.deleteProperty(service, "parameterCoverage");
    for (const operation of service.operations) {
      Reflect.deleteProperty(operation, "parameterStats");
      Reflect.deleteProperty(operation, "parameters");
    }
    const matchesPrimary =
      "providerNamespace" in manifest &&
      "apiVersion" in manifest &&
      service.providerNamespace === manifest.providerNamespace &&
      service.apiVersion === manifest.apiVersion &&
      "runId" in manifest &&
      (service.dashboard?.runId === manifest.runId ||
        service.serviceId.endsWith(`::${String(manifest.runId)}`));
    if (matchesPrimary) {
      if (primaryService)
        throw new Error("Run manifest matches more than one service entry.");
      primaryService = service;
      remainingReview = service.discrepancies.length;
      if (reviewFile && typeof manifest.runId === "string") {
        const annotations = applyDiscrepancyReview(
          reviewFile,
          manifest.runId,
          service.discrepancies,
        );
        for (const [index, finding] of service.discrepancies.entries()) {
          const annotation = annotations[index];
          if (annotation) {
            finding.aiReview = annotation;
            remainingReview--;
          } else delete finding.aiReview;
        }
      }
      service.dashboard = loadDashboardMetadata({
        reviewDir: source,
        providerNamespace: service.providerNamespace,
        apiVersion: service.apiVersion,
        operations: service.operations,
        findings: service.discrepancies,
        recordedMetrics: service.dashboard?.metrics,
      });
    } else {
      // Other runs in a multi-service saved view retain their recorded metadata.
      service.dashboard ??= loadDashboardMetadata({
        providerNamespace: service.providerNamespace,
        apiVersion: service.apiVersion,
        operations: service.operations,
        findings: service.discrepancies,
      });
    }
  }
  if (reviewFile && !primaryService)
    throw new Error("AI review could not be matched to the run manifest.");
  const cleanupComplete = (status: unknown) => status === "deleted" || status === "not_created";
  const resultsComplete =
    "pendingOperations" in manifest &&
    manifest.pendingOperations === 0 &&
    "cleanupStatus" in manifest &&
    cleanupComplete(manifest.cleanupStatus) &&
    (!("shardCleanupStatuses" in manifest) ||
      (Array.isArray(manifest.shardCleanupStatuses) &&
        manifest.shardCleanupStatuses.every(cleanupComplete)));
  if (primaryService) {
    primaryService.runStatus = {
      phase: !resultsComplete ? "incomplete" : remainingReview > 0 ? "reviewing" : "completed",
      remainingReview,
    };
  }
  Reflect.deleteProperty(bundle.portfolioSummary, "parameterCoverage");
  bundle.generatedAt = new Date().toISOString();
  return bundle;
}
