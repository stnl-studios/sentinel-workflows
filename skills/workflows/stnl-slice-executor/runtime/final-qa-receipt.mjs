// Internal final-QA receipt adapter. The coordinator must supply an admission
// verified against the approved plan and the current execution, never raw Runbook HTML.
import fs from 'node:fs/promises';
import { readOwnedFile, parseStrictJson } from './execution-publication.mjs';
import { assertCompletedRunnerReceipt, executeRunnerVerification } from './runner-verification.mjs';

export async function continueFinalQaCheck({ readAdmission, outputFile, readOnly = false, restrictedNode = false, startGuard }) {
  const admission = await readAdmission();
  if (admission?.state !== 'COMPLETE' || !admission.coveredByApprovedPlan) {
    return { status: 'pending', reason: admission?.reason??'FINAL_QA_NOT_ADMITTED' };
  }
  const { scenario, criterion, testedWork, verification } = admission;
  if (typeof scenario !== 'string' || !scenario || typeof criterion !== 'string' || !criterion
      || !Array.isArray(testedWork) || !testedWork.length
      || !Array.isArray(verification?.checks) || verification.checks.length !== 1) {
    return { status: 'pending', reason: 'FINAL_QA_ADMISSION_INCOMPLETE' };
  }
  const binding = { purpose: 'approved-final-qa', scenario, criterion, testedWork,
    ...(restrictedNode?{isolation:'node-permission-v1'}:{}) };
  const exists = await fs.lstat(outputFile).then(() => true, error => {
    if (error.code === 'ENOENT') return false;
    throw error;
  });
  const matchesBinding = record => record?.format === 'stnl-runner-execution-v2'
    && record.status === 'completed'
    && JSON.stringify(record.executionContext?.invocation.binding) === JSON.stringify(binding);
  if (readOnly && !exists) return { status: 'pending', reason: 'FINAL_QA_NOT_RUN' };
  try {
    const recorded = exists ? parseStrictJson((await readOwnedFile(outputFile)).bytes.toString('utf8')) : null;
    if (exists && !matchesBinding(recorded)) {
      return { status: 'pending', reason: 'FINAL_QA_RECEIPT_UNRESOLVED' };
    }
    // Re-derive approval, coverage and observable work independent of any receipt.
    const observeState = async () => {
      const current = await readAdmission();
      if (current?.state !== 'COMPLETE' || !current.coveredByApprovedPlan
          || current.scenario !== scenario || current.criterion !== criterion
          || JSON.stringify(current.verification) !== JSON.stringify(verification)
          || JSON.stringify(current.testedWork) !== JSON.stringify(testedWork)) {
        throw new Error('Final QA admission or tested work changed');
      }
      return current.testedWork;
    };
    if (readOnly) {
      assertCompletedRunnerReceipt(recorded, { verification, outputFile, invocationBinding: binding,
        workState: await observeState() });
      return { status: 'observed', observation: recorded };
    }
    const observation = await executeRunnerVerification({
      verification, outputFile, invocationBinding: binding, observeState, restrictedEnvironment:restrictedNode, startGuard,
    });
    // Exit is a check observation, not a formal acceptance verdict.
    if (!matchesBinding(observation)) return { status: 'pending', reason: 'FINAL_QA_RECEIPT_UNRESOLVED' };
    return { status: 'observed', observation };
  } catch (error) {
    // Exclusive create in the producer resolves races. An existing, invalid,
    // uncertain, or stale result grants no authority to replace it or rerun.
    const receipt = exists || await fs.lstat(outputFile).then(() => true, cause => {
      if (cause.code === 'ENOENT') return false;
      throw cause;
    });
    return { status: 'pending', reason: receipt ? 'FINAL_QA_RECEIPT_UNRESOLVED' : 'FINAL_QA_CHECK_UNAVAILABLE',
      detail: error.name };
  }
}
