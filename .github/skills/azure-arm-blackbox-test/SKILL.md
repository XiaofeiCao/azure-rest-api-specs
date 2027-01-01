---
name: azure-arm-blackbox-test
description: 'Blackbox test Azure Resource Manager (ARM) TypeSpec specifications against live deployed Azure service behavior for a target api-version, drive stateful CRUD/action lifecycle probes toward 100% API coverage, detect wire-level discrepancies (such as undeclared LROs, missing polling headers, final-state-via mismatches, schema/mutability/paging drift) with exact .tsp:line provenance, and generate sanitized real-life TypeSpec examples. WHEN: "blackbox test ARM TypeSpec", "validate TypeSpec against live Azure service", "check if live service behavior matches TypeSpec", "detect undeclared LRO in live service", "generate live TypeSpec examples from real ARM service", "100% live API coverage test". DO NOT USE FOR: Swagger/OpenAPI-only specs without TypeSpec, editing or fixing TypeSpec (.tsp) definitions, static-only PR linting without live or recorded HTTP probing, data-plane-only custom auth APIs, or SDK package releases.'
license: MIT
metadata:
  author: Microsoft
  version: "0.2.0-typespec-native"
---

# Azure ARM TypeSpec Blackbox Testing & Live Example Generation

Verify that an existing ARM control-plane **TypeSpec** specification (`tspconfig.yaml` + `main.tsp` under `specification/<service>/resource-manager/**`) matches **actual deployed Azure service wire behavior** for a target `api-version`, drive stateful resource lifecycle execution toward **100% operation coverage**, and synthesize sanitized real-life TypeSpec example JSON files (`examples/<api-version>/*.json`).

## Core Design Principles

1. **Purely TypeSpec-Native (Zero Swagger / Zero OAV)**: Compiles `main.tsp` directly in-memory via `@typespec/compiler` (`noEmit: true`), projects to the target `api-version` via `@typespec/versioning`, extracts HTTP/LRO/paging/visibility/`@secret` contracts and `.tsp:line` provenance directly from the TypeSpec `Program`, and validates live wire payloads and generated examples directly against TypeSpec `Model`/`Union`/`Enum`/`Scalar` types. Never reads, emits, or mutates Swagger/OpenAPI JSON files.
2. **Auth via Azure CLI, Probes via Raw HTTP**: Use `az account get-access-token` strictly to obtain the ARM Bearer token. Never use `az <service>` commands to test API behavior—they wrap Python SDKs with baked-in API versions and client-side LRO polling that hide wire status codes and headers. Always execute probes through `.github/skills/azure-arm-blackbox-test/scripts/cli.ts`, which uses raw Node.js `fetch` (`redirect: "manual"`) with the exact `?api-version=<version>`.
3. **Provisioning Target Resources IS the Test**: Creating, reading, listing, updating, invoking actions on, deleting, and purging the target RP's resources are the stateful DAG steps that exercise the TypeSpec operations and capture real-life examples.
4. **Disposable Resource Group Isolation & Guaranteed Teardown**: Every mutating call is confined by a hard-coded guardrail (`assertSafeArmTarget`) to a dedicated `rg-arm-blackbox-<service>-<id>` Resource Group. External cross-RP dependencies (Managed Identity, VNet/Subnet, Private Endpoint, Storage Account, Log Analytics) are provisioned inside the same disposable RG as setup fixtures. Always execute `rg delete` in your completion/cleanup phase, even if individual probes fail.
5. **Read-Only Spec Boundary**: Never modify `.tsp` source files. Keep scratch traces, ledgers, reports, and candidate examples inside `--work-dir` by default; only write generated examples into `<typespec-project>/examples/<api-version>/` (`--write-to-spec`) when explicitly requested by the user.

## End-to-End Workflow

![ARM TypeSpec blackbox testing architecture](assets/arm-blackbox-architecture.svg)

All CLI commands run from the repository root using Node 24's native TypeScript execution:

```bash
node .github/skills/azure-arm-blackbox-test/scripts/cli.ts <subcommand> [options]
```

### Step 1: Compile TypeSpec, Build Two-Layer DAG, and Choose Single vs. Sharded Execution

1. **Resolve Subscription & Run `discover` First**:
   Resolve the active Azure subscription (`az account show --query "{id:id, name:name}" -o json`) and choose a persistent `--runs-dir` for sanitized review bundles. Discovery allocates a separate private `workDir` under the OS temporary directory unless `--work-dir` is supplied. The directories must not overlap. Keep the private work directory for resuming and finalization; it contains raw traces, live inputs, the ledger, and `review-bundle.json`, which maps it to the review bundle. Restrict its access. Use the returned `workDir` for all later commands.

   ```bash
   node .github/skills/azure-arm-blackbox-test/scripts/cli.ts discover \
     --spec specification/<service>/resource-manager \
     --api-version <target-api-version> \
     --subscription-id <subscription-id> \
     --location <location> \
     --check-live-provider \
     --runs-dir <runs-dir>
   ```

   `--check-live-provider` is a deterministic live preflight. It queries the target RP's
   subscription registration state, supported resource types/API versions, and recommended
   locations. When the target RP is not registered, the harness sends the exact ARM provider
   registration request and waits until the state becomes `Registered` before continuing.
   Provider registration is subscription-scoped and persists after disposable RG teardown.
   The caller must have `Microsoft.Resources/subscriptions/providers/register/action` (or an
   equivalent role permission). Use `--skip-provider-registration` with
   `--check-live-provider` when metadata-only/read-only discovery is required.

   _(Optional Canary / EUAP / Dogfood / Sovereign cloud target: pass `--arm-base-url <https-url>`, `--arm-token-resource <audience>`, or `--allowed-arm-origins <csv>`. Optional `--resource-filter <csv>` narrows discovery while automatically retaining transitive intra-RP `create`/`delete` prerequisites ONLY when the user explicitly asked for a subset.)_

   Bundles are stored directly in `<runs-dir>/<provider-lowercase>/<api-version>/<UTC-creation-timestamp>-<run-id>/`. To reuse prior planning, pass `--baseline latest` to select the newest compatible finalized bundle in that provider/version with no pending operations and completed cleanup, or `--baseline <previous-run-review-dir>` for an explicit bundle. Review `<reviewDir>/baseline.json` for compatible prior scenarios and typed parameter templates: headers, identifiers, secrets, and other literal values must be supplied for the new run. Only examples with matching operation routes and successful current TypeSpec validation are reusable. Baseline evidence never changes current coverage or skips a live probe.

   After structured discovery, share the returned `progressDashboardUrl` before starting fixtures or probes. This stable `progress.html` shows the capture time, elapsed time, and operation outcomes while the run is in progress. Elapsed time updates in the browser every second without reloading or changing the saved counts. Supervised commands publish newer snapshots at command boundaries and after probes; shard results appear once merged. Finalization publishes the full report at the same URL. The dashboard reloads the local file every minute while visible, unless a detail drawer is open. It does not poll Azure.

   For legacy manual use, omit `--runs-dir` and supply `--work-dir`; this preserves the existing manually managed workflow without a shared progress page.

   Inspect the JSON output and `<work-dir>/coverage-ledger.json`:
   - Confirm `providerLiveMetadata.targetVersionSupportedOnArm` is `true`.
   - Review `executionOrder` and `executionGraph` (`{ nodes, edges }` capturing parent-before-child, intra-RP `SubResource` prerequisite edges, and reverse bottom-up delete order) plus `externalDependencies` (self-RP leaf noise is pre-filtered; cross-RP host scopes and root external fixtures are listed).

   **Microsoft Learn scenario preflight (after discovery, before any fixtures):** Find and read relevant official Microsoft Learn quickstarts or tutorials for the discovered service and lifecycle. Record the source URLs, scenario decisions, inferred prerequisites and external dependencies, and whether each source applies to the target API version; explicitly mark version applicability as unknown when not established. Reconcile documentation with the discovered TypeSpec and use it as planning guidance, not evidence of live behavior or a reason to omit operations. If no relevant source is available, record the limitation and continue based on TypeSpec; do not fabricate sources. Reading documentation requires no Azure operation.

   Use the documented workflow to choose representative request values and realistic state transitions. Reuse fresh run-owned resources and bind dependent inputs to values observed earlier in the run. Validate each request against the selected TypeSpec version, use synthetic data, and note any adaptations or why only a minimal probe was practical.

   Optionally save the sanitized planning notes to a private JSON file and pass it to `finalize --scenario-plan <file>` for publication as `scenario-plan.json` in the review bundle:

   ```json
   {
     "sources": [
       {
         "url": "https://learn.microsoft.com/en-us/azure/example/quickstart",
         "decisions": ["Describe the planned lifecycle decision."],
         "inferredDependencies": ["Describe an inferred prerequisite."],
         "apiApplicability": "Explain applicability to the target API version or state unknown."
       }
     ]
   }
   ```

   Each source must be an HTTPS `learn.microsoft.com` URL without credentials, query, or fragment; all fields are required, and the two arrays may be empty. Include only sanitized planning notes: never include credentials, subscription or resource IDs, live inputs, or payloads. Validation rejects common sensitive content but cannot guarantee detection of every secret; review the file before publication.

   To report scenario coverage, add `workflows` alongside `sources` (which may be empty for a workflow-only plan). Before executing, list each workflow's ordered required steps and the observable result each must verify. Write expectations that describe the resource and expected response or state change, not just “complete the operation.” For example, check that the first read returns 404 and that a later read confirms the updated tag. For skipped steps, preserve the intended check and record the reason in `note`. After execution, attach the probe sequence and `check`; do not claim checks the probe did not perform. For dependency work, record the action and resource type, the check result, and a sanitized note citing the observed fixture, verification, or cleanup result. For example:

   ```json
   {
     "sources": [],
     "workflows": [
       {
         "name": "Read a new vault",
         "steps": [
           {
             "dependencyAction": "PUT Microsoft.Resources/resourceGroups",
             "expectation": "The disposable resource group is available.",
             "check": "passed",
             "note": "The resource-group create command completed successfully."
           },
           {
             "operationId": "Vaults_Get",
             "expectation": "A read before creation returns 404.",
             "probe": 9,
             "check": "passed"
           }
         ]
       }
     ]
   }
   ```

   `check` is `passed`, `failed`, or `skipped`; omit it until verified. Use an `expectError` probe for an expected error. A failed probe makes its step fail even if marked passed in the plan. A skipped or unverified required step makes the workflow incomplete unless another required step failed. Recorded contract discrepancies are flagged separately from clean passes. Dependency checks are agent-recorded evidence, not target API coverage. `finalize --scenario-plan` publishes `scenarios.json` and embeds the results in HTML. Use `report --scenario-plan` to preview against existing private traces without rerunning Azure or modifying a finalized bundle.

2. **Scale Branch — Single-RG (`<= 60` ops) vs. Sharded Parallel Execution (`> 60` ops)**:
   - **Small/Medium Specs (`totalOperations <= 60`)**: Create one disposable Resource Group directly in `<work-dir>`:
     ```bash
     node .github/skills/azure-arm-blackbox-test/scripts/cli.ts rg create \
       --work-dir <work-dir> \
       --subscription-id <subscription-id> \
       --location <location> \
       --service-hint <service>
     ```
   - **Large/Monolithic Specs (`totalOperations > 60`, e.g. `Microsoft.Network` with `800+` operations)**: Never attempt 800+ sequential cold probes in a single agent turn. Partition `<work-dir>` into balanced, self-contained shards (`--max-ops-per-shard 140` by default; prerequisite `create`/`delete` contracts are automatically included in each shard):
     ```bash
     node .github/skills/azure-arm-blackbox-test/scripts/cli.ts partition-shards \
       --work-dir <work-dir>
     ```
     Delegate shards in parallel across subagents (each shard worker runs `rg create --work-dir <shard-dir>`, executes Step 2b–Step 3 using `probe-batch` until `cli.ts status --work-dir <shard-dir>` shows `pending === 0`, runs `generate-examples --work-dir <shard-dir>`, and runs `rg delete --work-dir <shard-dir> --wait`). Once all shards complete, merge them back into `<work-dir>`:
     ```bash
     node .github/skills/azure-arm-blackbox-test/scripts/cli.ts merge-shards \
       --work-dir <work-dir>
     ```

3. **DAG Layer 2 — Weave External Cross-RP Fixtures (`fixture`)**:
   When operations require cross-RP dependencies (`managed-identity`, `vnet-subnet`, `private-endpoint`, `storage-account`, `log-analytics`, or any arbitrary cross-RP resource via `--kind custom`), provision them inside the disposable RG via `fixture` (never via raw `az rest` or `az <service>`):

   ```bash
   # Built-in cross-RP fixture:
   node .github/skills/azure-arm-blackbox-test/scripts/cli.ts fixture \
     --work-dir <work-dir> \
     --kind managed-identity

   # Arbitrary cross-RP fixture inside the disposable RG (e.g. Key Vault, Compute VM, EventHub):
   node .github/skills/azure-arm-blackbox-test/scripts/cli.ts fixture \
     --work-dir <work-dir> \
     --kind custom \
     --resource-path "providers/Microsoft.KeyVault/vaults/bbxkv01" \
     --api-version 2023-07-01 \
     --body-file <work-dir>/requests/kv-fixture.json
   ```

   When target-provider auto-registration was enabled during `discover`, each fixture command
   also deterministically registers only the RP it is about to provision (for example
   `Microsoft.ManagedIdentity`, `Microsoft.Network`, or the namespace parsed from a custom
   `providers/<Namespace>/...` path). Registration is idempotent and occurs before the fixture
   PUT. Pass `--skip-provider-registration` to an individual `fixture` command to suppress that
   just-in-time registration.

   _(Provision `private-endpoint` fixtures mid-loop after the parent target RP resource is created so you can pass `--target-resource-id <resourceId> --group-ids <groupId>`.)_

### Step 2: Execute Stateful Lifecycle Probes Until `pending === 0`

Drive every operation in `executionOrder` using **warm batch execution (`probe-batch`)** for throughput and `probe` for targeted interactive retries:

```bash
# Warm batch execution: compiles TypeSpec ONCE in-memory for 10-50+ operations!
node .github/skills/azure-arm-blackbox-test/scripts/cli.ts probe-batch \
  --work-dir <work-dir> \
  --batch-file <work-dir>/requests/batch-01.json

# Fast zero-body batch for preflight/GET/LIST operations:
node .github/skills/azure-arm-blackbox-test/scripts/cli.ts probe-batch \
  --work-dir <work-dir> \
  --operations Operations_List,Usages_List,VirtualNetworks_ListAll

# Inspect live coverage counts and next ready pending operations at any time:
node .github/skills/azure-arm-blackbox-test/scripts/cli.ts status \
  --work-dir <work-dir>
```

Follow the [lifecycle playbook](references/fixture-and-lifecycle-playbook.md):

**Monitor live commands.** `probe`, `probe-batch`, `fixture`, and `rg` run under a separate watchdog. Progress is streamed to stderr (stdout remains JSON) and appended to `run-progress.jsonl` in an existing private work directory. The log records phases, operation IDs, request methods, HTTP status, and scheduled waits, not URLs, bodies, or credentials. The watchdog warns after two minutes without progress and stops the worker after a further minute; it does not count scheduled waits as idle. Use the CLI directly or stream its stderr from an asynchronous launcher. Azure CLI token lookups have a 60-second deadline; HTTP exchanges have a 60-second default deadline. GET and HEAD retry a transport failure once, but HTTP error responses are kept as observed evidence.

Treat watchdog termination or a lost response to a write as an unknown outcome, not as permission to repeat the write. The batch stops on an uncertain write or authentication failure. Inspect saved progress and traces, then verify the state of the run-owned resource and any recorded monitor before attempting recovery or cleanup. Resume only the remaining work whose prerequisites were verified. If state or cleanup cannot be verified, report the limitation and preserve the private evidence.

1. **Preflight discovery ops**: Run provider/subscription/location discovery operations (`Operations_List`, `CheckNameAvailability`, `CheckDnsNameAvailability`, SKU/usage/service-tag lists — passing `--query '<json>'` or `query` in batch JSON when required query parameters exist).
2. **Negative error-envelope probe**: Before creating a parent resource, send one `GET` for the non-existent resource with `"expectError": true` and `"scenario": "not-found"` to validate the `404` OData v4 `{ error: { code, message } }` contract (`ERROR-ENVELOPE-DRIFT`). (`expectError: true` also polls `202` LROs when an invalid action fails asynchronously.)
3. **Prerequisite & Parent Resource Lifecycle (`executionGraph` topological order)**:
   - Follow `intraRpDependencies` and `executionGraph`: create prerequisite intra-RP resources first (for example `VirtualNetworks` + `Subnets` + `PublicIPAddresses` + `NetworkSecurityGroups` before `NetworkInterfaces`, `LoadBalancers`, `NatGateways`, `BastionHosts`, or `AzureFirewalls`). Do **not** skip long-running resources—LRO polling is uncapped by default with automatic ARM token refresh.
   - `PUT`: Omit `pathOrUrl` to let `probe` deterministically interpolate `contract.pathTemplate` from ledger context and poll LRO headers (`Azure-AsyncOperation`, `Location`, `Operation-Location`) to terminal completion.
   - `GET`, `LIST` (RG + Subscription), `PATCH`, `POST` actions: Batch ready `GET`/`LIST`/`PATCH`/`POST` operations in `probe-batch` after parent creation succeeds.
4. **Child & Extension Resources**: Provision any dependent fixtures (`private-endpoint` or `--kind custom`), then execute child `PUT` -> `GET` -> `LIST` -> `PATCH` -> `POST` -> `DELETE`.
5. **Bottom-Up `DELETE` & Soft-Deleted Operations**: Delete dependent/child resources before prerequisite/parent resources (`executionOrder` automatically reverses topological tiers on `DELETE`), then immediately exercise `deleted*` operations (`ListDeleted`, `GetDeleted`, `PurgeDeleted`).
6. **Adaptive `4xx` Retry Loop & Hard `pending === 0` Completion Gate**:
   - **Hard Gate**: You MUST reach `pending === 0` in `cli.ts status --work-dir <work-dir>` before tearing down the RG or concluding. Never leave operations `pending` due to time estimates or context budgeting.
   - If a probe returns `400`/`409`/`422` due to missing domain fields, SKU/location combos, or naming rules, read the exact ARM error message, adjust the request payload, and re-probe. (`SCHEMA-REQUEST-REJECTED` is recorded automatically when `requestSchemaErrorCount === 0`.)
   - Use `mark-blocked` **only** after live evidence proves an external blocker:
     1. A live `4xx` response proving subscription quota exhaustion (`*LimitReached`, `QuotaExceeded`), unregistered feature/allowlist (`FeatureNotRegistered`, `SubscriptionNotRegisteredForFeature`), physical/carrier/BYOIP/cross-tenant ownership requirement, or unsupported region/SKU across fallback regions; OR
     2. A non-RG scope guardrail (`Tenant`, `ManagementGroup`, cross-subscription, or cross-RP host resource that cannot be created inside the disposable RG).
   - When a parent resource's `CreateOrUpdate` is live-verified as externally blocked after retry, mark its dependent child operations blocked in one atomic call citing the exact live ARM error code:
     ```bash
     node .github/skills/azure-arm-blackbox-test/scripts/cli.ts mark-blocked \
       --work-dir <work-dir> \
       --resource-type Microsoft.Network/expressRouteDirectPorts \
       --reason "Parent ExpressRouteDirectPorts_CreateOrUpdate blocked by live 400 InvalidPeeringLocation/physical port requirement"
     ```

### Step 3: Generate Sanitized Real-Life TypeSpec Examples

Run `generate-examples` to convert verified live traces into TypeSpec example JSON files and validate them directly against the projected TypeSpec `HttpOperation` models:

```bash
node .github/skills/azure-arm-blackbox-test/scripts/cli.ts generate-examples \
  --work-dir <work-dir>
```

- By default, `generate-examples` writes pure wire-truth examples (containing strictly the HTTP status codes, headers, and bodies observed on the live wire) to `<work-dir>/examples/<api-version>/*.json` without modifying the repository.
- Pass `--write-to-spec` **only** when the user asked to promote examples into `<typespec-project>/examples/<api-version>/*.json`. `--write-to-spec` writes **only** examples that are both TypeSpec-valid (`schemaValid: true`) and OAV-complete (`oavComplete: true` — covering all declared `2xx` status codes for `OAV111` and required `Location` / `Azure-AsyncOperation` headers on `202` LROs), and reports any skipped wire-subset operations.
- Consult [references/example-sanitization-and-wiring.md](references/example-sanitization-and-wiring.md) for secret redaction (`SEC-SECRET-DETECT`), PII scrubbing, pure wire-truth LRO stitching, and `--write-to-spec` OAV-completeness gating.

### Step 4: Tear Down Disposable RG(s) and Render Final Report

1. Confirm `cli.ts status --work-dir <work-dir>` shows `pending: 0`, then delete the disposable Resource Group (`rg delete` blocks teardown if any operation is still `pending`, unless `--allow-pending` is passed for emergency abort cleanup):

   ```bash
   node .github/skills/azure-arm-blackbox-test/scripts/cli.ts rg delete \
     --work-dir <work-dir> \
     --wait
   ```

   _(In sharded mode, each shard worker already ran `rg delete --work-dir <shard-dir> --wait` before `merge-shards`; verify `az group list --query "[?starts_with(name, 'rg-arm-blackbox-')]"` returns `[]`.)_

2. Finalize the portable review bundle with the manifest, DAG and coverage outcomes, Markdown/JSON/interactive HTML reports, TypeSpec-valid sanitized examples, and typed payload templates. Optionally add `--scenario-plan <file>` to publish the reviewed planning artifact. For a run discovered with `--runs-dir`, the private mapping selects its existing bundle; for a manually managed historical work directory, pass `--runs-dir <runs-dir>` to export a new structured bundle without moving the original traces:

   ```bash
   node .github/skills/azure-arm-blackbox-test/scripts/cli.ts finalize \
     --work-dir <work-dir>
   ```

3. Use the returned `reviewDir` to share the review bundle, not the work directory containing raw traces. Open `reviewDir/progress.html` for the latest published offline view. The manifest records pending operations and cleanup state even when finalizing a partial run. Finalized test artifacts, including the canonical data under `report-html`, are not overwritten; only the dashboard view is republished. If finalization is interrupted, preserve the private work directory and incomplete bundle; retry with the same `--work-dir`. Existing publication files must match or finalization stops rather than overwriting them. A stale `.review-finalize.lock` left by a terminated process must be removed manually only after confirming no finalization is running. Do not modify `.tsp` files.

### Review dashboard and run metrics

Publish the live results after teardown so users can inspect them while the AI review is in progress. Continue to review without waiting for another request. Review every discrepancy against the [blackbox discrepancy rules](references/behavioral-discrepancy-rules.md), target-version TypeSpec, and recorded wire evidence. Use [ARM property mutability](../azure-api-review/references/property-mutability.md) for round-trip or write-only findings and the relevant ARM references in the [Azure API Review skill](../azure-api-review/SKILL.md) for other checks. Record a separate sanitized `discrepancy-review.md` alongside the run report. For each finding, identify the operation, rule and finding summary, give a disposition (`confirmed`, `expected behavior`, or `needs investigation`), and cite the relevant contract or guideline and probe evidence with a brief rationale. `Expected behavior` requires explicit supporting evidence; if any part of the finding remains uncertain, record that uncertainty. Do not alter the automated discrepancies, counts, or original evidence to reflect this review. If there are no findings, record that no discrepancy review was needed.

To show those annotations on discrepancy cards, save sanitised `discrepancy-review.json` beside the run manifest, or pass a separate file via `refresh-review --ai-review <file>`. Use `schemaVersion: 1`, the finalized manifest's `runId`, and a `findings` array. Each entry must copy the exact `operationId`, `ruleId`, and `summary` from the sanitized portal data and include `disposition` (one of the three values above), `rationale`, an HTTPS `sourceUrl` without credentials or query parameters, and optionally `nextStep`. Review all text before saving; include no private identifiers, credentials, or raw payloads. Unknown or duplicate findings are rejected. Findings without an annotation show **Not yet reviewed**.

Run `refresh-review --review-dir <finalized-review-bundle>` after saving the annotations. It embeds them at the same dashboard URL for offline use, without changing the original test results, counts, or severity. The next dashboard reload picks up the publication; saving review JSON alone does not republish it. The dashboard shows **Reviewing** while findings still need published dispositions, and **Incomplete** if probe completion or cleanup is unverified. The overall run is **Completed** only once those checks pass and all findings have published dispositions, or there were no findings.

Run tiles show each category's count and percentage of its own total (operations or discrepancies). Select a count to open the corresponding filtered details for that run. When the total is zero, only counts are shown. The Run metrics tile shows the run status, elapsed time, total Copilot tokens when both counts are recorded, region, and run start to the minute in UTC. Planning and execution still use the separate progress snapshot, so the results view normally shows **Reviewing** or **Completed**. If the start is unavailable, the tile labels the fallback as the report date.

The HTML homepage lists each run's operations by All, Passed, Failed, and Skipped, with Unresolved shown when applicable. Passed covers clean outcomes and specification mismatches; failed denotes service errors. Skipped / not run includes operations with no recorded probe, such as blocked, explicitly skipped, and pending operations. The Quick review tab links directly to the first three items in each nonempty category: error discrepancies, warning discrepancies, failed operations, and skipped or not-run operations. Each category also links to the full filtered list. Older bundles without attempt counts infer attempts from wire evidence, HTTP status, or recorded pass/failure outcomes. The legacy JSON `testedOperations` counter retains its passing-only meaning for compatibility. Sanitized request/response payloads remain available in the detail views, without parameter/body coverage estimates.

Reports display finding severities as Error, Warning, and Info. Error is the display label for legacy `blocking` findings; it indicates a significant contract mismatch, not a failed probe or a test or merge gate. JSON severity values remain unchanged for compatibility. The portal JSON retains timing provenance, token breakdown, and comparison metadata. Comparison prefers the selected baseline run ID, otherwise the most recent older finalized immediate sibling with the same provider and API version. A missing selected baseline is not silently substituted. Comparisons describe changes in operation scope, outcomes, and finding counts; they do not track individual issue resolution or credit baseline evidence as live coverage.

The operations table's **Details** column summarizes recorded service errors, blockers, skip reasons, and contract mismatches. Select the column header to sort by that text, or use the operation search box to find matching details. Open an operation to review the full sanitized request and response payloads, including failed probes. The details panel also lists TypeSpec references (candidates, not proof of use) and examples generated from live responses. If a probe has recorded responses but no generated example, it shows an explicitly unvalidated draft built from that probe; drafts do not count as generated examples or qualify for promotion. Refreshing an older HTML bundle cannot recover evidence that was not recorded in its saved report data.

For agent-run tests, record Copilot token usage by default. Before discovery, capture a run-scoped usage checkpoint when the host exposes one, or identify the run's dedicated session or per-turn records. After AI review, collect the attributable input and output counts and cache-read counts when available. Prefer explicit run attribution or wholly run-specific turns; never use whole-session totals from a mixed session or a time window that includes unrelated work. If only some phases or counts are attributable, record that subset, set `tokenMeasurementPartial: true`, and describe what's included and excluded. If no counts are available, keep them null and record the reason. This is an agent step: the blackbox CLI does not see the host's Copilot usage, and ARM calls themselves do not consume Copilot tokens.

Write `metrics.json` in the private work directory before finalization if metrics are already available. After review, write the updated metrics in the review bundle (preserving any existing timing values) before publishing with `refresh-review`:

```json
{
  "startUtc": "2026-01-01T00:00:00Z",
  "endUtc": "2026-01-01T00:02:00Z",
  "wallClockElapsedSeconds": 120,
  "measurementScope": "Describe what the measured interval includes.",
  "modelInputTokens": null,
  "modelOutputTokens": null,
  "modelCacheReadTokens": null,
  "tokenMeasurementScope": "Describe the attributable Copilot work and its source.",
  "tokenMeasurementPartial": false,
  "tokenMeasurementReason": "No defensible run-attributed Copilot token measurement available."
}
```

Only these allowlisted fields are read for the dashboard; keep all text sanitized and never include Azure bearer tokens, credentials, or security-domain material. The dashboard sums input and output; it shows cache reads separately without adding them again. Missing or invalid counts remain unavailable, never zero. Without measured elapsed seconds, a valid timestamp interval is shown with its source and explicitly labeled as derived, not measured execution time.

Reports embed data for offline `file://` use; the browser does **not** fetch late metrics from disk. To pick up metrics written after finalization, republish the dashboard at the same URL:

```bash
node .github/skills/azure-arm-blackbox-test/scripts/cli.ts refresh-review \
  --review-dir <finalized-review-bundle>
```

This bounded regeneration reads saved sanitized `report-html/assets/portal-data.json`, current metrics, manifest, optional AI review, and compatible sibling comparison artifacts. It needs no Azure access or raw traces. Only the matching primary run receives newly read metrics or annotations. Pass `--output-dir <new-directory-outside-the-bundle>` only if you need a separate offline export.
