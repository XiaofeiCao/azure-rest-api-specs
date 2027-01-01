import { join } from "node:path";
import { writeFileAtomicallySync } from "./ledger-store.ts";
import { summarizeOutcomes } from "./report-dashboard.ts";
import type { CoverageLedger } from "./types.ts";

export const PROGRESS_DASHBOARD_FILE = "progress.html";

export const DASHBOARD_AUTO_REFRESH = `<script id="dashboard-auto-refresh">
  setInterval(() => {
    if (!document.hidden && !document.body.classList.contains("drawer-open")) {
      window.location.reload();
    }
  }, 60000);
</script>`;

const styles = `
  :root { color-scheme: light; font-family: system-ui, sans-serif; color: #0f172a; background: #f1f5f9; }
  * { box-sizing: border-box; }
  body { margin: 0; }
  header { padding: 24px max(24px, calc((100% - 920px) / 2)); background: #0f2744; color: white; }
  header p { color: #bae6fd; }
  main { max-width: 968px; margin: 24px auto; padding: 0 24px; }
  article { padding: clamp(16px, 4vw, 30px); border: 1px solid #cbd5e1; border-radius: 16px; background: white; }
  h1, h2, p { margin: 0; }
  h1 { font-size: clamp(23px, 5vw, 34px); }
  .heading, .metadata, .count { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px 20px; }
  .heading, .count { justify-content: space-between; }
  .state { padding: 5px 10px; border-radius: 999px; background: #fef3c7; color: #854d0e; font-weight: 650; }
  .metadata, .refresh, .note { margin-top: 12px; color: #334155; font-size: 14px; }
  .count { margin-top: 25px; }
  .count strong { font-size: 25px; }
  .bar { display: flex; overflow: hidden; height: 14px; border-radius: 999px; margin-top: 10px; background: #e2e8f0; }
  .bar span { flex: var(--count) 1 0; background: var(--accent); }
  .passed { --accent: #15803d; }
  .failed { --accent: #b91c1c; }
  .skipped { --accent: #64748b; }
  .pending { --accent: #a16207; }
  .other { --accent: #0369a1; }
  dl { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 120px), 1fr)); gap: 10px; }
  dl div { border: 1px solid #e2e8f0; border-top: 3px solid var(--accent); border-radius: 9px; padding: 9px 12px; }
  dt { font-size: 13px; color: #475569; }
  dd { margin: 0; font-size: 23px; font-weight: 700; color: var(--accent); font-variant-numeric: tabular-nums; }
  .note { padding: 12px 14px; border-radius: 8px; background: #f1f5f9; line-height: 1.55; }
`;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function writeProgressDashboard(
  reviewDir: string,
  ledger: CoverageLedger,
  options: { status?: string; capturedAt?: Date } = {},
): string {
  const capturedAt = options.capturedAt ?? new Date();
  const startedAt = Date.parse(ledger.createdAt);
  const seconds = Math.floor(Math.max(0, capturedAt.getTime() - startedAt) / 1000);
  const elapsed = Number.isFinite(seconds)
    ? `${Math.floor(seconds / 3600)}h ${Math.floor(seconds / 60) % 60}m ${seconds % 60}s`
    : "Not recorded";
  const captured = capturedAt.toISOString();
  const outcomes = summarizeOutcomes(Object.values(ledger.coverage));
  const { passed, failed, discovered, tested, attemptedOther, notRun } = outcomes;
  const counts = [
    { label: "Passed", tone: "passed", count: passed },
    { label: "Failed", tone: "failed", count: failed },
    { label: "Skipped", tone: "skipped", count: notRun.explicitSkipped },
    { label: "Pending", tone: "pending", count: notRun.pending },
    { label: "Blocked", tone: "skipped", count: notRun.blocked },
    { label: "Attempted without a final outcome", tone: "other", count: attemptedOther },
    { label: "Other not run", tone: "other", count: notRun.other },
  ].filter(({ count }, index) => index < 4 || count > 0);
  const percent = discovered ? `${Math.round((tested / discovered) * 100)}%` : "—";
  const output = join(reviewDir, PROGRESS_DASHBOARD_FILE);
  writeFileAtomicallySync(
    output,
    `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Run progress | Azure ARM Blackbox</title>
    <style>${styles}</style>
  </head>
  <body>
    <header><p>Azure ARM blackbox testing</p><h1>Run progress snapshot</h1></header>
    <main><article aria-labelledby="run">
      <div class="heading"><h2 id="run">${escapeHtml(ledger.providerNamespace)}</h2><span class="state">Run in progress</span></div>
      <div class="metadata">
        <p>Run <code>${escapeHtml(ledger.runId ?? "Not recorded")}</code> · API <code>${escapeHtml(ledger.apiVersion)}</code></p>
        <p><strong>Snapshot captured:</strong> <time datetime="${captured}">${captured.slice(0, 19).replace("T", " ")} UTC</time></p>
        <p><strong>Elapsed since run start:</strong> <span id="run-elapsed">${elapsed}</span></p>
      </div>
      <p class="refresh">This page reloads every minute while visible to show the latest saved progress or final results.</p>
      <p class="refresh">${escapeHtml(options.status ?? "Ready for test commands.")}</p>
      <div class="count"><p><strong>${tested} of ${discovered}</strong> operations attempted</p><strong>${percent}</strong></div>
      <div class="bar" aria-hidden="true">${counts
        .filter(({ count }) => count > 0)
        .map(({ tone, count }) => `<span class="${tone}" style="--count:${count}"></span>`)
        .join("")}</div>
      <dl>${counts.map(({ label, tone, count }) => `<div class="${tone}"><dt>${label}</dt><dd>${count}</dd></div>`).join("")}</dl>
      <p class="note"><strong>Pending</strong> means no HTTP exchange was recorded for those operations as of this snapshot. They may be waiting or underway. <strong>Skipped</strong> means explicitly marked not to run.</p>
    </article></main>
    ${
      Number.isFinite(startedAt)
        ? `<script id="dashboard-elapsed-timer">
      const elapsed = document.getElementById("run-elapsed");
      const updateElapsed = () => {
        const seconds = Math.floor(Math.max(0, Date.now() - ${startedAt}) / 1000);
        elapsed.textContent =
          Math.floor(seconds / 3600) + "h " + Math.floor(seconds / 60) % 60 + "m " + seconds % 60 + "s";
      };
      updateElapsed();
      setInterval(updateElapsed, 1000);
    </script>`
        : ""
    }
    ${DASHBOARD_AUTO_REFRESH}
  </body>
</html>
`,
  );
  return output;
}
