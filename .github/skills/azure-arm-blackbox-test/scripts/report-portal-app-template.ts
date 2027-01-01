// Generated browser client script emitted as <work-dir>/report-html/assets/app.js
import { summarizeOutcomes, wasAttempted } from "./report-dashboard.ts";

export const REPORT_PORTAL_APP_JS = `(function () {
  "use strict";

  const { document, window, fetch } = globalThis;
  const wasAttempted = ${wasAttempted.toString()};
  const summarizeOutcomes = ${summarizeOutcomes.toString()};

  const PAGE_SIZE_OPTIONS = [25, 50, 100, 200];
  const OPERATION_PAGE_SIZE_OPTIONS = [20, ...PAGE_SIZE_OPTIONS];

  const API_QUALITY_CATEGORY_ORDER = [
    "Breaking Change in Live API",
    "Undocumented API Behaviors",
    "Inconsistency Between API Behavior and API Spec",
    "Published API or API Spec Is Not Public Facing",
    "Gaps in API Design",
  ];

  const state = {
    bundle: null,
    selectedServiceId: "all",
    activeTab: "overview",
    lastDrawerTrigger: null,
    drawerHistory: [],
    operationSort: { key: null, descending: false },
    pagination: {
      operations: { page: 1, pageSize: 20 },
      discrepancies: { page: 1, pageSize: 25 },
    },
  };

  function resetPaginationPages(tabKey) {
    if (tabKey && state.pagination[tabKey]) {
      state.pagination[tabKey].page = 1;
      return;
    }
    Object.values(state.pagination).forEach((pager) => { pager.page = 1; });
  }

  function paginateItems(items, tabKey) {
    const pager = state.pagination[tabKey];
    const totalItems = items.length;
    const pageSize = pager.pageSize;
    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    if (pager.page > totalPages) {
      pager.page = totalPages;
    }
    if (pager.page < 1) {
      pager.page = 1;
    }
    const startIdx = (pager.page - 1) * pageSize;
    const endIdx = Math.min(startIdx + pageSize, totalItems);
    return {
      pageItems: items.slice(startIdx, endIdx),
      page: pager.page,
      pageSize,
      totalItems,
      totalPages,
      startIdx,
      endIdx,
    };
  }

  function buildPageSequence(current, total) {
    if (total <= 7) {
      return Array.from({ length: total }, (_, idx) => idx + 1);
    }
    const pages = [1];
    const windowStart = Math.max(2, current - 1);
    const windowEnd = Math.min(total - 1, current + 1);
    if (windowStart > 2) {
      pages.push("ellipsis");
    }
    for (let p = windowStart; p <= windowEnd; p++) {
      pages.push(p);
    }
    if (windowEnd < total - 1) {
      pages.push("ellipsis");
    }
    pages.push(total);
    return pages;
  }

  function renderPaginationBar(containerId, tabKey, pageMeta, onChange) {
    const nav = document.getElementById(containerId);
    if (!nav) return;
    if (pageMeta.totalItems === 0) {
      nav.innerHTML = "";
      nav.classList.add("hidden");
      return;
    }

    nav.classList.remove("hidden");
    const { page, pageSize, totalItems, totalPages, startIdx, endIdx } = pageMeta;
    const seq = buildPageSequence(page, totalPages);

    const sizes = tabKey === "operations" ? OPERATION_PAGE_SIZE_OPTIONS : PAGE_SIZE_OPTIONS;
    const sizeOptionsHtml = sizes.map(
      (size) =>
        \`<option value="\${size}"\${size === pageSize ? " selected" : ""}>\${size} / page</option>\`,
    ).join("");

    const pageButtonsHtml = seq
      .map((entry) => {
        if (entry === "ellipsis") {
          return '<span class="page-ellipsis" aria-hidden="true">…</span>';
        }
        const isCurrent = entry === page;
        return \`<button type="button" class="page-btn \${isCurrent ? "active" : ""}" data-page="\${entry}"\${isCurrent ? ' aria-current="page"' : ""}>\${entry}</button>\`;
      })
      .join("");

    nav.innerHTML = \`
      <div class="pagination-info">
        Showing <strong>\${startIdx + 1}–\${endIdx}</strong> of <strong>\${totalItems}</strong>
        (Page <strong>\${page}</strong> of <strong>\${totalPages}</strong>)
      </div>
      <div class="pagination-controls">
        <label class="page-size-wrap">
          <span>Rows</span>
          <select class="select page-size-select" data-page-size-select="1" aria-label="Rows per page">
            \${sizeOptionsHtml}
          </select>
        </label>
        <button type="button" class="page-btn" data-page="1" title="First page"\${page <= 1 ? " disabled" : ""}>«</button>
        <button type="button" class="page-btn" data-page="\${page - 1}" title="Previous page"\${page <= 1 ? " disabled" : ""}>Prev</button>
        \${pageButtonsHtml}
        <button type="button" class="page-btn" data-page="\${page + 1}" title="Next page"\${page >= totalPages ? " disabled" : ""}>Next</button>
        <button type="button" class="page-btn" data-page="\${totalPages}" title="Last page"\${page >= totalPages ? " disabled" : ""}>»</button>
      </div>
    \`;

    nav.querySelectorAll("button[data-page]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextPage = Number(btn.getAttribute("data-page"));
        if (!Number.isFinite(nextPage) || nextPage < 1 || nextPage > totalPages || nextPage === page) {
          return;
        }
        state.pagination[tabKey].page = nextPage;
        onChange();
        const tabPanel = document.getElementById(\`tab-\${tabKey}\`);
        if (tabPanel && typeof tabPanel.scrollIntoView === "function") {
          tabPanel.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    });

    const sizeSelect = nav.querySelector("[data-page-size-select]");
    if (sizeSelect) {
      sizeSelect.addEventListener("change", () => {
        const nextSize = Number(sizeSelect.value);
        if (Number.isFinite(nextSize) && nextSize > 0) {
          state.pagination[tabKey].pageSize = nextSize;
          state.pagination[tabKey].page = 1;
          onChange();
        }
      });
    }
  }

  function esc(value) {
    return String(value ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeHttpsUrl(rawUrl) {
    if (!rawUrl || typeof rawUrl !== "string") {
      return "";
    }
    try {
      const parsed = new URL(rawUrl);
      return parsed.protocol === "https:" ? parsed.toString() : "";
    } catch {
      return "";
    }
  }

  function getScopedServices() {
    if (!state.bundle) return [];
    if (state.selectedServiceId === "all") {
      return state.bundle.services;
    }
    return state.bundle.services.filter((s) => s.serviceId === state.selectedServiceId);
  }

  function statusBadgeHtml(status) {
    if (status === "passed") {
      return '<span class="badge badge-passed">passed</span>';
    }
    if (status === "passed_with_mismatch") {
      return '<span class="badge badge-mismatch">mismatch</span>';
    }
    if (status === "blocked") {
      return '<span class="badge badge-blocked">blocked</span>';
    }
    if (status === "failed_service_error") {
      return '<span class="badge badge-blocking">failed</span>';
    }
    return \`<span class="badge badge-neutral">\${esc(status)}</span>\`;
  }

  function renderEndpointBadge(armBaseUrl) {
    if (!armBaseUrl || armBaseUrl.toLowerCase() === "https://management.azure.com") {
      return "";
    }
    let label = armBaseUrl;
    try {
      const u = new URL(armBaseUrl);
      label = \`\${u.host}\${u.pathname && u.pathname !== "/" ? u.pathname : ""}\`;
    } catch {
      // Keep raw string if not parseable.
    }
    return \`<span class="canary-pill" title="Custom / Canary ARM endpoint">\${esc(label)}</span>\`;
  }

  const percentFormat = new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 1 });

  function renderMetricCounts(counts, total, tab, serviceId) {
    return \`<dl class="metric-counts">\${counts.map(([label, count, tone, filter]) => {
      const share = total > 0
        ? \` <span class="metric-share">(\${esc(percentFormat.format(count / total))})</span>\`
        : "";
      return \`<div data-metric-tone="\${tone}" data-metric-tab="\${tab}" data-metric-filter="\${filter}" data-metric-service="\${esc(serviceId)}"><dt>\${esc(label)}:</dt> <dd>
        <button type="button" class="metric-count"
          aria-label="View \${esc(count)} \${esc(label.toLowerCase())} \${tab}">\${esc(count)}</button>\${share}</dd></div>\`;
    }).join("")}</dl>\`;
  }

  const runStatusBadges = new Map([
    ["planning", ["Planning", "neutral"]],
    ["running", ["Running", "neutral"]],
    ["reviewing", ["Reviewing", "warning"]],
    ["completed", ["Completed", "passed"]],
    ["incomplete", ["Incomplete", "warning"]],
  ]);

  function renderRunStatus(status) {
    const badge = runStatusBadges.get(status?.phase);
    if (!badge) return "Not recorded";
    const [label, tone] = badge;
    const remaining = status.remainingReview;
    const detail = status.phase === "incomplete"
      ? "Probe completion or cleanup not verified."
      : remaining > 0
        ? \`AI review: \${remaining} \${remaining === 1 ? "finding" : "findings"} remaining.\`
        : "";
    return \`<span class="badge badge-\${tone}"\${detail ? \` title="\${esc(detail)}"\` : ""}>\${label}</span>\`;
  }

  function renderServicesGrid() {
    const grid = document.getElementById("servicesGrid");
    const allBtn = document.getElementById("selectAllServicesBtn");
    const multiService = state.bundle.services.length > 1;
    allBtn.classList.toggle("hidden", !multiService);
    allBtn.classList.toggle("active", state.selectedServiceId === "all");
    allBtn.setAttribute("aria-pressed", String(state.selectedServiceId === "all"));

    grid.innerHTML = state.bundle.services
      .map((svc) => {
        const isSelected = state.selectedServiceId === svc.serviceId || !multiService;
        const outcomes = svc.dashboard?.outcomes || summarizeOutcomes(svc.operations);
        const operationCounts = [
          ["All", outcomes.discovered, "total", "all"],
          ["Passed", outcomes.passed, "success", "passed-any"],
          ["Failed", outcomes.failed, "danger", "failed_service_error"],
          ["Skipped", outcomes.skipped, "neutral", "not-run"],
        ];
        if (outcomes.attemptedOther) operationCounts.push(["Unresolved", outcomes.attemptedOther, "warning", "unresolved"]);
        const findings = svc.discrepancySummary;
        const discrepancyCounts = [
          ["All", findings.total ?? 0, "total", "all"],
          ["Error", findings.blocking ?? 0, "danger", "blocking"],
          ["Warning", findings.warning ?? 0, "warning", "warning"],
          ["Info", findings.info ?? 0, "info", "info"],
        ];
        const metrics = svc.dashboard?.metrics;
        const runStart = Date.parse(metrics?.startUtc);
        const hasRunStart = Number.isFinite(runStart);
        const runDate = hasRunStart ? runStart : Date.parse(svc.testedAt);
        const runDateText = Number.isFinite(runDate)
          ? new Date(runDate).toISOString().slice(5, 16).replace("T", " ") + " UTC"
          : "Not recorded";
        const durationLabel = metrics?.elapsedProvenance?.startsWith("Derived")
          ? "Derived interval"
          : "Elapsed time";
        const specUrl = safeHttpsUrl(svc.githubSpecUrl);
        const specHtml = specUrl
          ? \`<a href="\${esc(specUrl)}" target="_blank" rel="noopener noreferrer" data-ext-link="1">\${esc(svc.specRelativeDir)} ↗</a>\`
          : esc(svc.specRelativeDir);
        const selectBtnHtml = multiService
          ? \`<button type="button" class="btn btn-secondary btn-sm \${isSelected ? "active" : ""}" aria-pressed="\${isSelected ? "true" : "false"}" data-select-service="\${esc(svc.serviceId)}">\${isSelected ? "Selected ✓" : "Filter to Run"}</button>\`
          : "";
        const endpointBadge = renderEndpointBadge(svc.armBaseUrl);
        return \`
          <div class="service-card \${isSelected ? "selected" : ""}" data-service-id="\${esc(svc.serviceId)}">
            <div class="service-card-top">
              <div>
                <div class="service-ns tag-row">
                  <span>\${esc(svc.providerNamespace)}</span>
                  <span class="version-tag">\${esc(svc.apiVersion)}</span>
                </div>
                <div class="muted">\${specHtml}</div>
              </div>
              \${endpointBadge || selectBtnHtml ? \`<div class="tag-row">\${endpointBadge}\${selectBtnHtml}</div>\` : ""}
            </div>
            <div class="service-metrics">
              <div class="mini-metric">
                <div class="mini-metric-label">Operations</div>
                \${renderMetricCounts(operationCounts, outcomes.discovered, "operations", svc.serviceId)}
              </div>
              <div class="mini-metric">
                <div class="mini-metric-label">Discrepancies</div>
                \${renderMetricCounts(discrepancyCounts, findings.total, "discrepancies", svc.serviceId)}
              </div>
              <div class="mini-metric">
                <div class="mini-metric-label">Run metrics</div>
                <dl class="metric-counts">
                  <div><dt>Status:</dt> <dd>\${renderRunStatus(svc.runStatus)}</dd></div>
                  <div><dt>\${durationLabel}:</dt> <dd>\${metricValue(metrics?.elapsedSeconds, " s", "Not recorded")}</dd></div>
                  \${renderTokenMetric(metrics)}
                  <div><dt>\${hasRunStart ? "Run start" : "Report date"}:</dt> <dd>\${esc(runDateText)}</dd></div>
                  <div><dt>Region:</dt> <dd>\${esc(svc.region || "Not recorded")}</dd></div>
                </dl>
              </div>
            </div>
            <div class="service-footer">
              <span>Test RG: <strong>\${esc(svc.rgCleanupStatus || "n/a")}</strong></span>
              <span>\${Number(svc.generatedExamplesCount) || 0} examples (\${Number(svc.oavCompleteExamplesCount) || 0} OAV-ready)</span>
            </div>
          </div>
        \`;
      })
      .join("");

    grid.querySelectorAll("[data-metric-tab]").forEach((row) => {
      row.addEventListener("click", (event) => {
        event.stopPropagation();
        state.selectedServiceId = row.dataset.metricService;
        showFilteredDetails(row.dataset.metricTab, row.dataset.metricFilter);
      });
    });

    grid.querySelectorAll("[data-ext-link]").forEach((link) => {
      link.addEventListener("click", (ev) => ev.stopPropagation());
    });

    if (multiService) {
      grid.querySelectorAll("[data-select-service]").forEach((btn) => {
        btn.addEventListener("click", (ev) => {
          ev.stopPropagation();
          const id = btn.getAttribute("data-select-service");
          state.selectedServiceId = state.selectedServiceId === id ? "all" : id;
          resetPaginationPages();
          renderAll();
        });
      });
      grid.querySelectorAll(".service-card").forEach((card) => {
        card.addEventListener("click", () => {
          const id = card.getAttribute("data-service-id");
          state.selectedServiceId = state.selectedServiceId === id ? "all" : id;
          resetPaginationPages();
          renderAll();
        });
      });
    }
  }

  function metricValue(value, unit, unavailable = "Not recorded / unavailable") {
    return typeof value === "number" && Number.isFinite(value)
      ? esc(value.toLocaleString(undefined, { maximumFractionDigits: 3 })) + (unit || "")
      : unavailable;
  }

  function renderTokenMetric(metrics) {
    const { inputTokens, outputTokens, cacheReadTokens, tokenMeasurementPartial,
      tokenMeasurementScope, tokenMeasurementReason } = metrics ?? {};
    const hasInput = Number.isFinite(inputTokens);
    const hasOutput = Number.isFinite(outputTokens);
    const hasCacheReads = Number.isFinite(cacheReadTokens);
    const hasCounts = hasInput || hasOutput || hasCacheReads;
    const isPartial = hasCounts && (tokenMeasurementPartial || !hasInput || !hasOutput);
    const value = hasInput && hasOutput ? metricValue(inputTokens + outputTokens)
      : hasInput ? metricValue(inputTokens, " input")
      : hasOutput ? metricValue(outputTokens, " output")
      : hasCacheReads ? metricValue(cacheReadTokens, " cache reads")
      : "Not recorded";
    const detail = [
      tokenMeasurementScope,
      hasCacheReads ? "Cache reads: " + cacheReadTokens.toLocaleString() : "",
      tokenMeasurementReason,
    ].filter(Boolean).join(" ");
    return \`<div><dt>Copilot tokens\${isPartial ? " (partial)" : ""}:</dt>
      <dd\${detail ? \` title="\${esc(detail)}"\` : ""}>\${value}</dd></div>\`;
  }

  function matchesOperationStatus(operation, filter) {
    if (filter === "not-run") return !wasAttempted(operation);
    if (filter === "passed-any") {
      return wasAttempted(operation) && ["passed", "passed_with_mismatch"].includes(operation.status);
    }
    if (filter === "unresolved") {
      return wasAttempted(operation) && !["passed", "passed_with_mismatch", "failed_service_error"].includes(operation.status);
    }
    if (filter === "failed_service_error") {
      return operation.status === filter && wasAttempted(operation);
    }
    return filter === "all" || operation.status === filter;
  }

  function renderOverview(services) {
    const findings = services.flatMap((service) =>
      service.discrepancies.map((item, index) => ({ service, item, index })));
    const operations = services.flatMap((service) =>
      service.operations.map((item) => ({ service, item })));
    const groups = [
      ["error discrepancies", "discrepancies", "blocking", findings.filter(({ item }) => item.severity === "blocking")],
      ["warning discrepancies", "discrepancies", "warning", findings.filter(({ item }) => item.severity === "warning")],
      ["failed operations", "operations", "failed_service_error", operations.filter(({ item }) => matchesOperationStatus(item, "failed_service_error"))],
      ["skipped or not-run operations", "operations", "not-run", operations.filter(({ item }) => matchesOperationStatus(item, "not-run"))],
    ].filter(([, , , items]) => items.length);

    document.getElementById("overviewHighlights").innerHTML = groups.length
      ? \`<div class="overview-highlights">\${groups.map(([label, tab, filter, items]) => \`<section class="priority-card" data-priority-kind="\${filter}">
          <h3>Review \${label} <span class="priority-count">\${items.length}</span></h3>
          <ul>\${items.slice(0, 3).map(({ service, item, index }) => {
            const runLabel = services.length > 1
              ? service.providerNamespace + " " + service.apiVersion +
                (service.dashboard?.runId ? " · " + service.dashboard.runId : "")
              : "";
            const detailLabel = [item.ruleId, runLabel].filter(Boolean).join(" · ");
            return \`<li><button type="button" class="op-link-btn priority-item" data-priority-service="\${esc(service.serviceId)}"
              data-priority-operation="\${esc(item.operationId)}"\${index === undefined ? "" : \` data-priority-finding="\${index}"\`}>
              <span><strong>\${esc(item.operationId)}</strong>\${detailLabel ? \`<small>\${esc(detailLabel)}</small>\` : ""}</span>
              <span class="priority-arrow" aria-hidden="true">→</span>
            </button></li>\`;
          }).join("")}</ul>
          <button type="button" class="op-link-btn priority-all" data-overview-tab="\${tab}" data-overview-filter="\${filter}">
            View all \${label} <span aria-hidden="true">→</span></button>
        </section>\`).join("")}</div>\`
      : "<p>No errors, warnings, failed probes, or coverage gaps in the selected runs.</p>";
  }

  function getRequestPayloads(operation) {
    if (operation.sentRequests?.some((request) => request.responses?.length)) {
      return operation.sentRequests.filter((request) => request.responses?.length);
    }
    return operation.examples.map(({ name, content }) => ({
      name, parameters: content?.parameters, responses: content?.responses, fromExample: true,
    }));
  }

  function getOperationExamples(operation) {
    const generated = operation.examples.map(({ name, content }) => ({
      name, content, label: "Generated from live response",
    }));
    const references = (operation.referenceExamples ?? []).map(({ name, file }) => ({
      name, file, label: "TypeSpec reference",
    }));
    const observed = !generated.length && operation.sentRequests?.find((request) => request.responses?.length);
    const drafts = observed ? [{
      name: observed.name, label: "Draft from live payloads — not validated",
      content: { parameters: observed.parameters, responses: observed.responses },
    }] : [];
    return [...references, ...generated, ...drafts];
  }

  function isCrossProviderOperation(service, operation) {
    const provider = /^([\\w-]+(?:\\.[\\w-]+)+)\\//.exec(operation?.resourceType || "")?.[1];
    return Boolean(provider && provider.toLowerCase() !== service.providerNamespace.toLowerCase());
  }

  function operationDetails(service, operation) {
    const blocker = operation.blockerReason?.trim();
    if (operation.status === "failed_service_error") {
      const failedProbe = operation.sentRequests?.findLast((probe) => probe.succeeded === false);
      const failedResponse = failedProbe?.responses?.findLast((response) => response.status >= 400);
      const error = failedResponse?.body?.error;
      const errorText = [error?.code, error?.message]
        .filter((value) => typeof value === "string" && value.trim()).join(": ");
      if (errorText) return \`HTTP \${failedResponse.status}: \${errorText}\`;
      if (blocker) return blocker;
      const status = failedResponse?.status ?? operation.lastHttpStatus;
      return status >= 400 ? \`HTTP \${status} (no error detail recorded)\` : "No error detail recorded";
    }
    if (operation.status === "passed_with_mismatch") {
      const findings = service.discrepancies.filter((finding) => finding.operationId === operation.operationId);
      const first = findings[0];
      if (!first) return "No discrepancy detail recorded";
      const note = first.ruleId === "SCHEMA-RESPONSE-DRIFT" && first.actualWireBehavior
        ? first.actualWireBehavior
        : first.summary;
      return findings.length > 1 ? \`\${note} (+\${findings.length - 1} more)\` : note;
    }
    if (operation.status === "skipped" || operation.status === "blocked") {
      return blocker || "No reason recorded";
    }
    return blocker || "";
  }

  function renderOperationsTable(services) {
    const search = document.getElementById("opSearchInput").value.trim().toLowerCase();
    const statusFilter = document.getElementById("opStatusFilter").value;
    const methodFilter = document.getElementById("opMethodFilter").value;

    const rows = [];
    for (const svc of services) {
      for (const op of svc.operations) {
        if (!matchesOperationStatus(op, statusFilter)) continue;
        if (methodFilter !== "all" && op.method !== methodFilter) continue;
        const details = operationDetails(svc, op);
        if (search) {
          const hay =
            \`\${svc.providerNamespace} \${op.operationId} \${op.pathTemplate} \${op.sourceLabel || ""} \${op.resourceType} \${details}\`.toLowerCase();
          if (!hay.includes(search)) continue;
        }
        rows.push({ svc, op, details });
      }
    }

    const { key, descending } = state.operationSort;
    if (key) {
      rows.sort(({ op: a, details: detailsA }, { op: b, details: detailsB }) => {
        const left = key === "details" ? detailsA : a[key];
        const right = key === "details" ? detailsB : b[key];
        const order = key === "discrepancyCount"
          ? (left ?? 0) - (right ?? 0)
          : String(left ?? "").localeCompare(String(right ?? ""), undefined, { numeric: true });
        return descending ? -order : order;
      });
    }
    document.getElementById("opsTabCount").textContent = String(rows.length);

    const tbody = document.getElementById("operationsTableBody");
    const pageMeta = paginateItems(rows, "operations");
    renderPaginationBar("operationsPagination", "operations", pageMeta, () =>
      renderOperationsTable(getScopedServices()),
    );
    if (rows.length === 0) {
      tbody.innerHTML =
        '<tr><td colspan="7" class="muted">No operations match the active filters.</td></tr>';
      return;
    }

    tbody.innerHTML = pageMeta.pageItems
      .map(({ svc, op, details }) => {
        const srcUrl = safeHttpsUrl(op.githubSourceUrl);
        const sourceCell = srcUrl
          ? \`<a href="\${esc(srcUrl)}" target="_blank" rel="noopener noreferrer" data-ext-link="1"><code>\${esc(op.sourceLabel)}</code></a>\`
          : op.sourceLabel
            ? \`<code>\${esc(op.sourceLabel)}</code>\`
            : "-";

        return \`
          <tr class="clickable-row\${isCrossProviderOperation(svc, op) ? " external-operation" : ""}" data-svc="\${esc(svc.serviceId)}" data-op="\${esc(op.operationId)}">
            <td>\${statusBadgeHtml(op.status)}</td>
            <td>\${op.discrepancyCount > 0 ? \`<span class="badge badge-warning">\${Number(op.discrepancyCount)}</span>\` : '<span class="muted">0</span>'}</td>
            <td>
              <button type="button" class="op-link-btn" data-open-svc="\${esc(svc.serviceId)}" data-open-op="\${esc(op.operationId)}"><strong><code>\${esc(op.operationId)}</code></strong></button>
              \${isCrossProviderOperation(svc, op) ? '<span class="badge badge-neutral">External provider</span>' : ""}
              \${services.length > 1 ? \`<div class="muted">\${esc(svc.providerNamespace)} · \${esc(svc.apiVersion)}\${svc.dashboard?.runId ? " · " + esc(svc.dashboard.runId) : ""}</div>\` : ""}
            </td>
            <td>\${details ? \`<span class="operation-details-summary" title="\${esc(details)}">\${esc(details)}</span>\` : '<span class="muted">-</span>'}</td>
            <td><span class="verb verb-\${esc(op.method)}">\${esc(op.method)}</span></td>
            <td><code class="route-code operation-route" title="\${esc(op.pathTemplate)}"><bdi dir="ltr">\${op.pathTemplate.split(/(\\{[^{}]+\\})/g).map((part, i) =>
              i % 2 ? \`<span class="route-parameter">\${esc(part)}</span>\` : esc(part)
            ).join("")}</bdi></code></td>
            <td>\${sourceCell}</td>
          </tr>
        \`;
      })
      .join("");

    tbody.querySelectorAll("[data-ext-link]").forEach((link) => {
      link.addEventListener("click", (ev) => ev.stopPropagation());
    });

    tbody.querySelectorAll("[data-open-op]").forEach((btn) => {
      btn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        openOperationDrawer(
          btn.getAttribute("data-open-svc"),
          btn.getAttribute("data-open-op"),
          btn,
        );
      });
    });

    tbody.querySelectorAll("tr.clickable-row").forEach((tr) => {
      tr.addEventListener("click", () => {
        const rowBtn = tr.querySelector("[data-open-op]");
        openOperationDrawer(tr.getAttribute("data-svc"), tr.getAttribute("data-op"), rowBtn);
      });
    });
  }

  function scenarioStatusBadge(status) {
    const tone = status === "Failed" ? "blocking" : status === "Passed" ? "passed"
      : status === "Passed with mismatches" ? "warning" : "neutral";
    return \`<span class="badge badge-\${tone}">\${esc(status)}</span>\`;
  }

  const scenarioOpenState = new WeakMap();

  function scenarioStepsHtml(svc, steps) {
    return \`<ol>\${steps.map(({ step, external }) => \`<li\${step.dependencyAction || external ? ' class="external-operation"' : ""}>
      \${step.operationId ? \`<button type="button" class="op-link-btn"
        data-scenario-service="\${esc(svc.serviceId)}" data-scenario-operation="\${esc(step.operationId)}"
        \${step.probe !== undefined ? \`data-scenario-probe="\${esc(step.probe)}"\` : ""}><strong>\${esc(step.operationId)}</strong></button>\`
        : \`<strong>\${esc(step.dependencyAction)}</strong>\`}
      \${step.dependencyAction ? '<span class="badge badge-neutral">Dependency</span>'
        : external ? '<span class="badge badge-neutral">External provider</span>' : ""}
      \${scenarioStatusBadge(step.status)}
      \${step.httpStatus !== undefined ? \`<span class="muted">HTTP \${esc(step.httpStatus)}</span>\` : ""}
      <p>\${esc(step.expectation)}</p>
      \${step.note ? \`<p class="muted">\${esc(step.note)}</p>\` : ""}
    </li>\`).join("")}</ol>\`;
  }

  function getScenarioSteps(svc, scenario) {
    return scenario.steps.map((step) => ({
      step,
      external: isCrossProviderOperation(svc, svc.operations.find((op) => op.operationId === step.operationId)),
    }));
  }

  function renderScenarios(services) {
    const entries = services.flatMap((svc) => (svc.scenarios ?? []).map((scenario) => ({ svc, scenario })));
    document.getElementById("scenariosTabCount").textContent = String(entries.length);
    const list = document.getElementById("scenarioList");
    list.innerHTML = entries.map(({ svc, scenario }) => {
      const steps = getScenarioSteps(svc, scenario);
      const externalOnly = steps.length > 0 && steps.every(({ step, external }) => step.dependencyAction || external);
      const tag = steps.every(({ step }) => step.dependencyAction) ? "Dependency only"
        : steps.every(({ external }) => external) ? "External only" : "Dependencies / external";
      const open = scenarioOpenState.get(scenario) ?? !externalOnly;
      return \`<details class="scenario-card\${externalOnly ? " external-operation" : ""}"\${open ? " open" : ""}>
        <summary><strong>\${esc(scenario.name)}</strong>
          \${externalOnly ? \`<span class="badge badge-neutral">\${tag}</span>\` : ""}
          \${scenarioStatusBadge(scenario.status)}</summary>
        \${services.length > 1 ? \`<p class="muted">\${esc(svc.providerNamespace)} · \${esc(svc.apiVersion)} · \${esc(svc.dashboard?.runId || "Run ID not recorded")}</p>\` : ""}
        \${scenarioStepsHtml(svc, steps)}
      </details>\`;
    }).join("") || '<p class="muted">No scenario checks were recorded for the selected runs.</p>';
    list.querySelectorAll(".scenario-card").forEach((card, index) => {
      card.addEventListener("toggle", () => scenarioOpenState.set(entries[index].scenario, card.open));
    });
  }

  function scenarioTags(service, operationId) {
    return (service?.scenarios ?? []).flatMap((scenario, index) =>
      scenario.steps.some((step) => step.operationId === operationId)
        ? [\`<span class="source-ref-pill"><button type="button" class="source-ref-switch"
            data-open-scenario="\${index}" data-scenario-service="\${esc(service.serviceId)}">
            <span class="source-ref-role">Scenario</span><span>\${esc(scenario.name)}</span>
          </button></span>\`]
        : []).join("");
  }

  function populateDiscrepancyRuleOptions(services) {
    const select = document.getElementById("discRuleFilter");
    const prev = select.value;
    const rules = new Set();
    for (const s of services) {
      for (const d of s.discrepancies) {
        rules.add(d.ruleId);
      }
    }
    select.innerHTML =
      '<option value="all">All Rules</option>' +
      [...rules]
        .sort()
        .map((r) => \`<option value="\${esc(r)}">\${esc(r)}</option>\`)
        .join("");
    if ([...rules].includes(prev)) {
      select.value = prev;
    }
  }

  function getNormalizedSourceRefs(d) {
    const refs =
      Array.isArray(d.sourceRefs) && d.sourceRefs.length > 0
        ? d.sourceRefs
        : d.sourceLabel
          ? [
              {
                role: "operation",
                symbol: d.operationId,
                sourceLabel: d.sourceLabel,
                githubSourceUrl: d.githubSourceUrl,
              },
            ]
          : [];
    return refs.slice(0, 6);
  }

  function findDefaultSnippetIndex(refs) {
    const idx = refs.findIndex(
      (r) => r.snippet && Array.isArray(r.snippet.lines) && r.snippet.lines.length > 0,
    );
    return idx >= 0 ? idx : 0;
  }

  function renderSourceRefChipsHtml(d, groupId, activeIdx, service, linkOperation = false) {
    const refs = getNormalizedSourceRefs(d);
    const roleLabelMap = {
      definition: "Type Definition",
      property: "Property",
      operation: "Operation",
    };
    const hasAnySnippet = refs.some(
      (r) => r.snippet && Array.isArray(r.snippet.lines) && r.snippet.lines.length > 0,
    );
    const chipsHtml = refs
      .map((ref, idx) => {
        const role = ref.role || "operation";
        const roleLabel = roleLabelMap[role] || role;
        const url = safeHttpsUrl(ref.githubSourceUrl);
        const isActive = hasAnySnippet && idx === activeIdx;
        const hasSnippet = Boolean(
          ref.snippet && Array.isArray(ref.snippet.lines) && ref.snippet.lines.length > 0,
        );
        const label = \`<span class="source-ref-role">\${esc(roleLabel)}</span><code>\${esc(ref.symbol || d.operationId)}</code>\`;
        const opensOperation = role === "operation" && linkOperation;
        const snippetButton = hasSnippet && !opensOperation
          ? \`<button type="button" class="source-ref-switch" data-snippet-group="\${esc(groupId)}" data-snippet-idx="\${idx}" aria-pressed="\${isActive ? "true" : "false"}" title="Display \${esc(roleLabel)} TypeSpec snippet">\${label}</button>\`
          : "";
        const switchHtml = opensOperation
          ? \`<button type="button" class="source-ref-switch" data-disc-open-svc="\${esc(d.serviceId)}" data-disc-open-op="\${esc(d.operationId)}" title="Open operation details">\${label}</button>\`
          : snippetButton || \`<span class="source-ref-label">\${label}</span>\`;
        const fileLinkHtml = ref.sourceLabel
          ? url
            ? \`<a class="source-ref-file-link" href="\${esc(url)}" target="_blank" rel="noopener noreferrer" title="Open \${esc(ref.sourceLabel)} on GitHub">\${esc(ref.sourceLabel)} ↗</a>\`
            : \`<span class="source-ref-file-label">\${esc(ref.sourceLabel)}</span>\`
          : "";
        return \`<span class="source-ref-pill role-\${esc(role)}\${isActive && !opensOperation ? " active" : ""}">\${switchHtml}\${fileLinkHtml}</span>\`;
      })
      .join("");
    const tags = chipsHtml + scenarioTags(service, d.operationId);
    return tags ? \`<div class="source-refs-row">\${tags}</div>\` : "";
  }

  function renderSnippetInnerHtml(snippet) {
    if (!snippet || !Array.isArray(snippet.lines) || snippet.lines.length === 0) {
      return "";
    }
    const { startLine, highlightLine, lines } = snippet;
    const rowsHtml = lines
      .map((lineText, idx) => {
        const lineNum = Number(startLine) + idx;
        const isHl = lineNum === Number(highlightLine);
        return \`<div class="tsp-snippet-line\${isHl ? " highlight" : ""}"><span class="tsp-snippet-ln">\${lineNum}</span><span>\${esc(lineText)}</span></div>\`;
      })
      .join("");
    return \`<div class="tsp-snippet" aria-label="TypeSpec source excerpt">\${rowsHtml}</div>\`;
  }

  function renderTypeSpecSnippetHtml(d, groupId, activeIdx) {
    const refs = getNormalizedSourceRefs(d);
    const activeRef = refs[activeIdx];
    const inner = renderSnippetInnerHtml(activeRef?.snippet);
    if (!inner && !refs.some((r) => r.snippet && r.snippet.lines?.length > 0)) {
      return "";
    }
    return \`<div class="tsp-snippet-slot" data-snippet-slot="\${esc(groupId)}">\${inner}</div>\`;
  }

  function bindSourceRefSwitchers(rootEl, groupMap) {
    if (!rootEl) return;
    rootEl.querySelectorAll("[data-snippet-group]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const groupId = btn.getAttribute("data-snippet-group");
        const idx = Number(btn.getAttribute("data-snippet-idx"));
        const d = groupMap.get(groupId);
        if (!d || !Number.isInteger(idx)) return;
        const refs = getNormalizedSourceRefs(d);
        const chosen = refs[idx];
        const slot = rootEl.querySelector(\`[data-snippet-slot="\${CSS.escape(groupId)}"]\`);
        if (slot) {
          slot.innerHTML = renderSnippetInnerHtml(chosen?.snippet);
        }
        rootEl.querySelectorAll(\`[data-snippet-group="\${CSS.escape(groupId)}"]\`).forEach((b) => {
          const isMatch = Number(b.getAttribute("data-snippet-idx")) === idx;
          b.setAttribute("aria-pressed", isMatch ? "true" : "false");
          const pill = b.closest(".source-ref-pill");
          if (pill) {
            pill.classList.toggle("active", isMatch);
          }
        });
      });
    });
  }

  function findOperationByIds(serviceId, operationId) {
    const svc = state.bundle?.services?.find((s) => s.serviceId === serviceId);
    return svc?.operations?.find((o) => o.operationId === operationId) || null;
  }

  function normalizeJsonPointerPath(rawPath) {
    return String(rawPath || "")
      .replace(/^\\$\\.?/, "")
      .replace(/\\[(\\d+)\\]/g, ".$1")
      .replace(/\\.+/g, ".")
      .replace(/^\\.|\\.$/g, "");
  }

  function formatJsonLinesWithPaths(rootValue) {
    const out = [];
    const pushLine = (text, pathStr) => {
      const normalized = normalizeJsonPointerPath(pathStr);
      out.push({
        lineNum: out.length + 1,
        text,
        path: normalized,
        lowerPath: normalized.toLowerCase(),
      });
    };
    const isSimple = (v) =>
      v === null ||
      typeof v !== "object" ||
      (Array.isArray(v) ? v.length === 0 : Object.keys(v).length === 0);

    const walk = (val, currentPath, indent, keyPrefix, trailingComma) => {
      if (isSimple(val)) {
        const serialized =
          val === undefined ? "null" : Array.isArray(val) ? "[]" : typeof val === "object" && val !== null ? "{}" : JSON.stringify(val);
        pushLine(\`\${indent}\${keyPrefix}\${serialized}\${trailingComma}\`, currentPath);
        return;
      }
      if (Array.isArray(val)) {
        pushLine(\`\${indent}\${keyPrefix}[\`, currentPath);
        for (let i = 0; i < val.length; i++) {
          const childPath = currentPath ? \`\${currentPath}.\${i}\` : String(i);
          const comma = i < val.length - 1 ? "," : "";
          walk(val[i], childPath, \`\${indent}  \`, "", comma);
        }
        pushLine(\`\${indent}]\${trailingComma}\`, "");
        return;
      }
      const entries = Object.entries(val).filter(([, v]) => v !== undefined);
      if (entries.length === 0) {
        pushLine(\`\${indent}\${keyPrefix}{}\${trailingComma}\`, currentPath);
        return;
      }
      pushLine(\`\${indent}\${keyPrefix}{\`, currentPath);
      for (let i = 0; i < entries.length; i++) {
        const [k, v] = entries[i];
        const childPath = currentPath ? \`\${currentPath}.\${k}\` : k;
        const comma = i < entries.length - 1 ? "," : "";
        walk(v, childPath, \`\${indent}  \`, \`\${JSON.stringify(k)}: \`, comma);
      }
      pushLine(\`\${indent}}\${trailingComma}\`, "");
    };

    walk(rootValue, "", "", "", "");
    return out;
  }

  function resolveDiscrepancyExampleTargets(d, exampleContent) {
    if (!d || !exampleContent || typeof exampleContent !== "object") {
      return [];
    }
    const responsesObj =
      exampleContent.responses && typeof exampleContent.responses === "object"
        ? exampleContent.responses
        : {};
    const availableStatuses = Object.keys(responsesObj);
    const ev = d.evidence && typeof d.evidence === "object" ? d.evidence : {};

    let statusCandidate =
      ev.statusCode ?? ev.initialStatus ?? ev.actualStatusCode ?? ev.status ?? null;
    if (statusCandidate === null || statusCandidate === undefined) {
      const m =
        String(d.specExpectation || "").match(/(?:HTTP|on)\\s+(\\d{3})\\b/i) ||
        String(d.summary || "").match(/(?:HTTP|on)\\s+(\\d{3})\\b/i);
      if (m) statusCandidate = m[1];
    }
    const statusStr = statusCandidate !== null && statusCandidate !== undefined ? String(statusCandidate) : null;
    const targetStatuses =
      statusStr && availableStatuses.includes(statusStr)
        ? [statusStr]
        : availableStatuses.length > 0
          ? availableStatuses
          : statusStr
            ? [statusStr]
            : [];

    const paramsObj =
      exampleContent.parameters && typeof exampleContent.parameters === "object"
        ? exampleContent.parameters
        : {};
    const bodyParamKey = Object.keys(paramsObj).find(
      (k) => paramsObj[k] && typeof paramsObj[k] === "object" && !Array.isArray(paramsObj[k]),
    );

    const targets = [];
    const seen = new Set();
    const addTarget = (pathStr, caseInsensitive = false) => {
      const norm = normalizeJsonPointerPath(pathStr);
      if (!norm) return;
      const key = \`\${caseInsensitive ? norm.toLowerCase() : norm}::\${caseInsensitive}\`;
      if (seen.has(key)) return;
      seen.add(key);
      targets.push({ path: norm, lowerPath: norm.toLowerCase(), caseInsensitive });
    };

    const rule = d.ruleId;
    if (rule === "SCHEMA-RESPONSE-DRIFT") {
      const issues = Array.isArray(ev.issues) ? ev.issues : [];
      if (issues.length > 0) {
        for (const issue of issues) {
          const rawP = normalizeJsonPointerPath(issue?.path);
          if (!rawP) continue;
          for (const st of targetStatuses) {
            if (rawP === "response.body") {
              addTarget(\`responses.\${st}.body\`);
            } else if (rawP.startsWith("response.body.")) {
              addTarget(\`responses.\${st}.body.\${rawP.slice("response.body.".length)}\`);
            } else if (rawP === "response.headers") {
              addTarget(\`responses.\${st}.headers\`);
            } else if (rawP.startsWith("response.headers.")) {
              addTarget(\`responses.\${st}.headers.\${rawP.slice("response.headers.".length)}\`, true);
            } else if (rawP.startsWith("request.body.") && bodyParamKey) {
              addTarget(\`parameters.\${bodyParamKey}.\${rawP.slice("request.body.".length)}\`);
            } else {
              addTarget(\`responses.\${st}.body.\${rawP}\`);
            }
          }
        }
      } else {
        for (const st of targetStatuses) {
          addTarget(\`responses.\${st}.body\`);
        }
      }
    } else if (rule === "LRO-HEADER-DRIFT" || rule === "LRO-UNDECLARED") {
      const pollingOrder = ["azure-asyncoperation", "operation-location", "location"];
      const declaredLower = Array.isArray(ev.declaredHeaders)
        ? ev.declaredHeaders.map((h) => String(h).toLowerCase())
        : [];
      for (const st of targetStatuses) {
        const hdrs =
          responsesObj[st] && typeof responsesObj[st].headers === "object" && responsesObj[st].headers
            ? responsesObj[st].headers
            : null;
        let matchedAny = false;
        if (hdrs) {
          const lowerKeys = Object.keys(hdrs).map((k) => k.toLowerCase());
          // Prioritize unexpected polling header first, then any present polling header.
          const prioritized = [
            ...pollingOrder.filter((h) => lowerKeys.includes(h) && !declaredLower.includes(h)),
            ...pollingOrder.filter((h) => lowerKeys.includes(h)),
          ];
          for (const h of prioritized) {
            addTarget(\`responses.\${st}.headers.\${h}\`, true);
            matchedAny = true;
            if (rule === "LRO-HEADER-DRIFT") break;
          }
          if (!matchedAny) {
            addTarget(\`responses.\${st}.headers\`);
            matchedAny = true;
          }
        }
        if (rule === "LRO-UNDECLARED") {
          const bodyObj = responsesObj[st]?.body;
          if (bodyObj && typeof bodyObj === "object" && bodyObj.properties?.provisioningState !== undefined) {
            addTarget(\`responses.\${st}.body.properties.provisioningState\`);
            matchedAny = true;
          }
        }
        if (!matchedAny) {
          addTarget(\`responses.\${st}\`);
        }
      }
    } else if (rule === "STATUS-CODE-DRIFT") {
      for (const st of targetStatuses) {
        addTarget(\`responses.\${st}\`);
      }
    } else if (rule === "PAGEABLE-CONTRACT-DRIFT") {
      const itemName = ev.declaredPageable?.itemName || "value";
      for (const st of targetStatuses) {
        const bodyObj = responsesObj[st]?.body;
        if (bodyObj && typeof bodyObj === "object" && "nextLink" in bodyObj) {
          addTarget(\`responses.\${st}.body.nextLink\`);
        } else if (bodyObj && typeof bodyObj === "object" && itemName in bodyObj) {
          addTarget(\`responses.\${st}.body.\${itemName}\`);
        } else {
          addTarget(\`responses.\${st}.body\`);
        }
      }
    } else if (rule === "PROVISIONING-STATE-DRIFT") {
      for (const st of targetStatuses) {
        addTarget(\`responses.\${st}.body.properties.provisioningState\`);
      }
    } else if (rule === "ROUNDTRIP-MUTABILITY-DRIFT") {
      const dropped = Array.isArray(ev.droppedProperties) ? ev.droppedProperties : [];
      for (const prop of dropped) {
        if (bodyParamKey) {
          addTarget(\`parameters.\${bodyParamKey}.\${prop}\`);
        }
        for (const st of targetStatuses) {
          addTarget(\`responses.\${st}.body.\${prop}\`);
        }
      }
    }

    return targets;
  }

  function centerPinnedLineInCodeBox(codeBox, pinnedIdx = 0) {
    if (!codeBox) return;
    const pinnedEls = [...codeBox.querySelectorAll(".json-line.highlight")];
    if (pinnedEls.length === 0) return;
    const target = pinnedEls[pinnedIdx % pinnedEls.length];
    const targetTop = Math.max(
      0,
      target.offsetTop - Math.round((codeBox.clientHeight - target.offsetHeight) / 2),
    );
    codeBox.scrollTop = targetTop;
  }

  function centerPinnedLinesInPanel(panelEl) {
    if (!panelEl) return;
    panelEl.querySelectorAll(".json-code-view.has-pinned").forEach((codeBox) => {
      centerPinnedLineInCodeBox(codeBox, 0);
    });
  }

  function renderInlineExamplesHtml(examples, discrepancy) {
    return examples
      .map((ex, exIdx) => {
        const obsCodes =
          Array.isArray(ex.observedStatusCodes) && ex.observedStatusCodes.length > 0
            ? ex.observedStatusCodes.join(", ")
            : "";
        const oavBadge =
          ex.oavComplete === false
            ? \`<span class="badge badge-neutral">Wire-Subset\${obsCodes ? \` [\${esc(obsCodes)}]\` : ""}</span>\`
            : obsCodes
              ? \`<span class="badge badge-passed">OAV-Complete [\${esc(obsCodes)}]</span>\`
              : "";
        const lines = formatJsonLinesWithPaths(ex.content);
        const targets = resolveDiscrepancyExampleTargets(discrepancy, ex.content);
        const pinnedLines = [];
        const rowsHtml = lines
          .map((ln) => {
            const isPinned =
              ln.path.length > 0 &&
              targets.some((t) =>
                t.caseInsensitive ? ln.lowerPath === t.lowerPath : ln.path === t.path,
              );
            if (isPinned) {
              pinnedLines.push({ lineNum: ln.lineNum, path: ln.path });
            }
            return \`<div class="json-line\${isPinned ? " highlight" : ""}" data-json-line="\${ln.lineNum}"><span class="json-ln">\${ln.lineNum}</span><span>\${esc(ln.text)}</span></div>\`;
          })
          .join("");
        const pinSummary =
          pinnedLines.length > 0
            ? \`<button type="button" class="pin-jump-btn" data-pin-jump="\${exIdx}" data-pin-cursor="0" title="Center pinned discrepancy line in view">Pinned: L\${pinnedLines[0].lineNum}\${pinnedLines.length > 1 ? \` (+\${pinnedLines.length - 1})\` : ""} · <code>\${esc(pinnedLines[0].path)}</code></button>\`
            : "";
        return \`
          <div class="disc-inline-example-item" data-example-item="\${exIdx}">
            <div class="disc-inline-example-header">
              <span>Redacted Live Example: <code>\${esc(ex.name)}.json</code></span>
              <span class="disc-inline-example-badges">\${pinSummary}\${oavBadge}</span>
            </div>
            <div class="json-code-view\${pinnedLines.length > 0 ? " has-pinned" : ""}" aria-label="Redacted live example JSON">\${rowsHtml}</div>
          </div>
        \`;
      })
      .join("");
  }

  function renderAiReview(review) {
    const labels = new Map([
      ["confirmed", "Confirmed"],
      ["expected behavior", "Expected behavior"],
      ["needs investigation", "Needs investigation"],
    ]);
    const disposition = labels.get(review?.disposition);
    const source = safeHttpsUrl(review?.sourceUrl);
    return \`<section class="disc-ai-review" aria-label="AI review">
      <div><strong>AI review</strong> <span class="badge badge-neutral">\${esc(disposition ?? "Not yet reviewed")}</span></div>
      \${disposition ? \`<p>\${esc(review.rationale)}</p>
        \${review.nextStep ? \`<p><strong>Suggested next step:</strong> \${esc(review.nextStep)}</p>\` : ""}
        \${source ? \`<a href="\${esc(source)}" target="_blank" rel="noopener noreferrer">Review source ↗</a>\` : ""}\` : ""}
    </section>\`;
  }

  function renderDiscrepancies(services) {
    const catSelect = document.getElementById("discCategoryFilter");
    const previousCategory = catSelect.value;
    const ruleFilter = document.getElementById("discRuleFilter").value;
    const sevFilter = document.getElementById("discSeverityFilter").value;

    const catCounts = new Map(API_QUALITY_CATEGORY_ORDER.map((category) => [category, 0]));
    const matches = [];
    for (const s of services) {
      for (const d of s.discrepancies) {
        const cat = d.category || "Inconsistency Between API Behavior and API Spec";
        if (ruleFilter !== "all" && d.ruleId !== ruleFilter) continue;
        if (sevFilter !== "all" && d.severity !== sevFilter) continue;
        catCounts.set(cat, (catCounts.get(cat) ?? 0) + 1);
        matches.push({ category: cat, discrepancy: d });
      }
    }

    const categories = [...catCounts].filter(([, count]) => count > 0);
    const categoryFilter = catCounts.get(previousCategory) > 0 ? previousCategory : "all";
    catSelect.innerHTML = '<option value="all">All API Quality Categories</option>' +
      categories.map(([category]) => \`<option value="\${esc(category)}">\${esc(category)}</option>\`).join("");
    catSelect.value = categoryFilter;
    const list = matches
      .filter(({ category }) => categoryFilter === "all" || category === categoryFilter)
      .map(({ discrepancy }) => discrepancy);

    const catCardsEl = document.getElementById("discCategoryCards");
    if (catCardsEl) {
      catCardsEl.classList.toggle("hidden", categories.length === 0);
      catCardsEl.innerHTML = categories
        .map(([catName, count]) => {
          const isActive = categoryFilter === catName;
          return \`
            <button
              type="button"
              class="cat-card \${isActive ? "active" : ""}"
              data-disc-cat="\${esc(catName)}"
              aria-pressed="\${isActive ? "true" : "false"}"
            >
              <div class="cat-card-label">\${esc(catName)}</div>
              <div class="cat-card-count">\${Number(count) || 0}</div>
            </button>
          \`;
        })
        .join("");
      catCardsEl.querySelectorAll("[data-disc-cat]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const clicked = btn.getAttribute("data-disc-cat");
          if (catSelect) {
            catSelect.value = catSelect.value === clicked ? "all" : clicked;
          }
          resetPaginationPages("discrepancies");
          renderDiscrepancies(getScopedServices());
        });
      });
    }

    document.getElementById("discTabCount").textContent = String(list.length);
    const container = document.getElementById("discrepanciesList");
    const pageMeta = paginateItems(list, "discrepancies");
    renderPaginationBar("discrepanciesPagination", "discrepancies", pageMeta, () =>
      renderDiscrepancies(getScopedServices()),
    );
    if (list.length === 0) {
      container.innerHTML =
        '<div class="muted">No behavioral discrepancies detected for the selected service/filter scope.</div>';
      return;
    }

    const snippetGroupMap = new Map();
    const serviceById = new Map(services.map((service) => [service.serviceId, service]));
    container.innerHTML = pageMeta.pageItems
      .map((d, idx) => {
        const groupId = \`disc-page-\${pageMeta.page}-\${idx}\`;
        snippetGroupMap.set(groupId, d);
        const refs = getNormalizedSourceRefs(d);
        const defaultIdx = findDefaultSnippetIndex(refs);
        const cat = d.category || "Inconsistency Between API Behavior and API Spec";
        const catBadge = d.category
          ? \`<span class="badge badge-category">\${esc(d.category)}</span>\`
          : "";
        const sourceRefsHtml = renderSourceRefChipsHtml(d, groupId, defaultIdx, serviceById.get(d.serviceId), true);
        const snippetHtml = renderTypeSpecSnippetHtml(d, groupId, defaultIdx);
        const isInconsistency = cat === "Inconsistency Between API Behavior and API Spec";
        const op = isInconsistency ? findOperationByIds(d.serviceId, d.operationId) : null;
        const examples = op && Array.isArray(op.examples) ? op.examples : [];
        let liveBoxHtml;
        if (isInconsistency && examples.length > 0) {
          liveBoxHtml = \`
            <div
              class="disc-box disc-box-interactive"
              data-live-example-toggle="\${idx}"
              role="button"
              tabindex="0"
              aria-expanded="false"
              title="Click to show or hide redacted live example"
            >
              <div class="disc-box-header">
                <span class="mini-metric-label">Actual Live Wire Behavior</span>
                <span class="disc-live-toggle-hint" data-toggle-hint>Show redacted example ▾</span>
              </div>
              <div>\${esc(d.actualWireBehavior)}</div>
              <div class="disc-inline-example hidden" data-live-example-panel>
                \${renderInlineExamplesHtml(examples, d)}
              </div>
            </div>
          \`;
        } else if (isInconsistency && op) {
          liveBoxHtml = \`
            <div
              class="disc-box disc-box-interactive"
              data-disc-open-svc="\${esc(d.serviceId)}"
              data-disc-open-op="\${esc(d.operationId)}"
              role="button"
              tabindex="0"
              title="Open sanitized wire trace for this operation"
            >
              <div class="disc-box-header">
                <span class="mini-metric-label">Actual Live Wire Behavior</span>
                <span class="disc-live-toggle-hint">Inspect wire trace ↗</span>
              </div>
              <div>\${esc(d.actualWireBehavior)}</div>
            </div>
          \`;
        } else {
          liveBoxHtml = \`
            <div class="disc-box">
              <div class="mini-metric-label">Actual Live Wire Behavior</div>
              <div>\${esc(d.actualWireBehavior)}</div>
            </div>
          \`;
        }
        return \`
          <article class="disc-card \${esc(d.severity)}">
            <div class="disc-header">
              <div>
                <span class="badge badge-\${esc(d.severity)}">\${d.severity === "blocking" ? "ERROR" : esc(String(d.severity).toUpperCase())}</span>
                \${catBadge}
                <strong><code>\${esc(d.ruleId)}</code></strong> —
                <button type="button" class="op-link-btn" data-disc-open-svc="\${esc(d.serviceId)}" data-disc-open-op="\${esc(d.operationId)}" title="Inspect live wire exchanges and example"><code>\${esc(d.operationId)}</code></button>
              </div>
              <span class="version-tag">\${esc(d.providerNamespace)} @ \${esc(d.apiVersion)}</span>
            </div>
            <div><strong>\${esc(d.summary)}</strong></div>
            \${sourceRefsHtml}
            <div class="disc-grid">
              <div class="disc-box">
                <div class="mini-metric-label">TypeSpec Expectation</div>
                <div>\${esc(d.specExpectation)}</div>
                \${snippetHtml}
              </div>
              \${liveBoxHtml}
            </div>
            \${renderAiReview(d.aiReview)}
          </article>
        \`;
      })
      .join("");

    bindSourceRefSwitchers(container, snippetGroupMap);

    container.querySelectorAll("[data-live-example-toggle]").forEach((box) => {
      const toggle = () => {
        const panel = box.querySelector("[data-live-example-panel]");
        const hint = box.querySelector("[data-toggle-hint]");
        if (!panel) return;
        const willExpand = panel.classList.contains("hidden");
        panel.classList.toggle("hidden", !willExpand);
        box.classList.toggle("expanded", willExpand);
        box.setAttribute("aria-expanded", willExpand ? "true" : "false");
        if (hint) {
          hint.textContent = willExpand
            ? "Hide redacted example ▴"
            : "Show redacted example ▾";
        }
        if (willExpand) {
          requestAnimationFrame(() => centerPinnedLinesInPanel(panel));
        }
      };
      box.querySelectorAll("[data-pin-jump]").forEach((jumpBtn) => {
        jumpBtn.addEventListener("click", (evt) => {
          evt.stopPropagation();
          const item = jumpBtn.closest("[data-example-item]");
          const codeBox = item?.querySelector(".json-code-view");
          if (!codeBox) return;
          const pinnedCount = codeBox.querySelectorAll(".json-line.highlight").length;
          if (pinnedCount === 0) return;
          const cur = Number(jumpBtn.getAttribute("data-pin-cursor") || "0");
          const next = pinnedCount > 1 ? (cur + 1) % pinnedCount : 0;
          jumpBtn.setAttribute("data-pin-cursor", String(next));
          centerPinnedLineInCodeBox(codeBox, next);
        });
      });
      box.addEventListener("click", (evt) => {
        if (evt.target instanceof Element && evt.target.closest("[data-live-example-panel]")) {
          return;
        }
        const sel = window.getSelection ? window.getSelection() : null;
        if (sel && sel.toString().length > 0) {
          return;
        }
        toggle();
      });
      box.addEventListener("keydown", (evt) => {
        if (evt.target !== box) return;
        if (evt.key === "Enter" || evt.key === " ") {
          evt.preventDefault();
          toggle();
        }
      });
    });

    container.querySelectorAll("[data-disc-open-op]").forEach((el) => {
      const open = () => {
        openOperationDrawer(
          el.getAttribute("data-disc-open-svc"),
          el.getAttribute("data-disc-open-op"),
          el,
        );
      };
      el.addEventListener("click", open);
      if (el.tagName !== "BUTTON") {
        el.addEventListener("keydown", (evt) => {
          if (evt.key === "Enter" || evt.key === " ") {
            evt.preventDefault();
            open();
          }
        });
      }
    });
  }

  function setBackgroundInert(inert) {
    for (const sel of ["header.topbar", "#mainContainer"]) {
      const el = document.querySelector(sel);
      if (!el) continue;
      if (inert) {
        el.inert = true;
        el.setAttribute("inert", "");
        el.setAttribute("aria-hidden", "true");
      } else {
        el.inert = false;
        el.removeAttribute("inert");
        el.removeAttribute("aria-hidden");
      }
    }
  }

  function getDrawerFocusableElements() {
    const drawer = document.getElementById("detailDrawer");
    if (!drawer || drawer.classList.contains("hidden")) {
      return [];
    }
    return [...drawer.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')];
  }

  function openOperationDrawer(serviceId, operationId, triggerEl, findingIndex, probeSequence) {
    const svc = state.bundle.services.find((s) => s.serviceId === serviceId);
    const op = svc?.operations.find((o) => o.operationId === operationId);
    if (!svc || !op) return;
    rememberDrawerView(triggerEl);

    document.getElementById("drawerServiceLabel").textContent =
      \`\${svc.providerNamespace} (\${svc.apiVersion})\`;
    document.getElementById("drawerOpTitle").textContent = op.operationId;

    const jsonBlock = (value) => \`<pre class="code-pre">\${esc(JSON.stringify(value ?? null, null, 2))}</pre>\`;
    const payloads = getRequestPayloads(op);
    const payloadHtml = payloads.length
      ? payloads.map(({ name, parameters, responses, fromExample, succeeded, sequence }) =>
          \`<details class="drawer-evidence"\${sequence !== undefined && sequence === probeSequence ? ' open data-selected-probe="true"' : ""}><summary>\${esc(name)}\${fromExample ? " · From generated example" : succeeded === false ? " · Probe failed" : ""}</summary>
            <div class="payload-pair"><div><strong>Request parameters and body</strong>\${jsonBlock(parameters)}</div>
              <div><strong>\${fromExample ? "Responses" : "Initial and last observed responses"}</strong>\${jsonBlock(responses)}</div></div></details>\`
        ).join("")
      : '<p class="muted">No sanitized request and response payloads are available.</p>';

    const opDiscrepancies = svc.discrepancies.filter((d, index) =>
      d.operationId === op.operationId && (findingIndex === undefined || index === findingIndex));
    const wireHtml =
      Array.isArray(op.wireSteps) && op.wireSteps.length > 0
        ? \`
          <h4>Wire HTTP Exchanges (\${op.wireSteps.length})</h4>
          <div class="table-wrap" style="margin-bottom:18px">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Step</th>
                  <th>Verb</th>
                  <th>Status</th>
                  <th>Duration</th>
                  <th>Sanitized Target Path</th>
                </tr>
              </thead>
              <tbody>
                \${op.wireSteps
                  .map(
                    (ws) => \`
                    <tr>
                      <td><span class="badge badge-neutral">\${esc(ws.step)}</span></td>
                      <td><span class="verb verb-\${esc(ws.method)}">\${esc(ws.method)}</span></td>
                      <td><strong>HTTP \${Number(ws.status)}</strong></td>
                      <td>\${Number(ws.durationMs) || 0} ms</td>
                      <td><code class="route-code">\${esc(ws.sanitizedUrl)}</code></td>
                    </tr>
                  \`,
                  )
                  .join("")}
              </tbody>
            </table>
          </div>
        \`
        : "";

    const exampleEntries = getOperationExamples(op).filter((entry) => entry.label !== "Generated from live response");
    const exampleHtml =
      exampleEntries.map(({ name, file, label, content }) => \`
        <details class="drawer-evidence"><summary>\${esc(name)} · \${esc(label)}</summary>
          \${file ? \`<p><code>\${esc(file)}</code></p>\` : ""}
          \${content ? jsonBlock(content) : ""}
        </details>\`
      ).join("") + (op.examples.length > 0
        ? op.examples.map((ex) => {
              const obsCodes =
                Array.isArray(ex.observedStatusCodes) && ex.observedStatusCodes.length > 0
                  ? ex.observedStatusCodes.join(", ")
                  : "";
              const missingCodes =
                Array.isArray(ex.missingDeclaredStatusCodes) &&
                ex.missingDeclaredStatusCodes.length > 0
                  ? ex.missingDeclaredStatusCodes.join(", ")
                  : "";
              const oavBadge =
                ex.oavComplete === false
                  ? \`<span class="badge badge-neutral" title="\${esc((ex.oavIssues || []).join(" "))}">Wire-Subset [\${esc(obsCodes || "partial")}]\${missingCodes ? \` · missing declared [\${esc(missingCodes)}]\` : ""}</span>\`
                  : obsCodes
                    ? \`<span class="badge badge-passed">OAV-Complete [\${esc(obsCodes)}]</span>\`
                    : "";
              return \`
                <details class="drawer-evidence"><summary>Generated from live response: <code>\${esc(ex.name)}.json</code> \${oavBadge}</summary>
                  \${jsonBlock(ex.content)}
                </details>
              \`;
            })
            .join("")
        : exampleEntries.length ? "" : '<p class="muted">No examples available for this operation.</p>');

    const drawerSnippetGroupMap = new Map();
    const discHtml =
      opDiscrepancies.length > 0
        ? \`
          <h4>\${findingIndex === undefined ? \`Detected Discrepancies (\${opDiscrepancies.length})\` : "Selected discrepancy"}</h4>
          \${opDiscrepancies
            .map((d, idx) => {
              const groupId = \`drawer-disc-\${idx}\`;
              drawerSnippetGroupMap.set(groupId, d);
              const refs = getNormalizedSourceRefs(d);
              const defaultIdx = findDefaultSnippetIndex(refs);
              return \`
              <div class="disc-card \${esc(d.severity)}" style="margin-bottom:10px">
                \${d.category ? \`<span class="badge badge-category">\${esc(d.category)}</span> \` : ""}
                <strong><code>\${esc(d.ruleId)}</code></strong>: \${esc(d.summary)}
                \${renderSourceRefChipsHtml(d, groupId, defaultIdx, svc)}
                \${renderTypeSpecSnippetHtml(d, groupId, defaultIdx)}
                <div class="muted" style="margin-top:6px">Live: \${esc(d.actualWireBehavior)}</div>
                \${renderAiReview(d.aiReview)}
              </div>
            \`;
            })
            .join("")}
        \`
        : "";

    document.getElementById("drawerBody").innerHTML = \`
      <div style="margin-bottom:14px">
        <span class="verb verb-\${esc(op.method)}">\${esc(op.method)}</span>
        <code class="route-code">\${esc(op.pathTemplate)}</code>
      </div>
      <div class="service-metrics" style="margin-bottom:16px">
        <div class="mini-metric">
          <div class="mini-metric-label">Execution Status</div>
          <div class="mini-metric-val">\${statusBadgeHtml(op.status)} \${op.lastHttpStatus ? \`HTTP \${Number(op.lastHttpStatus)}\` : ""}</div>
        </div>
        <div class="mini-metric">
          <div class="mini-metric-label">Wire LRO State</div>
          <div class="mini-metric-val">\${op.observedLro?.detected ? \`\${Number(op.observedLro.pollCount) || 0} polls\` : "Sync"}</div>
          <div class="mini-metric-sub">\${esc(op.observedLro?.pollingHeaderUsed || op.phase)}</div>
        </div>
      </div>
      \${op.blockerReason ? \`<div class="disc-card blocking" style="margin-bottom:14px"><strong>Blocker:</strong> \${esc(op.blockerReason)}</div>\` : ""}
      \${discHtml}
      \${wireHtml}
      <h4>Sanitized request and response payloads</h4>
      \${payloadHtml}
      <h4>Examples</h4>
      \${exampleHtml}
    \`;

    bindSourceRefSwitchers(document.getElementById("drawerBody"), drawerSnippetGroupMap);
    showOperationDrawer();
  }

  function rememberDrawerView(trigger) {
    const body = document.getElementById("drawerBody");
    if (body.contains(trigger)) {
      state.drawerHistory.push({
        nodes: [...body.childNodes],
        title: document.getElementById("drawerOpTitle").textContent,
        service: document.getElementById("drawerServiceLabel").textContent,
        scrollTop: body.scrollTop,
        trigger,
      });
    } else {
      state.lastDrawerTrigger = trigger;
      state.drawerHistory.length = 0;
    }
  }

  function openScenarioDrawer(serviceId, index, trigger) {
    const svc = state.bundle.services.find((service) => service.serviceId === serviceId);
    const scenario = svc?.scenarios?.[index];
    if (!scenario) return;
    rememberDrawerView(trigger);
    document.getElementById("drawerServiceLabel").textContent = svc.providerNamespace + " (" + svc.apiVersion + ")";
    document.getElementById("drawerOpTitle").textContent = scenario.name;
    document.getElementById("drawerBody").innerHTML =
      \`<section class="scenario-card">\${scenarioStatusBadge(scenario.status)}
        \${scenarioStepsHtml(svc, getScenarioSteps(svc, scenario))}</section>\`;
    showOperationDrawer();
  }

  function showOperationDrawer() {
    setBackgroundInert(true);
    document.body.classList.add("drawer-open");
    document.getElementById("drawerBackdrop").classList.remove("hidden");
    document.getElementById("detailDrawer").classList.remove("hidden");
    document.getElementById("backDrawerBtn").classList.toggle("hidden", !state.drawerHistory.length);
    const closeBtn = document.getElementById("closeDrawerBtn");
    if (closeBtn && typeof closeBtn.focus === "function") {
      closeBtn.focus({ preventScroll: true });
    }
    document.getElementById("drawerBody").scrollTop = 0;
  }

  function closeDrawer() {
    state.drawerHistory.length = 0;
    document.getElementById("drawerBackdrop").classList.add("hidden");
    document.getElementById("detailDrawer").classList.add("hidden");
    setBackgroundInert(false);
    document.body.classList.remove("drawer-open");
    if (state.lastDrawerTrigger && typeof state.lastDrawerTrigger.focus === "function") {
      state.lastDrawerTrigger.focus({ preventScroll: true });
      state.lastDrawerTrigger = null;
    }
  }

  function updateActiveTabVisibility() {
    document.querySelectorAll(".tab").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-tab") === state.activeTab);
      btn.setAttribute("aria-selected", String(btn.getAttribute("data-tab") === state.activeTab));
    });
    document.getElementById("tab-overview").classList.toggle("hidden", state.activeTab !== "overview");
    document
      .getElementById("tab-operations")
      .classList.toggle("hidden", state.activeTab !== "operations");
    document
      .getElementById("tab-discrepancies")
      .classList.toggle("hidden", state.activeTab !== "discrepancies");
    document.getElementById("tab-scenarios").classList.toggle("hidden", state.activeTab !== "scenarios");

    document
      .getElementById("operationsFilters")
      .classList.toggle("hidden", state.activeTab !== "operations");
    document
      .getElementById("discrepanciesFilters")
      .classList.toggle("hidden", state.activeTab !== "discrepancies");
  }

  function renderAll() {
    const scoped = getScopedServices();
    renderServicesGrid();
    renderOverview(scoped);
    populateDiscrepancyRuleOptions(scoped);
    renderOperationsTable(scoped);
    renderDiscrepancies(scoped);
    renderScenarios(scoped);
    updateActiveTabVisibility();
  }

  async function bootstrap() {
    try {
      let data = window.__ARM_BLACKBOX_PORTAL_DATA__ || null;
      if (!data) {
        const resp = await fetch("./assets/portal-data.json");
        if (!resp.ok) {
          throw new Error(\`HTTP \${resp.status}\`);
        }
        data = await resp.json();
      }

      state.bundle = data;
      const customEndpoints = [
        ...new Set(
          (data.services || [])
            .map((s) => s.armBaseUrl)
            .filter((u) => u && u.toLowerCase() !== "https://management.azure.com"),
        ),
      ];
      document.getElementById("envPill").textContent =
        customEndpoints.length === 1
          ? \`Target Endpoint: \${customEndpoints[0]}\`
          : customEndpoints.length > 1
            ? \`Custom / Canary Endpoints (\${customEndpoints.length})\`
            : "Target Endpoint: https://management.azure.com";
      document.getElementById("generatedAtLabel").textContent = \`Report generated \${String(
        data.generatedAt || "",
      )
        .replace("T", " ")
        .slice(
          0,
          19,
        )} UTC · Click any operation row to inspect wire exchanges & sanitized live examples\`;

      document.getElementById("loadingState").classList.add("hidden");
      document.getElementById("dashboardContent").classList.remove("hidden");
      renderAll();
    } catch (err) {
      document.getElementById("loadingState").innerHTML =
        \`<p style="color:#b91c1c">Failed to load local blackbox report: \${esc(err?.message || err)}</p>\`;
    }
  }

  document.getElementById("selectAllServicesBtn").addEventListener("click", () => {
    state.selectedServiceId = "all";
    resetPaginationPages();
    renderAll();
  });

  document.querySelectorAll(".tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeTab = btn.getAttribute("data-tab");
      updateActiveTabVisibility();
      scrollToReportTabs();
    });
  });

  function scrollToReportTabs() {
    const tabs = document.querySelector(".tabs-bar");
    if (tabs.getBoundingClientRect().top < 0) {
      tabs.scrollIntoView({ block: "start" });
    }
  }

  for (const id of ["discrepanciesList", "drawerBody", "scenarioList"]) {
    document.getElementById(id).addEventListener("click", (event) => {
      const button = event.target.closest("[data-open-scenario]");
      if (button) {
        openScenarioDrawer(button.dataset.scenarioService, Number(button.dataset.openScenario), button);
        return;
      }
      const step = event.target.closest("[data-scenario-operation]");
      if (step) openOperationDrawer(
        step.dataset.scenarioService, step.dataset.scenarioOperation, step, undefined,
        step.dataset.scenarioProbe === undefined ? undefined : Number(step.dataset.scenarioProbe),
      );
    });
  }

  function showFilteredDetails(tab, filter) {
    if (tab === "operations") {
      document.getElementById("opSearchInput").value = "";
      document.getElementById("opMethodFilter").value = "all";
      document.getElementById("opStatusFilter").value = filter;
    } else {
      document.getElementById("discCategoryFilter").value = "all";
      document.getElementById("discRuleFilter").value = "all";
      document.getElementById("discSeverityFilter").value = filter;
    }
    state.activeTab = tab;
    resetPaginationPages(tab);
    renderAll();
    document.querySelector(\`.tab[data-tab="\${tab}"]\`).focus({ preventScroll: true });
    scrollToReportTabs();
  }

  document.getElementById("overviewHighlights").addEventListener("click", (event) => {
    const item = event.target.closest("[data-priority-operation]");
    if (item) {
      openOperationDrawer(
        item.dataset.priorityService,
        item.dataset.priorityOperation,
        item,
        item.dataset.priorityFinding === undefined ? undefined : Number(item.dataset.priorityFinding),
      );
      return;
    }
    const button = event.target.closest("[data-overview-tab]");
    if (button) showFilteredDetails(button.dataset.overviewTab, button.dataset.overviewFilter);
  });

  const sortButtons = document.querySelectorAll("[data-op-sort]");
  sortButtons.forEach((button) => {
    button.addEventListener("click", () => {
      const key = button.dataset.opSort;
      const descending = state.operationSort.key === key && !state.operationSort.descending;
      state.operationSort = { key, descending };
      sortButtons.forEach((other) => other.closest("th").removeAttribute("aria-sort"));
      button.closest("th").setAttribute("aria-sort", descending ? "descending" : "ascending");
      resetPaginationPages("operations");
      renderOperationsTable(getScopedServices());
    });
  });

  for (const id of [
    "opSearchInput",
    "opStatusFilter",
    "opMethodFilter",
    "discCategoryFilter",
    "discRuleFilter",
    "discSeverityFilter",
  ]) {
    document.getElementById(id).addEventListener("input", () => {
      resetPaginationPages();
      renderAll();
    });
    document.getElementById(id).addEventListener("change", () => {
      resetPaginationPages();
      renderAll();
    });
  }

  document.getElementById("backDrawerBtn").addEventListener("click", () => {
    const previous = state.drawerHistory.pop();
    if (!previous) return;
    const body = document.getElementById("drawerBody");
    document.getElementById("drawerOpTitle").textContent = previous.title;
    document.getElementById("drawerServiceLabel").textContent = previous.service;
    body.replaceChildren(...previous.nodes);
    document.getElementById("backDrawerBtn").classList.toggle("hidden", !state.drawerHistory.length);
    body.scrollTop = previous.scrollTop;
    previous.trigger.focus({ preventScroll: true });
  });
  document.getElementById("closeDrawerBtn").addEventListener("click", closeDrawer);
  document.getElementById("drawerBackdrop").addEventListener("click", closeDrawer);
  document.addEventListener("keydown", (ev) => {
    const drawer = document.getElementById("detailDrawer");
    if (!drawer || drawer.classList.contains("hidden")) {
      return;
    }
    if (ev.key === "Escape") {
      ev.preventDefault();
      closeDrawer();
      return;
    }
    if (ev.key === "Tab") {
      const focusable = getDrawerFocusableElements();
      if (focusable.length === 0) {
        ev.preventDefault();
        drawer.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (ev.shiftKey) {
        if (active === first || !drawer.contains(active)) {
          ev.preventDefault();
          last.focus();
        }
      } else if (active === last || !drawer.contains(active)) {
        ev.preventDefault();
        first.focus();
      }
    }
  });

  bootstrap();
})();
`;
