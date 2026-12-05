import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { inspectWorkspace } from "../lib/core.mjs";
import { validateManifest, validateManifestEvidence } from "../lib/manifest.mjs";
import { renderRunbook } from "../lib/render.mjs";
import { copyFixture, readManifest } from "./helpers.mjs";

async function validated(t) {
  const root = await copyFixture(t);
  const raw = await readManifest(root);
  const inspection = await inspectWorkspace(root, raw.scope.kind, raw.scope.selection);
  return { root, raw, inspection, manifest: validateManifest(raw, inspection) };
}

test("renders deterministic semantic self-contained HTML", async (t) => {
  const { manifest } = await validated(t);
  const first = renderRunbook(manifest);
  const second = renderRunbook(structuredClone(manifest));
  assert.equal(first.html, second.html);
  assert.equal(first.fingerprint, second.fingerprint);
  const fingerprintDraft = first.html
    .replaceAll(first.fingerprint, "0".repeat(64))
    .replaceAll(first.fingerprint.slice(0, 12), "0".repeat(12));
  assert.equal(createHash("sha256").update(fingerprintDraft, "utf8").digest("hex"), first.fingerprint);
  assert.match(first.html, /^<!doctype html>\n<!-- stnl-spec-test-runbook:v1 fingerprint:[0-9a-f]{64} -->/u);
  for (const marker of ["<header", "<aside", "<main", "<nav", "<article", "<table", "<footer", "@media print", "aria-live=\"polite\"", "Skip to runbook content"]) {
    assert.ok(first.html.includes(marker), `missing HTML marker: ${marker}`);
  }
  assert.ok(!/\b(?:src|href)=["']https?:/iu.test(first.html));
  assert.ok(!/@import|fetch\s*\(|XMLHttpRequest|WebSocket/iu.test(first.html));
  assert.match(first.html, /default-src 'none'/u);
  assert.match(first.html, /<main id="main-content" tabindex="-1">/u);
  assert.match(first.html, /main\{min-width:0\}/u);
  assert.match(first.html, /body\[data-view="presentation"\] \.operational-only\{display:none\}/u);
  assert.match(first.html, /data-initial-status="blocked"/u);
  assert.match(first.html, /status\.value=card\.dataset\.initialStatus/u);
  assert.match(first.html, /button\.dataset\.viewButton==="presentation"/u);
  assert.match(first.html, /\.execution-capture:not\(\.has-content\)\{display:none!important\}/u);
  assert.match(first.html, /:focus-visible\{outline:3px solid var\(--focus\)\}/u);
  assert.match(first.html, /data-next-action-id="TR-003"/u);
  assert.match(first.html, /aria-label="Status legend"/u);
  assert.match(first.html, /\.js \.scenario-list \.scenario:not\(\.is-focused\)\{display:none\}/u);
  assert.match(first.html, /aria-label="Set local scenario result TR-001"/u);
  assert.match(first.html, /<select hidden tabindex="-1" aria-hidden="true" data-scenario-status>/u);
  assert.match(first.html, /\.sidebar\[data-open="true"\]\{z-index:52;border-color:transparent;background:transparent;pointer-events:none\}/u);
  assert.match(first.html, /search\.value="";statusFilter\.value="";typeFilter\.value="";criticalityFilter\.value=""/u);
  assert.match(first.html, /criticalityFilter\.value=""\}applyFilters\(\)/u);
  assert.ok(first.html.includes("Generated IDs"));
});

test("renders complete en-US and pt-BR UI while preserving technical literals", async (t) => {
  const { root, raw } = await validated(t);
  const enInspection = await inspectWorkspace(root, raw.scope.kind, raw.scope.selection, { locale: "en-US" });
  const enRaw = structuredClone(raw);
  enRaw.configuration = enInspection.configuration;
  const en = renderRunbook(validateManifest(enRaw, enInspection)).html;
  assert.match(en, /<html lang="en-US">/u);
  for (const text of ["Validation overview", "Execution steps", "Expected result", "Not run", "Presentation"]) {
    assert.ok(en.includes(text), `missing en-US UI text: ${text}`);
  }

  const ptInspection = await inspectWorkspace(root, raw.scope.kind, raw.scope.selection, { locale: "pt-BR", helpers: true });
  const ptRaw = structuredClone(raw);
  ptRaw.configuration = ptInspection.configuration;
  ptRaw.helper_artifacts = [{ path: "seed.mjs", purpose: "Preparar dados delimitados" }];
  const pt = renderRunbook(validateManifest(ptRaw, ptInspection)).html;
  assert.match(pt, /<html lang="pt-BR">/u);
  for (const text of [
    "Visão geral da validação", "Passos de execução", "Resultado esperado", "Não executado",
    "Apresentação", "Antes de executar", "Critérios de aprovação", "Referências de evidência",
    "Idioma", "Entradas", "Captura de tela", "Tarefa",
  ]) assert.ok(pt.includes(text), `missing pt-BR UI text: ${text}`);
  for (const stale of [
    "Skip to runbook content", "Validation overview", "Collapse details", "Execution steps",
    "Expected result", "Local convenience only.", ">Inputs<", ">Requirements<", ">Path<",
  ]) assert.equal(pt.includes(stale), false, `unexpected en-US UI text in pt-BR: ${stale}`);
  for (const localized of [">Entradas<", ">Requisitos<", ">Caminho<"]) {
    assert.ok(pt.includes(localized), `missing localized pt-BR UI text: ${localized}`);
  }
  for (const literal of ["TR-001", "R-001", "AC-001", "HTTP 201", "test/fixtures/invitations.json", "invitation_id"]) {
    assert.ok(pt.includes(literal), `translated or lost technical literal: ${literal}`);
  }
  assert.ok(pt.includes("&lt;img src=x onerror=globalThis.pwned=1&gt;"));
  assert.equal((pt.match(/<script>/gu) ?? []).length, 1);
  assert.equal(Buffer.from(pt, "utf8").toString("utf8"), pt);
  assert.notEqual(en, pt);
});

test("escapes malicious source content without creating executable elements", async (t) => {
  const { manifest } = await validated(t);
  const { html } = renderRunbook(manifest);
  assert.ok(html.includes("&lt;img src=x onerror=globalThis.pwned=1&gt;"));
  assert.ok(html.includes("&lt;/script&gt;&lt;script&gt;globalThis.pwned=1&lt;/script&gt;"));
  assert.equal((html.match(/<script>/gu) ?? []).length, 1);
  assert.equal((html.match(/<img\b/gu) ?? []).length, 0);
  assert.equal(/onerror\s*=/iu.test(html.replaceAll("&lt;img src=x onerror=", "")), false);
});

test("makes traceability, blockers, evidence, setup, cleanup, and local-state boundary visible", async (t) => {
  const { manifest } = await validated(t);
  const { html } = renderRunbook(manifest);
  for (const expected of [
    "Traceability", "R-001", "AC-001", "1.1", "Evidence expected",
    "Blocker", "Needed to unblock", "Final confirmation copy", "Global cleanup", "Sources used",
    "Local convenience only", "Browser-local state is never repository evidence",
  ]) assert.ok(html.includes(expected), `missing visible content: ${expected}`);
});

test("print contract reveals essential content and hides controls", async (t) => {
  const { manifest } = await validated(t);
  const { html } = renderRunbook(manifest);
  for (const expected of [
    "@page{margin:11mm}", ".sidebar,.drawer-scrim,.view-switch,.operational-only,.skip-link,footer,.scenario-directory,.focus-label,.next-action{display:none!important}",
    ".scenario-list .scenario,.js .scenario-list .scenario:not(.is-focused)", ".scenario-body{display:block!important}",
    ".reference-section>.reference-content", "thead{display:table-header-group}",
    'addEventListener("beforeprint"', 'addEventListener("afterprint"', 'details:not([open])',
    ".execution-capture.has-content{display:block!important}",
    '<div class="scenario-lead">', ".scenario-lead{break-inside:avoid-page;page-break-inside:avoid}",
  ]) assert.ok(html.includes(expected), `missing print contract: ${expected}`);
});

test("selects Next Action deterministically from existing scenario data", async (t) => {
  const { raw, inspection } = await validated(t);

  raw.scenarios[0].initial_status = "failed";
  assert.match(renderRunbook(validateManifest(raw, inspection)).html, /data-next-action-id="TR-001"/u);

  raw.scenarios[0].initial_status = "not_run";
  assert.match(renderRunbook(validateManifest(raw, inspection)).html, /data-next-action-id="TR-003"/u);

  raw.scenarios[2].initial_status = "passed";
  assert.match(renderRunbook(validateManifest(raw, inspection)).html, /data-next-action-id="TR-001"/u);

  for (const scenario of raw.scenarios) scenario.initial_status = "passed";
  const complete = renderRunbook(validateManifest(raw, inspection)).html;
  assert.match(complete, /data-next-action-id=""/u);
  assert.ok(complete.includes("Run complete"));
});

test("renders labeled semantic states, focused execution controls, and safe progressive enhancement", async (t) => {
  const { manifest } = await validated(t);
  const { html } = renderRunbook(manifest);
  for (const status of ["Not run", "Passed", "Failed", "Blocked", "Skipped"]) {
    assert.ok(html.includes(status), `missing semantic status label: ${status}`);
  }
  for (const result of ["passed", "failed", "blocked", "skipped", "not_run"]) {
    assert.match(html, new RegExp(`data-result="${result}"`, "u"));
  }
  assert.match(html, /Scenario 01 of 03/u);
  assert.match(html, /<details class="support-details presentation-secondary">/u);
  assert.match(html, /\.scenario\[data-status="failed"\] \.failed-context\{display:grid/u);
  assert.match(html, /\.scenario\[data-status="blocked"\] \.blocked-context\{display:grid/u);
  assert.ok(html.includes("Record the blocking reason in the execution notes below."));
  assert.match(html, /data-actionable-blocked="false"/u);
  assert.match(html, /card\.dataset\.initialStatus!=="blocked"/u);
  assert.doesNotMatch(html, /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\s*\(|new Function)\b/u);
  assert.doesNotMatch(html, /\s(?:onclick|onchange|oninput|onload|onsubmit|onfocus|onkeydown)\s*=/iu);
});

test("coverage rejects false references and false covered claims", async (t) => {
  const { raw, inspection } = await validated(t);
  const unknown = structuredClone(raw);
  unknown.coverage[0].scenario_ids = ["TR-999"];
  assert.throws(() => validateManifest(unknown, inspection), /unknown scenarios/u);
  const emptyCovered = structuredClone(raw);
  emptyCovered.coverage[0].scenario_ids = [];
  assert.throws(() => validateManifest(emptyCovered, inspection), /requires at least one scenario/u);
});

test("secret values and secret-bearing paths are rejected", async (t) => {
  const { raw, inspection } = await validated(t);
  const secret = structuredClone(raw);
  secret.scenarios[0].notes.push("Authorization: Bearer abcdefghijklmnopqrstuvwxyz");
  assert.throws(() => validateManifest(secret, inspection), /secret or credential/u);
  const secretPath = structuredClone(raw);
  secretPath.sources.push({ path: ".env", role: "configuration", ids: [] });
  assert.throws(() => validateManifest(secretPath, inspection), /secret-bearing path/u);
  const environmentSecretPath = structuredClone(raw);
  environmentSecretPath.sources.push({ path: "config/.env.production", role: "configuration", ids: [] });
  assert.throws(() => validateManifest(environmentSecretPath, inspection), /secret-bearing path/u);
  const punctuatedSecret = structuredClone(raw);
  punctuatedSecret.scenarios[0].notes.push("password=abc$123456!");
  assert.throws(() => validateManifest(punctuatedSecret, inspection), /secret or credential/u);
  const cookieSecret = structuredClone(raw);
  cookieSecret.scenarios[0].notes.push("Cookie: sessionid=abcdefghijklmnop");
  assert.throws(() => validateManifest(cookieSecret, inspection), /secret or credential/u);
  const namedSecret = structuredClone(raw);
  namedSecret.scenarios[0].inputs.push({ name: "password", value: "SuperSecret123!" });
  assert.throws(() => validateManifest(namedSecret, inspection), /sensitive name/u);
  const sensitiveValue = structuredClone(raw);
  sensitiveValue.scenarios[0].inputs[1].value = "should-not-be-present";
  assert.throws(() => validateManifest(sensitiveValue, inspection), /sensitive and must omit value/u);
});

test("manifest rejects missing operational fields and inconsistent explicit scope", async (t) => {
  const { raw, inspection } = await validated(t);
  const noSteps = structuredClone(raw);
  noSteps.scenarios[0].steps = [];
  assert.throws(() => validateManifest(noSteps, inspection), /steps must be an array with 1-/u);
  const differentScope = structuredClone(raw);
  differentScope.scope = { kind: "SLICE", selection: { slice: "1" } };
  assert.throws(() => validateManifest(differentScope, inspection), /does not match/u);
});

test("optional top-level evidence sections may be omitted without empty-field boilerplate", async (t) => {
  const { raw, inspection } = await validated(t);
  for (const field of ["setup", "data_preparation", "coverage", "risks", "known_issues", "gaps", "cleanup", "helper_artifacts"]) {
    delete raw[field];
  }
  const manifest = validateManifest(raw, inspection);
  assert.deepEqual(manifest.setup, []);
  assert.deepEqual(manifest.data_preparation, []);
  assert.deepEqual(manifest.coverage, []);
  assert.deepEqual(manifest.gaps, []);
  assert.doesNotThrow(() => renderRunbook(manifest));
});

test("presentation option deterministically controls presentation-mode availability", async (t) => {
  const { root, raw } = await validated(t);
  raw.configuration.presentation = false;
  const inspection = await inspectWorkspace(root, raw.scope.kind, raw.scope.selection, { presentation: false });
  const { html } = renderRunbook(validateManifest(raw, inspection));
  assert.equal(html.includes('data-view-button="presentation"'), false);
  assert.ok(html.includes('data-view-button="operational"'));
});

test("scenario and source ordering is stable and independent of input object key order", async (t) => {
  const { raw, inspection } = await validated(t);
  raw.scenarios.reverse();
  raw.sources.reverse();
  raw.coverage.reverse();
  const manifest = validateManifest(raw, inspection);
  assert.deepEqual(manifest.scenarios.map((item) => item.id), ["TR-001", "TR-002", "TR-003"]);
  assert.deepEqual(manifest.sources.map((item) => item.path), [...manifest.sources.map((item) => item.path)].sort());
  const rendered = renderRunbook(manifest);
  assert.ok(rendered.html.indexOf("TR-001") < rendered.html.indexOf("TR-002"));
});

test("source files, declared IDs, origins, and coverage are backed by inspected evidence", async (t) => {
  const { root, raw, inspection, manifest } = await validated(t);
  await assert.doesNotReject(validateManifestEvidence(manifest, inspection));

  const omittedMandatory = structuredClone(raw);
  omittedMandatory.sources = omittedMandatory.sources.filter((source) => !source.path.endsWith("/feature_spec.md"));
  await assert.rejects(validateManifestEvidence(validateManifest(omittedMandatory, inspection), inspection), /omits mandatory inspected sources/u);

  const missingFile = structuredClone(raw);
  missingFile.sources.push({ path: "docs/missing.md", role: "documentation", ids: [] });
  await assert.rejects(validateManifestEvidence(validateManifest(missingFile, inspection), inspection), /does not exist/u);

  await fs.symlink("shared/requirements.md", path.join(root, "linked-source.md"));
  const linkedSource = structuredClone(raw);
  const specRelative = path.relative(inspection.source_root, await fs.realpath(root)).split(path.sep).join("/");
  linkedSource.sources.push({ path: `${specRelative}/linked-source.md`, role: "requirements", ids: [] });
  await assert.rejects(validateManifestEvidence(validateManifest(linkedSource, inspection), inspection), /must be a single-link real file/u);

  const absentId = structuredClone(raw);
  absentId.sources.find((source) => source.path.endsWith("/shared/requirements.md")).ids.push("R-999");
  await assert.rejects(validateManifestEvidence(validateManifest(absentId, inspection), inspection), /R-999 is not present/u);

  const prefixCollisionPath = path.join(root, "prefix-collision.md");
  await fs.writeFile(prefixCollisionPath, "# R-0010 only\n", "utf8");
  const prefixCollision = structuredClone(raw);
  prefixCollision.sources.push({ path: `${specRelative}/prefix-collision.md`, role: "requirements", ids: ["R-001"] });
  await assert.rejects(validateManifestEvidence(validateManifest(prefixCollision, inspection), inspection), /exact canonical token/u);

  const narrativeOnlyId = structuredClone(raw);
  const featureSource = narrativeOnlyId.sources.find((source) => source.path.endsWith("/feature_spec.md"));
  featureSource.ids.push("D-011");
  narrativeOnlyId.scenarios[0].origins.push({ kind: "decision", ref: "D-011" });
  await fs.appendFile(path.join(root, "feature_spec.md"), "\nNarrative origin only: initial-scaffold/D-011.\n- D-011\n", "utf8");
  await assert.rejects(validateManifestEvidence(validateManifest(narrativeOnlyId, inspection), inspection), /D-011 is not present as an exact canonical token/u);

  const incidentalTask = structuredClone(raw);
  const taskSource = incidentalTask.sources.find((source) => source.path.endsWith("/execution/tasks/slice-02.md"));
  taskSource.ids.push("9.9");
  incidentalTask.scenarios[0].origins.push({ kind: "task", ref: "9.9" });
  await fs.appendFile(path.join(root, "execution", "tasks", "slice-02.md"), "\n- [ ] 9.9 Incidental evidence only.\n", "utf8");
  await assert.rejects(validateManifestEvidence(validateManifest(incidentalTask, inspection), inspection), /9.9 is not present as an exact canonical token/u);

  const incidentalSlice = structuredClone(raw);
  const planSource = incidentalSlice.sources.find((source) => source.path.endsWith("/execution/plan.md"));
  planSource.ids.push("slice-99");
  incidentalSlice.scenarios[0].origins.push({ kind: "slice", ref: "slice-99" });
  await fs.appendFile(path.join(root, "execution", "plan.md"), "\n| 99 - Incidental | none | - | AC-001 | none | plans/slice-99.md |\n", "utf8");
  await assert.rejects(validateManifestEvidence(validateManifest(incidentalSlice, inspection), inspection), /slice-99 is not present as an exact canonical token/u);

  const inventedOrigin = structuredClone(raw);
  inventedOrigin.scenarios[0].origins.push({ kind: "acceptance_criterion", ref: "AC-999" });
  await assert.rejects(validateManifestEvidence(validateManifest(inventedOrigin, inspection), inspection), /origin AC-999 is not backed/u);

  const inventedCoverage = structuredClone(raw);
  inventedCoverage.coverage.push({ source_id: "R-999", title: "Invented", status: "no_scenario", scenario_ids: [], rationale: "No source." });
  await assert.rejects(validateManifestEvidence(validateManifest(inventedCoverage, inspection), inspection), /coverage source R-999 is not backed/u);

  const undeclaredPreparation = structuredClone(raw);
  undeclaredPreparation.data_preparation[0].source = "data/undeclared.json";
  await assert.rejects(validateManifestEvidence(validateManifest(undeclaredPreparation, inspection), inspection), /data preparation source is not declared/u);
});

test("slice and task evidence cannot include an unselected slice or task", async (t) => {
  const { root, raw } = await validated(t);
  const sliceInspection = await inspectWorkspace(root, "SLICE", { slice: "1" });
  raw.scope = { kind: "SLICE", selection: { slice: "1" } };
  const sliceManifest = validateManifest(raw, sliceInspection);
  await assert.rejects(validateManifestEvidence(sliceManifest, sliceInspection), /conflicts with explicit SLICE selection/u);

  const taskInspection = await inspectWorkspace(root, "TASK", { slice: "1", task: "1.1" });
  raw.scope = { kind: "TASK", selection: { slice: "1", task: "1.1" } };
  raw.sources = raw.sources.filter((source) => !source.path.includes("slice-02"));
  raw.scenarios = raw.scenarios.filter((scenario) => scenario.id === "TR-001");
  raw.coverage = raw.coverage.filter((item) => item.scenario_ids.length === 0 || item.scenario_ids.includes("TR-001"));
  raw.scenarios[0].origins.push({ kind: "task", ref: "1.2" });
  const taskManifest = validateManifest(raw, taskInspection);
  await assert.rejects(validateManifestEvidence(taskManifest, taskInspection), /conflicts with explicit task selection/u);

  const missingTaskOrigin = structuredClone(raw);
  missingTaskOrigin.scenarios = missingTaskOrigin.scenarios.filter((scenario) => scenario.id === "TR-001");
  missingTaskOrigin.scenarios[0].origins = missingTaskOrigin.scenarios[0].origins.filter((origin) => origin.kind !== "task");
  missingTaskOrigin.coverage = missingTaskOrigin.coverage.filter((item) => item.scenario_ids.length === 0 || item.scenario_ids.includes("TR-001"));
  const missingTaskManifest = validateManifest(missingTaskOrigin, taskInspection);
  await assert.rejects(validateManifestEvidence(missingTaskManifest, taskInspection), /does not trace to explicitly selected task/u);
});


test("print resets the responsive status grid so progress cannot overlap its label", async (t) => {
  const { manifest } = await validated(t);
  const print = renderRunbook(manifest).html.split("@media print{")[1];
  assert.match(print, /\.hero-outcome\{display:block;padding-left:5mm;border-top:0\}/u);
  assert.match(print, /\.hero-progress\{width:auto;margin-top:3mm;grid-column:auto;grid-row:auto\}/u);
});

test("final QA evidence is separate from editable browser statuses and checks the exact binding", async (t) => {
  const { projectFinalQa } = await import("../lib/final-outcomes.mjs");
  const prep = await copyFixture(t);
  const raw = await readManifest(prep);
  const manifest = validateManifest(raw, await inspectWorkspace(prep, raw.scope.kind, raw.scope.selection));
  const revision = "a".repeat(40);
  const testedWork = [{ revision, approvedWork: "plan-one", inputs: [["slice-01", "input-a"]] }];
  const receiptSha256 = "sha256:" + "0".repeat(64);
  const [automatic, manual, optional] = manifest.scenarios;
  automatic.origins = [{ kind: "acceptance", ref: "AC-001" }];
  manual.origins = [{ kind: "acceptance", ref: "AC-002" }];
  automatic.final_result = { outcome: "passed", receipt_sha256: receiptSha256 };
  optional.final_result = { outcome: "skipped", optional: true, reason: "Optional staging smoke deferred" };
  const checks = [
    { scenario: automatic.id, criterion: "AC-001", status: "observed", receiptSha256, testedWork },
    { scenario: manual.id, criterion: "AC-002", status: "pending", reason: "MANUAL_QA_REQUIRED", testedWork },
  ];
  let attestation = null;
  const report = () => projectFinalQa(manifest, async () => ({ checks }), async () => attestation);
  for (const local of ["passed", "skipped"]) {
    manual.initial_status = local;
    const pending = await report();
    assert.equal(pending.verdict, "unresolved");
    assert.deepEqual(pending.rows.map(row => row.outcome), ["passed", "not_run", "skipped"]);
    const html = renderRunbook(manifest, pending).html;
    assert.match(html, /data-final-qa-verdict="unresolved"/u);
    assert.equal(renderRunbook(manifest, pending).html, html);
  }
  manual.final_result = { outcome: "skipped", reason: "No access" };
  assert.equal((await report()).verdict, "unresolved");
  manual.final_result = { outcome: "blocked", reason: "Permission pending" };
  assert.equal((await report()).rows[1].outcome, "blocked");
  manual.final_result = { outcome: "passed", source: "qa/acceptance.json" };
  attestation = { scenario: manual.id, criterion: "AC-002", outcome: "passed",
    testedWork, tester: "Fixture QA", observed: "The accepted batch was visible." };
  assert.equal((await report()).verdict, "passed");
  assert.match(renderRunbook(manifest, await report()).html, /data-final-qa-verdict="passed"/u);
  delete optional.final_result.optional;
  assert.equal((await report()).verdict, "unresolved");
  optional.final_result.optional = true;
  attestation = { ...attestation, testedWork: [{ ...testedWork[0], inputs: [["slice-01", "input-b"]] }] };
  assert.equal((await report()).verdict, "unresolved");
  attestation = { ...attestation, testedWork, scenario: automatic.id };
  assert.equal((await report()).rows[1].outcome, "blocked");
  checks[0].status = "failed";
  assert.equal((await report()).verdict, "failed");
});

test("portable result import updates exactly six scenario statuses atomically and never exports browser edits", async (t) => {
  const { manifest } = await validated(t);
  const ids = Array.from({ length: 6 }, (_, index) => "TR-00" + (index + 1));
  manifest.scenarios = ids.map(id => ({ ...manifest.scenarios[0], id }));
  const official = { verdict: "unresolved", rows: ids.map((id, index) => ({
    scenario: id, required: true, outcome: index === 5 ? "not_run" : "passed",
  })) };
  const { html, fingerprint } = renderRunbook(manifest, official);
  const script = html.match(/<script>([\s\S]+?)<\/script>/u)[1];
  const vm = await import("node:vm");
  const events = new Map();
  const transfer = { hidden: true };
  const feedback = { dataset: {}, textContent: "" };
  const fileInput = { addEventListener: (event, cb) => events.set(event, cb) };
  const click = element => ({ addEventListener: (event, cb) => events.set(element + event, cb) });
  let download;
  let updates = 0;
  let saved = 0;
  let filtered = 0;
  const cards = ids.map(id => ({
    dataset: { status: "not_run" }, input: { value: "not_run" }, notes: "Retain " + id,
    querySelector: function () { return this.input; },
  }));
  const cardById = new Map(ids.map((id, index) => [id, cards[index]]));
  const runScript = script.slice(0, script.indexOf('(()=>{"use strict";'));
  const ui = JSON.parse(script.match(/const ui=(\{.*?\});const storageKey=/u)[1]).resultTransfer;
  const context = vm.createContext({
    cards, cardById, fingerprint, ui, Blob, setTimeout: () => {},
    applyFilters: () => filtered++, save: () => saved++,
    updateCard: (card, status) => { updates++; card.dataset.status = status; },
    URL: { createObjectURL: blob => { download = blob; return "blob:fixture"; } },
    document: {
      querySelector: () => transfer,
      getElementById: id => id === "results-file" ? fileInput
        : id === "results-feedback" ? feedback : click(id),
      createElement: () => ({ click: () => {}, remove: () => {} }),
      body: { append: () => {} },
    },
  });
  vm.runInContext(runScript + "\nbindResultTransfer({ui, fingerprint, cards, cardById, updateCard, applyFilters, save});", context);
  assert.equal(transfer.hidden, false);
  assert.match(html, /data-final-qa-verdict="unresolved"/u);
  const statuses = ["passed", "failed", "blocked", "skipped", "not_run", "passed"];
  const valid = { format: "stnl-runbook-results-v1", fingerprint, results: ids.map((id, index) => ({
    id, status: statuses[index],
  })) };
  const importText = async (source, size = Buffer.byteLength(source)) => {
    fileInput.files = [{ size, text: async () => source }];
    await events.get("change")();
  };
  await importText(JSON.stringify(valid, null, 2));
  assert.deepEqual(cards.map(card => card.input.value), statuses);
  assert.deepEqual(cards.map(card => card.notes), ids.map(id => "Retain " + id));
  for (const bad of [
    { ...valid, fingerprint: "a".repeat(64) },
    { ...valid, format: "stnl-runbook-results-v2" },
    { ...valid, results: valid.results.slice(1) },
    { ...valid, results: [...valid.results.slice(0, -1), valid.results[0]] },
    { ...valid, results: [...valid.results.slice(0, -1), { id: "TR-999", status: "passed" }] },
    { ...valid, results: [...valid.results.slice(0, -1), { id: "TR-006", status: "maybe" }] },
  ]) await importText(JSON.stringify(bad));
  await importText(JSON.stringify(valid).replace('"status":"passed"', '"status":"failed","status":"passed"'));
  await importText(JSON.stringify(valid), 512 * 1024 + 1);
  assert.equal(updates, 6);
  assert.equal(filtered, 1);
  assert.equal(saved, 1);
  assert.deepEqual(cards.map(card => card.input.value), statuses);
  events.get("download-resultsclick")();
  const exported = JSON.parse(await download.text());
  assert.equal(exported.fingerprint, fingerprint);
  assert.deepEqual(exported.results, ids.map((id, index) => ({ id, status: index === 5 ? "not_run" : "passed" })));
});

test("real browser: six executed checks round-trip in the existing Runbook; stale results leave notes and QA alone", {
  skip: process.env.STNL_RUNBOOK_BROWSER_TEST !== "1" ? "requires an isolated Playwright Chromium" : false,
  timeout: 30_000,
}, async (t) => {
  const { manifest, root } = await validated(t);
  const { execFileSync } = await import("node:child_process");
  const { createRequire } = await import("node:module");
  const { pathToFileURL } = await import("node:url");
  const { projectFinalQa } = await import("../lib/final-outcomes.mjs");
  const require = createRequire(import.meta.url);
  const { chromium } = require(process.env.STNL_RUNBOOK_PLAYWRIGHT_MODULE || "playwright");
  const ids = Array.from({ length: 6 }, (_, index) => "TR-00" + (index + 1));
  const testedWork = [{ revision: "a".repeat(40) }];
  const criterion = "AC-001";
  const checks = [];

  // Real processes and assertions; feeds the presentation test at the
  // trusted-readback seam instead of pretending to create Sentinel receipts.
  for (const [index, scenario] of ids.entries()) {
    let exit = 0;
    let output;
    try {
      output = execFileSync(process.execPath, ["-e",
        "require('node:assert/strict').equal([1,2,3].slice(0, Number(process.argv[1])).length, Number(process.argv[2])); process.stdout.write('assertion passed')",
        String(index % 3 + 1), String(index === 4 ? 3 : index % 3 + 1),
      ], { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
    } catch (error) {
      assert.equal(error.status, 1);
      assert.match(error.stderr, /AssertionError/u);
      exit = error.status;
      output = error.stderr;
    }
    const receiptSha256 = "sha256:" + createHash("sha256").update(JSON.stringify([scenario, exit, output])).digest("hex");
    checks.push({ scenario, criterion, status: exit === 0 ? "observed" : "failed", testedWork, receiptSha256 });
  }
  assert.equal(checks.filter(check => check.status === "observed").length, 5);
  assert.equal(checks.filter(check => check.status === "failed").length, 1);
  manifest.scenarios = checks.map(({ scenario, receiptSha256 }) => ({
    ...manifest.scenarios[0], id: scenario, initial_status: "not_run", origins: [{ kind: "acceptance", ref: criterion }],
    final_result: { outcome: "passed", receipt_sha256: receiptSha256 },
  }));
  const proof = await projectFinalQa(manifest, async () => ({ checks }), async () => null);
  assert.equal(proof.verdict, "failed");
  const first = renderRunbook(manifest, proof);
  const runbook = path.join(root, "portable-runbook.html");
  await fs.writeFile(runbook, first.html);
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.STNL_RUNBOOK_CHROMIUM || undefined,
  });
  t.after(() => browser.close());
  const page = await browser.newPage({ acceptDownloads: true });
  const errors = [];
  const requests = [];
  page.on("pageerror", error => errors.push(String(error)));
  page.on("request", request => requests.push(request.url()));
  await page.goto(pathToFileURL(runbook).href);
  await page.getByRole("button", { name: "Import results JSON" }).waitFor();
  assert.equal(await page.locator("[data-scenario-id]").count(), 6);
  await page.locator("#TR-001 [data-notes]").fill("Keep this note");
  await page.locator("#TR-001 [data-evidence-notes]").fill("Keep this evidence note");
  const downloadEvent = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download results JSON" }).click();
  const download = await downloadEvent;
  const originalBytes = await fs.readFile(await download.path());
  const exported = JSON.parse(originalBytes);
  assert.equal(exported.fingerprint, first.fingerprint);
  assert.deepEqual(exported.results, ids.map((id, index) => ({ id, status: index === 4 ? "failed" : "passed" })));
  const status = page.locator("#results-feedback");
  const apply = async (buffer, message) => {
    await page.locator("#results-file").setInputFiles({ name: "runbook-results.json", mimeType: "application/json", buffer });
    await page.waitForFunction(text => document.getElementById("results-feedback").textContent.includes(text), message);
    assert.match(await status.textContent(), new RegExp(message, "u"));
  };
  const statuses = () => page.locator("[data-scenario-id]").evaluateAll(cards => cards.map(card => card.dataset.status));
  await apply(originalBytes, "6 scenarios updated");
  assert.equal(await page.locator("[data-scenario-id]").count(), 6);
  assert.deepEqual(await statuses(), exported.results.map(row => row.status));
  assert.equal(await page.locator("#TR-001 [data-notes]").inputValue(), "Keep this note");
  assert.equal(await page.locator("#TR-001 [data-evidence-notes]").inputValue(), "Keep this evidence note");
  assert.equal(await page.locator("[data-final-qa-verdict]").getAttribute("data-final-qa-verdict"), "failed");
  const duplicate = { ...exported, results: [exported.results[1], ...exported.results.slice(1)] };
  await apply(Buffer.from(JSON.stringify(duplicate)), "Invalid JSON");
  assert.deepEqual(await statuses(), exported.results.map(row => row.status));

  // Regenerate from the same scenarios but a new official readback with an
  // unexecuted manual case. The old fingerprint no longer applies. A matching
  // file can mark local UI green but cannot change authentic QA from unresolved.
  const pendingChecks = checks.map((row, index) => index === 4
    ? { scenario: row.scenario, criterion, testedWork, reason: "MANUAL_QA_REQUIRED" } : row);
  manifest.scenarios[4].final_result = undefined;
  const pending = await projectFinalQa(manifest, async () => ({ checks: pendingChecks }), async () => null);
  assert.equal(pending.verdict, "unresolved");
  assert.equal(pending.rows[4].outcome, "not_run");
  const second = renderRunbook(manifest, pending);
  assert.notEqual(second.fingerprint, first.fingerprint);
  await fs.writeFile(runbook, second.html);
  await page.reload();
  await page.locator("#TR-001 [data-notes]").fill("Current version note");
  await apply(originalBytes, "another Runbook");
  assert.deepEqual(await statuses(), ids.map(() => "not_run"));
  assert.equal(await page.locator("#TR-001 [data-notes]").inputValue(), "Current version note");
  const localOnly = { ...exported, fingerprint: second.fingerprint, results: ids.map(id => ({ id, status: "passed" })) };
  await apply(Buffer.from(JSON.stringify(localOnly)), "6 scenarios updated");
  assert.deepEqual(await statuses(), ids.map(() => "passed"));
  assert.equal(await page.locator("#TR-001 [data-notes]").inputValue(), "Current version note");
  assert.equal(await page.locator("[data-final-qa-verdict]").getAttribute("data-final-qa-verdict"), "unresolved");
  assert.equal(await page.locator("#final-qa li").filter({ hasText: "TR-005" }).count(), 1);
  assert.match(await page.locator("#final-qa li").filter({ hasText: "TR-005" }).textContent(), /Manual evidence is required/u);
  assert.deepEqual(errors, []);
  assert.ok(requests.every(url => url === pathToFileURL(runbook).href || url.startsWith("blob:file:") || url.startsWith("blob:null")), "no external requests");
});
