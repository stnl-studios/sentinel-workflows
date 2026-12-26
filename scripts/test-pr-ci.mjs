import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { counts, verify } from './pr-report.mjs';
import { delegationRow, journalSeed, receiptChain, structuralFile } from './lib/test-progress.mjs';

test('PR wiring pins the head and actions, fails closed and uses the full runner once', () => {
  const workflow = fs.readFileSync(new URL('../.github/workflows/pr-offline.yml', import.meta.url), 'utf8');
  const script = fs.readFileSync(new URL('./pr-ci.sh', import.meta.url), 'utf8');
  assert.match(workflow, /pull_request:\n    types: \[opened, reopened, synchronize\]/);
  assert.match(workflow, /permissions:\n  contents: read\n\njobs:/);
  assert.doesNotMatch(workflow, /pull_request_target|secrets\.|continue-on-error|: write|concurrency:/);
  assert.match(workflow, /ref: \$\{\{ github.event.pull_request.head.sha \}\}\n +fetch-depth: 0\n +persist-credentials: false/);
  assert.match(workflow, /node-version: '24\.24\.0'/);
  const actions = [...workflow.matchAll(/uses: (\S+)/g)].map(m => m[1]);
  assert.equal(actions.length, 3);
  for (const action of actions) assert.match(action, /^actions\/[a-z-]+@[0-9a-f]{40}$/);
  assert.deepEqual([...workflow.matchAll(/run: bash scripts\/pr-ci.sh (\w+)/g)].map(m => m[1]),
    ['distribution', 'prepare', 'suite']);
  assert.match(script, /node scripts\/runner-contract.mjs check/);
  assert.doesNotMatch(script, /generate|--core/);
  assert.equal(script.match(/node scripts\/run-tests.mjs/g)?.length, 1);
  assert.match(script, /mkdir tmp/);
  assert.equal(script.match(/npm ci .*--ignore-scripts/g)?.length, 2);
});

const oracle = 'scripts/test-runner-result-distribution.mjs';
const benchmark = 'scripts/test-benchmark-v2.mjs';
const summary = '\nℹ tests 2\nℹ suites 0\nℹ pass 2\nℹ fail 0\nℹ cancelled 0\nℹ skipped 0\nℹ todo 0\nℹ duration_ms 10\n';
const log = '✔ independent verdict, receipt, rejection and recovery expectations catch shared drift (1ms)\n' +
  '✔ isolated Codex and Claude installations run readers and bound validation offline (1ms)' + summary;

test('missing oracle, partial results and unexpected skips block a reported pass', () => {
  assert.throws(() => counts(oracle, summary));
  for (const invalid of ['', summary.replace('pass 2', 'pass 1'), summary.replace('fail 0', 'fail 1'),
    summary.replace('todo 0', 'todo 1'), summary.replace('cancelled 0', 'cancelled 1'),
    '﹣ required case (1ms) # SKIP' + summary.replace('pass 2', 'pass 1').replace('skipped 0', 'skipped 1')]) {
    assert.throws(() => counts(benchmark, invalid));
  }
});

test('report must match ordered jobs, delegation, preflight, chain and private logs', async t => {
  // Miniature verifier inputs only. These are never qualification artifacts.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-report-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const journal = path.join(root, 'progress.jsonl');
  const files = [benchmark, oracle];
  const delegations = files.map(target => ({ file: target + '.sh', target, coveredBy: oracle, reason: 'fixture' }));
  const catalog = { files, delegations, excluded: [] };
  const profile = { commit: 'fixture', tree: 'tree', evidence: root };
  const write = (name, data) => fs.writeFileSync(path.join(root, name + '.json'), JSON.stringify(data));
  write('before', profile);
  write('after', profile);
  function row(file, number) {
    const name = journal + '.' + number + '.log';
    fs.writeFileSync(name, log, { mode: 0o600 });
    return { file, exitCode: 0, status: 'passed', log: name,
      logSha256: createHash('sha256').update(log).digest('hex') };
  }
  const results = [row(benchmark, 1), row(oracle, 2)];
  results.push(...delegations.map(item => delegationRow(item, results)), row(structuralFile, 5));
  const report = { format: 'sentinel-test-report-v1', status: 'passed', results };
  const header = { journal, previous: null, inherited: 0 };
  let chain = journalSeed(header);
  const records = results.map(item => ({ ...item, receipt: chain = receiptChain(chain, item) }));
  const save = () => fs.writeFileSync(journal, [header, ...records].map(x => JSON.stringify(x)).join('\n'));
  save();
  write('report', report);
  const check = () => verify(root, catalog, profile.commit, profile.tree);
  assert.equal((await check()).tests, 4);
  write('after', { ...profile, tree: 'other' });
  await assert.rejects(check, /identity changed/);
  write('after', profile);
  write('report', { ...report, results: results.slice(0, -1) });
  await assert.rejects(check);
  write('report', report);
  fs.appendFileSync(results[0].log, 'changed');
  await assert.rejects(check);
  fs.writeFileSync(results[0].log, log);
  records[2].receipt = 'invalid';
  save();
  await assert.rejects(check);
});
