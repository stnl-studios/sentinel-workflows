import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {repositoryRoot, treeManifest} from '../run-benchmark.mjs';

export const hash = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

export function outsideGit(root) {
  for (let dir = root; ; dir = path.dirname(dir)) {
    assert(!fs.lstatSync(path.join(dir, '.git'), {throwIfNoEntry:false}), 'Git ancestor at ' + dir);
    if (dir === path.dirname(dir)) break;
  }
  const result = spawnSync('git', ['rev-parse','--git-dir'], {
    cwd:root, encoding:'utf8', timeout:5000, env:{...process.env, LC_ALL:'C'}
  });
  assert(result.status === 128 && result.stderr.includes('not a git repository'),
    'unexpected Git context at ' + root);
}

export function privateRoots(roots) {
  for (const dir of roots) {
    assert.equal(fs.realpathSync(dir), dir, 'require canonical absolute root ' + dir);
    const stat = fs.statSync(dir);
    assert(stat.isDirectory() && stat.uid === process.getuid() && !(stat.mode & 0o077), 'require private root ' + dir);
    assert(!roots.some(other => other !== dir && dir.startsWith(other + '/')), 'roots overlap');
  }
  assert.equal(new Set(roots).size, roots.length, 'roots overlap');
  roots.forEach(outsideGit);
}

export function checkCopy(file, copy, mode) {
  for (const name of [file, copy]) assert.equal(fs.statSync(name).mode & 0o777, mode, 'copy mode');
  assert.equal(hash(file), hash(copy), 'copy hash');
  if (mode === 0o755) execFileSync(copy, [], {timeout:5000});
}

export function probe(root, folded) {
  const dir = fs.mkdtempSync(path.join(root, 'probe-'));
  const original = fs.lstatSync(dir);
  try {
    for (const mode of [0o644, 0o755]) {
      const file = path.join(dir, mode === 0o644 ? 'plain' : 'executable');
      fs.writeFileSync(file, '#!/bin/sh\nexit 0\n', {mode});
      fs.cpSync(file, file + '.copy');
      checkCopy(file, file + '.copy', mode);
    }
    assert.equal(fs.existsSync(path.join(dir, 'PLAIN')), folded, 'unexpected case behavior');
    fs.symlinkSync('plain', path.join(dir, 'link'));
    assert.equal(fs.realpathSync(path.join(dir, 'link')), path.join(dir, 'plain'));
    for (const relative of ['bench', 'fixtures/todo']) {
      const source = path.join(repositoryRoot, 'benchmarks/sentinel', relative);
      const copy = path.join(dir, relative);
      fs.cpSync(source, copy, {recursive:true});
      assert.deepEqual(treeManifest(copy), treeManifest(source));
    }
  } finally {
    const current = fs.lstatSync(dir);
    assert(current.isDirectory() && original.ino === current.ino && original.dev === current.dev,
      'refusing cleanup of replaced probe');
    fs.rmSync(dir, {recursive:true});
  }
}

export function allocate(root, segment) {
  assert(Number.isSafeInteger(segment) && segment > 0);
  const previous = segment > 1 ? path.join(root, String(segment - 1), 'progress.jsonl') : null;
  if (previous) {
    assert(fs.lstatSync(path.dirname(previous), {throwIfNoEntry:false})?.isDirectory(), 'missing previous segment');
    assert.equal(fs.realpathSync(path.dirname(previous)), path.dirname(previous));
    assert(fs.lstatSync(previous, {throwIfNoEntry:false})?.isFile(), 'missing previous journal');
  }
  const dir = path.join(root, String(segment));
  fs.mkdirSync(dir, {mode:0o700});
  return {dir, previous};
}
