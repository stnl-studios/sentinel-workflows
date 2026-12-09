// Reporting only. Inputs are the current approved cases and observations already
// verified by the workflow coordinator. No commands or browser state are read here.
import { canonicalJson } from './core.mjs';
import { captureCurrentExecution } from '../execution-current-reader.mjs';
import { parseCurrentJson } from '../execution-current.mjs';
import { currentEvidenceValueSha256 } from '../current-evidence-state.mjs';
import { executionWorkspaceFromContext } from '../execution-workspace.mjs';
import { readOwnedFile, resolveExecutionFilesystemRoots } from '../execution-publication.mjs';
import path from 'node:path';
import { readTestedRevision } from './tested-revision.mjs';
import { deriveFinalQaSuccessor, deriveRepairSuccessor, readRejectedRepairArtifacts } from '../final-qa-successor.mjs';
import { readFinalQaCompanions } from '../final-qa-repository-contract.mjs';
import { resolveFinalQaSelectors } from '../final-qa-selectors.mjs';
import { byteQaFilename, byteQaSelector, readByteQa } from '../final-qa-byte-equality.mjs';
import { observeFinalQaCompanions } from '../final-qa-repositories.mjs';

export async function readCurrentFinalQaReport(specPath, report, { includeReviewWitness = false } = {}) {
  // This is a projection of evidence at the reported revision, not a CLOSE
  // authority. Check it against the active plan and current observed inputs.
  if (report?.format !== 'stnl-final-qa-report-v1' || !Array.isArray(report.checks)) return { checks: [] };
  const image = await captureCurrentExecution(specPath, { includeReviewWitness });
  if (image.inspection.state !== 'COMPLETE') return { checks: [] };
  const activation = parseCurrentJson(Buffer.from(image.activationBytes).toString('utf8'));
  const preparation = parseCurrentJson(Buffer.from(image.files.get('approved-preparation.json')).toString('utf8'));
  const approved = preparation.normativeProjection.global.risks.split(/\r?\n/u)
    .filter(line => line.startsWith('- Final QA: '))
    .map(line => parseCurrentJson(line.slice('- Final QA: '.length)));
  const repairSources = approved.filter(item => Array.isArray(item.repairFiles) && item.repairFiles.length);
  const builtins = new Map(approved.some(item => Object.hasOwn(item, 'builtin'))
    ? resolveFinalQaSelectors(preparation).filter(item => item.builtin).map(row => [row.item.scenario, byteQaSelector(row)])
    : []);

  const observed = [...image.observedByDelivery].map(([id, value]) => [id, currentEvidenceValueSha256(value.manifest)]);
  const roots = await resolveExecutionFilesystemRoots(executionWorkspaceFromContext(image.context));
  const revision = await readTestedRevision(roots.productRoot);
  if (revision === null) return { checks: [] };
  const declarations=readFinalQaCompanions(preparation);
  const approvedWork=activation.normativeSha256;
  const expectedPrimary={repository:image.context.productRoot,revision,approvedWork,inputs:observed};
  let testedCompanions=null;
  let authenticatedCompanions=false;
  const checks = [];
  for (const item of approved) {
    const { scenario, criterion } = item;
    if (!/^TR-[0-9]{3,}$/u.test(scenario)) return { checks: [] };
    const rows = report.checks.filter(row => row?.scenario === scenario);
    const row = rows[0];
    const current = rows.length === 1 && row.criterion === criterion && Array.isArray(row.testedWork) && row.testedWork.length===declarations.length+1
      && observed.length && canonicalJson(row.testedWork[0]) === canonicalJson(expectedPrimary);
    if (!current) return { checks: [] };
    const companions=row.testedWork.slice(1);
    if(testedCompanions===null)testedCompanions=companions;
    if(canonicalJson(companions)!==canonicalJson(testedCompanions))return {checks:[]};
    if (builtins.has(scenario)) {
      const verified = await readByteQa({ directory: path.join(roots.materialRoot, 'final-qa-v1'), image, activation,
        work: row.testedWork, selector: builtins.get(scenario) }, repairSources);
      const sameObservation = row.status === verified.status && row.exit === verified.exit
        && row.receiptSha256 === verified.receiptSha256 && row.sourceReceiptSha256 === verified.sourceReceiptSha256;
      checks.push(sameObservation ? { ...verified, scenario, criterion, testedWork: row.testedWork }
        : { scenario, criterion, testedWork: row.testedWork, reason: 'STALE_OR_MISMATCHED_RESULT' });
      continue;
    }
    if (row.status === 'observed' || row.status === 'failed') {
      try {
        const directory = path.join(roots.materialRoot, 'final-qa-v1');
        const successor = await deriveFinalQaSuccessor({directory,image,activation,scenario,criterion,work:row.testedWork},repairSources);
        const receiptPath = successor?.receipt ?? path.join(directory, scenario + '.json');
        const receipt = parseCurrentJson((await readOwnedFile(receiptPath)).bytes.toString('utf8'));
        const binding = receipt.executionContext?.invocation?.binding;
        if (item.manual === true || receipt.status !== 'completed' || receipt.format !== 'stnl-runner-execution-v2'
            || receipt.executionContext?.invocation?.outputFile !== receiptPath
            || binding?.purpose !== 'approved-final-qa' || binding.scenario !== scenario || binding.criterion !== criterion
            || (declarations.length>0 && binding.isolation!=='node-permission-v1')
            || canonicalJson(binding.testedWork) !== canonicalJson(row.testedWork)
            || currentEvidenceValueSha256(receipt) !== row.receiptSha256
            || !Number.isInteger(receipt.checks?.[0]?.exit)
            || receipt.checks[0].exit !== row.exit
            || (row.exit === 0) !== (row.status === 'observed')) throw new Error('receipt does not match the readback');
        if(declarations.length)authenticatedCompanions=true;
      } catch {
        checks.push({ scenario, criterion, testedWork: row.testedWork, reason: 'STALE_OR_MISMATCHED_RESULT' });
        continue;
      }
      checks.push(row);
    } else {
      checks.push({ scenario, criterion, testedWork: row.testedWork,
        reason: item.manual === true ? 'MANUAL_QA_REQUIRED' : row.reason === 'FINAL_QA_NOT_RUN' ? row.reason : 'FINAL_QA_RECEIPT_UNRESOLVED' });
    }
  }
  if(declarations.length&&(!authenticatedCompanions
    ||!await observeFinalQaCompanions(roots.productRoot,declarations,approvedWork,testedCompanions??[],readTestedRevision)))
    return {checks:[]};
  if(builtins.size){
    const current=await captureCurrentExecution(specPath);
    const fresh=[...current.observedByDelivery].map(([id,value])=>[id,currentEvidenceValueSha256(value.manifest)]);
    if(current.inspection.state!=='COMPLETE'||!Buffer.from(current.activationBytes).equals(Buffer.from(image.activationBytes))
      ||canonicalJson(fresh)!==canonicalJson(observed))return {checks:[]};
  }
  const companionReviews=includeReviewWitness&&testedCompanions?.map(({repository,reviewBase,changes})=>({repository,base:reviewBase,changes}));
  return await readTestedRevision(roots.productRoot) === revision
    ? { checks, ...(includeReviewWitness ? { reviewWitness: image.reviewWitness, reviewMaterialRoot: roots.materialRoot,
      ...(companionReviews?.length?{companionReviews}:{}) } : {}) }
    : { checks: [] };
}

// Read-only authority for CLOSE inventory. Settled repair source artifacts are
// historical and may be archived only with the exact settled repair.
export async function readSettledRepairArtifacts(namespace, names, image) {
  if (image?.inspection.state !== 'COMPLETE' || names.length < 6) return null;
  const preparation = parseCurrentJson(Buffer.from(image.files.get('approved-preparation.json')).toString('utf8'));
  if (readFinalQaCompanions(preparation).length) return null;
  const activation = parseCurrentJson(Buffer.from(image.activationBytes).toString('utf8'));
  const repository = image.context.productRoot;
  const revision = await readTestedRevision(repository);
  if (revision === null) return null;
  const inputs = [...image.observedByDelivery].map(([id, value]) => [id, currentEvidenceValueSha256(value.manifest)]);
  const work = [{ repository, revision, approvedWork: activation.normativeSha256, inputs }];
  const candidates = preparation.normativeProjection.global.risks.split(/\r?\n/u)
    .filter(line => line.startsWith('- Final QA: ')).map(line => parseCurrentJson(line.slice('- Final QA: '.length)))
    .filter(item => Array.isArray(item.repairFiles) && item.repairFiles.length);
  for (const { scenario, criterion, slice, repairFiles } of candidates) {
    const found = await deriveRepairSuccessor({ directory: path.join(namespace, 'final-qa-v1'), image, activation,
      scenario, criterion, work });
    if (!found || found.slice !== slice || !repairFiles.includes(found.changedFile)
        || [...found.artifactDigests.keys()].some(name => !names.includes(name))) continue;
    const artifacts = new Map(found.artifactDigests);
    const entries = image.observedByDelivery.get(found.source.deliveryId)?.manifest.entries ?? [];
    const preimage = new Map(entries.filter(row => row.kind === 'file').map(row => [row.path, row.sha256]));
    // The declared repair changes just one known file; recover its verified preimage.
    const prior = found.source.files?.find(row => row.path === found.changedFile && row.sha256 === found.beforeSha256);
    if (!prior) continue;
    preimage.set(prior.path, prior.sha256);
    const unmatched = names.filter(name => !artifacts.has(name));
    const candidates = unmatched.map(name => /^final-qa-repair-([a-f0-9]{64})\.json$/u.exec(name)?.[1]).filter(Boolean);
    if (unmatched.length !== candidates.length * 4) continue;
    for (const digest of candidates) {
      const rejected = await readRejectedRepairArtifacts({ namespace, candidate: 'sha256:' + digest,
        active: found, authorityPath: image.context.logicalAuthorityPath, repairFiles, preimage });
      if (!rejected) break;
      for (const [name, sha256] of rejected) artifacts.set(name, sha256);
    }
    if (artifacts.size === names.length && names.every(name => artifacts.has(name))) return artifacts;
  }
  return null;
}

// Identify only the original typed receipts carried into the terminal archive.
// Acceptance and review are checked separately by the normal CLOSE gate.
export async function readByteQaArchiveDigests(directory, image) {
  const preparation = parseCurrentJson(Buffer.from(image.files.get('approved-preparation.json')).toString('utf8'));
  if (!preparation.normativeProjection.global.risks.split(/\r?\n/u)
      .some(line => line.startsWith('- Final QA: ') && Object.hasOwn(parseCurrentJson(line.slice(12)), 'builtin'))) return new Map();
  const cases = resolveFinalQaSelectors(preparation);
  if (readFinalQaCompanions(preparation).length || image.inspection.state !== 'COMPLETE') return null;
  const activation = parseCurrentJson(Buffer.from(image.activationBytes).toString('utf8'));
  const repository = image.context.productRoot, revision = await readTestedRevision(repository);
  if (revision === null) return null;
  const inputs = [...image.observedByDelivery].map(([id, value]) => [id, currentEvidenceValueSha256(value.manifest)]);
  const work = [{ repository, revision, approvedWork: activation.normativeSha256, inputs }];
  const repairSources = cases.filter(row => row.repairDeclared).map(row => row.item);
  const digests = new Map();
  for (const row of cases.filter(row => row.builtin)) {
    const selector = byteQaSelector(row);
    const found = await readByteQa({ directory, image, activation, work, selector }, repairSources);
    if (!['observed', 'reused'].includes(found.status)) return null;
    digests.set(byteQaFilename(selector.scenario), found.sourceReceiptSha256 ?? found.receiptSha256);
  }
  return await readTestedRevision(repository) === revision ? digests : null;
}

const outcomes = new Set(['passed', 'failed', 'skipped', 'blocked', 'not_run']);

export function summarizeFinalQa(cases, observations) {
  const seen = new Set();
  const rows = cases.map(({ scenario, criterion, required, testedWork }) => {
    if (seen.has(scenario)) throw new Error(`duplicate final QA case: ${scenario}`);
    seen.add(scenario);
    const base = { scenario, criterion, required: required !== false };
    const reports = observations.filter(row => row.scenario === scenario);
    if (reports.length === 0) return { ...base, outcome: 'not_run', reason: 'NO_RESULT' };
    if (reports.length !== 1) return { ...base, outcome: 'blocked', reason: 'AMBIGUOUS_RESULT' };
    const result = reports[0];
    if (result.criterion !== criterion || !Array.isArray(testedWork) || !testedWork.length
        || !Array.isArray(result.testedWork)
        || canonicalJson(result.testedWork) !== canonicalJson(testedWork)) {
      return { ...base, outcome: 'blocked', reason: 'STALE_OR_MISMATCHED_RESULT' };
    }
    if (!outcomes.has(result.outcome)) {
      return { ...base, outcome: 'blocked', reason: 'UNVERIFIED_RESULT' };
    }
    if (result.outcome === 'passed' || result.outcome === 'failed') {
      if (typeof result.evidence !== 'string' || !result.evidence.trim()) {
        return { ...base, outcome: 'blocked', reason: 'MISSING_EVIDENCE' };
      }
      return { ...base, outcome: result.outcome, evidence: result.evidence, testedWork,
        ...(result.provenance === 'reused' ? { provenance: 'reused' } : {}),
        ...(result.outcome === 'failed' && result.reason ? { reason: result.reason } : {}) };
    }
    return {
      ...base,
      outcome: result.outcome === 'skipped' && !result.reason ? 'not_run' : result.outcome,
      reason: typeof result.reason === 'string' && result.reason.trim() ? result.reason : 'NO_RESULT',
    };
  });
  const required = rows.filter(row => row.required);
  const verdict = required.some(row => row.outcome === 'failed') ? 'failed'
    : required.length && required.every(row => row.outcome === 'passed') ? 'passed'
      : 'unresolved';
  return { verdict, rows };
}

// A successful execution receipt is an observation, not a business verdict.
// A coordinator maps the inspected observation to an approved expectation in
// the existing manifest, using the exact digest from the read-only report.
export async function projectFinalQa(manifest, readReport, readManualEvidence) {
  const report = await readReport();
  if (!Array.isArray(report.checks) || !report.checks.length) return summarizeFinalQa([], []);
  const scenarios = new Map(manifest.scenarios.map(scenario => [scenario.id, scenario]));
  const cases = [];
  const outcomes = [];
  for (const check of report.checks) {
    const { scenario, criterion, testedWork } = check;
    const base = { scenario, criterion, testedWork };
    cases.push(base);
    const card = scenarios.get(scenario);
    const draft = card?.final_result;
    const tracked = card?.origins.some(origin => origin.ref === criterion);
    if (!tracked) {
      outcomes.push({ ...base, outcome: 'blocked', reason: 'MISSING_SCENARIO_BINDING' });
      continue;
    }
    if (check.status === 'failed') {
      outcomes.push({ ...base, outcome: 'failed', evidence: check.receiptSha256 });
    } else if (check.status === 'observed' || check.status === 'reused') {
      outcomes.push(draft && ['passed', 'failed'].includes(draft.outcome)
          && typeof check.receiptSha256 === 'string' && draft.receipt_sha256 === check.receiptSha256
        ? { ...base, outcome: draft.outcome, evidence: check.receiptSha256,
          ...(check.status === 'reused' ? { provenance: 'reused' } : {}),
          ...(draft.outcome === 'failed' ? { reason: draft.reason } : {}) }
        : { ...base, outcome: 'blocked', reason: 'UNREVIEWED_OBSERVATION' });
    } else if (check.reason === 'MANUAL_QA_REQUIRED') {
      if (draft?.source && ['passed', 'failed'].includes(draft.outcome)) {
        const manual = await readManualEvidence(draft.source);
        const valid = manual?.scenario === scenario && manual.criterion === criterion
          && manual.outcome === draft.outcome && typeof manual.tester === 'string' && manual.tester.trim()
          && typeof manual.observed === 'string' && manual.observed.trim()
          && canonicalJson(manual.testedWork) === canonicalJson(testedWork);
        outcomes.push(valid ? { ...base, outcome: manual.outcome, evidence: draft.source }
          : { ...base, outcome: 'blocked', reason: 'STALE_OR_MISMATCHED_RESULT' });
      } else if (draft?.outcome === 'skipped' || draft?.outcome === 'blocked') {
        outcomes.push({ ...base, outcome: draft.outcome, reason: draft.reason });
      } else {
        outcomes.push({ ...base, outcome: 'not_run', reason: check.reason });
      }
    } else {
      outcomes.push({ ...base, outcome: check.reason === 'FINAL_QA_NOT_RUN' ? 'not_run' : 'blocked',
        reason: check.reason });
    }
  }
  const planned = new Set(cases.map(item => item.scenario));
  const work = cases[0].testedWork;
  for (const card of manifest.scenarios) {
    if (planned.has(card.id)) continue;
    const extra = { scenario: card.id, criterion: '', required: card.final_result?.optional !== true, testedWork: work };
    cases.push(extra);
    if (card.final_result?.outcome === 'skipped') {
      outcomes.push({ ...extra, outcome: 'skipped', reason: card.final_result.reason });
    }
  }
  return summarizeFinalQa(cases, outcomes);
}
