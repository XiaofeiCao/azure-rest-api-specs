import { describe, expect, it } from "vitest";
import { resolveScenarioWorkflows } from "../scripts/scenario-workflows.ts";

const probe = (sequence: number, succeeded: boolean, status: number) => ({
  sequence,
  operationId: "Vaults_Get",
  probeSucceeded: succeeded,
  discrepancies: [],
  exchanges: [{ response: { status } }],
});

describe("scenario workflows", () => {
  it("uses the exact probe, accepts an expected error, and never masks a failed probe", () => {
    const expectation = "The operation behaves as expected.";
    const [scenario] = resolveScenarioWorkflows(
      [
        {
          name: "Vault lifecycle",
          steps: [
            {
              dependencyAction: "PUT Microsoft.Resources/resourceGroups",
              expectation,
              check: "passed",
              note: "Fixture succeeded.",
            },
            { operationId: "Vaults_Get", probe: 1, expectation, check: "passed" },
            { operationId: "Vaults_Get", probe: 2, expectation, check: "passed" },
          ],
        },
      ],
      [probe(1, true, 404), probe(2, false, 400), probe(3, true, 200)],
    );
    expect(scenario.status).toBe("Failed");
    expect(scenario.steps.map(({ status }) => status)).toEqual(["Passed", "Passed", "Failed"]);
    expect(scenario.steps[1]).toMatchObject({ probe: 1, httpStatus: 404 });
  });

  it("does not treat a 2xx without a verified expectation or skipped setup as a pass", () => {
    const [scenario] = resolveScenarioWorkflows(
      [
        {
          name: "Vault lifecycle",
          steps: [
            {
              dependencyAction: "PUT Microsoft.Network/virtualNetworks",
              expectation: "Network exists.",
              check: "skipped",
            },
            {
              operationId: "Vaults_Get",
              probe: 1,
              expectation: "The response reflects the previous update.",
            },
          ],
        },
      ],
      [probe(1, true, 200)],
    );
    expect(scenario.status).toBe("Incomplete");
    expect(scenario.steps.map(({ status }) => status)).toEqual(["Skipped", "Incomplete"]);
  });

  it("rejects probe links for another operation or duplicate sequences", () => {
    const workflows = [
      {
        name: "Vault lifecycle",
        steps: [{ operationId: "Vaults_Get", probe: 1, expectation: "Read the vault." }],
      },
    ];
    expect(() =>
      resolveScenarioWorkflows(workflows, [{ ...probe(1, true, 200), operationId: "Vaults_List" }]),
    ).toThrow("does not uniquely match");
    expect(() =>
      resolveScenarioWorkflows(workflows, [probe(1, true, 200), probe(1, true, 200)]),
    ).toThrow("does not uniquely match");
  });
});
