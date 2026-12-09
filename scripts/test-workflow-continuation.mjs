import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = rel => fs.readFile(path.join(root, rel), 'utf8');
const consumers = ['stnl-execution-planner', 'stnl-plan-reviewer', 'stnl-slice-executor', 'stnl-slice-quality-manager'];

test('installed workflow consumers carry the same bounded coordination contract', async () => {
  let expected;
  const closeProofExtension = ' That decision permits its minimal proof-completion orchestration through existing normalHandoff operations within approved Plan/Tasks and budgets, not new scope or legacy reconstruction. Resume a pending handle before repeating work; uncertainty, blockers or missing authority still stop the workflow.';
  for (const name of consumers) {
    const prefix = `skills/workflows/${name}`;
    const skill = await read(`${prefix}/SKILL.md`);
    assert.match(skill, /references\/workflow-continuation\.md/u);
    const reference = await read(`${prefix}/references/workflow-continuation.md`);
    const body = reference.slice(reference.indexOf('# Approved workflow continuation'));
    const executionConsumer = ['stnl-slice-executor', 'stnl-slice-quality-manager'].includes(name);
    assert.equal(body.includes(closeProofExtension), executionConsumer, `${name} bounded CLOSE proof extension`);
    const commonBody = executionConsumer ? body.replace(closeProofExtension, '') : body;
    expected ??= commonBody;
    assert.equal(commonBody, expected, `${name} must not invent different continuation authority`);
    assert.match(body, /authorizes execution/u);
    assert.match(body, /request limited to planning, review, validation or one slice remains limited/u);
    assert.match(body, /Stop before CLOSE in ordinary continuation[^\n]*Only the separate final-QA chat/u);
    assert.match(body, /material requirement\/strategy change/u);
    assert.match(body, /automatic REPLAN, RECONCILE/u);
    assert.match(body, /resume that handle/u);
    assert.match(body, /BLOCKED is not permission to loop/u);
    assert.match(body, /Each slice records execution, independent VALIDATE\/PASS and evidence/u);
    assert.match(body, /If the reader reports COMPLETE, do not manufacture another validation or Q20/u);
    assert.match(body, /a separate validation slice or terminal dispatch is not mandatory/u);
    assert.match(body, /Only a fresh `COMPLETE` certifies whole-delivery coverage/u);
    assert.match(body, /explicitly includes final Runbook QA, stop the slice chat/u);
    assert.match(body, /In that fresh Runbook chat, read durable approved state and start the authorized final checks with no further user command/u);
    assert.match(body, /fresh worker and only its approved scope and relevant evidence/u);
    assert.match(body, /not permission to replace an existing owner or child on a same-operation recovery path/u);
    assert.match(body, /incomplete slices or an unsettled handle, do not start final QA/u);
    assert.match(body, /does not create a `normalHandoff`/u);
    assert.match(body, /scenario IDs as traceability, not authority/u);
    assert.match(body, /Resume a pending handle and read back its result before scheduling anything else/u);
    assert.match(body, /Missing manual QA[^.]*visibly pending with a reason/u);
    assert.match(body, /Generation does not count as execution/u);
    assert.match(body, /Do not rerun a recipe merely to recover/u);
    assert.match(body, /one bounded native lookup/u);
    assert.match(body, /Absence is not termination/u);
    assert.match(body, /clean checkout without the old handle is an inspection or documentary handoff/u);
    assert.match(body, /Unknown historical approval, consumption or evidence stays unknown/u);
  }
});

test('planning and independent review require compact decomposition and terminal proof', async () => {
  const planner = await read('skills/workflows/stnl-execution-planner/SKILL.md');
  const reviewer = await read('skills/workflows/stnl-plan-reviewer/SKILL.md');
  assert.match(planner, /smallest serial decomposition/u);
  assert.match(planner, /Plan complete criterion coverage across the timeline/u);
  assert.match(planner, /execution and independent VALIDATE\/PASS evidence per slice/u);
  assert.match(reviewer, /keep each cut verifiable without inventing extra dependencies or terminal ceremonies/u);
  assert.match(reviewer, /Verify complete criterion coverage, capable executable proof and current-slice impact assessment/u);
  assert.match(reviewer, /Historical PASS must remain reusable/u);
  assert.doesNotMatch(planner, /do not start or delegate that next operation from PLAN/u);
});

test('public instructions distinguish continuation from lifecycle RESUME and CLOSE', async () => {
  const readme = await read('README.md');
  assert.doesNotMatch(readme, /não executa operações futuras automaticamente|A geração não é automática/u);
  assert.match(readme, /pausa antes do CLOSE/u);
  assert.match(readme, /pedido de etapa isolada continua isolado/u);
  const lifecycle = await read('skills/workflows/stnl-spec-lifecycle-manager/SKILL.md');
  assert.match(lifecycle, /“continue” does not itself authorize CLOSE/u);
  assert.match(lifecycle, /it is not MODE=RESUME/u);
  const prompt = await read('templates/prompts/execution-continue.md');
  const finalQa = await read('templates/prompts/execution-final-qa.md');
  assert.match(finalQa, /Este prompt sozinho não autoriza fechar/u);
  const guide = await read('docs/workflow-continue-example.md');
  assert.match(readme, /templates\/prompts\/execution-continue\.md/u);
  assert.match(guide, /templates\/prompts\/execution-continue\.md/u);
  assert.match(prompt, /handle pendente/u);
  assert.match(prompt, /validação formal independente/u);
  assert.match(prompt, /Pare antes do CLOSE/u);
  assert.match(guide, /não prova que ele encerrou/u);
  assert.match(guide, /Import results JSON/u);
  assert.match(guide, /A importação não executa testes nem altera o aceite com evidência/u);
});

test('the existing producer can retain an exact final-QA observation without importing or rerunning a rejected batch', async (t) => {
  const { executeRunnerVerification } = await import('../skills/workflows/stnl-slice-quality-manager/runtime/runner-verification.mjs');
  const temporary = path.join(root, 'tmp');
  await fs.mkdir(temporary, { recursive: true });
  const fixture = await fs.mkdtemp(path.join(temporary, 'final-qa-'));
  t.after(() => fs.rm(fixture, { recursive: true, force: true }));
  const data = path.join(fixture, 'persisted.json');
  const check = path.join(fixture, 'acceptance.mjs');
  const original = '[{"id":"existing"}]\n';
  await fs.writeFile(data, original);
  await fs.writeFile(check, `
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
await fs.appendFile('launches.log', 'launch\\n');
async function importBatch(records) {
  if (records.some(record => typeof record.id !== 'string')) throw new TypeError('invalid batch');
  await fs.writeFile('persisted.json', JSON.stringify(records));
}
const before = await fs.readFile('persisted.json', 'utf8');
await assert.rejects(importBatch([{ id: 'new' }, { id: 3 }]), /invalid batch/);
assert.equal(await fs.readFile('persisted.json', 'utf8'), before);
console.log(JSON.stringify({ rejected: true, dataUnchanged: true }));
`);
  const invocationBinding = { scenario: 'TR-001', criterion: 'AC-001', revisions: { 'fixture-import': 'synthetic-tested-revision' } };
  const execution = {
    verification: { checks: [{ executable: process.execPath, args: [check], cwd: fixture }] },
    outputFile: path.join(fixture, 'observation.json'),
    invocationBinding,
    observeState: async () => [await fs.readFile(check, 'utf8'), await fs.readFile(data, 'utf8')],
  };
  const first = await executeRunnerVerification(execution);
  assert.equal(first.checks[0].exit, 0);
  assert.deepEqual(JSON.parse(first.checks[0].stdout), { rejected: true, dataUnchanged: true });
  assert.equal(await fs.readFile(data, 'utf8'), original);
  assert.deepEqual(first.executionContext.invocation.binding, invocationBinding);
  assert.deepEqual(await executeRunnerVerification(execution), first);
  await assert.rejects(executeRunnerVerification({
    ...execution, invocationBinding: { ...invocationBinding, revisions: { 'fixture-import': 'other-revision' } },
  }), /context is stale/u);
  assert.equal(await fs.readFile(path.join(fixture, 'launches.log'), 'utf8'), 'launch\n');
});

test('final QA reuses one receipt per check and never guesses that a started check did not run', async (t) => {
  const { continueFinalQaCheck } = await import('../skills/workflows/stnl-slice-quality-manager/runtime/final-qa-receipt.mjs');
  const parent = path.join(root, 'tmp');
  await fs.mkdir(parent, { recursive: true });
  const scratch = await fs.mkdtemp(path.join(parent, 'final-qa-resume-'));
  t.after(() => fs.rm(scratch, { recursive: true, force: true }));
  const counter = path.join(scratch, 'launches');
  const admissions = new Map();
  function check(index) {
    const scenario = `TR-00${index}`;
    if (!admissions.has(index)) admissions.set(index, {
      state: 'COMPLETE', coveredByApprovedPlan: true, scenario, criterion: 'AC-001',
      testedWork: [{ repository: 'fixture', revision: 'current', inputs: 'content-checkpoint' }],
      verification: { checks: [{ executable: process.execPath, cwd: scratch, args: ['-e',
        `require('node:fs').appendFileSync(${JSON.stringify(counter)}, '${scenario}\\n')`] }] },
    });
    return { readAdmission: async () => structuredClone(admissions.get(index)), outputFile: path.join(scratch, scenario + '.json') };
  }
  const first = check(1);
  admissions.get(1).state = 'IMPLEMENTED_AWAITING_VALIDATION';
  assert.deepEqual(await continueFinalQaCheck(first), { status:'pending', reason:'FINAL_QA_NOT_ADMITTED' });
  await assert.rejects(fs.stat(counter), { code:'ENOENT' });
  admissions.get(1).state = 'COMPLETE';
  assert.equal((await continueFinalQaCheck({ ...first, readOnly: true })).reason, 'FINAL_QA_NOT_RUN');
  await assert.rejects(fs.stat(first.outputFile), { code:'ENOENT' });
  await assert.rejects(fs.stat(counter), { code:'ENOENT' });
  for (const i of [1, 2, 1, 2, 3]) assert.equal((await continueFinalQaCheck(check(i))).status, 'observed');
  assert.equal(await fs.readFile(counter, 'utf8'), 'TR-001\nTR-002\nTR-003\n');
  assert.equal((await continueFinalQaCheck({ ...first, readOnly: true })).status, 'observed');
  // Reading a completed result is not replay. A later reader may run
  // under a different host/sandbox environment without changing tested work.
  const envKey = 'STNL_TEST_FINAL_QA_READER_CONTEXT';
  const originalEnv = process.env[envKey];
  try {
    process.env[envKey] = 'changed-reader-context';
    assert.equal((await continueFinalQaCheck(first)).reason, 'FINAL_QA_RECEIPT_UNRESOLVED');
    assert.equal((await continueFinalQaCheck({ ...first, readOnly: true })).status, 'observed');
    const bytes = await fs.readFile(first.outputFile, 'utf8');
    for (const alter of [
      receipt => { receipt.checks[0].stdout += 'altered'; },
      receipt => { receipt.executionContext.invocationSha256 = receipt.executionContext.environmentSha256; },
      receipt => { receipt.workStateSha256 = receipt.executionContext.environmentSha256; },
    ]) {
      const modified = JSON.parse(bytes);
      alter(modified);
      await fs.writeFile(first.outputFile, JSON.stringify(modified));
      assert.equal((await continueFinalQaCheck({ ...first, readOnly: true })).reason, 'FINAL_QA_RECEIPT_UNRESOLVED');
    }
    await fs.writeFile(first.outputFile, bytes);
    admissions.get(1).testedWork[0].revision = 'different-head';
    assert.equal((await continueFinalQaCheck({ ...first, readOnly: true })).reason, 'FINAL_QA_RECEIPT_UNRESOLVED');
    admissions.get(1).testedWork[0].revision = 'current';
  } finally {
    if (originalEnv === undefined) delete process.env[envKey];
    else process.env[envKey] = originalEnv;
  }

  const uncertain = check(4);
  await fs.writeFile(uncertain.outputFile, '{"format":"stnl-runner-execution-v2","status":"started"}\n');
  assert.equal((await continueFinalQaCheck(uncertain)).reason, 'FINAL_QA_RECEIPT_UNRESOLVED');
  admissions.get(3).testedWork[0].revision = 'changed';
  assert.equal((await continueFinalQaCheck(check(3))).reason, 'FINAL_QA_RECEIPT_UNRESOLVED');
  assert.equal(await fs.readFile(counter, 'utf8'), 'TR-001\nTR-002\nTR-003\n');
});
