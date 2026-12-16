import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';



const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const CANONICAL = path.join(ROOT, 'templates', 'prompts');
const CHECKER = path.join(ROOT, 'scripts', 'check-contracts.mjs');

async function fixture(t) {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'stnl-launchers-'));
  t.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const prompts = path.join(temporary, 'prompts');
  await fs.cp(CANONICAL, prompts, { recursive: true });
  return prompts;
}

function check(root) {
  return spawnSync(process.execPath, [CHECKER, 'launchers', '--root', root], { encoding: 'utf8' });
}

async function change(root, name, transform) {
  const file = path.join(root, name);
  await fs.writeFile(file, transform(await fs.readFile(file, 'utf8')));
}

test('every human launcher is a compact registered entry shared across hosts', async (t) => {
  const root = await fixture(t);
  const result = check(root);
  assert.equal(result.status, 0, result.stderr);
  const files = (await fs.readdir(root)).filter((name) => name.endsWith('.md'));
  assert.equal(files.length, 16);
  for (const name of files) assert.ok((await fs.readFile(path.join(root, name), 'utf8')).split('\n').length <= 9, name);
});

for (const [label, name, transform] of [
  ['wrong skill', 'execution-plan.md', (text) => text.replace('stnl-execution-planner', 'stnl-plan-reviewer')],
  ['wrong operation', 'execution-plan.md', (text) => text.replace('OPERATION=PLAN', 'OPERATION=REPLAN')],
  ['missing slice', 'slice-execute.md', (text) => text.replace('SLICE={{SLICE}}\n', '')],
  ['benchmark parameter', 'slice-execute.md', (text) => text.replace('SLICE={{SLICE}}', 'SLICE={{SLICE}}\nBENCHMARK_SEQUENCE={{BENCHMARK_SEQUENCE}}')],
  ['helper procedure', 'execution-plan.md', (text) => text.replace('Contexto adicional (opcional):', 'node __SERIALIZER__\n\nContexto adicional (opcional):')],
  ['extra prose', 'spec-init.md', (text) => text.replace('Contexto adicional (opcional):', 'Execute o publisher.\n\nContexto adicional (opcional):')],
  ['unknown placeholder', 'execution-plan-review.md', (text) => text.replace('SPEC_PATH={{SPEC_PATH}}', 'SPEC_PATH={{UNKNOWN}}')],
  ['invalid slice selector', 'slice-validate.md', (text) => text.replace('SLICE={{SLICE}}', 'SLICE=01')],
]) {
  test(`rejects ${label}`, async (t) => {
    const root = await fixture(t);
    await change(root, name, transform);
    const result = check(root);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /CONTRACT_ERROR\[L004_INPUTS\]|CONTRACT_ERROR\[L020_CONTINUATION\]/u);
  });
}

for (const [label, transform] of [
  ['isolated operation', (text) => text.replace('SPEC_PATH=', 'OPERATION=EXECUTE_SLICE\nSPEC_PATH=')],
  ['host-specific helper', (text) => text.replace('Leia o Plan', 'Use `stnl-slice-executor`.\nLeia o Plan')],
  ['missing saved-handle protection', (text) => text.replace('handle pendente', 'etapa anterior')],
  ['missing independent validation', (text) => text.replace('validação formal independente', 'check de implementação')],
  ['source-only QA handoff', (text) => text.replace('usando a skill instalada', 'usando templates/prompts/execution-final-qa.md')],
  ['missing close boundary', (text) => text.replace('Pare antes do CLOSE', 'Execute o CLOSE')],
]) {
  test(`continuation rejects ${label}`, async (t) => {
    const root = await fixture(t);
    await change(root, 'execution-continue.md', transform);
    const result = check(root);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /CONTRACT_ERROR\[L020_CONTINUATION\]/u);
  });
}

test('retired host duplicate fails registry validation', async (t) => {
  const root = await fixture(t);
  await fs.copyFile(path.join(root, 'slice-execute.md'), path.join(root, 'slice-execute-codex.md'));
  const result = check(root);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /CONTRACT_ERROR\[L001_REGISTRY\]/u);
});

for (const [label, from, to] of [
  ['without installed Runbook skill', 'stnl-spec-test-runbook', 'repository-template'],
  ['with source checkout dependency', 'skill instalada', 'template em templates/prompts/'],
  ['with generation-only operation', 'testes obrigatórios', 'GENERATE_RUNBOOK e testes obrigatórios'],
  ['without execution admission', 'COMPLETE atual', 'PASS narrado'],
  ['without pending-operation guard', ' ou operação de slice pendente', ''],
  ['with inverted slice pending guard', 'ou operação de slice pendente', 'ou não houver operação de slice pendente'],
  ['with recovery allowed before admission', 'não inicie nem retome QA', 'não inicie QA'],
  ['without same-QA recovery', 'retome o handle existente antes de qualquer novo teste', 'inicie outro teste'],
  ['without independent review', 'revisão estruturada', 'checagem livre'],
  ['without verified closing readiness', 'exija AWAITING_HUMAN_CLOSE', 'confirme a geração do HTML'],
  ['without explicit user authority', 'autorizou explicitamente', 'sugeriu'],
  ['without read-only checks before both branches', ' e confirme, por leitura, SPEC ativa e ready, COMPLETE atual e nenhuma operação pendente conhecida', ''],
  ['without publisher recheck', 'O CLOSE autorizado ainda passa pelas verificações do publicador.', ''],
  ['without isolated review host', 'host isolado autorizado', 'host normal'],
  ['with implicit closing authority', 'sozinho não autoriza fechar', 'sozinho autoriza fechar'],
]) {
  test(`final QA rejects ${label}`, async (t) => {
    const root = await fixture(t);
    await change(root, 'execution-final-qa.md', text => text.replace(from, to));
    const result = check(root);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /CONTRACT_ERROR\[L021_FINAL_QA\]/u);
  });
}
