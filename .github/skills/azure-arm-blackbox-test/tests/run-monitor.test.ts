import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  ArmWriteUncertainError,
  getArmBearerToken,
  sendRawHttpExchange,
} from "../scripts/auth-and-http.ts";
import { monitorCli } from "../scripts/run-monitor.ts";

vi.mock(import("node:child_process"), async (importOriginal) => ({
  ...(await importOriginal()),
  execFileSync: vi.fn(),
}));

describe("ARM run watchdog", () => {
  async function supervise(source: string) {
    const dir = mkdtempSync(join(tmpdir(), "arm-watchdog-"));
    try {
      const file = join(dir, "worker.cjs");
      writeFileSync(file, source);
      const status = await monitorCli({
        file,
        args: [],
        execArgv: [],
        workDir: dir,
        idleMs: 900,
        graceMs: 200,
      });
      const progress = readFileSync(join(dir, "run-progress.jsonl"), "utf8").trim().split("\n");
      return { status, progress: progress.map((line) => JSON.parse(line) as { phase: string }) };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it("terminates a silent worker stuck at token acquisition and preserves its last stage", async () => {
    const { status, progress } = await supervise(
      'process.send({phase:"auth"}); setInterval(() => {}, 1000);',
    );
    expect(status).toBe(1);
    expect(progress.map((event) => event.phase)).toEqual(["starting", "auth", "stalled"]);
  });

  it("keeps a healthy worker alive during a scheduled wait longer than the idle window", async () => {
    const { status, progress } = await supervise(`
      process.send({phase:"wait", until: Date.now() + 1400});
      setTimeout(() => { process.send({phase:"probe-complete"}); }, 1400);
    `);
    expect(status).toBe(0);
    expect(progress.map((event) => event.phase)).toEqual([
      "starting",
      "wait",
      "probe-complete",
      "finished",
    ]);
  });

  it("bounds Azure CLI token acquisition and reports a sanitized timeout", () => {
    const exec = vi.mocked(execFileSync);
    exec.mockImplementationOnce(() => {
      throw Object.assign(new Error("private child output"), { code: "ETIMEDOUT" });
    });
    vi.stubEnv("ARM_BLACKBOX_ACCESS_TOKEN", "");
    try {
      expect(() => getArmBearerToken()).toThrow(
        /^Azure CLI token lookup timed out after 60 seconds\.$/,
      );
      expect(exec).toHaveBeenCalledWith(
        expect.any(String),
        expect.arrayContaining(["get-access-token"]),
        expect.objectContaining({ timeout: 60_000 }),
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("retries a transient read failure but never replays a write with an unknown outcome", async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockRejectedValueOnce(new TypeError("read transport error"))
      .mockResolvedValueOnce(new Response("{}", { status: 200 }))
      .mockRejectedValueOnce(new TypeError("accepted write lost its response"));
    vi.stubGlobal("fetch", fetch);
    const origin = "https://management.azure.com";
    const subscriptionId = "00000000-0000-0000-0000-000000000000";
    const disposableRgName = "rg-arm-blackbox-test";
    const options = {
      url: `${origin}/subscriptions/${subscriptionId}/resourceGroups/${disposableRgName}`,
      step: "initial" as const,
      bearerToken: "mock",
      safetyContext: {
        trustedArmBaseUrl: origin,
        subscriptionId,
        disposableRgName,
        allowDisposableRgLifecycle: true,
      },
    };
    try {
      await expect(sendRawHttpExchange({ ...options, method: "GET" })).resolves.toMatchObject({
        response: { status: 200 },
      });
      await expect(sendRawHttpExchange({ ...options, method: "PUT" })).rejects.toBeInstanceOf(
        ArmWriteUncertainError,
      );
      expect(fetch.mock.calls.map(([, init]) => init?.method)).toEqual(["GET", "GET", "PUT"]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
import { execFileSync } from "node:child_process";
