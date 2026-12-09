#!/usr/bin/env node

import * as fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

import { assertNoSymlinkComponents, canonicalJson, inspectWorkspace, lstatOrNull, parseStrictJson } from "./lib/core.mjs";
import { requireBoundedEvidenceFile, validateManifest, validateManifestEvidence } from "./lib/manifest.mjs";
import { publishRunbook } from "./lib/publish.mjs";
import { renderRunbook } from "./lib/render.mjs";
import { projectFinalQa, readCurrentFinalQaReport } from "./lib/final-outcomes.mjs";

async function readManifest(manifestPath) {
  const requested = path.resolve(String(manifestPath));
  await assertNoSymlinkComponents(requested, "manifest");
  const metadata = await lstatOrNull(requested);
  if (metadata === null || metadata.isSymbolicLink() || !metadata.isFile()) {
    throw new Error(`manifest must be a real file: ${requested}`);
  }
  if (metadata.nlink !== 1) {
    throw new Error(`manifest must be a single-link real file: ${requested}`);
  }
  if (metadata.size > 2_000_000) throw new Error("manifest exceeds the 2 MB safety limit");
  return parseStrictJson(await fs.readFile(requested, "utf8"), "manifest");
}

async function inspectRunbookEvidence(specPath, manifestPath, optionsValue, finalReportPath, includeReviewWitness = false) {
  const requestedManifest = path.resolve(String(manifestPath));
  const raw = await readManifest(manifestPath);
  if (raw === null || typeof raw !== "object" || Array.isArray(raw) || raw.scope === null || typeof raw.scope !== "object") {
    throw new Error("manifest.scope is required");
  }
  const inspection = await inspectWorkspace(specPath, raw.scope.kind, raw.scope.selection, optionsValue);
  const physicalManifest = await fs.realpath(requestedManifest);
  async function requireEphemeral(file, name) {
    const physical = await fs.realpath(file);
    for (const [label, root] of [["SPEC", inspection.spec_root], ["execution", inspection.execution_root], ["output", inspection.output_root]]) {
      if (root === null) continue;
      const boundary = path.relative(root, physical);
      if (boundary === "" || (!boundary.startsWith(`..${path.sep}`) && boundary !== ".." && !path.isAbsolute(boundary))) {
        throw new Error(`${name} must be ephemeral outside the ${label} root: ${file}`);
      }
    }
  }
  await requireEphemeral(physicalManifest, "manifest");
  const manifest = validateManifest(raw, inspection);
  await validateManifestEvidence(manifest, inspection);
  // Standalone Runbooks stay usable without activating the workflow. Only the
  // coordinator's explicit final-results projection reads existing QA receipts.
  const manualEvidence = new Map();
  let reviewWitness = null;
  let reviewMaterialRoot = null;
  let companionReviews = [];
  let verifiedQaChecks = [];
  let finalQa = { verdict: "unresolved", rows: [] };
  if (finalReportPath !== null) {
    await requireEphemeral(finalReportPath, "final QA report");
    const report = await readManifest(finalReportPath);
    finalQa = await projectFinalQa(manifest,
      async () => {
        const current = await readCurrentFinalQaReport(inspection.authority_path, report, { includeReviewWitness });
        reviewWitness = current.reviewWitness ?? null;
        reviewMaterialRoot = current.reviewMaterialRoot ?? null;
        companionReviews = current.companionReviews ?? [];
        verifiedQaChecks = current.checks ?? [];
        return current;
      },
      async source => {
        if (!manifest.sources.some(item => item.path === source)) return null;
        try {
          const { candidate, metadata } = await requireBoundedEvidenceFile(inspection.source_root, source, "manual QA evidence");
          if (metadata.size > 64 * 1024) return null;
          const manual = parseStrictJson(await fs.readFile(candidate, "utf8"), "manual QA evidence");
          manualEvidence.set(source, manual);
          return manual;
        } catch {
          return null;
        }
      });
  }
  return { inspection, manifest, finalQa, manualEvidence, reviewWitness, reviewMaterialRoot, companionReviews, verifiedQaChecks };
}

// Read the same evidence again from its authoritative sources. This neither
// renders nor publishes a Runbook and never accepts a browser/HTML verdict.
export async function readRunbookReviewEvidence(specPath, manifestPath, optionsValue = {}, finalReportPath = null) {
  const { inspection, manifest, finalQa, manualEvidence, reviewWitness, reviewMaterialRoot, companionReviews } =
    await inspectRunbookEvidence(specPath, manifestPath, optionsValue, finalReportPath, true);
  if (inspection.scope.kind !== "SPEC" || finalQa.verdict !== "passed") return null;
  const work = finalQa.rows.filter(row => row.required).map(row => row.testedWork);
  const canonicalWork = canonicalJson(work[0]);
  if (work.some(row => canonicalJson(row) !== canonicalWork)) return null;
  return {
    finalQa: "passed",
    testedWork: work[0],
    reviewWitness,
    reviewMaterialRoot,
    ...(companionReviews.length?{companionReviews}:{}),
    runbookSha256: "sha256:" + createHash("sha256").update(canonicalJson({
      format: "stnl-runbook-review-evidence-v1",
      manifest, finalQa, reviewWitness, ...(companionReviews.length?{companionReviews}:{}), manual: [...manualEvidence.entries()],
    })).digest("hex"),
  };
}

// Diagnostic projection only. Publish neither HTML nor a new QA verdict.
export async function readRunbookDiagnosticEvidence(specPath, manifestPath, optionsValue = {}, finalReportPath = null) {
  const { inspection, finalQa, manualEvidence, verifiedQaChecks } =
    await inspectRunbookEvidence(specPath, manifestPath, optionsValue, finalReportPath);
  if (inspection.scope.kind !== "SPEC" || !finalQa.rows.length) return null;
  return { verdict: finalQa.verdict, rows: projectRunbookDiagnosticRows(finalQa.rows, verifiedQaChecks, manualEvidence) };
}

export function projectRunbookDiagnosticRows(rows, verifiedQaChecks, manualEvidence) {
  const checked = new Map(verifiedQaChecks.map(row => [row.scenario, row]));
  const sha256 = value => typeof value === "string" && /^sha256:[a-f0-9]{64}$/u.test(value);
  return rows.map(({scenario, criterion, required, outcome, evidence, testedWork, provenance}) => {
    const row = {scenario, criterion, required, outcome};
    const current = checked.get(scenario);
    if (!testedWork || current?.criterion !== criterion) return row;
    if (current.status === "observed" || current.status === "failed" || current.status === "reused") {
      if (!sha256(evidence) || current.receiptSha256 !== evidence) return row;
      if (current.status === "reused") {
        if (provenance !== "reused" || !sha256(current.sourceReceiptSha256)) return row;
        return {...row, evidenceSha256:evidence, evidenceType:"native-reuse-proof", reused:true,
          sourceReceiptSha256:current.sourceReceiptSha256};
      }
      return {...row, evidenceSha256:evidence, evidenceType:"native-receipt", reused:false};
    }
    if (current.reason !== "MANUAL_QA_REQUIRED") return row;
    const manual = manualEvidence.get(evidence);
    if (manual?.scenario !== scenario || manual?.criterion !== criterion || manual?.outcome !== outcome) return row;
    return {...row, evidenceSha256:"sha256:" + createHash("sha256").update(canonicalJson(manual)).digest("hex"),
      evidenceType:"manual-observation", reused:false};
  });
}

export async function generateRunbook(specPath, manifestPath, optionsValue = {}, finalReportPath = null) {
  const { inspection, manifest, finalQa } =
    await inspectRunbookEvidence(specPath, manifestPath, optionsValue, finalReportPath);
  const rendered = renderRunbook(manifest, finalQa);
  const output = await publishRunbook(inspection.output_root, rendered.html);
  return {
    status: "GENERATED",
    output,
    fingerprint: rendered.fingerprint,
    scope: inspection.scope,
    configuration: inspection.configuration,
    scenarios: manifest.scenarios.length,
    final_qa: finalQa.verdict,
    coverage_records: manifest.coverage.length,
    helpers: manifest.helper_artifacts.map((item) => path.join(inspection.output_root, ...item.path.split("/"))),
  };
}

export async function main(arguments_) {
  if (arguments_.length < 2 || arguments_.length > 4) {
    process.stderr.write("usage: generate-runbook.mjs SPEC_PATH MANIFEST_PATH [RUNBOOK_OPTIONS_JSON [FINAL_QA_REPORT_PATH]]\n");
    return 2;
  }
  try {
    const result = await generateRunbook(
      arguments_[0],
      arguments_[1],
      arguments_[2] === undefined ? {} : parseStrictJson(arguments_[2], "RUNBOOK_OPTIONS"),
      arguments_[3] ?? null,
    );
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  } catch (error) {
    process.stderr.write(`BLOCKED: ${error.message}\n`);
    return 1;
  }
}

const executed = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (executed) process.exitCode = await main(process.argv.slice(2));
