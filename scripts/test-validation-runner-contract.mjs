import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const repository = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const checker = path.join(repository, "scripts/check-contracts.mjs");
const canonical = path.join(repository, "agents");

async function fixture(t) {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), "stnl-runner-"));
  t.after(() => fs.rm(temporary, { recursive: true, force: true }));
  const root = path.join(temporary, "subagents");
  // The contract checker reads distributed sources, not SDK dependencies.
  await fs.cp(canonical, root, { recursive: true, filter: file => !file.split(path.sep).includes('node_modules') });
  assert.equal(check(root).status, 0, 'the unmutated Codex control must pass before its negative');
  return root;
}

function check(root) {
  return spawnSync(process.execPath, [checker, "validation-runner", "--root", root, '--platform', 'codex'], { encoding: "utf8" });
}

function checkClaude(root) {
  return spawnSync(process.execPath, [checker, "validation-runner", "--root", root, '--platform', 'claude'], { encoding: "utf8" });
}

async function replaceSelected(root, oldValue, newValue) {
  for (const relative of ["codex/.codex/agents/stnl_validation_runner.toml"]) {
    const file = path.join(root, relative);
    const before = await fs.readFile(file, "utf8");
    assert.ok(before.includes(oldValue), `missing mutation source: ${oldValue}`);
    await fs.writeFile(file, before.replace(oldValue, newValue));
  }
}

function expectCategory(result, category) {
  assert.equal(result.status, 1, result.stdout + result.stderr);
  assert.match(result.stderr, new RegExp(`CONTRACT_ERROR\\[${category}\\]`));
}

test('A04 parity and private draft authority',{timeout:15000},async t=>{
  const root=await fixture(t);
  const shared=()=>spawnSync(process.execPath,[checker,'validation-runner','--root',root],{encoding:'utf8'});
  assert.equal(shared().status,0);
  const clients=[['codex/.codex/agents/stnl_validation_runner.toml',check],
    ['claude-code/.claude/agents/stnl-validation-runner.md',checkClaude]];
  const bodies=[];
  for(const [name,gate] of clients) {
    const file=path.join(root,name),original=await fs.readFile(file,'utf8');
    bodies.push(original.split('# Conferência privada futura')[1].split('# Resposta semântica')[0]);
    assert.equal(gate(root).status,0);
    for(const [allowed,altered] of [
      ['É proibido criar, trocar','É permitido criar, trocar'],
      ['exige parada sem fallback','permite usar fallback'],
      ['Somente o julgador original vinculado','Qualquer agente'],
      ['antes de truncar e depois da escrita','depois da escrita'],
      ['após compromisso, leitura confirmada e liberação da retenção','ao terminar a escrita']
    ]) {
      assert.ok(original.includes(allowed));
      await fs.writeFile(file,original.replace(allowed,altered));
      expectCategory(gate(root),'R032_PRIVATE_DRAFT');
      expectCategory(shared(),'R032_PRIVATE_DRAFT');
    }
    await fs.writeFile(file,original);
    assert.equal(gate(root).status,0);
  }
  assert.equal(bodies[0],bodies[1]);
  assert.match(bodies[0],/valid-envelope, captured=false[\s\S]+antes da projeção/u);
  assert.equal(shared().status,0);
});

test("accepts the canonical independent semantic runner", async (t) => {
  assert.equal(check(await fixture(t)).status, 0);
});

test('Codex runner reports only through semantic response without outgoing communication', async () => {
  const contract = await fs.readFile(path.join(canonical, 'codex/.codex/agents/stnl_validation_runner.toml'), 'utf8');
  assert.match(contract, /veredicto ou bloqueio somente pela resposta semântica prevista/u);
  assert.match(contract, /Não use ferramentas de comunicação sainte, inclusive para o contexto principal/u);
  assert.match(contract, /`send_message`[^\n]*`followup_task`[^\n]*acionar turnos/u);
  assert.match(contract, /Essa restrição é do runner[^\n]*auxiliares do contexto principal/u);
});

test('Codex native v3 instructions are a checked conditional variant',async t=>{
  const root=await fixture(t);
  const file=path.join(root,'codex/.codex/agents/stnl_validation_runner.toml');
  const before=await fs.readFile(file,'utf8');
  const after=before.replace(/^Se `origin\.responseVariant` estiver ausente e a entrada oficial incluir `stnl-current-validation-request-v3`[^\n]*\n/mu,'');
  assert.notEqual(after,before);
  await fs.writeFile(file,after);
  expectCategory(check(root),'R028_NATIVE_V3');
  const unscoped=await fixture(t);
  await replaceSelected(unscoped,'Se `origin.responseVariant` estiver ausente e a entrada oficial incluir `stnl-current-validation-request-v3`','Quando a entrada oficial incluir `stnl-current-validation-request-v3`');
  expectCategory(check(unscoped),'R028_NATIVE_V3');
});

test('Codex native judgment variant requires explicit selection and excludes copied metadata',async t=>{
  const root=await fixture(t);
  await replaceSelected(root,'nunca deduza a variante por campos ausentes','deduza a variante por campos ausentes');
  expectCategory(check(root),'R029_NATIVE_BINDING');
  const fresh=await fixture(t);
  await replaceSelected(fresh,'**omita** `head` e `requestSha256`','**inclua** `head` e `requestSha256`');
  expectCategory(check(fresh),'R029_NATIVE_BINDING');
});

test('Codex operation instructions preserve the selected native envelope over legacy schema examples', async () => {
  const contract = await fs.readFile(path.join(canonical, 'codex/.codex/agents/stnl_validation_runner.toml'), 'utf8');
  const legacyValidation = contract.split('\n').find(line => line.includes('a entrada oficial incluir `stnl-current-validation-request-v3`'));
  assert.match(legacyValidation, /^Se `origin\.responseVariant` estiver ausente e a entrada oficial incluir/u,
    'legacy validation cannot also select a response for an explicitly reserved native variant');
  for (const operation of ['EXECUTE_SLICE', 'APPLY_FINDINGS', 'VALIDATE_SLICE']) {
    const section = contract.split(`# ${operation}\n\n`)[1]?.split('\n\n# ')[0];
    assert.ok(section, `${operation} instructions exist`);
    assert.match(section, /envelope selecionado por `origin\.responseVariant`/u,
      `${operation} must not replace the selected wire envelope with its semantic reference schema`);
  }
  assert.match(contract, /exemplos semânticos de referência[^\n]*não são o envelope final/u);
});

test('aggregate runner gate accepts semantic parity with provider-native contracts', () => {
  const result = spawnSync(process.execPath, [checker, 'validation-runner', '--root', canonical], { encoding: 'utf8' });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  for (const args of [['--platform', 'unknown'], ['--platform', 'codex', '--platform', 'claude']]) {
    assert.equal(spawnSync(process.execPath, [checker, 'validation-runner', '--root', canonical, ...args]).status, 2);
  }
});

test('Claude uses the current semantic contract with native adapter metadata only', async () => {
  const toml = await fs.readFile(path.join(canonical, 'codex/.codex/agents/stnl_validation_runner.toml'), 'utf8');
  const markdown = await fs.readFile(path.join(canonical, 'claude-code/.claude/agents/stnl-validation-runner.md'), 'utf8');
  assert.equal(markdown.split('---')[2].trim(), toml.split('developer_instructions = """')[1].split('"""')[0].trim());
  assert.equal(checkClaude(canonical).status, 0);
});

test('Claude contract checker rejects self-selected commands, observation drift and recipe replay', async t => {
  for (const [before, after] of [
    ['Execute uma vez antes do julgamento; use a observação real retornada e reporte seus comandos/exits exatos', 'Execute comandos escolhidos pelo runner'],
    ['A captura consome a observação salva e recusa divergência', 'A captura aceita divergência'],
    ['retomada de persistência não cria invocação', 'retomada de persistência cria invocação'],
  ]) {
    const root = await fixture(t);
    const file = path.join(root, 'claude-code/.claude/agents/stnl-validation-runner.md');
    const original = await fs.readFile(file, 'utf8');
    assert.ok(original.includes(before));
    await fs.writeFile(file, original.replace(before, after));
    expectCategory(checkClaude(root), 'R030_CLAUDE_OBSERVATION');
  }
});

test('Claude current gate rejects legacy envelope and unbound round semantics', async t => {
  for (const [before, after, category] of [
    ['nunca deduza a variante por campos ausentes', 'deduza a variante por campos ausentes', 'R029_NATIVE_BINDING'],
    ['No legacy `findingsCycle` diagnostic is supported', 'Legacy findingsCycle is supported', 'R029_FIELD_SHAPE'],
    ['matching the admitted global round', 'selected by the runner', 'R029_FIELD_SHAPE'],
  ]) {
    const root = await fixture(t);
    const file = path.join(root, 'claude-code/.claude/agents/stnl-validation-runner.md');
    const original = await fs.readFile(file, 'utf8');
    assert.ok(original.includes(before));
    await fs.writeFile(file, original.replace(before, after));
    expectCategory(checkClaude(root), category);
  }
});

test('unscoped checker rejects semantic drift between platform adapters', async t => {
  const root = await fixture(t);
  const file = path.join(root, 'claude-code/.claude/agents/stnl-validation-runner.md');
  await fs.appendFile(file, '\nExtra semantic instruction.\n');
  expectCategory(spawnSync(process.execPath, [checker, 'validation-runner', '--root', root], { encoding: 'utf8' }), 'R031_SEMANTIC_PARITY');
});

test('scoped checker retains the exact command tuple and current terminal inspection guards', async t => {
  const tuple = await fixture(t);
  await replaceSelected(tuple, '`commands` is an array of objects with exactly `command` and integer `exit`', '`commands` permits arbitrary entries');
  expectCategory(check(tuple), 'R027_TUPLE_GRAMMAR');
  const terminal = await fixture(t);
  const readme = path.join(terminal, 'README.md');
  const text = await fs.readFile(readme, 'utf8');
  assert.ok(text.includes('A inspeção read-only de uma execução já `COMPLETE`'));
  await fs.writeFile(readme, text.replace('A inspeção read-only de uma execução já `COMPLETE`', 'Uma execução concluída dispensa inspeção'));
  expectCategory(check(terminal), 'R018_TERMINAL_INTEGRITY');
});

test("formal coverage findings require a demonstrated authorized test-delivery defect without weakening PASS", async () => {
  for (const relative of ["codex/.codex/agents/stnl_validation_runner.toml", "claude-code/.claude/agents/stnl-validation-runner.md"]) {
    const contract = await fs.readFile(path.join(canonical, relative), "utf8");
    assert.match(contract, /defeito comprovado da entrega de testes já exigida pela autoridade atual[^\n]*paths aprovados da própria slice[^\n]*`NEEDS_FIX`[^\n]*finding de cobertura/u);
    assert.match(contract, /critério\/variante[^\n]*evidência direta[^\n]*path autorizado[^\n]*correção mínima/u);
    assert.match(contract, /ausência de prova, por si só, não identifica defeito corrigível/u);
    assert.match(contract, /Somente o executor corrige via `APPLY_FINDINGS`[^\n]*`VALIDATE_SLICE`[^\n]*budgets existentes/u);
    assert.match(contract, /Nunca retorne PASS enquanto algum critério aplicável estiver sem evidência suficiente/u);
  }
  const quality = await fs.readFile(path.join(repository, "skills/workflows/stnl-slice-quality-manager/SKILL.md"), "utf8");
  assert.match(quality, /demonstrated defect of executor-prepared tests already required by current authority[^\n]*authorized paths in this slice[^\n]*NEEDS_FIX/u);
  assert.match(quality, /Missing evidence alone does not establish a correctable test-delivery defect/u);

});

test("coverage review compares authority, effective input, assertion and producer in every instruction source", async () => {
  for (const relative of ['codex/.codex/agents/stnl_validation_runner.toml', 'claude-code/.claude/agents/stnl-validation-runner.md']) {
    const contract = await fs.readFile(path.join(canonical, relative), 'utf8');
    assert.match(contract, /Antes de alegar ausência de cobertura[^\n]*requisito\/variante[^\n]*entrada efetivamente gravada[^\n]*asserção esperada[^\n]*caminho produtor/u);
    assert.match(contract, /produtor pertinente no escopo[^\n]*transformações e chamadas/u);
    assert.match(contract, /Aponte paths e trechos ou valores observados[^\n]*separe requisito exigido de melhoria opcional/u);
    assert.match(contract, /julgamento semântico; o runtime não prova a validade de um finding/u);
  }
  for (const file of ['skills/workflows/stnl-slice-quality-manager/SKILL.md']) {
    const instruction = await fs.readFile(path.join(repository, file), 'utf8');
    assert.match(instruction, /Before claiming coverage is absent[^\n]*current requirement\/variant[^\n]*input actually persisted[^\n]*expected assertion[^\n]*producer path/u);
    assert.match(instruction, /cite paths and observed values or excerpts/iu);
    assert.match(instruction, /Distinguish required coverage from optional improvements/u);
    assert.match(instruction, /semantic judgment/u);
  }
});

test("distribution gate rejects loss of coverage comparison without judging model findings", async (t) => {
  for (const [before, after] of [
    ['a entrada efetivamente gravada ou fornecida ao check', 'apenas a aparência da fixture'],
    ['a asserção esperada e o caminho produtor da entrada e do resultado', 'apenas o nome do teste'],
    ['considere suas transformações e chamadas', 'ignore transformações e chamadas'],
    ['Aponte paths e trechos ou valores observados', 'Aponte somente suspeitas'],
    ['separe requisito exigido de melhoria opcional', 'trate melhorias opcionais como requisitos'],
  ]) {
    const root = await fixture(t);
    await replaceSelected(root, before, after);
    expectCategory(check(root), 'R006_VERDICTS');
  }
});

test("offline coverage examples expose effective inputs and assertion limits, not LLM judgment", async (t) => {
  // Synthetic criterion: object round trip preserves Unicode, false and nested
  // null. Property order/JSON whitespace are not required. No verdict classifier
  // or model is invoked; all checks are prepared before executing any command.
  const required = { label: 'Ž', enabled: false, meta: { empty: null } };
  for (const kind of ['indirect-present', 'missing-required-variant', 'defective-assertion', 'optional-format']) {
    await t.test(kind, async child => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'stnl-coverage-example-'));
      child.after(() => fs.rm(root, { recursive: true, force: true }));
      await fs.writeFile(path.join(root, 'input-producer.mjs'), `export function input() {
        const seed = { label: 'Ž', enabled: true };
        return { ...seed, enabled: false, meta: ${kind === 'missing-required-variant' ? '{}' : '{ empty: null }'} };
      }\n`);
      await fs.writeFile(path.join(root, 'result-producer.mjs'), `export function roundTrip(value) {
        const output = JSON.parse(JSON.stringify(value));
        ${kind === 'defective-assertion' ? 'delete output.meta.empty;' : ''}
        return ${kind === 'optional-format' ? 'Object.fromEntries(Object.entries(output).reverse())' : 'output'};
      }\n`);
      await fs.writeFile(path.join(root, 'prepare.mjs'), `import fs from 'node:fs/promises';
        import { input } from './input-producer.mjs';
        await fs.writeFile('input.json', JSON.stringify(input()));\n`);
      const preamble = `import assert from 'node:assert/strict'; import fs from 'node:fs/promises';
        import { roundTrip } from './result-producer.mjs';
        const input = JSON.parse(await fs.readFile('input.json', 'utf8')); const output = roundTrip(input);\n`;
      await fs.writeFile(path.join(root, 'prepared-check.mjs'), preamble + (kind === 'defective-assertion'
        ? "assert.equal(output.label, 'Ž');\n" : 'assert.deepEqual(output, input);\n'));
      await fs.writeFile(path.join(root, 'required-check.mjs'), preamble + `assert.deepEqual(input, ${JSON.stringify(required)});
        assert.deepEqual(output, ${JSON.stringify(required)});\n`);
      const run = file => spawnSync(process.execPath, [file], { cwd: root, encoding: 'utf8' });
      assert.equal(run('prepare.mjs').status, 0);
      const recordedBytes = await fs.readFile(path.join(root, 'input.json'));
      const recorded = JSON.parse(recordedBytes);
      assert.equal(run('prepared-check.mjs').status, 0, 'a green prepared check alone does not decide coverage');
      const observed = run('required-check.mjs');
      assert.equal(observed.status, ['missing-required-variant', 'defective-assertion'].includes(kind) ? 1 : 0, observed.stderr);
      if (kind === 'missing-required-variant') assert.equal(Object.hasOwn(recorded.meta, 'empty'), false);
      else assert.deepEqual(recorded, required, 'inspect the effective input, including producer transformations');
      if (kind === 'defective-assertion') assert.match(observed.stderr, /deepEqual|deep-equal/u);
      if (kind === 'optional-format') {
        const { roundTrip } = await import(new URL('file://' + path.join(root, 'result-producer.mjs')));
        assert.notEqual(JSON.stringify(roundTrip(recorded)), JSON.stringify(required));
        assert.deepEqual(roundTrip(recorded), required, 'an unrequired serialization preference does not violate this criterion');
      }
      assert.deepEqual(await fs.readFile(path.join(root, 'input.json')), recordedBytes, 'checks preserve their input');
    });
  }
});

test("Codex and Claude schemas are exact across native adapters", async () => {
  const toml = await fs.readFile(path.join(canonical, "codex/.codex/agents/stnl_validation_runner.toml"), "utf8");
  const claude = await fs.readFile(path.join(canonical, "claude-code/.claude/agents/stnl-validation-runner.md"), "utf8");
  for (const contract of [toml, claude]) {
    assert.match(contract, /## Schema EXECUTE_SLICE[\s\S]*?"commands": \[\{"command": "<full command>", "exit": 0\}\]/u);
    assert.match(contract, /## Schema APPLY_FINDINGS[\s\S]*?"findingsVerified": "<semantic value>"/u);
    assert.match(contract, /## Schema VALIDATE_SLICE[\s\S]*?"findingDispositions": "<semantic value>"/u);
  }
});

test("native VALIDATE_SLICE schema omits the check-run round marker", async () => {
  const codex = await fs.readFile(path.join(canonical, "codex/.codex/agents/stnl_validation_runner.toml"), "utf8");
  const claude = await fs.readFile(path.join(canonical, "claude-code/.claude/agents/stnl-validation-runner.md"), "utf8");
  for (const contract of [codex, claude]) {
    const schemaText = contract.match(/## Schema VALIDATE_SLICE\s+```json\n([\s\S]*?)\n```/u)?.[1];
    assert.ok(schemaText, "VALIDATE_SLICE schema is present");
    const schema = JSON.parse(schemaText);
    assert.deepEqual(Object.keys(schema), [
      "status", "head", "commands", "evidence", "findingReferences", "findingDispositions",
      "blockers", "unexpectedWorkspaceEffects", "persistenceSummary",
    ]);
    assert.doesNotMatch(schemaText, /automaticCheckRound/u);
    assert.match(contract, /only for `EXECUTE_SLICE` and `APPLY_FINDINGS`; omit this field from `VALIDATE_SLICE`, whose exact schema excludes it\./u);
  }
});

test("formal commands and requirement-bound findings cannot be weakened in the distributed contract", async (t) => {
  for (const [oldValue, newValue, category] of [
    ["Todo finding exige violação demonstrada de requisito ou variante da autoridade atual", "Todo finding pode ser uma preferência", "R006_VERDICTS"],
    ["Preferência por uma asserção mais forte ou por um formato não exigido não é defeito de cobertura", "Uma asserção preferida exige finding", "R006_VERDICTS"],
    ["Em VALIDATE_SLICE, `commands` é sempre um array não vazio", "Em VALIDATE_SLICE, `commands` pode estar vazio", "R009_VALIDATION_ATTEMPT"],
    ["nunca invente um comando, um exit ou um check", "invente um comando para completar o schema", "R009_VALIDATION_ATTEMPT"],
  ]) {
    const root = await fixture(t);
    await replaceSelected(root, oldValue, newValue);
    expectCategory(check(root), category);
  }
});

test("current native evidence requires their producer origin and reviewed observation", async () => {
  const executor = await fs.readFile(path.join(repository, "skills/workflows/stnl-slice-executor/SKILL.md"), "utf8");
  const quality = await fs.readFile(path.join(repository, "skills/workflows/stnl-slice-quality-manager/SKILL.md"), "utf8");
  const runner = await fs.readFile(path.join(canonical, "codex/.codex/agents/stnl_validation_runner.toml"), "utf8");
  for (const skill of [executor, quality]) {
    for (const operation of ['reserve-dispatch', 'bind-native', 'capture-native', 'verify-native']) assert.ok(skill.includes(operation));
    assert.match(skill, /receipt obligatory|receipt mandatory|receipt is mandatory|origin.*receipt|receipt.*origin/iu);
    assert.match(skill, /saved observation without replay/u);
  }
  assert.match(runner, /NATIVE_ORIGIN_FILE[\s\S]*verify-native[\s\S]*Não execute os checks novamente/u);
});

function assertIndependentNativeInvocation(skill, invocation) {
  assert.match(skill, /mandatory \[runner invocation guide\]\(references\/runner-invocation.md\)[^\n]*installed skill/u);
  assert.match(invocation, /fork_turns:"none"[^\n]*complete selected candidate-distribution runner contract/u);
  assert.match(invocation, /explicit canonical path and SHA-256/u);
  assert.match(invocation, /not a selected registered runner type/u);
  assert.match(invocation, /task-level instruction loading; it does not confer developer-level priority or the enforcement guarantee of a registered agent/u);
  assert.match(invocation, /Instruct it to follow the contract's no-write rule/u);
  assert.match(invocation, /without that contract is not the runner/u);
  assert.match(invocation, /Managed execution[^\n]*unavailable/u);
}

test("native generic spawn loads the complete selected runner contract in an independent context", async () => {
  const executor = await fs.readFile(path.join(repository, "skills/workflows/stnl-slice-executor/SKILL.md"), "utf8");
  const quality = await fs.readFile(path.join(repository, "skills/workflows/stnl-slice-quality-manager/SKILL.md"), "utf8");
  const guide = await fs.readFile(path.join(canonical, "README.md"), "utf8");
  const contract = await fs.readFile(path.join(canonical, "codex/.codex/agents/stnl_validation_runner.toml"), "utf8");
  assert.match(contract, /name = "stnl_validation_runner"[\s\S]*developer_instructions = """\nCONTRATO_CANONICO=stnl-validation-runner\/v16/u);
  for (const [owner, skill] of [['stnl-slice-executor', executor], ['stnl-slice-quality-manager', quality]]) {
    const invocation = await fs.readFile(path.join(repository, 'skills/workflows', owner, 'references/runner-invocation.md'), 'utf8');
    assertIndependentNativeInvocation(skill, invocation);
  }
  assert.match(guide, /agente independente com contrato carregado, não uma seleção do tipo registrado/u);
  assert.match(guide, /instruções de tarefa, sem prioridade de developer nem a mesma garantia de aplicação do agente registrado/u);
  assert.match(guide, /Instrua o agente genérico a não editar código nem artefatos de execução/u);
});

test('native invocation rejects missing independence, selected identity and no-write boundaries', async () => {
  for (const owner of ['stnl-slice-executor', 'stnl-slice-quality-manager']) {
    const root = path.join(repository, 'skills/workflows', owner);
    const skill = await fs.readFile(path.join(root, 'SKILL.md'), 'utf8');
    const invocation = await fs.readFile(path.join(root, 'references/runner-invocation.md'), 'utf8');
    assert.doesNotThrow(() => assertIndependentNativeInvocation(skill, invocation));
    const changes = [
      ['fork_turns:"none"', 'fork_turns:"all"'],
      ['complete selected candidate-distribution runner contract', 'a summary of the runner'],
      ['explicit canonical path and SHA-256', 'installed name alone'],
      ["Instruct it to follow the contract's no-write rule", 'Let it edit artifacts'],
      ['Managed execution is unavailable', 'Managed execution is available'],
      ['it does not confer developer-level priority or the enforcement guarantee of a registered agent', 'it confers registered-agent guarantees'],
    ];
    for (const [before, after] of changes) {
      assert(invocation.includes(before), `${owner}: mutation must change its intended boundary`);
      assert.throws(() => assertIndependentNativeInvocation(skill, invocation.replace(before, after)), assert.AssertionError);
    }
    assert.throws(() => assertIndependentNativeInvocation(skill.replace('mandatory [runner invocation guide]', 'optional [runner invocation guide]'), invocation), assert.AssertionError);
  }
});

test("Initial EC-1 native test selects one complete candidate contract before dispatch", async () => {
  const contract = await fs.readFile(path.join(canonical, 'codex/.codex/agents/stnl_validation_runner.toml'), 'utf8');
  const operation = await fs.readFile(path.join(repository, 'skills/workflows/stnl-slice-executor/runtime/execution-current-operation.mjs'), 'utf8');
  assert.match(contract, /CONTRATO_CANONICO=stnl-validation-runner\/v16/u);
  assert.match(contract, /stnl-current-validation-response-v1/u);
  assert.match(contract, /stnl-current-findings-response-v1/u);
  assert.match(contract, /origin\.workspace/u);
  for (const version of [1, 2, 3, 4]) assert.match(contract, new RegExp(`stnl-current-validation-request-v${version}`, 'u'));
  for (const version of [1, 2]) assert.match(contract, new RegExp(`stnl-current-findings-request-v${version}`, 'u'));
  assert.match(operation, /stnl-current-validation-request-v2':'stnl-current-validation-request-v1/u);
  assert.match(operation, /stnl-current-validation-request-v4':'stnl-current-validation-request-v3/u);
  assert.match(operation, /stnl-current-findings-request-v2':'stnl-current-findings-request-v1/u);
  assert.match(contract, /token `requestSha256` completo retornado por `reserve-dispatch`, inclusive o prefixo `sha256:`; o request JSON não contém esse campo/u);
  assert.match(contract, /token `requestSha256` completo retornado por `reserve-dispatch`, inclusive `sha256:`; o request JSON não contém esse campo/u);
  assert.match(contract, /responseVariant:"stnl-current-native-judgment-v1"/u);
  for (const owner of ['stnl-slice-executor', 'stnl-slice-quality-manager']) {
    const base = path.join(repository, 'skills/workflows', owner);
    const skill = await fs.readFile(path.join(base, 'SKILL.md'), 'utf8');
    const invocation = await fs.readFile(path.join(base, 'references/runner-invocation.md'), 'utf8');
    assert.match(skill, /In this Initial native test use only the complete candidate-distribution runner contract selected by explicit path and recorded SHA-256/u);
    assert.match(invocation, /For this Initial EC-1 native test[^\n]*complete candidate-distribution native adapter \(Codex TOML or Claude Markdown\)[^\n]*SHA-256 before dispatch/u);
    assert.match(invocation, /sole runner contract before scope reads or checks/u);
    assert.match(invocation, /complete first concluded `finalResponse`[^\n]*including a rejected result/u);
    assert.match(invocation, /No manual format continuation may replace that response/u);
    assert.match(invocation, /Before every Initial dispatch and after every controller restart[^\n]*same explicit candidate-distribution native adapter path and SHA-256/u);
    assert.match(invocation, /Before every current-S2 dispatch and after every controller restart[^\n]*same explicit candidate-distribution native adapter path and SHA-256/u);
    assert.match(invocation, /Never fall back to the installed personal contract/u);
    assert.match(invocation, /Only for an old origin without `responseVariant`, Initial VALIDATE and APPLY prompts include the literal `requestSha256` token/u);
    assert.match(invocation, /Only for an old origin without `responseVariant`, each VALIDATE or APPLY prompt includes the literal `requestSha256` token/u);
    assert.match(invocation, /reserve-dispatch --response-variant stnl-current-native-judgment-v1/u);
    assert.match(skill, /Before each Initial dispatch or controller restart[^\n]*SHA-256[^\n]*no fallback to the installed contract/u);
    assert.match(skill, /Before each current-S2 dispatch or controller restart[^\n]*SHA-256[^\n]*no fallback to the installed contract/u);
  }
});

test('all eight supported EC-1 entries are explicit in the selected native contract',async()=>{
  const contract=await fs.readFile(path.join(canonical,'codex/.codex/agents/stnl_validation_runner.toml'),'utf8');
  const entries=[
    ['Initial EXECUTE','stnl-current-initial-dispatch-v1'],
    ['Initial VALIDATE first','stnl-current-validation-request-v1'],
    ['Initial VALIDATE after APPLY','stnl-current-validation-request-v2'],
    ['Initial APPLY','stnl-current-findings-request-v1'],
    ['S2 VALIDATE first','stnl-current-validation-request-v3'],
    ['S2 VALIDATE after APPLY','stnl-current-validation-request-v4'],
    ['S2 APPLY','stnl-current-findings-request-v1'],
    ['S2 APPLY successor','stnl-current-findings-request-v2'],
  ];
  assert.equal(entries.length,8);
  for(const [entry,request] of entries)
    assert.ok(contract.includes('`'+request+'`'),`${entry}: selected contract lacks ${request}`);
  assert.match(contract,/responseVariant:"stnl-current-native-judgment-v1"/u);
  for(const owner of ['stnl-slice-executor','stnl-slice-quality-manager']) {
    const invocation=await fs.readFile(path.join(repository,'skills/workflows',owner,'references/runner-invocation.md'),'utf8');
    assert.match(invocation,/Before every Initial dispatch and after every controller restart[^\n]*same explicit candidate-distribution native adapter path and SHA-256/u);
    assert.match(invocation,/Before every current-S2 dispatch and after every controller restart[^\n]*same explicit candidate-distribution native adapter path and SHA-256/u);
    assert.match(invocation,/reserve-dispatch --response-variant stnl-current-native-judgment-v1/u);
    assert.match(invocation,/Never fall back to the installed personal contract/u);
  }
});

test("mechanical authority, candidate and serializer details stay outside runner contract", async () => {
  const contract = await fs.readFile(path.join(canonical, "claude-code/.claude/agents/stnl-validation-runner.md"), "utf8");
  assert.doesNotMatch(contract, /RUNNER_EVIDENCE_SERIALIZER|candidateTaskArtifact|path\.relative\(/u);
  assert.match(contract, /não crie ou transcreva esses vínculos no JSON semântico/u);
  assert.match(contract, /Não implemente, não corrija, não finalize, não persista em artefatos/u);
});

test("independence and read-only boundaries remain enforced", async (t) => {
  const root = await fixture(t);
  await replaceSelected(root, "Trate conclusões do contexto principal como não verificadas.", "Aceite conclusões anteriores.");
  expectCategory(check(root), "R014_INDEPENDENCE");
});

test("semantic verdict and discovery requirements remain enforced", async (t) => {
  const root = await fixture(t);
  await replaceSelected(root, "STATUS_CHECKS=TESTS_PASS|TESTS_FAIL|TESTS_NOT_APPLICABLE|BLOCKED", "STATUS_CHECKS=TESTS_PASS|TESTS_FAIL|BLOCKED");
  expectCategory(check(root), "R006_VERDICTS");
});

test("malformed semantic response gate remains rejected", async (t) => {
  const root = await fixture(t);
  await replaceSelected(root, "# Canonical response gate", "# Response gate");
  expectCategory(check(root), "R026_OUTPUT_GATE");
});

test("validation findings require canonical IDs and dispositions", async (t) => {
  const root = await fixture(t);
  await replaceSelected(root, "IDs canônicos `finding-01`, `finding-02`", "IDs livres `F-001`, `F-002`");
  expectCategory(check(root), "R009_VALIDATION_ATTEMPT");
});

test("runner verdict precedes final manifest fields", async (t) => {
  const root = await fixture(t);
  await replaceSelected(root,
    "A ausência ou o valor pending desses campos finais desta tentativa não é causa de BLOCKED.",
    "Exija todos os campos finais antes de decidir.");
  expectCategory(check(root), "R009_VALIDATION_ATTEMPT");
});

test("runner must check each acceptance criterion before PASS", async (t) => {
  const root = await fixture(t);
  await replaceSelected(root,
    "Nunca retorne PASS enquanto algum critério aplicável estiver sem evidência suficiente",
    "Retorne PASS quando o teste focado passar");
  expectCategory(check(root), "R009_VALIDATION_ATTEMPT");
});

test("native capture forbids replacing first concluded bytes", async (t) => {
  const root = await fixture(t);
  await replaceSelected(root,
    "Preserve the complete first concluded response; format refusal follows the current controller policy and never a manual replacement of those bytes",
    "Replace the first concluded response after timeout.");
  expectCategory(check(root), "R009_VALIDATION_ATTEMPT");
});

test("runner contract forbids hiding a failed check after a corrected check passes", async (t) => {
  const root = await fixture(t);
  await replaceSelected(root, "Um check marcado com exit não zero impede", "Ignore o check anterior para permitir");
  expectCategory(check(root), "R009_VALIDATION_ATTEMPT");
});

test("prepared check defects use bounded execution failures while unclassified formal and environmental blockers stay blocked", async () => {
  for (const relative of ["codex/.codex/agents/stnl_validation_runner.toml", "claude-code/.claude/agents/stnl-validation-runner.md"]) {
    const contract = await fs.readFile(path.join(canonical, relative), "utf8");
    assert.match(contract, /Em `EXECUTE_SLICE` e `APPLY_FINDINGS`,[^\n]*teste, fixture ou asserção preparado pelo executor[^\n]*correção possível dentro do escopo aprovado[^\n]*retorne `TESTS_FAIL`/u);
    assert.match(contract, /Não é necessário demonstrar defeito da implementação[^\n]*diagnóstico[^\n]*evidência/u);
    assert.match(contract, /O runner permanece read-only[^\n]*contexto principal[^\n]*cinco invocações/u);
    assert.match(contract, /Fora dessa exceção, defeito do próprio script, fixture, quoting ou asserção[^\n]*`BLOCKED`/u);
    assert.match(contract, /Negação de sandbox ou permissão[^\n]*insumo realmente indisponível[^\n]*`BLOCKED`/u);
    assert.doesNotMatch(contract, /Se a falha é do próprio script, fixture, quoting ou asserção do check, retorne `BLOCKED`/u);
  }
  const executor = await fs.readFile(path.join(repository, "skills/workflows/stnl-slice-executor/SKILL.md"), "utf8");
  assert.match(executor, /executor-prepared test, fixture or assertion[^\n]*`TESTS_FAIL`[^\n]*approved slice/u);
  assert.match(executor, /Sandbox or permission denial[^\n]*genuinely unavailable[^\n]*`BLOCKED`/u);
  assert.match(executor, /Build fixtures from the existing input and persistence contracts[^\n]*do not expand those contracts/u);
  assert.match(executor, /Additional automatic rounds occur after `TESTS_FAIL` in an admitted nonterminal round and an authorized correction, or after an EXECUTE `BLOCKED` whose optional `testCoverageOmissions` proof the current-operation producer admits/u);
  assert.match(executor, /No implementation, recipe or authority changes belong to that correction/u);
  assert.match(executor, /Other blockers, absent proof, uncertainty and exhausted calls grant no coverage correction or first-preparation Initial publication/u);
  const native = await fs.readFile(path.join(canonical, 'codex/.codex/agents/stnl_validation_runner.toml'),'utf8');
  assert.match(native,/mantenha `BLOCKED`[^\n]*`testCoverageOmissions`/u);
  assert.match(native,/a omissão identificada for a única causa do bloqueio/u);
  assert.match(native,/não reclassifique comandos verdes como `TESTS_FAIL`/u);
  assert.match(executor, /Never make a sixth automatic invocation/u);
});

test("contract gate rejects losing prepared-check taxonomy or environmental and formal boundaries", async (t) => {
  for (const [before, after] of [
    ["correção possível dentro do escopo aprovado e dos direitos existentes, retorne `TESTS_FAIL`", "correção possível dentro do escopo aprovado e dos direitos existentes, retorne `BLOCKED`"],
    ["Negação de sandbox ou permissão, ferramenta, dependência ou insumo realmente indisponível", "Qualquer fixture inválida"],
    ["Fora dessa exceção, defeito do próprio script, fixture, quoting ou asserção do check continua exigindo `BLOCKED`", "Fora dessa exceção, defeito do próprio script, fixture, quoting ou asserção do check permite PASS"],
  ]) {
    const root = await fixture(t);
    await replaceSelected(root, before, after);
    expectCategory(check(root), "R006_VERDICTS");
  }
});

test("contract gate rejects broadening coverage findings beyond demonstrated authorized delivery defects", async (t) => {
  for (const [before, after] of [
    ["preparada pelo executor nos paths aprovados da própria slice", "preparada em qualquer path de qualquer slice"],
    ["correção cabe no escopo aprovado e nos direitos existentes", "correção pode ampliar escopo ou direitos"],
    ["evidência direta do defeito ou da omissão", "suspeita sem evidência do defeito"],
    ["ausência de prova, por si só, não identifica defeito corrigível", "ausência de prova sempre identifica defeito corrigível"],
    ["Somente o executor corrige via `APPLY_FINDINGS`, seguido de `VALIDATE_SLICE`, nos budgets existentes", "O runner corrige diretamente sem budget"],
  ]) {
    const root = await fixture(t);
    await replaceSelected(root, before, after);
    expectCategory(check(root), "R006_VERDICTS");
  }
});

test("runner verifies an accessible missing variant instead of treating missing prior tests as impossibility", async (t) => {
  const root = await fixture(t);
  await replaceSelected(root, "Não confunda ausência de teste prévio com impossibilidade de verificar.", "Bloqueie se faltar teste prévio.");
  expectCategory(check(root), "R009_VALIDATION_ATTEMPT");
});

test('current native gate rejects accepting unsupported cycle diagnostics',async t=>{
 const root=await fixture(t);await replaceSelected(root,'No legacy `findingsCycle` diagnostic is supported','Accept arbitrary findingsCycle diagnostics');expectCategory(check(root),'R029_FIELD_SHAPE');
});

test("runner cannot create scripts to fill missing coverage or retry a denied command", async (t) => {
  const root = await fixture(t);
  await replaceSelected(root, "runner não cria nem edita scripts ou testes", "runner cria scripts novos");
  expectCategory(check(root), "R009_VALIDATION_ATTEMPT");
  const second = await fixture(t);
  await replaceSelected(second, "Não tente novamente por outro path, ferramenta, TMPDIR/TMPPREFIX ou modo de permissão",
    "Tente outro path após a negação");
  expectCategory(check(second), "R009_VALIDATION_ATTEMPT");
});

test("execution prepares coverage while plan review and validation stop on denied writes", async () => {
  const executor = await fs.readFile(path.join(repository, "skills/workflows/stnl-slice-executor/SKILL.md"), "utf8");
  const plan = await fs.readFile(path.join(repository, "skills/workflows/stnl-plan-reviewer/SKILL.md"), "utf8");
  const coverage = await fs.readFile(path.join(repository, "skills/workflows/stnl-execution-planner/templates/slice-plan.template.md"), "utf8");
  const quality = await fs.readFile(path.join(repository, "skills/workflows/stnl-slice-quality-manager/SKILL.md"), "utf8");
  assert.match(executor, /Prepare reusable tests in the authorized implementation[^\n]*before delegation/u);
  assert.match(executor, /Include those tests in the final Changed Areas/u);
  assert.match(plan, /Check each exact requirement ID and observable condition/u);
  assert.match(plan, /Verification Recipe in both Plan and Task/u);
  assert.match(coverage, /preparation must belong to this slice's authorized implementation and test paths/u);
  assert.match(coverage, /cannot supply missing evidence for an AC assigned here/u);
  for (const skill of [executor, plan, quality]) {
    assert.match(skill, /even (?:when|after|if)[^\n]*exit[^\n]*zero/u);
    assert.match(skill, /do not retry via another path, tool, temp setting or permission mode/iu);
  }
  assert.match(quality, /missing evidence without an identified correctable defect remain BLOCKED/u);
  assert.match(quality, /Never PASS from an old suite or before sufficient evidence/u);
});

test('quality manager preserves captured bytes and uncertain ownership',async()=>{
 const quality=await fs.readFile(path.join(repository,'skills/workflows/stnl-slice-quality-manager/SKILL.md'),'utf8');
 assert.match(quality,/Preserve the returned handle and all uncertain effects/u);
 assert.match(quality,/No manual format continuation replaces those bytes/u);
 assert.match(quality,/same bytes without another agent or recipe/u);
 assert.match(quality,/Honor the supplied remaining margin across correction categories and identities/u);
});

test('native execution schemas require their literal admitted round and cannot use a broker override',async()=>{
 const runtime=path.join(repository,'skills/workflows/stnl-slice-executor/runtime');
 for(const file of ['runner-execute-response.schema.json','runner-apply-findings-response.schema.json','runner-semantic-response.schema.json']){
  const schema=JSON.parse(await fs.readFile(path.join(runtime,file),'utf8'));let found=0;
  const visit=value=>{if(!value||typeof value!=='object')return;if(value.properties?.automaticCheckRound){found++;assert.ok(value.required.includes('automaticCheckRound'));assert.equal(value.properties.automaticCheckRound.type,'string');assert.deepEqual(value.properties.automaticCheckRound.enum,['1/3','2/3','3/3','1/5','2/5','3/5','4/5','5/5']);}for(const child of Object.values(value))if(typeof child==='object')visit(child);};visit(schema);assert.ok(found>0);assert.doesNotMatch(JSON.stringify(schema),/managed|broker/u);
 }
 const {parseSemanticExecutionPayload}=await import('../skills/workflows/stnl-slice-executor/runtime/runner-result-contract.mjs');const {payload}=await import('./fixtures/current-initial-evidence.mjs');
 const raw=payload(1);assert.equal(parseSemanticExecutionPayload(JSON.stringify(raw),'EXECUTE_SLICE').automaticCheckRound,'1/3');delete raw.automaticCheckRound;
 assert.throws(()=>parseSemanticExecutionPayload(JSON.stringify(raw),'EXECUTE_SLICE',{automaticCheckRound:'1/3'}),/Automatic check round is invalid/u);
});


test('Codex native findings explicitly separate envelope and canonical attempt token', async () => {
  const contract = await fs.readFile(path.join(canonical, 'codex/.codex/agents/stnl_validation_runner.toml'), 'utf8');
  const selected = contract.split('Se o `round-N.origin.json`')[1].split('\n\n')[0];
  assert.match(selected, /\{"format":"stnl-current-native-judgment-v1","result":<julgamento semântico>,"newFindings":\[\]\}/u,
    'VALIDATE selected native envelope names both root siblings explicitly');
  const common = contract.split('## Regras de findings e validação')[1].split('# EXECUTE_SLICE')[0];
  assert.match(common, /originAttempt[^\n]*request\.attemptId[^\n]*attempt-01/u,
    'all selected response variants define the canonical finding-attempt token');
  assert.match(common, /não[^\n]*owner\.operationAttemptId/u, 'the owner UUID is not the finding attempt token');
});


test('post-first EXECUTE history distinguishes author correction from the read-only runner', async () => {
  const contract=await fs.readFile(path.join(canonical,'codex/.codex/agents/stnl_validation_runner.toml'),'utf8');
  assert.match(contract,/EXECUTE_SLICE[^\n]*posteriores a `1\/5`[^\n]*`priorRoundFailure`[^\n]*`correctionApplied`[^\n]*`inSliceRationale`/u);
  assert.match(contract,/`correctionApplied`[^\n]*contexto principal[^\n]*runner permanece read-only/u);
  for(const skill of ['stnl-slice-executor','stnl-slice-quality-manager']) {
    const guide=await fs.readFile(path.join(repository,'skills/workflows',skill,'references/runner-invocation.md'),'utf8');
    assert.match(guide,/whose admitted global check round is later than `1\/5`/u);
    assert.match(guide,/previous literal response[^\n]*actual author correction/u);
    assert.match(guide,/`previousCheck: null`[^\n]*does not mean[^\n]*no previous invocation/u);
  }
  const {parseSemanticExecutionPayload}=await import('../skills/workflows/stnl-slice-executor/runtime/runner-result-contract.mjs');
  const {payload}=await import('./fixtures/current-initial-evidence.mjs');
  for(const round of [2,3]) {
    assert.equal(parseSemanticExecutionPayload(JSON.stringify(payload(round)),'EXECUTE_SLICE').automaticCheckRound,`${round}/3`);
    for(const field of ['priorRoundFailure','correctionApplied','inSliceRationale'])for(const value of ['none','pending','n/a']) {
      const raw=payload(round);raw[field]=value;
      assert.throws(()=>parseSemanticExecutionPayload(JSON.stringify(raw),'EXECUTE_SLICE'),new RegExp(field+' is required'));
    }
  }
  assert.equal(parseSemanticExecutionPayload(JSON.stringify(payload(1)),'EXECUTE_SLICE').priorRoundFailure,'none');
  // Schema does not infer the actor or completeness of this explanation.
  const actorAmbiguous=payload(2);actorAmbiguous.correctionApplied='none; runner is read-only.';
  assert.equal(parseSemanticExecutionPayload(JSON.stringify(actorAmbiguous),'EXECUTE_SLICE').correctionApplied,actorAmbiguous.correctionApplied);
});

 test('both independent runner contracts expose scoped evidence navigation without weakening proof', async () => {
  const paragraphs=[];
  for (const relative of ['codex/.codex/agents/stnl_validation_runner.toml','claude-code/.claude/agents/stnl-validation-runner.md']) {
    const source=await fs.readFile(path.join(canonical,relative),'utf8');
    const paragraph=source.split('\n').find(line=>line.startsWith('Para navegar evidências da própria entrega,'));
    assert.ok(paragraph);
    for (const required of ['inspect-evidence --origin-file ORIGINAL_ORIGIN_FILE --delivery-id DELIVERY_ID','--spec-path SPEC_PATH','--record-id RECORD_ID','--object-id SHA256_ID','não substitui leitura normativa independente','ausência, corrupção ou recusa continuam bloqueantes','não concede autoridade para consultar sibling','não troque origin nem altere controles']) assert.ok(paragraph.includes(required),required);
    paragraphs.push(paragraph);
  }
  assert.equal(paragraphs[0],paragraphs[1]);
});
