import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  inspectWorkspace,
  normalizeRunbookOptions,
  parseStrictJson,
  RUNBOOK_OPTION_DEFAULTS,
} from "../lib/core.mjs";
import { validateManifest } from "../lib/manifest.mjs";
import { generateRunbook } from "../generate-runbook.mjs";
import { copyFixture, readManifest, REPOSITORY_ROOT, SKILL_ROOT } from "./helpers.mjs";

const DEFAULT_CONFIGURATION = structuredClone(RUNBOOK_OPTION_DEFAULTS);

test("options omitted normalize through the runtime authority", () => {
  assert.deepEqual(normalizeRunbookOptions(), DEFAULT_CONFIGURATION);
});

test("empty options materialize every deterministic default", () => {
  assert.deepEqual(normalizeRunbookOptions({}), {
    audience: ["mixed"],
    test_types: ["smoke", "functional", "integration", "acceptance", "negative", "regression"],
    environment: null,
    depth: "detailed",
    data_preparation: ["existing_data"],
    evidence: [
      "screenshot", "video", "request_response", "logs", "generated_ids", "database_result",
      "visual_result", "status_http", "events", "message_to_user",
    ],
    presentation: true,
    helpers: false,
    locale: "en-US",
  });
});

test("invalid RUNBOOK_OPTIONS JSON is rejected before inspection", () => {
  assert.throws(() => parseStrictJson('{"locale":"en-US",}', "RUNBOOK_OPTIONS"), /RUNBOOK_OPTIONS must be valid JSON/u);
  for (const [entry, arguments_] of [
    [path.join(SKILL_ROOT, "runtime", "inspect-workspace.mjs"), [".", "SPEC", "{}", "{"]],
    [path.join(SKILL_ROOT, "runtime", "generate-runbook.mjs"), [".", "missing-manifest.json", "{"]],
  ]) {
    const result = spawnSync(process.execPath, [entry, ...arguments_], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /BLOCKED: RUNBOOK_OPTIONS must be valid JSON/u);
  }
});

test("strict JSON rejects duplicate root and nested object keys without changing valid parsing", () => {
  assert.throws(
    () => parseStrictJson('{"locale":"en-US","locale":"pt-BR"}', "RUNBOOK_OPTIONS"),
    /duplicate object key locale/u,
  );
  assert.throws(
    () => parseStrictJson('{"scope":{"kind":"SPEC","kind":"CUSTOM"}}', "manifest"),
    /duplicate object key kind/u,
  );
  assert.deepEqual(
    parseStrictJson('{"scope":{"kind":"SPEC","selection":{}},"sources":[]}', "manifest"),
    { scope: { kind: "SPEC", selection: {} }, sources: [] },
  );
});

test("unknown option keys are rejected", () => {
  assert.throws(() => normalizeRunbookOptions({ unknown_option: true }), /unknown fields: unknown_option/u);
  assert.throws(() => normalizeRunbookOptions(null), /RUNBOOK_OPTIONS must be a JSON object/u);
  assert.throws(() => normalizeRunbookOptions([]), /RUNBOOK_OPTIONS must be a JSON object/u);
});

test("unsupported depth enum is rejected", () => {
  assert.throws(() => normalizeRunbookOptions({ depth: "banana" }), /depth must be one of concise\|detailed\|guided/u);
});

test("booleans reject strings and numbers", () => {
  assert.throws(() => normalizeRunbookOptions({ helpers: "yes" }), /helpers must be boolean/u);
  assert.throws(() => normalizeRunbookOptions({ presentation: 1 }), /presentation must be boolean/u);
});

test("arrays reject wrong structure and invalid elements", () => {
  assert.throws(() => normalizeRunbookOptions({ audience: [] }), /audience must be a non-empty array/u);
  assert.throws(() => normalizeRunbookOptions({ test_types: "smoke" }), /test_types must be a non-empty array/u);
  assert.throws(() => normalizeRunbookOptions({ data_preparation: ["banana"] }), /data_preparation\[0\] must be one of/u);
  assert.throws(() => normalizeRunbookOptions({ evidence: ["screenshot", 7] }), /evidence\[1\] must be a concise non-empty string/u);
  assert.throws(() => normalizeRunbookOptions({ evidence: ["screenshot", "screenshot"] }), /must not contain duplicates/u);
});

test("omitted locale deterministically defaults to en-US", () => {
  assert.equal(normalizeRunbookOptions({ depth: "guided" }).locale, "en-US");
});

test("en-US locale is accepted exactly", () => {
  assert.equal(normalizeRunbookOptions({ locale: "en-US" }).locale, "en-US");
});

test("pt-BR locale is accepted exactly", () => {
  assert.equal(normalizeRunbookOptions({ locale: "pt-BR" }).locale, "pt-BR");
});

test("locale aliases, case variants, detection tokens, and other locales are rejected", () => {
  for (const locale of ["en", "pt", "pt_BR", "pt-br", "es-ES", "auto", "system"]) {
    assert.throws(() => normalizeRunbookOptions({ locale }), /locale must be one of en-US\|pt-BR/u, locale);
  }
});

test("custom options normalize to one complete effective configuration", () => {
  const configuration = normalizeRunbookOptions({
    audience: ["functional_qa", "product_owner"],
    test_types: ["smoke", "acceptance"],
    environment: "staging",
    depth: "guided",
    data_preparation: ["fixture"],
    evidence: ["screenshot", "request_response"],
    presentation: false,
    helpers: true,
    locale: "pt-BR",
  });
  assert.deepEqual(configuration, {
    audience: ["functional_qa", "product_owner"],
    test_types: ["smoke", "acceptance"],
    environment: "staging",
    depth: "guided",
    data_preparation: ["fixture"],
    evidence: ["screenshot", "request_response"],
    presentation: false,
    helpers: true,
    locale: "pt-BR",
  });
});

test("inspection configuration is the effective manifest configuration", async (t) => {
  const root = await copyFixture(t);
  const raw = await readManifest(root);
  const options = { locale: "pt-BR", presentation: false };
  const inspection = await inspectWorkspace(root, raw.scope.kind, raw.scope.selection, options);
  raw.configuration = structuredClone(inspection.configuration);
  const manifest = validateManifest(raw, inspection);
  assert.deepEqual(manifest.configuration, inspection.configuration);

  const divergent = structuredClone(raw);
  divergent.configuration.locale = "en-US";
  assert.throws(() => validateManifest(divergent, inspection), /does not exactly match normalized RUNBOOK_OPTIONS/u);

  const incompatible = structuredClone(raw);
  incompatible.configuration = structuredClone(DEFAULT_CONFIGURATION);
  incompatible.helper_artifacts = [{ path: "seed.mjs", purpose: "Seed bounded test data" }];
  const defaultInspection = await inspectWorkspace(root, raw.scope.kind, raw.scope.selection);
  assert.throws(() => validateManifest(incompatible, defaultInspection), /helper_artifacts require RUNBOOK_OPTIONS.helpers=true/u);
});

test("runtime defaults and manifest stay aligned with the skill while the launcher passes options through", async (t) => {
  const [reference, skill, launcher] = await Promise.all([
    fs.readFile(path.join(SKILL_ROOT, "references", "runbook-manifest.md"), "utf8"),
    fs.readFile(path.join(SKILL_ROOT, "SKILL.md"), "utf8"),
    fs.readFile(path.join(REPOSITORY_ROOT, "templates", "prompts", "spec-test-runbook.md"), "utf8"),
  ]);
  const example = reference.match(/```json\n([\s\S]*?)\n```/u);
  assert.notEqual(example, null);
  const exampleManifest = parseStrictJson(example[1], "runbook manifest example");
  assert.deepEqual(exampleManifest.configuration, DEFAULT_CONFIGURATION);

  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "stnl-runbook-example-"));
  t.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const project = path.join(temporary, "project");
  await fs.mkdir(path.join(project, ".git"), { recursive: true });
  const requirements = path.join(project, "requirements.md");
  await fs.writeFile(requirements, "# Requirements\n\n- REQ-001: observable behavior\n", "utf8");
  const manifestPath = path.join(temporary, "manifest.json");
  await fs.writeFile(manifestPath, example[1], "utf8");
  const generated = await generateRunbook(requirements, manifestPath);
  assert.equal(generated.status, "GENERATED");
  assert.equal(generated.scenarios, 1);

  for (const key of Object.keys(DEFAULT_CONFIGURATION)) {
    assert.ok(skill.includes(`\`${key}\``), `SKILL.md omits ${key}`);
  }
  for (const locale of ["en-US", "pt-BR"]) {
    assert.ok(skill.includes(locale), `SKILL.md omits ${locale}`);
    assert.ok(reference.includes(locale), `manifest reference omits ${locale}`);
  }
  assert.match(launcher, /^RUNBOOK_OPTIONS=\{\{RUNBOOK_OPTIONS\}\}$/mu);
  assert.match(skill, /<RUNBOOK_SELECTION> \[RUNBOOK_OPTIONS\]/u);
  assert.match(skill, /<MANIFEST_PATH> \[RUNBOOK_OPTIONS\]/u);
});

test("CLI arity permits omitted options and rejects excess arguments", async (t) => {
  const root = await copyFixture(t);
  const inspectEntry = path.join(SKILL_ROOT, "runtime", "inspect-workspace.mjs");
  const omitted = spawnSync(process.execPath, [inspectEntry, root, "SPEC", "{}"], { encoding: "utf8" });
  assert.equal(omitted.status, 0, omitted.stderr);
  assert.deepEqual(JSON.parse(omitted.stdout).configuration, DEFAULT_CONFIGURATION);

  for (const [entry, arguments_, usage] of [
    [inspectEntry, ["spec", "SPEC", "{}", "{}", "extra"], /RUNBOOK_OPTIONS_JSON/u],
    [path.join(SKILL_ROOT, "runtime", "generate-runbook.mjs"), ["spec", "manifest", "{}", "report", "extra"], /RUNBOOK_OPTIONS_JSON/u],
  ]) {
    const result = spawnSync(process.execPath, [entry, ...arguments_], { encoding: "utf8" });
    assert.equal(result.status, 2);
    assert.match(result.stderr, usage);
  }
});

test("Runbook reads loose, packed, detached and linked-worktree HEAD without a process capability", async (t) => {
  const { readTestedRevision } = await import("../lib/tested-revision.mjs");
  // Final QA supplies a physical product root even when TMPDIR has an alias.
  const home = await fs.realpath(path.dirname(await copyFixture(t)));
  const clone = path.join(home, "fresh-repo");
  const linked = path.join(home, "linked-repo");
  await fs.mkdir(clone);
  const git = (...args) => {
    const result = spawnSync("git", ["-C", clone, ...args], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git("init", "-q");
  assert.equal(await readTestedRevision(clone), null);
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--allow-empty", "-qm", "First");
  const head = git("rev-parse", "HEAD");
  assert.equal(await readTestedRevision(clone), head);
  git("pack-refs", "--all", "--prune");
  assert.equal(await readTestedRevision(clone), head);
  git("worktree", "add", "--detach", linked, head);
  assert.equal(await readTestedRevision(linked), head);
  git("switch", "--detach", head);
  assert.equal(await readTestedRevision(clone), head);

  const alias = path.join(home, "alias");
  await fs.symlink(clone, alias, "dir");
  assert.equal(await readTestedRevision(alias), null, "noncanonical root");

  // A copied worktree pointer still points back to the original worktree.
  const foreign = path.join(home, "foreign");
  await fs.mkdir(foreign);
  await fs.copyFile(path.join(linked, ".git"), path.join(foreign, ".git"));
  assert.equal(await readTestedRevision(foreign), null, "nonreciprocal worktree");

  assert.equal(Object.hasOwn(process.env, "GIT_DIR"), false);
  try {
    process.env.GIT_DIR = path.join(clone, ".git");
    assert.equal(await readTestedRevision(clone), null, "Git authority override");
  } finally {
    delete process.env.GIT_DIR;
  }

  const metadata = path.join(clone, ".git", "HEAD");
  const copy = path.join(home, "saved-head");
  await fs.link(metadata, copy);
  assert.equal(await readTestedRevision(clone), null, "hardlinked HEAD");
  await fs.unlink(metadata);
  await fs.symlink(copy, metadata);
  assert.equal(await readTestedRevision(clone), null, "symlinked HEAD");
  await fs.unlink(metadata);
  await fs.writeFile(metadata, head.padEnd(4096));
  assert.equal(await readTestedRevision(clone), head);
  await fs.appendFile(metadata, " ");
  assert.equal(await readTestedRevision(clone), null, "oversized HEAD");
});
