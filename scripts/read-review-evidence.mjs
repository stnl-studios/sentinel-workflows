#!/usr/bin/env node
// Optional evidence for one explicit workflow, not inferred for a benchmark cell.
import {pathToFileURL} from 'node:url';
import {readRunbookDiagnosticEvidence, readRunbookReviewEvidence} from '../skills/workflows/stnl-spec-test-runbook/runtime/generate-runbook.mjs';
import {runRunbookReview} from '../skills/workflows/stnl-spec-test-runbook/runtime/review-runbook.mjs';

const blank = () => ({status:'unobserved', observations:[], findingCount:null});
const unavailable = () => ({schemaVersion:1, finalRunbook:blank(), finalDiffReview:blank()});

export async function readReviewEvidence({specPath, manifestPath, finalReportPath, options = {}, base = null}) {
  const output = unavailable();
  const readQa = () => readRunbookDiagnosticEvidence(specPath, manifestPath, options, finalReportPath);
  const readBinding = () => readRunbookReviewEvidence(specPath, manifestPath, options, finalReportPath);
  const qa = await readQa().catch(() => null);
  if (!qa) return output;
  const observed = qa.rows.filter(row => row.evidenceSha256);
  if (observed.length) output.finalRunbook = {
    status:qa.rows.every(row => !row.required || row.evidenceSha256) ? 'observed' : 'partial',
    observations:observed, findingCount:null,
    observedFailedScenarios:observed.filter(row => row.outcome === 'failed').length,
    requiredCoverage:{observed:observed.filter(row => row.required).length,total:qa.rows.filter(row => row.required).length},
  };
  if (qa.verdict !== 'passed') return output;

  const binding = await readBinding().catch(() => null);
  if (!binding) return output;
  const review = await runRunbookReview({specPath, manifestPath, finalReportPath, options, base, reportOnly:true});
  // Discard observations if the backing Runbook changed between reads. An empty
  // eligible target list is not a completed clean technical/business review.
  const [finalBinding, finalQa] = await Promise.all([
    readBinding().catch(() => null), readQa().catch(() => null),
  ]);
  if (finalBinding?.runbookSha256 !== binding.runbookSha256 || JSON.stringify(finalQa) !== JSON.stringify(qa)) {
    return unavailable();
  }
  if (review.state !== 'AWAITING_HUMAN_CLOSE' && review.reason !== 'NATIVE_REVIEW_FINDINGS') return output;
  if (!review.reviews.length || review.runbookSha256 !== binding.runbookSha256) return output;
  const observations = review.reviews.map(({targetSha256, outputSha256, host, verdict, findings}) => ({
    targetSha256, outputSha256, host, verdict,
    findingCount:Array.isArray(findings) ? findings.length : null,
  }));
  const allCountsKnown = observations.every(row => row.findingCount !== null);
  output.finalDiffReview = {status:allCountsKnown ? 'observed' : 'partial', observations,
    findingCount:allCountsKnown ? observations.reduce((sum, row) => sum + row.findingCount, 0) : null};
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [specPath, manifestPath, finalReportPath, optionsJson = '{}', base = null, ...extra] = process.argv.slice(2);
  if (!specPath || !manifestPath || !finalReportPath || extra.length) {
    process.stderr.write('Usage: read-review-evidence.mjs SPEC MANIFEST FINAL_QA_REPORT [OPTIONS_JSON [BASE_SHA]]\n');
    process.exitCode=2;
  } else {
    try {
      const options = JSON.parse(optionsJson);
      process.stdout.write(JSON.stringify(await readReviewEvidence({specPath, manifestPath, finalReportPath, options, base}), null, 2)+'\n');
    } catch {
      process.stderr.write('Invalid diagnostic inputs\n');
      process.exitCode=2;
    }
  }
}
