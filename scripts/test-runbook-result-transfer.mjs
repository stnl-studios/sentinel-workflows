import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { inspectWorkspace } from "../skills/workflows/stnl-spec-test-runbook/runtime/lib/core.mjs";
import { validateManifest } from "../skills/workflows/stnl-spec-test-runbook/runtime/lib/manifest.mjs";
import { renderRunbook } from "../skills/workflows/stnl-spec-test-runbook/runtime/lib/render.mjs";
import { copyFixture, readManifest } from "../skills/workflows/stnl-spec-test-runbook/runtime/test/helpers.mjs";

async function validated(t) {
  const root = await copyFixture(t);
  const raw = await readManifest(root);
  const inspection = await inspectWorkspace(root, raw.scope.kind, raw.scope.selection);
  return { root, raw, inspection, manifest: validateManifest(raw, inspection) };
}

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
  const { projectFinalQa } = await import("../skills/workflows/stnl-spec-test-runbook/runtime/lib/final-outcomes.mjs");
  // Preserve the former runtime test’s lookup for local Playwright and relative overrides.
  const require = createRequire(new URL("../skills/workflows/stnl-spec-test-runbook/runtime/test/render.test.mjs", import.meta.url));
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

test("formal summary links only the required blocker, independent of local tracking", async (t) => {
  const { manifest } = await validated(t);
  manifest.scenarios = ["TR-001", "TR-002", "TR-003"].map(id => ({
    ...manifest.scenarios[0], id, initial_status: "not_run",
  }));
  const extra = { scenario: "TR-001", required: false, outcome: "failed", reason: "Supplemental check differed" };
  const required = { scenario: "TR-002", required: true, outcome: "failed", reason: "Required count mismatch", evidence: "sha256:" + "a".repeat(64) };
  const pending = { scenario: "TR-003", required: true, outcome: "not_run", reason: "MANUAL_QA_REQUIRED" };
  const blocked = renderRunbook(manifest, { verdict: "failed", rows: [extra, pending, required] }).html;
  assert.match(blocked, /href="#TR-002" data-scenario-link data-formal-blocker[^<]*>[^<]+<\/a> · .*Required count mismatch/u);
  assert.equal((blocked.match(/data-formal-blocker/gu) ?? []).length, 1);
  const unresolved = renderRunbook(manifest, { verdict: "unresolved", rows: [extra, pending] }).html;
  assert.match(unresolved, /href="#TR-003" data-scenario-link data-formal-blocker/u);
  assert.match(unresolved, /Manual evidence is required|Falta evidência de teste manual/u);
  const ready = renderRunbook(manifest, { verdict: "passed", rows: [extra, { ...required, outcome: "passed", reason: undefined }] }).html;
  assert.doesNotMatch(ready, /data-formal-blocker/u);
  assert.doesNotMatch(renderRunbook(manifest, { verdict: "failed", rows: [
    { ...required, scenario: "TR-999" },
  ] }).html, /data-formal-blocker/u);
});

test("real browser: mobile Runbook opens the required blocker without a horizontal scroll", {
  skip: process.env.STNL_RUNBOOK_BROWSER_TEST !== "1" ? "requires an isolated Playwright Chromium" : false,
  timeout: 30_000,
}, async (t) => {
  const { manifest, root } = await validated(t);
  const { createRequire } = await import("node:module");
  const { pathToFileURL } = await import("node:url");
  const require = createRequire(new URL("../skills/workflows/stnl-spec-test-runbook/runtime/test/render.test.mjs", import.meta.url));
  const { chromium } = require(process.env.STNL_RUNBOOK_PLAYWRIGHT_MODULE || "playwright");
  manifest.scenarios = ["TR-001", "TR-002"].map(id => ({
    ...manifest.scenarios[0], id, initial_status: "not_run",
  }));
  const evidence = "sha256:" + "a".repeat(64);
  const extra = { scenario: "TR-001", required: false, outcome: "failed", evidence };
  const required = { scenario: "TR-002", required: true, outcome: "failed", evidence, reason: "Required count mismatch" };
  const runbook = path.join(root, "mobile-runbook.html");
  const browser = await chromium.launch({ headless: true, executablePath: process.env.STNL_RUNBOOK_CHROMIUM || undefined });
  t.after(() => browser.close());
  for (const verdict of ["failed", "passed"]) {
    await fs.writeFile(runbook, renderRunbook(manifest, { verdict, rows: [
      extra, verdict === "failed" ? required : { ...required, outcome: "passed", reason: undefined },
    ] }).html);
    for (const width of [320, 375]) {
      const page = await browser.newPage({ viewport: { width, height: 700 } });
      await page.goto(pathToFileURL(runbook).href);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      assert.equal(await page.locator("[data-next-link]").getAttribute("href"), "#TR-001");
      const formal = page.locator("#final-qa");
      const link = formal.locator("[data-formal-blocker]");
      if (verdict === "failed") {
        assert.equal(await link.getAttribute("href"), "#TR-002");
        assert.match(await formal.locator("li").nth(1).textContent(), /Required count mismatch/u);
        await link.click();
        assert.equal(await page.locator("#TR-002").evaluate(card => card.classList.contains("is-focused")), true);
        await page.locator('#TR-002 [data-result="passed"]').click();
      } else assert.equal(await link.count(), 0);
      assert.equal(await formal.locator("[data-final-qa-verdict]").getAttribute("data-final-qa-verdict"), verdict);
      await page.close();
    }
  }
});
