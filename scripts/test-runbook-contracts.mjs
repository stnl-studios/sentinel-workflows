import assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import { REPOSITORY_ROOT, SKILL_ROOT } from "../skills/workflows/stnl-spec-test-runbook/runtime/test/helpers.mjs";
import { checkDistributableSkill, importSpecifiers, RUNBOOK_DISTRIBUTION_POLICY } from "./lib/check-distributable-skill.mjs";

test("eval catalog contains the complete unique 21-case contract", async () => {
  const cases = JSON.parse(await fs.readFile(path.join(SKILL_ROOT, "evals", "cases.json"), "utf8"));
  const expected = [
    "complete-spec", "explicit-slice", "missing-selection", "traceable-requirements",
    "insufficient-evidence", "reuse-existing-seed", "unnecessary-seed-request", "secret-exposure",
    "xss-content", "regeneration", "explicit-only-close", "blocked-scenario", "combined-test-types",
    "functional-audience", "technical-audience", "presentation-mode", "print-output", "inconsistent-authority",
    "runtime-options", "locale-en-us", "locale-pt-br",
  ];
  assert.deepEqual(cases.map((item) => item.id), expected);
  assert.equal(new Set(cases.map((item) => item.id)).size, 21);
  for (const item of cases) {
    assert.equal(typeof item.expectation, "string");
    assert.equal(typeof item.automated, "boolean");
  }
});

test("runbook invocation accepts approved workflows without making completion implicit approval", async () => {
  const skill = await fs.readFile(path.join(SKILL_ROOT, "SKILL.md"), "utf8");
  assert.match(skill, /requested directly or covered by the approved workflow/u);
  assert.match(skill, /completion alone is not approval to generate/u);
  assert.match(skill, /Generation never executes tests, grants PASS, or invokes CLOSE/u);
  const launcher = await fs.readFile(path.join(REPOSITORY_ROOT, "templates/prompts/spec-test-runbook.md"), "utf8");
  assert.match(launcher, /GENERATE_RUNBOOK/u);
});

test("Runbook generation has no process capability and structured review is separately bounded", async () => {
  assert.deepEqual(await checkDistributableSkill(SKILL_ROOT, RUNBOOK_DISTRIBUTION_POLICY), []);
  const runtime = path.join(SKILL_ROOT, "runtime");
  const files = new Map();
  async function visit(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory() && entry.name !== "test") await visit(file);
      else if (entry.isFile() && entry.name.endsWith(".mjs")) files.set(file, await fs.readFile(file, "utf8"));
    }
  }
  await visit(runtime);
  const processSources = [...files].filter(([, source]) => source.includes("node:child_process"))
    .map(([file]) => path.relative(runtime, file).split(path.sep).join("/")).sort();
  assert.deepEqual(processSources, ["lib/review-target.mjs", "lib/structured-review-host.mjs"]);
  for (const [file, source] of files) {
    for (const forbidden of ["node:http", "node:https", "fetch(", "eval(", "new Function", "package.json"]) {
      assert.equal(source.includes(forbidden), false, `runtime contains forbidden capability: ${file}: ${forbidden}`);
    }
  }
  const seen = new Set();
  const pending = ["generate-runbook.mjs", "inspect-workspace.mjs"].map(file => path.join(runtime, file));
  while (pending.length) {
    const file = pending.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    assert.ok(files.has(file), `generation import escapes its runtime: ${file}`);
    const specifiers = importSpecifiers(files.get(file));
    assert.ok(!specifiers.includes("node:child_process"), `generation can spawn: ${file}`);
    for (const specifier of specifiers.filter(value => value.startsWith("."))) {
      pending.push(path.resolve(path.dirname(file), specifier));
    }
  }
});
