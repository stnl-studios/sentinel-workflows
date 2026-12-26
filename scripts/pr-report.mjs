// Verify one uninterrupted Linux PR run. The runner owns discovery and receipts.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { delegationRow, jobLogDigest, journalSeed, linuxBootIdentity, progressHeader, progressIdentity, receiptChain, structuralFile } from './lib/test-progress.mjs';

const oracle = 'scripts/test-runner-result-distribution.mjs';
const benchmark = 'scripts/test-benchmark-v2.mjs';
const read = file => fs.readFileSync(file, 'utf8');
const json = file => JSON.parse(read(file));

// Node 24's non-TTY spec reporter. Reject missing summaries and unreviewed skips.
const linuxSkips = new Map([
  ['test-execution-filesystem-context.mjs', / # Darwin system aliases are not permitted on this platform$/],
  ['test-lifecycle-readiness-adversarial.mjs', / # case-variant aliases are unavailable on this case-sensitive filesystem$/],
  ['test-lifecycle-validator-adversarial.mjs', / # filesystem does not expose (case|normalization)-insensitive physical aliases$/],
  ['test-runbook-result-transfer.mjs', / # requires an isolated Playwright Chromium$/],
  ['test-test-runner.mjs', /^﹣ Darwin batch continues after native teardown timeout and keeps exit nonzero .* # SKIP$/],
  ['closed-spec.test.mjs', / # fixed Darwin capability is not selected on this platform$/],
  ['publisher-windows.test.mjs', /^﹣ real Win32 smoke renames a long path with native APIs .* # SKIP$/],
  ['publisher.test.mjs', / # Darwin no-follow capability$/],
]);

export function counts(file, log) {
  const match = /\nℹ tests (\d+)\nℹ suites \d+\nℹ pass (\d+)\nℹ fail 0\nℹ cancelled 0\nℹ skipped (\d+)\nℹ todo 0\nℹ duration_ms \d+(?:\.\d+)?\n?$/.exec(log);
  assert.ok(match, 'Missing clean Node summary: ' + file);
  assert.doesNotMatch(log.slice(0, match.index), /^\s*(?:✖ |ℹ (?:tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) )/mu, file);
  const [tests, passed, skipped] = match.slice(1).map(Number);
  assert.ok(tests > 0 && passed + skipped === tests, file);
  assert.equal(log.match(/^\s*✔ /gmu)?.length ?? 0, passed, file);
  const lines = log.split('\n').filter(line => line.trimStart().startsWith('﹣ '));
  assert.equal(lines.length, skipped, file);
  for (const line of lines) assert.ok(linuxSkips.get(path.basename(file))?.test(line), file + ': ' + line);
  if (file === oracle) {
    assert.match(log, /^✔ independent verdict, receipt, rejection and recovery expectations catch shared drift /m);
    assert.match(log, /^✔ isolated Codex and Claude installations run readers and bound validation offline /m);
  }
  return { tests, passed, skipped };
}

// Flat, private proof directory. Also used before shell writes and archiving.
export function checkProof(root) {
  const dir = fs.lstatSync(root);
  assert.ok(dir.isDirectory() && dir.uid === process.getuid() && !(dir.mode & 0o077)
    && fs.realpathSync(root) === root, 'Unsafe proof root');
  for (const name of fs.readdirSync(root)) {
    const stat = fs.lstatSync(path.join(root, name));
    assert.ok(stat.isFile() && stat.uid === dir.uid && stat.nlink === 1, 'Unsafe proof file: ' + name);
  }
}

function profile({ pid, started, ...fields }) {
  assert.ok(Number.isSafeInteger(pid) && pid > 0 && Number.isFinite(Date.parse(started)));
  return fields;
}

export async function verify(root, catalog, commit, tree) {
  checkProof(root);
  // Re-observe the live checkout with the same guard as both recorded preflights.
  const current = profile(JSON.parse(execFileSync(process.execPath,
    ['scripts/qualify-offline.mjs', 'check', commit, tree, root], { encoding: 'utf8' })));
  const boot = await linuxBootIdentity();
  assert.ok(boot, 'Missing Linux boot identity');
  const identity = await progressIdentity(current.checkout, catalog.files, boot);
  return verifyRecords(root, catalog, current, identity, boot);
}

export async function verifyRecords(root, catalog, current, identity, boot) {
  checkProof(root);
  for (const file of ['before.json', 'after.json']) {
    assert.deepEqual(profile(json(path.join(root, file))), current, 'Preflight identity changed: ' + file);
  }
  const report = json(path.join(root, 'report.json'));
  assert.equal(report.format, 'sentinel-test-report-v1');
  assert.equal(report.status, 'passed');
  assert.ok(!('timing' in report || 'resumeReason' in report || 'reusedFiles' in report), 'Unexpected resumed report');
  const journal = path.join(root, 'progress.jsonl');
  const content = read(journal);
  assert.ok(content.endsWith('\n'), 'Truncated progress file');
  const [header, ...records] = content.slice(0, -1).split('\n').map(line => JSON.parse(line));
  assert.deepEqual(header, progressHeader(identity, boot, journal, null, 0, null), 'Unexpected PR journal header');
  let chain = journalSeed(header);
  const rows = records.map(({ receipt, ...row }) => {
    chain = receiptChain(chain, row);
    assert.equal(receipt, chain, row.file);
    return row;
  });
  assert.deepEqual(rows, report.results);
  assert.deepEqual(catalog.excluded, []);
  const { files, delegations } = catalog;
  assert.ok(files.includes(oracle) && files.includes(benchmark));
  assert.equal(delegations.length, 2);
  assert.deepEqual(rows.map(row => row.file), [...files, ...delegations.map(d => d.file), structuralFile]);
  const totals = { files: files.length, delegations: delegations.length, tests: 0, passed: 0, skipped: 0 };
  for (const [index, row] of rows.entries()) {
    if (index >= files.length && row.file !== structuralFile) {
      assert.deepEqual(row, delegationRow(delegations[index - files.length], rows));
      assert.equal(row.status, 'passed-delegation');
      continue;
    }
    assert.ok(!('error' in row) && Number.isFinite(row.durationSeconds) && row.durationSeconds >= 0, row.file);
    assert.equal(row.exitCode, 0, row.file);
    assert.equal(row.status, 'passed', row.file);
    assert.equal(row.log, journal + '.' + (index + 1) + '.log');
    assert.equal(await jobLogDigest(row.log), row.logSha256, row.file);
    if (row.file === structuralFile) continue;
    const result = counts(row.file, read(row.log));
    for (const key of Object.keys(result)) totals[key] += result[key];
    if (row.file === oracle) totals.oracle = result;
    if (row.file === benchmark) totals.benchmark = result;
  }
  return { ...totals, coreFiles: files.length - 1, structure: 'passed', receipt: chain };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log(JSON.stringify(await verify(process.argv[2], json('scripts/test-catalog.json'), process.argv[3], process.argv[4])));
}
