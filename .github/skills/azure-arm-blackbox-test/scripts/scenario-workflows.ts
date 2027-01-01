import type { CoverageLedger, ProbeTrace } from "./types.ts";

export interface ScenarioWorkflow {
  name: string;
  steps: Array<{
    expectation: string;
    operationId?: string;
    probe?: number;
    dependencyAction?: string;
    check?: "passed" | "failed" | "skipped";
    note?: string;
  }>;
}

export function validateScenarioWorkflows(
  value: unknown,
  ledger: CoverageLedger,
  safeText: (value: unknown) => value is string,
): value is ScenarioWorkflow[] {
  const record = (item: unknown, keys: string[]): item is Record<string, unknown> =>
    !!item &&
    typeof item === "object" &&
    !Array.isArray(item) &&
    Object.keys(item).every((key) => keys.includes(key));
  return (
    Array.isArray(value) &&
    value.every(
      (workflow) =>
        record(workflow, ["name", "steps"]) &&
        safeText(workflow.name) &&
        Array.isArray(workflow.steps) &&
        workflow.steps.length > 0 &&
        workflow.steps.every((step) => {
          if (
            !record(step, [
              "expectation",
              "operationId",
              "probe",
              "dependencyAction",
              "check",
              "note",
            ]) ||
            !safeText(step.expectation) ||
            (step.note !== undefined && !safeText(step.note)) ||
            (step.check !== undefined &&
              step.check !== "passed" &&
              step.check !== "failed" &&
              step.check !== "skipped")
          )
            return false;
          if (step.dependencyAction !== undefined) {
            return (
              safeText(step.dependencyAction) &&
              step.operationId === undefined &&
              step.probe === undefined &&
              (step.check === undefined || safeText(step.note))
            );
          }
          return (
            safeText(step.operationId) &&
            Object.hasOwn(ledger.operations, step.operationId) &&
            (step.probe === undefined
              ? step.check === undefined || (step.check === "skipped" && safeText(step.note))
              : Number.isSafeInteger(step.probe) &&
                Number(step.probe) > 0 &&
                step.check !== "skipped")
          );
        }),
    )
  );
}

type ScenarioProbe = Pick<
  ProbeTrace,
  "sequence" | "operationId" | "probeSucceeded" | "discrepancies"
> & {
  exchanges: Array<{ response: { status: number } }>;
};

export function resolveScenarioWorkflows(workflows: ScenarioWorkflow[], traces: ScenarioProbe[]) {
  const bySequence = new Map<number, ScenarioProbe[]>();
  for (const trace of traces) {
    const matches = bySequence.get(trace.sequence) ?? [];
    matches.push(trace);
    bySequence.set(trace.sequence, matches);
  }
  return workflows.map(({ name, steps }) => {
    const resolved = steps.map((step) => {
      const candidates = step.probe === undefined ? [] : (bySequence.get(step.probe) ?? []);
      const trace =
        candidates.length === 1 &&
        candidates[0].operationId === step.operationId &&
        candidates[0].exchanges.length
          ? candidates[0]
          : undefined;
      if (step.probe !== undefined && !trace) {
        throw new Error(
          `Scenario "${name}": probe ${step.probe} does not uniquely match ${step.operationId}.`,
        );
      }
      const status =
        trace?.probeSucceeded === false || step.check === "failed"
          ? "Failed"
          : step.check === "skipped"
            ? "Skipped"
            : step.check !== "passed" || (step.operationId && trace?.probeSucceeded !== true)
              ? "Incomplete"
              : trace?.discrepancies.length
                ? "Passed with mismatches"
                : "Passed";
      return {
        ...step,
        status,
        ...(trace ? { httpStatus: trace.exchanges[0].response.status } : {}),
      };
    });
    const status = resolved.some((step) => step.status === "Failed")
      ? "Failed"
      : resolved.some((step) => step.status === "Incomplete" || step.status === "Skipped")
        ? "Incomplete"
        : resolved.some((step) => step.status === "Passed with mismatches")
          ? "Passed with mismatches"
          : "Passed";
    return { name, status, steps: resolved };
  });
}
