import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {repositoryRoot} from './run-benchmark.mjs';
import {allocate, checkFixtures, checkGitStorage, checkScratch, hash, outsideGit, privateRoots, probe} from './lib/qualification.mjs';
import {main} from './run-tests.mjs';

const [action, commit, tree, evidence, number] = process.argv.slice(2);
assert(['check','run'].includes(action) && process.argv.length === (action === 'run' ? 7 : 6),
  'Usage: node scripts/qualify-offline.mjs check|run COMMIT TREE EVIDENCE [SEGMENT]');
assert.equal(process.cwd(), repositoryRoot);
assert.equal(process.umask(), 0o022, 'require umask 022');
const mac = process.platform === 'darwin';
assert(mac || process.platform === 'linux');
assert(!Object.keys(process.env).some(key => /^(GIT_|SENTINEL_|NODE_OPTIONS|NODE_PATH)/.test(key)),
  'use the clean qualification environment');
assert(process.env.HOME && process.env.TMPDIR, 'set isolated HOME and TMPDIR');
const tmp = os.tmpdir();
privateRoots([tmp, os.homedir(), evidence]);
outsideGit(path.dirname(repositoryRoot));
assert.equal(fs.statSync(tmp).dev, fs.statSync(repositoryRoot).dev, 'checkout and fixtures need the same filesystem');
assert(![tmp, os.homedir(), evidence].some(dir => repositoryRoot.startsWith(dir + '/')), 'checkout overlap');
if (mac) {
  assert.equal(process.arch, 'arm64');
  assert(tmp.startsWith('/private/tmp/'), 'use a canonical Darwin temporary directory');
  assert.equal(fs.realpathSync(tmp.slice('/private'.length)), tmp, 'missing Darwin alias');
}

function output(command, ...args) {
  return execFileSync(command, args, {encoding:'utf8', timeout:30000}).trim();
}
const git = (...args) => output('git', '--no-replace-objects', ...args);
process.env.GIT_NO_LAZY_FETCH = '1';
assert(fs.lstatSync('.git').isDirectory(), 'use a standalone clone');
checkScratch(repositoryRoot);
checkGitStorage(repositoryRoot, git('ls-files','-v','-z'));
assert.equal(git('rev-parse','--show-toplevel'), repositoryRoot);
assert.equal(git('rev-parse','HEAD'), commit, 'unexpected commit');
assert.equal(git('rev-parse','HEAD^{tree}'), tree, 'unexpected tree');
assert.equal(git('rev-parse','--is-shallow-repository'), 'false', 'shallow checkout');
assert.equal(git('-c','core.fileMode=true','status','--porcelain','--untracked-files=all'), '', 'dirty checkout');
checkFixtures(repositoryRoot, git);
const profiles = 'benchmarks/sentinel/bench/profiles';
const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const pins = new Set(fs.readdirSync(profiles).filter(name => name.endsWith('.json'))
  .map(name => json(path.join(profiles,name)).sentinelRevision));
for (const pin of pins) {
  assert.match(pin, /^[a-f0-9]{40}$/);
  git('cat-file','-e',pin + '^{commit}');
  git('rev-list','--objects','--missing=error',pin + '^{tree}');
}

const node = process.versions.node;
const npm = output('npm','--version');
assert.deepEqual([node,npm], mac ? ['22.20.0','10.9.3'] : ['24.24.0','11.21.3']);
const tools = {node,npm,git:git('--version'),bash:output('bash','--version').split('\n')[0],
  python:output('python3','--version')};
const locks = {};
for (const dir of ['.', 'agents/codex']) {
  const file = path.join(dir,'package-lock.json');
  assert.equal(git('hash-object','--no-filters',file), git('rev-parse','HEAD:' + file), 'lock drift');
  locks[file] = hash(file);
  output('npm','--offline','--prefix',dir,'ls','--all');
}
const ajv = json('node_modules/ajv/package.json').version;
assert.equal(ajv, json('package-lock.json').packages['node_modules/ajv'].version);
execFileSync(process.execPath, ['--input-type=module','-e',`
  import Ajv from 'ajv';
  new Ajv().compile({type:'string'});
`], {timeout:10000});
const sdk = json('agents/codex/node_modules/@openai/codex-sdk/package.json').version;
assert.equal(sdk, '0.163.0');
execFileSync(process.execPath, ['--input-type=module','-e',`
  import {Codex} from '@openai/codex-sdk';
  if (process.umask() !== 0o022 || typeof Codex !== 'function') process.exit(1);
`], {cwd:'agents/codex', timeout:10000});
delete process.env.GIT_NO_LAZY_FETCH;
assert.equal(fs.existsSync('SCRIPTS/QUALIFY-OFFLINE.MJS'), mac, 'unexpected checkout case behavior');
probe(tmp, mac);
const profile = {commit,tree,tools,ajv,sdk,locks,pins:[...pins],platform:process.platform,
  release:os.release(),arch:process.arch,tmp,evidence,checkout:repositoryRoot,pid:process.pid,started:new Date()};
console.log(JSON.stringify(profile));
if (action === 'run') {
  const {dir, previous} = allocate(evidence, Number(number));
  const save = (name, value) => fs.writeFileSync(path.join(dir,name), JSON.stringify(value)+'\n',
    {flag:'wx',mode:0o600});
  save('start.json', profile);
  process.env.SENTINEL_TEST_PROGRESS_REPORT = path.join(dir,'progress.jsonl');
  process.env.SENTINEL_TEST_REPORT = path.join(dir,'report.json');
  process.env.SENTINEL_TEST_PAUSE_AFTER_SECONDS = '240';
  if (previous) process.env.SENTINEL_TEST_RESUME_FROM = previous;
  // The existing full runner owns all receipt, validation and resume decisions.
  try {
    await main();
    const exitCode = process.exitCode ?? 0;
    const outcome = exitCode === 130 ? 'pause-requested' :
      fs.existsSync(process.env.SENTINEL_TEST_REPORT) ? 'terminal' : 'incomplete';
    save('end.json', {ended:new Date(),exitCode,outcome});
  } catch (error) {
    save('end.json', {ended:new Date(),outcome:'incomplete'});
    throw error;
  }
}
