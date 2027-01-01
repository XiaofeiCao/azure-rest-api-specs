import { fork } from "node:child_process";
import { appendFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

type Progress =
  | {
      phase:
        | "starting"
        | "auth"
        | "auth-complete"
        | "validation"
        | "probe-complete"
        | "finished"
        | "failed"
        | "stalled"
        | "interrupted"
        | "write-uncertain";
    }
  | { phase: "probe"; operationId: string }
  | { phase: "request"; method: string; step: string; attempt: number }
  | { phase: "response-headers"; status: number }
  | { phase: "response"; status: number; durationMs: number }
  | { phase: "wait"; until: number };

export function reportProgress(event: Progress): void {
  if (process.env.__ARM_BBX_MONITORED === "1" && process.connected && process.send) {
    process.send(event);
  }
}

export async function waitWithProgress(ms: number): Promise<void> {
  reportProgress({ phase: "wait", until: Date.now() + ms });
  // Node timers clamp longer delays to 1 ms; honor large Retry-After values instead.
  let remaining = ms;
  while (remaining > 2_147_483_647) {
    await delay(2_147_483_647);
    remaining -= 2_147_483_647;
  }
  await delay(remaining);
}

export function monitorCli(options: {
  file: string;
  args: string[];
  execArgv: string[];
  workDir?: string;
  idleMs?: number;
  graceMs?: number;
  onSnapshot?: (status: string) => void;
}): Promise<number> {
  const idleMs = options.idleMs ?? 120_000;
  const graceMs = options.graceMs ?? 60_000;
  const workDir = options.workDir;
  const journal =
    workDir && statSync(workDir, { throwIfNoEntry: false })?.isDirectory()
      ? join(workDir, "run-progress.jsonl")
      : undefined;
  let last: Progress = { phase: "starting" };
  let lastAt = Date.now();
  let warnedAt: number | undefined;
  let stopped = false;
  let uncertainWrite = false;
  let warnedAboutSnapshot = false;
  const snapshot = (status: string) => {
    try {
      options.onSnapshot?.(status);
      warnedAboutSnapshot = false;
    } catch (error) {
      if (!warnedAboutSnapshot)
        console.error(
          "[arm-blackbox] Could not update the progress dashboard:",
          error instanceof Error ? error.message : String(error),
        );
      warnedAboutSnapshot = true;
    }
  };
  const record = (event: Progress) => {
    const line = JSON.stringify({
      at: new Date().toISOString(),
      supervisorPid: process.pid,
      ...event,
    });
    console.error(`[arm-blackbox progress] ${line}`);
    if (journal) appendFileSync(journal, `${line}\n`);
  };
  record(last);
  snapshot("A test command is starting.");
  const child = fork(options.file, options.args, {
    execArgv: options.execArgv,
    stdio: ["inherit", "inherit", "inherit", "ipc"],
    env: { ...process.env, __ARM_BBX_MONITORED: "1" },
  });

  return new Promise((resolve, reject) => {
    let journalError: Error | undefined;
    const stop = (phase: "stalled" | "interrupted") => {
      if (stopped) return;
      stopped = true;
      console.error(
        `[arm-blackbox] Worker ${phase} during ${last.phase}. Do not replay writes; verify run-owned resource state and cleanup.`,
      );
      try {
        record({ phase });
      } catch (error) {
        journalError = new Error("Unable to write the private run progress log.", { cause: error });
      }
      child.kill("SIGKILL");
      snapshot("The worker was interrupted. Verify run-owned resource state before resuming.");
    };
    const onInterrupt = () => stop("interrupted");
    process.on("SIGINT", onInterrupt);
    process.on("SIGTERM", onInterrupt);
    child.on("message", (message: Progress) => {
      if (stopped) return;
      last = message;
      lastAt = Date.now();
      warnedAt = undefined;
      try {
        record(last);
      } catch (error) {
        journalError = new Error("Unable to write the private run progress log.", { cause: error });
        stop("interrupted");
      }
      if (message.phase === "probe-complete")
        snapshot("A probe result was saved; the batch is still running.");
      if (message.phase === "write-uncertain") {
        uncertainWrite = true;
        snapshot("A write outcome is unknown. Verify run-owned resource state before resuming.");
      }
    });
    const timer = setInterval(
      () => {
        if (stopped) return;
        const now = Date.now();
        const due = last.phase === "wait" ? last.until : lastAt;
        if (now - due < idleMs) return;
        if (warnedAt === undefined) {
          warnedAt = now;
          console.error(
            `[arm-blackbox] No progress during ${last.phase}; allowing a final grace period.`,
          );
          snapshot("Watchdog warning: the worker has stopped reporting progress.");
        } else if (now - warnedAt >= graceMs) {
          stop("stalled");
        }
      },
      Math.min(1000, idleMs, graceMs),
    );
    const dispose = () => {
      clearInterval(timer);
      process.off("SIGINT", onInterrupt);
      process.off("SIGTERM", onInterrupt);
    };
    child.once("error", (error) => {
      dispose();
      reject(error instanceof Error ? error : new Error(String(error)));
    });
    child.once("close", (code) => {
      dispose();
      try {
        if (journalError) throw journalError;
        if (!stopped)
          record({ phase: code === 0 ? "finished" : code === null ? "interrupted" : "failed" });
        if (!stopped && !uncertainWrite)
          snapshot(
            code === 0
              ? "A test command finished. This run has not been finalized."
              : "A test command did not complete successfully. Inspect the private progress log before resuming.",
          );
        resolve(stopped ? 1 : (code ?? 1));
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  });
}
