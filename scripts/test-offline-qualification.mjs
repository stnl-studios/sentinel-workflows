import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {outsideGit, probe, privateRoots, checkCopy, allocate} from './lib/qualification.mjs';

function fixture(t) {
  const base = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'qualification-'));
  t.after(() => fs.rmSync(base, {recursive:true, force:true}));
  return base;
}

test('even an invalid or dangling Git marker disqualifies descendants', t => {
  const base = fixture(t);
  const child = path.join(base, 'child');
  fs.mkdirSync(child);
  fs.symlinkSync('missing', path.join(base, '.git'));
  assert.throws(() => outsideGit(child), /Git ancestor/);
  assert(fs.lstatSync(path.join(base, '.git')).isSymbolicLink());
});

test('evidence cannot alias or nest under fixtures', t => {
  const base = fixture(t);
  fs.mkdirSync(base + '/nested', {mode:0o700});
  fs.symlinkSync('nested', base + '/alias');
  assert.throws(() => privateRoots([base + '/alias']), /canonical/);
  assert.throws(() => privateRoots([base, base + '/nested']), /overlap/);
});

test('probe verifies executable files and preserves unrelated bytes', t => {
  const base = fixture(t);
  const mask = process.umask(0o022);
  t.after(() => process.umask(mask));
  fs.writeFileSync(base + '/file', 'a');
  fs.writeFileSync(base + '/copy', 'b');
  assert.throws(() => checkCopy(base + '/file', base + '/copy', 0o644), /hash/);
  fs.chmodSync(base + '/copy', 0o600);
  assert.throws(() => checkCopy(base + '/file', base + '/copy', 0o644), /mode/);
  assert.throws(() => probe(base, !fs.existsSync(base + '/FILE')), /case/);
  assert.deepEqual(fs.readdirSync(base).sort(), ['copy','file']);
});

test('a second owner cannot allocate the same segment or skip its predecessor', t => {
  const root = fixture(t);
  assert.throws(() => allocate(root, 2), /previous/);
  allocate(root, 1);
  assert.throws(() => allocate(root, 1), /EEXIST/);
});
