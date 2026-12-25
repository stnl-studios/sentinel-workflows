import {execFileSync} from 'node:child_process';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {checkFixtures, checkGitStorage, checkScratch, outsideGit, probe, privateRoots, checkCopy, allocate} from './lib/qualification.mjs';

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

test('scratch redirects are refused before writing anything to evidence', t => {
  const root = fixture(t);
  const evidence = fixture(t);
  fs.mkdirSync(root + '/benchmark-temp');
  for (const name of ['tmp', 'benchmark-temp/launcher-tests']) {
    const link = path.join(root, name);
    fs.symlinkSync(evidence, link);
    assert.throws(() => checkScratch(root), /unsafe scratch/);
    assert.deepEqual(fs.readdirSync(evidence), []);
    fs.unlinkSync(link);
  }
  checkScratch(root);
});

test('qualification requires ordinary tracked entries and local Git storage', t => {
  const root = fixture(t);
  fs.mkdirSync(root + '/.git/objects/info', {recursive:true});
  checkGitStorage(root, 'H file\0');
  for (const index of ['h file\0', 'S file\0', 's file\0']) {
    assert.throws(() => checkGitStorage(root, index), /hidden/);
  }
  fs.writeFileSync(root + '/.git/objects/info/alternates', '');
  assert.throws(() => checkGitStorage(root, 'H file\0'), /external Git/);
});

test('fixture modes and bytes match HEAD independently of status', t => {
  const root = fixture(t);
  const git = (...args) => execFileSync('git',args,{cwd:root,encoding:'utf8',
    env:{PATH:process.env.PATH, GIT_CONFIG_GLOBAL:os.devNull, GIT_CONFIG_NOSYSTEM:'1'}}).trim();
  git('init','-q');
  for (const relative of ['bench','fixtures/todo']) {
    const dir = path.join(root,'benchmarks/sentinel',relative);
    fs.mkdirSync(dir, {recursive:true});
    fs.writeFileSync(dir + '/file','original');
    fs.chmodSync(dir + '/file',0o644);
  }
  git('add','.');
  git('-c','user.name=Fixture','-c','user.email=test@example.invalid','commit','-qm','fixture');
  checkFixtures(root,git);
  const file = root + '/benchmarks/sentinel/fixtures/todo/file';
  fs.chmodSync(file,0o755);
  assert.throws(() => checkFixtures(root,git), /fixture mode/);
  fs.chmodSync(file,0o644);
  fs.writeFileSync(file,'modified');
  assert.throws(() => checkFixtures(root,git), /fixture bytes/);
});
