import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WORKFLOW_SKILLS, isDistributedSkillResource } from './lib/skill-registry.mjs';

const [mode, ...extra] = process.argv.slice(2);
if (!['check', 'generate'].includes(mode) || extra.length) {
  throw new Error('Usage: node scripts/runner-contract.mjs check|generate');
}

const root = path.resolve(import.meta.dirname, '..');
const name = 'runner-result-contract.mjs';
const file = relative => path.join(root, relative);

// Reject aliases before any writes, including aliases of parent directories.
function read(relative, optional = false) {
  const target = file(relative);
  assert.equal(fs.realpathSync(path.dirname(target)), path.dirname(target), relative);
  const stat = fs.lstatSync(target, { throwIfNoEntry: false });
  if (!stat && optional) return null;
  assert.ok(stat?.isFile() && stat.nlink === 1, 'Missing or unsafe file: ' + relative);
  return fs.readFileSync(target);
}

const source = read('tools/runner-contract/' + name);
assert.ok(source.length, 'Empty contract');
const manifest = JSON.parse(read('tools/runner-contract/destinations.json'));
const expected = WORKFLOW_SKILLS.map(skill => {
  const local = skill === 'stnl-spec-lifecycle-manager' ? 'runtime/lib/' + name : 'runtime/' + name;
  assert.ok(isDistributedSkillResource(skill, local), 'Excluded contract: ' + skill);
  return 'skills/workflows/' + skill + '/' + local;
}).sort();
assert.deepEqual(manifest, expected, 'Expected exact sorted workflow destinations');

function inventory(directory) {
  for (const entry of fs.readdirSync(file(directory), { withFileTypes: true })) {
    const relative = directory + '/' + entry.name;
    assert.ok(!entry.isSymbolicLink(), 'Linked skill resource: ' + relative);
    if (entry.name === name) assert.ok(expected.includes(relative), 'Unexpected copy: ' + relative);
    if (entry.isDirectory()) inventory(relative);
  }
}
assert.equal(fs.realpathSync(file('skills')), file('skills'));
inventory('skills');
const workflows = fs.readdirSync(file('skills/workflows'), { withFileTypes: true })
  .filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
assert.deepEqual(workflows, [...WORKFLOW_SKILLS].sort(), 'Workflow inventory differs from registry');

const changed = manifest.filter(relative => !read(relative, mode === 'generate')?.equals(source));
if (mode === 'check') {
  if (changed.length) throw new Error('Stale contract: ' + changed.join(', '));
} else {
  for (const relative of changed) fs.writeFileSync(file(relative), source, { mode: 0o644 });
}
console.log(mode, manifest.length, 'contracts,', source.length, 'bytes each,', changed.length, 'changed');
