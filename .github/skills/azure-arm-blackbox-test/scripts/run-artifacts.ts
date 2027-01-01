import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { generateLiveExamples } from "./generate-examples.ts";
import { loadAllProbeTraces, loadLedger } from "./ledger-store.ts";
import { resolveScenarioWorkflows, validateScenarioWorkflows } from "./scenario-workflows.ts";
import { buildSummaryReport } from "./render-report.ts";
import { publishLatestReviewHtml } from "./render-html-report.ts";
import { writeProgressDashboard } from "./render-progress.ts";
import { buildOperationSanitizeContext, sanitizeStringValue } from "./sanitize-example.ts";
import type { CoverageLedger } from "./types.ts";
import { loadProjectedTypeSpecService } from "./typespec-loader.ts";
import { validateExampleAgainstTypeSpec } from "./typespec-validator.ts";

const SCHEMA_VERSION = 1;
const MAPPING_FILE = "review-bundle.json";

export function createRunDirectory(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "arm-blackbox-"));
}

function safeComponent(value: string, label: string): string {
  if (
    typeof value !== "string" ||
    !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/.test(value) ||
    value.endsWith(".") ||
    /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value)
  ) {
    throw new Error(`Invalid ${label} for review bundle path.`);
  }
  return value;
}

function bundleParts(ledger: CoverageLedger): string[] {
  const provider = safeComponent(ledger.providerNamespace, "provider").toLowerCase();
  const version = safeComponent(ledger.apiVersion, "API version");
  const runId = safeComponent(ledger.runId ?? "", "run ID");
  const created = new Date(ledger.createdAt);
  if (!Number.isFinite(created.getTime())) throw new Error("Invalid run creation timestamp.");
  return [provider, version, `${created.toISOString().replace(/[:.]/g, "-")}-${runId}`];
}

function ensureSeparate(root: string, workDir: string): void {
  const work = fs.realpathSync(workDir);
  const inside = (a: string, b: string) => {
    const relative = path.relative(a, b);
    return (
      relative === "" ||
      (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative))
    );
  };
  if (inside(root, work) || inside(work, root)) {
    throw new Error("The private work directory and runs directory must not overlap.");
  }
}

function structuredRoot(runsDir: string, workDir: string): string {
  fs.mkdirSync(runsDir, { recursive: true });
  const root = fs.realpathSync(runsDir);
  ensureSeparate(root, workDir);
  return root;
}

export function validateRunLocations(runsDir: string, workDir: string): void {
  fs.mkdirSync(workDir, { recursive: true, mode: 0o700 });
  structuredRoot(runsDir, workDir);
}

function bundlePath(root: string, ledger: CoverageLedger, createParents: boolean): string {
  const parts = bundleParts(ledger);
  let current = root;
  for (const part of parts.slice(0, 2)) {
    current = path.join(current, part);
    if (createParents && !fs.existsSync(current)) fs.mkdirSync(current);
    if (
      fs.existsSync(current) &&
      (!fs.lstatSync(current).isDirectory() || fs.lstatSync(current).isSymbolicLink())
    ) {
      throw new Error(`Invalid review bundle directory: ${current}`);
    }
  }
  return path.join(current, parts[2]);
}

function sameRun(manifest: Record<string, unknown>, ledger: CoverageLedger): boolean {
  return (
    manifest.schemaVersion === SCHEMA_VERSION &&
    typeof manifest.providerNamespace === "string" &&
    manifest.providerNamespace.toLowerCase() === ledger.providerNamespace.toLowerCase() &&
    manifest.apiVersion === ledger.apiVersion
  );
}

function resolveLatest(root: string, ledger: CoverageLedger, currentDir: string): string {
  const parent = path.dirname(bundlePath(root, ledger, false));
  if (!fs.existsSync(parent)) throw new Error("No compatible finalized baseline found.");
  const candidates = fs
    .readdirSync(parent, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
    .map((entry) => path.join(parent, entry.name))
    .filter((dir) => dir !== currentDir)
    .flatMap((dir) => {
      try {
        const manifest = readJson(path.join(dir, "manifest.json"));
        if (
          !isRecord(manifest) ||
          !sameRun(manifest, ledger) ||
          manifest.outcome !== "finalized" ||
          manifest.pendingOperations !== 0 ||
          !["deleted", "not_created"].includes(String(manifest.cleanupStatus)) ||
          (manifest.shardCleanupStatuses !== undefined &&
            (!Array.isArray(manifest.shardCleanupStatuses) ||
              manifest.shardCleanupStatuses.some(
                (status) => status !== "deleted" && status !== "not_created",
              ))) ||
          typeof manifest.runId !== "string" ||
          typeof manifest.createdAt !== "string"
        )
          return [];
        const candidate = { ...ledger, runId: manifest.runId, createdAt: manifest.createdAt };
        if (
          path.basename(dir) !== bundleParts(candidate)[2] ||
          !fs.lstatSync(path.join(dir, "dag.json")).isFile() ||
          !fs.lstatSync(path.join(dir, "examples")).isDirectory()
        )
          return [];
        return [{ dir, created: new Date(manifest.createdAt).getTime() }];
      } catch (error) {
        if (isRecord(error) && typeof error.code === "string" && error.code !== "ENOENT") {
          throw error;
        }
        console.warn(`Skipping malformed or incomplete baseline bundle: ${dir}`);
        return [];
      }
    })
    .sort((a, b) => b.created - a.created || b.dir.localeCompare(a.dir));
  if (!candidates.length) throw new Error("No compatible finalized baseline found.");
  return candidates[0].dir;
}

function writeJson(file: string, value: unknown): void {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function writeNewJson(file: string, value: unknown): void {
  fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
}

function readJson(file: string): unknown {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function readScenarioPlan(file: string, ledger: CoverageLedger) {
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > 256 * 1024) {
    throw new Error("Scenario plan must be a JSON file no larger than 256 KiB.");
  }
  const plan = readJson(file);
  const invalid = () => new Error("Invalid scenario plan: see the documented schema.");
  if (
    !isRecord(plan) ||
    Object.keys(plan).some((key) => key !== "sources" && key !== "workflows") ||
    !Array.isArray(plan.sources) ||
    (plan.sources.length === 0 && (!Array.isArray(plan.workflows) || plan.workflows.length === 0))
  ) {
    throw invalid();
  }
  const context = buildOperationSanitizeContext(ledger);
  const safeText = (value: unknown): value is string =>
    typeof value === "string" &&
    value.trim().length > 0 &&
    !/\/(?:subscriptions|resourcegroups)\//i.test(value) &&
    sanitizeStringValue(value, context) === value;
  for (const source of plan.sources) {
    if (
      !isRecord(source) ||
      Object.keys(source).some(
        (key) => !["url", "decisions", "inferredDependencies", "apiApplicability"].includes(key),
      ) ||
      !safeText(source.url) ||
      !safeText(source.apiApplicability) ||
      !Array.isArray(source.decisions) ||
      !source.decisions.every(safeText) ||
      !Array.isArray(source.inferredDependencies) ||
      !source.inferredDependencies.every(safeText)
    ) {
      throw invalid();
    }
    let url: URL;
    try {
      url = new URL(source.url);
    } catch {
      throw invalid();
    }
    if (
      url.protocol !== "https:" ||
      url.hostname !== "learn.microsoft.com" ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash
    ) {
      throw invalid();
    }
  }
  const workflows = plan.workflows;
  if (workflows !== undefined && !validateScenarioWorkflows(workflows, ledger, safeText)) {
    throw invalid();
  }
  return { sources: plan.sources, workflows };
}

export function loadScenarioReport(file: string, workDir: string) {
  const plan = readScenarioPlan(file, loadLedger(workDir));
  const workflows = plan.workflows ?? [];
  return {
    plan,
    scenarios: workflows.length
      ? resolveScenarioWorkflows(workflows, loadAllProbeTraces(workDir))
      : [],
  };
}

function describeInputs(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(describeInputs);
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([name, item]) => [name, describeInputs(item)]),
    );
  }
  // Saved templates cannot supply live identifiers, credentials, or other literal inputs.
  return { $input: value === null ? "null" : typeof value };
}

type BaselineSummary = {
  runId: string;
  compatibleExamples: number;
  skippedExamples: number;
};

async function prepareBaseline(
  baselineDir: string,
  reviewDir: string,
  ledger: CoverageLedger,
): Promise<BaselineSummary> {
  const previous = readJson(path.join(baselineDir, "manifest.json"));
  if (
    !isRecord(previous) ||
    !sameRun(previous, ledger) ||
    previous.outcome !== "finalized" ||
    typeof previous.runId !== "string"
  ) {
    throw new Error("Baseline must be a finalized bundle for the same provider and API version.");
  }

  const templates: unknown[] = [];
  let skippedExamples = 0;
  const dag = readJson(path.join(baselineDir, "dag.json"));
  if (!isRecord(dag) || !Array.isArray(dag.operations)) {
    throw new Error("Baseline is missing its operation inventory.");
  }
  const priorOperations = new Map(
    dag.operations.filter(isRecord).map((operation) => [operation.operationId, operation]),
  );
  const examplesDir = path.join(baselineDir, "examples");
  const files = fs
    .readdirSync(examplesDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .sort((a, b) => a.name.localeCompare(b.name));
  const service = await loadProjectedTypeSpecService(ledger.typespecProjectDir, ledger.apiVersion);
  for (const { name } of files) {
    const example = readJson(path.join(examplesDir, name));
    if (
      !isRecord(example) ||
      typeof example.operationId !== "string" ||
      !isRecord(example.parameters) ||
      !isRecord(example.responses)
    ) {
      throw new Error(`Invalid baseline example: ${name}`);
    }
    const contract = Object.hasOwn(ledger.operations, example.operationId)
      ? ledger.operations[example.operationId]
      : undefined;
    const prior = priorOperations.get(example.operationId);
    if (
      !contract ||
      prior?.method !== contract.method ||
      prior.pathTemplate !== contract.pathTemplate ||
      validateExampleAgainstTypeSpec(service, example.operationId, example).length > 0
    ) {
      skippedExamples++;
      continue;
    }
    templates.push({
      operationId: example.operationId,
      sourceExample: name,
      parameters: describeInputs(example.parameters),
    });
  }
  const summary = { runId: previous.runId, compatibleExamples: templates.length, skippedExamples };
  writeJson(path.join(reviewDir, "baseline.json"), { ...summary, templates });
  return summary;
}

function writeRunSnapshot(
  reviewDir: string,
  ledger: CoverageLedger,
  outcome: "discovered" | "finalized",
  details?: { baseline?: unknown; examples?: unknown; revision?: string; discoveredAt?: string },
): void {
  const operations = ledger.executionOrder.map((id) => {
    const { method, pathTemplate, resourceType, phase } = ledger.operations[id];
    const { status, attempts } = ledger.coverage[id];
    return { operationId: id, method, pathTemplate, resourceType, phase, status, attempts };
  });
  writeJson(path.join(reviewDir, "dag.json"), {
    executionOrder: ledger.executionOrder,
    graph: ledger.executionGraph,
    operations,
  });
  writeJson(path.join(reviewDir, "manifest.json"), {
    schemaVersion: SCHEMA_VERSION,
    runId: ledger.runId ?? path.basename(path.dirname(reviewDir)),
    providerNamespace: ledger.providerNamespace,
    apiVersion: ledger.apiVersion,
    location: ledger.location,
    createdAt: ledger.createdAt,
    updatedAt: ledger.updatedAt,
    discoveredAt: details?.discoveredAt ?? ledger.createdAt,
    finalizedAt: outcome === "finalized" ? new Date().toISOString() : undefined,
    outcome,
    cleanupStatus: ledger.disposableResourceGroup?.cleanupStatus ?? "not_created",
    shardCleanupStatuses: ledger.mergedShardResourceGroups?.map((group) => group.cleanupStatus),
    operationCount: operations.length,
    pendingOperations: operations.filter((operation) => operation.status === "pending").length,
    ...details,
  });
}

export async function initializeRunArtifacts(
  workDir: string,
  ledger: CoverageLedger,
  baselineDir?: string,
  runsDir?: string,
): Promise<string> {
  const root = runsDir ? structuredRoot(runsDir, workDir) : undefined;
  const reviewDir = root ? bundlePath(root, ledger, true) : path.resolve(workDir, "review");
  if (root) {
    const mappingPath = path.join(workDir, MAPPING_FILE);
    if (fs.existsSync(mappingPath))
      throw new Error("Work directory already has a review bundle mapping.");
    fs.mkdirSync(reviewDir);
    writeNewJson(mappingPath, { runsDir: root, reviewDir });
  } else {
    fs.mkdirSync(reviewDir, { recursive: true });
    if (fs.existsSync(path.join(reviewDir, "manifest.json"))) {
      throw new Error("Review bundle already exists.");
    }
  }
  const discoveredAt = new Date().toISOString();
  writeRunSnapshot(reviewDir, ledger, "discovered", { discoveredAt });
  if (baselineDir === "latest" && !root) throw new Error("--baseline latest requires --runs-dir.");
  const baselinePath =
    baselineDir === "latest" && root ? resolveLatest(root, ledger, reviewDir) : baselineDir;
  const baseline = baselinePath
    ? await prepareBaseline(baselinePath, reviewDir, ledger)
    : undefined;
  writeRunSnapshot(reviewDir, ledger, "discovered", { baseline, discoveredAt });
  if (root) writeProgressDashboard(reviewDir, ledger);
  return reviewDir;
}

const FINALIZE_LOCK = ".review-finalize.lock";

export function updateRunProgress(workDir: string, status: string): void {
  const mappingPath = path.join(workDir, MAPPING_FILE);
  if (!fs.existsSync(mappingPath)) return;
  const lockPath = path.join(workDir, FINALIZE_LOCK);
  let lock: number;
  try {
    lock = fs.openSync(lockPath, "wx");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") return;
    throw error;
  }
  try {
    const ledger = loadLedger(workDir);
    const mapping = readJson(mappingPath);
    if (
      !isRecord(mapping) ||
      typeof mapping.runsDir !== "string" ||
      typeof mapping.reviewDir !== "string"
    ) {
      throw new Error("Invalid private review bundle mapping.");
    }
    const root = fs.realpathSync(mapping.runsDir);
    ensureSeparate(root, workDir);
    const reviewDir = bundlePath(root, ledger, false);
    if (mapping.reviewDir !== reviewDir || !fs.lstatSync(reviewDir).isDirectory()) {
      throw new Error("Private review bundle mapping does not match the ledger.");
    }
    const manifest = readJson(path.join(reviewDir, "manifest.json"));
    if (
      !isRecord(manifest) ||
      !sameRun(manifest, ledger) ||
      manifest.runId !== ledger.runId ||
      manifest.createdAt !== ledger.createdAt
    ) {
      throw new Error("Review manifest does not match the current run.");
    }
    if (manifest.outcome === "discovered") writeProgressDashboard(reviewDir, ledger, { status });
  } finally {
    fs.closeSync(lock);
    fs.unlinkSync(lockPath);
  }
}

export async function finalizeRunArtifacts(
  workDir: string,
  runsDir?: string,
  scenarioPlanFile?: string,
) {
  const lockPath = path.join(workDir, FINALIZE_LOCK);
  const lock = fs.openSync(lockPath, "wx");
  try {
    return await finalizeUnlocked(workDir, runsDir, scenarioPlanFile);
  } finally {
    fs.closeSync(lock);
    fs.unlinkSync(lockPath);
  }
}

async function finalizeUnlocked(workDir: string, runsDir?: string, scenarioPlanFile?: string) {
  let ledger = loadLedger(workDir);
  const scenarioReport = scenarioPlanFile
    ? loadScenarioReport(scenarioPlanFile, workDir)
    : undefined;
  const mappingPath = path.join(workDir, MAPPING_FILE);
  const mapping = fs.existsSync(mappingPath) ? readJson(mappingPath) : undefined;
  let reviewDir: string;
  if (mapping !== undefined) {
    if (
      !isRecord(mapping) ||
      typeof mapping.runsDir !== "string" ||
      typeof mapping.reviewDir !== "string"
    ) {
      throw new Error("Invalid private review bundle mapping.");
    }
    const root = structuredRoot(mapping.runsDir, workDir);
    if (runsDir && structuredRoot(runsDir, workDir) !== root) {
      throw new Error("--runs-dir does not match the discovered review bundle.");
    }
    reviewDir = bundlePath(root, ledger, false);
    if (
      mapping.reviewDir !== reviewDir ||
      !fs.lstatSync(reviewDir).isDirectory() ||
      fs.lstatSync(reviewDir).isSymbolicLink()
    ) {
      throw new Error("Private review bundle mapping does not match the ledger.");
    }
  } else if (runsDir) {
    const root = structuredRoot(runsDir, workDir);
    reviewDir = bundlePath(root, ledger, true);
    fs.mkdirSync(reviewDir);
    writeNewJson(mappingPath, { runsDir: root, reviewDir });
    writeRunSnapshot(reviewDir, ledger, "discovered");
  } else {
    reviewDir = path.resolve(workDir, "review");
    fs.mkdirSync(reviewDir, { recursive: true });
  }
  const manifestPath = path.join(reviewDir, "manifest.json");
  const priorManifest = fs.existsSync(manifestPath) ? readJson(manifestPath) : undefined;
  if (priorManifest === undefined && fs.readdirSync(reviewDir).length > 0) {
    throw new Error("Refusing to overwrite an existing review directory without a run manifest.");
  }
  if (isRecord(priorManifest) && priorManifest.outcome === "finalized") {
    throw new Error("This review is already finalized.");
  }
  if (
    priorManifest !== undefined &&
    (!isRecord(priorManifest) ||
      !sameRun(priorManifest, ledger) ||
      priorManifest.runId !== ledger.runId ||
      priorManifest.createdAt !== ledger.createdAt ||
      priorManifest.outcome !== "discovered")
  ) {
    throw new Error("Review manifest does not match the current run.");
  }
  const baseline = isRecord(priorManifest) ? priorManifest.baseline : undefined;
  const stage = fs.mkdtempSync(path.join(workDir, ".review-stage-"));
  if (scenarioReport) {
    writeJson(path.join(stage, "scenario-plan.json"), scenarioReport.plan);
    if (scenarioReport.scenarios.length)
      writeJson(path.join(stage, "scenarios.json"), scenarioReport.scenarios);
  }
  const artifacts = await generateLiveExamples({ workDir });
  ledger = loadLedger(workDir);
  const examplesDir = path.join(stage, "examples");
  fs.mkdirSync(examplesDir, { recursive: true });

  const exampleResults = artifacts.map((artifact) => {
    const filename = path.basename(artifact.scratchPath);
    const example = readJson(artifact.scratchPath);
    if (!isRecord(example) || !isRecord(example.parameters)) {
      throw new Error(`Invalid generated example: ${filename}`);
    }
    if (artifact.schemaValid)
      fs.copyFileSync(artifact.scratchPath, path.join(examplesDir, filename));
    return {
      operationId: artifact.operationId,
      scenario: artifact.scenario,
      schemaValid: artifact.schemaValid,
      oavComplete: artifact.oavComplete,
      example: artifact.schemaValid ? `examples/${filename}` : undefined,
      parameters: describeInputs(example.parameters),
    };
  });
  writeJson(path.join(stage, "payloads.json"), exampleResults);

  const report = await buildSummaryReport(workDir, {
    reportOutputDir: stage,
    examplesDir,
    htmlOutputDir: path.join(stage, "report-html"),
    scenarios: scenarioReport?.scenarios,
  });
  const git = spawnSync("git", ["rev-parse", "HEAD"], {
    cwd: ledger.typespecProjectDir,
    encoding: "utf8",
  });
  const revision = git.status === 0 ? git.stdout.trim() : undefined;
  writeRunSnapshot(stage, ledger, "finalized", {
    baseline,
    discoveredAt:
      isRecord(priorManifest) && typeof priorManifest.discoveredAt === "string"
        ? priorManifest.discoveredAt
        : ledger.createdAt,
    revision,
    examples: {
      total: artifacts.length,
      schemaValid: artifacts.filter((a) => a.schemaValid).length,
    },
  });
  // Publish only new files; a partial earlier publish can be resumed if bytes match.
  const publish = (source: string, destination: string): void => {
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
      if (entry.name === "manifest.json" || entry.name === "dag.json") continue;
      const from = path.join(source, entry.name);
      const to = path.join(destination, entry.name);
      if (entry.isDirectory()) {
        if (!fs.existsSync(to)) fs.mkdirSync(to);
        if (!fs.lstatSync(to).isDirectory() || fs.lstatSync(to).isSymbolicLink())
          throw new Error(`Invalid bundle path: ${to}`);
        publish(from, to);
      } else if (entry.isFile()) {
        if (fs.existsSync(to)) {
          if (!fs.lstatSync(to).isFile() || !fs.readFileSync(from).equals(fs.readFileSync(to))) {
            throw new Error(`Refusing to overwrite review artifact: ${to}`);
          }
        } else {
          fs.copyFileSync(from, to, fs.constants.COPYFILE_EXCL);
        }
      } else throw new Error(`Invalid generated artifact: ${from}`);
    }
  };
  publish(stage, reviewDir);
  // The manifest is the commit marker and is written only after all artifacts exist.
  const replaceSnapshot = (name: string) => {
    const temporary = path.join(reviewDir, `.${name}.${process.pid}.tmp`);
    fs.copyFileSync(path.join(stage, name), temporary, fs.constants.COPYFILE_EXCL);
    fs.renameSync(temporary, path.join(reviewDir, name));
  };
  replaceSnapshot("dag.json");
  replaceSnapshot("manifest.json");
  try {
    publishLatestReviewHtml(reviewDir);
  } catch (error) {
    throw new Error(
      `Run artifacts are finalized at ${reviewDir}, but dashboard publication failed. Run refresh-review to retry: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    );
  }
  fs.rmSync(stage, { recursive: true, force: true });
  return {
    reviewDir,
    coverage: report.report.coverageSummary,
    examples: report.report.generatedExampleFiles.length,
    payloadTemplates: exampleResults.length,
  };
}
