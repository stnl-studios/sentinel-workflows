import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

const repo = path.resolve(import.meta.dirname, '..');
const cli = 'scripts/runner-contract.mjs';
const source = 'tools/runner-contract/runner-result-contract.mjs';
const manifest = 'tools/runner-contract/destinations.json';
// Independent of both registry and manifest. Changes require explicit review.
const paths = [
  'stnl-execution-planner/runtime', 'stnl-plan-reviewer/runtime',
  'stnl-slice-executor/runtime', 'stnl-slice-quality-manager/runtime',
  'stnl-spec-lifecycle-manager/runtime/lib', 'stnl-spec-roadmap/runtime',
  'stnl-spec-test-runbook/runtime',
];
const copies = paths.map(dir => 'skills/workflows/' + dir + '/runner-result-contract.mjs');
const sha = bytes => 'sha256:' + createHash('sha256').update(bytes).digest('hex');
const baseline = fs.readFileSync(path.join(repo, source));

function temporary(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'runner-contract-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function node(cwd, args, status = 0) {
  const result = spawnSync(process.execPath, args, {
    cwd, env: { HOME: cwd, PATH: process.env.PATH }, encoding: 'utf8', timeout: 60000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, status, result.stderr + result.stdout);
  return result;
}

function sandbox(t) {
  const root = temporary(t);
  for (const file of [cli, 'scripts/lib/skill-registry.mjs', manifest, source, ...copies]) {
    fs.cpSync(path.join(repo, file), path.join(root, file));
  }
  fs.writeFileSync(path.join(root, 'unrelated'), 'keep');
  return root;
}

function snapshot(root) {
  return fs.readdirSync(root, { recursive: true }).sort().map(file => {
    const target = path.join(root, file);
    const stat = fs.lstatSync(target, { bigint: true });
    return [file, stat.ino, stat.mtimeNs, stat.isFile() && sha(fs.readFileSync(target))];
  });
}

test('independent destinations, baseline bytes and read-only check', () => {
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(repo, manifest))), copies);
  assert.equal(sha(baseline), 'sha256:7f9c0d42dd5914ad29d9e83122a586f70c4479e3a296b525d7bac756bf952714');
  node(repo, [cli, 'check']);
});

for (const [name, change] of [
  ['missing', root => fs.unlinkSync(path.join(root, copies[0]))],
  ['stale', root => fs.appendFileSync(path.join(root, copies[0]), 'stale')],
  ['omission', (_, list) => list.splice(4, 1)],
  ['duplicate', (_, list) => { list[1] = list[0]; }],
  ['escape', (_, list) => { list[0] = 'skills/../unrelated'; }],
  ['unregistered workflow', root => fs.mkdirSync(path.join(root, 'skills/workflows/stnl-extra'))],
  ['extra', root => fs.writeFileSync(path.join(root, 'skills/runner-result-contract.mjs'), baseline)],
  ['hardlink', root => {
    const target = path.join(root, copies[0]);
    fs.unlinkSync(target);
    fs.linkSync(path.join(root, 'unrelated'), target);
  }],
  ['alias', root => {
    const target = path.join(root, copies[0]);
    fs.unlinkSync(target);
    fs.symlinkSync(path.join(root, 'unrelated'), target);
  }],
]) test('check refuses ' + name + ' without writes', t => {
  const root = sandbox(t);
  const list = [...copies];
  change(root, list);
  fs.writeFileSync(path.join(root, manifest), JSON.stringify(list));
  const before = snapshot(root);
  node(root, [cli, 'check'], 1);
  if (!['missing', 'stale'].includes(name)) node(root, [cli, 'generate'], 1);
  assert.deepEqual(snapshot(root), before);
});

test('generation restores only missing or stale copies and is idempotent', t => {
  const root = sandbox(t);
  fs.unlinkSync(path.join(root, copies[0]));
  fs.writeFileSync(path.join(root, copies[4]), 'stale');
  node(root, [cli, 'generate']);
  for (const file of [...copies, source]) assert.deepEqual(fs.readFileSync(path.join(root, file)), baseline);
  assert.equal(fs.readFileSync(path.join(root, 'unrelated'), 'utf8'), 'keep');
  const before = snapshot(root);
  node(root, [cli, 'generate']);
  node(root, [cli, 'check']);
  assert.deepEqual(snapshot(root), before);
});

const verdict = (head, commands) => ({
  status: 'PASS', head, commands, evidence: 'Observed the expected greeting.',
  findingReferences: 'none', findingDispositions: 'none', blockers: 'none',
  unexpectedWorkspaceEffects: 'none', persistenceSummary: 'none',
});

function oracle(contract) {
  const checks = [{ command: 'node --test', exit: 1 }];
  for (const [operation, status] of [['VALIDATE_SLICE', 'PASS'], ['EXECUTE_SLICE', 'TESTS_PASS'], ['APPLY_FINDINGS', 'TESTS_PASS']]) {
    assert.throws(() => contract.assertRunnerVerdictConsistency(operation, status, checks),
      { code: 'RUNNER_VERDICT_EVIDENCE_CONFLICT' });
  }
  const receipt = { operation: 'VALIDATE_SLICE', transport: 'native', verification: { checks } };
  const response = JSON.stringify(verdict('a'.repeat(40), checks));
  const reject = text => contract.deriveCanonicalRunnerRejection({ receipt, response: text });
  assert.equal(reject(response).code, 'RUNNER_VERDICT_EVIDENCE_CONFLICT');
  assert.equal(reject('{').code, 'RUNNER_SEMANTIC_RESULT_INVALID');
  assert.throws(() => reject(JSON.stringify(verdict('a'.repeat(40), [{ ...checks[0], exit: 0 }]))),
    /commands differ/);
  const prior = { operation: 'VALIDATE_SLICE', status: 'settled', round: 3, consumedInvocations: 4 };
  assert.deepEqual(contract.formalRecoveryBudget(1, prior), { consumedInvocations: 5, resumable: false });
  assert.throws(() => contract.formalRecoveryBudget(2, prior), { code: 'FORMAL_RECOVERY_NOT_ELIGIBLE' });
}

test('independent verdict, receipt, rejection and recovery expectations catch shared drift', async t => {
  const root = sandbox(t);
  oracle(await import(pathToFileURL(path.join(repo, copies[2]))));
  const broken = baseline.toString().replace('if (!success) return;', 'if (success) return;');
  assert.notEqual(broken, baseline.toString());
  fs.writeFileSync(path.join(root, source), broken);
  node(root, [cli, 'generate']);
  node(root, [cli, 'check']);
  for (const copy of copies) {
    assert.equal(fs.readFileSync(path.join(root, copy), 'utf8'), broken);
    const contract = await import(pathToFileURL(path.join(root, copy)));
    assert.throws(() => oracle(contract), /Missing expected exception/);
  }
});

function installedOperation(home, skills) {
  // Only setup loads the development fixture. Every CLI call runs in a fresh process.
  const setup = node(home, ['--input-type=module', '-e', `
    import {nativeOperationCase} from ${JSON.stringify(new URL('./fixtures/current-native-operation.mjs', import.meta.url))};
    const {specPath, delivery, activationId, head} = await nativeOperationCase();
    console.log(JSON.stringify({specPath, slice: delivery.slice, activationId, head}));
  `]);
  const { specPath, slice, activationId, head } = JSON.parse(setup.stdout);
  const operation = path.join(skills, 'stnl-slice-quality-manager/runtime/execution-current-operation.mjs');
  function run(args, refusal) {
    const result = JSON.parse(node(home, [operation, ...args], refusal ? 1 : 0).stdout);
    if (refusal) assert.equal(result.code, refusal, result.reason);
    return result;
  }
  const begin = ['begin', '--operation', 'VALIDATE_SLICE', '--spec-path', specPath,
    '--slice', slice, '--expected-activation-id'];
  run([...begin, '00000000-0000-4000-8000-000000000000'], 'STALE_BASE');
  const handleFile = path.join(home, 'handle.json');
  fs.writeFileSync(handleFile, JSON.stringify(run([...begin, activationId]).handle));
  const handle = ['--handle', handleFile];
  const dispatch = run(['reserve-dispatch', ...handle]);
  const agentId = 'offline-mechanical';
  run(['bind-native', ...handle, '--agent-id', agentId]);
  const measured = run(['verify-native', '--origin-file', dispatch.originFile]);
  assert.equal(measured.status, 'completed');
  const response = JSON.stringify({ format: 'stnl-current-validation-response-v1',
    requestSha256: sha(fs.readFileSync(dispatch.requestFile)),
    result: verdict(head, measured.commands), newFindings: [] });
  const tool = path.join(home, 'tool.json');
  function capture(finalResponse, refusal) {
    fs.writeFileSync(tool, JSON.stringify({ agentId, status: 'completed', finalResponse }));
    return run(['capture-native', ...handle, '--tool-result-file', tool], refusal);
  }
  assert.equal(capture(response).status, 'PASS');
  assert.equal(capture(response).replayed, true);
  capture(response + ' ', 'OWNER_MISMATCH');
  const receipt = path.join(path.dirname(dispatch.originFile), 'round-1.receipt.json');
  const raw = fs.readFileSync(receipt);
  const record = JSON.parse(raw);
  assert.equal(record.semanticResponseSha256, sha(response).slice(7));
  assert.equal(record.threadId, agentId);
  fs.writeFileSync(receipt, JSON.stringify({ ...record, semanticResponseSha256: '0'.repeat(64) }) + '\n');
  assert.match(run(['publish', ...handle], 'EVIDENCE_INCOMPLETE').reason, /raw native result differs/);
  fs.writeFileSync(receipt, raw);
  assert.equal(run(['resume', ...handle]).phase, 'captured');
  assert.equal(run(['publish', ...handle]).publication, 'confirmed');
}

test('isolated Codex and Claude installations run readers and bound validation offline', t => {
  const indexes = [];
  for (const target of ['codex', 'claude']) {
    const home = temporary(t);
    node(home, [path.join(repo, 'scripts/sentinel-install.mjs'), '--target', target]);
    const platform = path.join(home, '.' + target);
    assert.deepEqual(fs.readdirSync(home), ['.' + target]);
    const skills = path.join(platform, 'skills');
    const files = fs.readdirSync(skills, { recursive: true }).sort()
      .filter(file => fs.statSync(path.join(skills, file)).isFile());
    assert.equal(fs.readdirSync(skills).length, 14);
    assert.ok(!files.some(file => /managed-slice-context|runner-command-events|runner-validate-response.schema/.test(file)));
    indexes.push(files.map(file => [file, sha(fs.readFileSync(path.join(skills, file)))]));
    const agent = target === 'codex' ? 'stnl_validation_runner.toml' : 'stnl-validation-runner.md';
    assert.ok(fs.statSync(path.join(platform, 'agents', agent)).isFile());
    const closed = path.join(home, 'closed');
    fs.mkdirSync(path.join(home, '.git'));
    fs.cpSync(path.join(repo, 'skills/workflows/stnl-spec-lifecycle-manager/examples/validator-fixtures/closed'),
      closed, { recursive: true });
    const readers = paths.map(dir => {
      assert.deepEqual(fs.readFileSync(path.join(skills, dir, path.basename(source))), baseline);
      return pathToFileURL(path.join(skills, dir, 'execution-current-reader.mjs'));
    });
    node(home, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      for (const file of JSON.parse(process.argv[1])) {
        const result = await (await import(file)).inspectCurrentExecution(process.argv[2]);
        assert.equal(result.state, 'SPEC_CLOSED');
        assert.equal(result.normalHandoff, null);
      }
    `, JSON.stringify(readers), closed]);
    fs.rmdirSync(path.join(home, '.git'));
    // Run the operation with only its owning skill installed.
    for (const sibling of fs.readdirSync(skills)) {
      if (sibling !== 'stnl-slice-quality-manager') fs.rmSync(path.join(skills, sibling), { recursive: true });
    }
    installedOperation(home, skills);
    t.diagnostic(target + ': 14 skills, ' + files.length + ' files, 7 readers, validation CLI');
  }
  assert.deepEqual(indexes[0], indexes[1]);
});
