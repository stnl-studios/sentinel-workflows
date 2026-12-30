#!/usr/bin/env node

import * as fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  AUXILIARY_WORKFLOW_SKILLS,
  DOMAIN_SKILLS,
  EXECUTION_OPERATION_SKILLS,
  WORKFLOW_OPERATIONS,
  WORKFLOW_SKILLS,
  registrySkills,
} from "./lib/skill-registry.mjs";

class ContractError extends Error {
  constructor(category, message) {
    super(message);
    this.category = category;
  }
}

class InfrastructureError extends Error {}

function reject(category, message) {
  throw new ContractError(category, message);
}

function read(file, category = "C000_IO") {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") reject(category, `missing required file: ${file}`);
    throw new InfrastructureError(`cannot read ${file}: ${error.message}`);
  }
}

function realFiles(root) {
  const output = [];
  function visit(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (
        entry.name === ".DS_Store" ||
        entry.name.startsWith("._") ||
        entry.name === "__MACOSX" ||
        entry.name === "node_modules"
      ) continue;
      const child = path.join(current, entry.name);
      if (entry.isDirectory()) visit(child);
      else if (entry.isFile()) output.push(child);
    }
  }
  visit(root);
  return output;
}

function parseFrontmatter(file, category = "C001_SYNTAX") {
  const text = read(file, category);
  const match = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/u.exec(text);
  if (!match) reject(category, `invalid or missing frontmatter: ${file}`);
  const metadata = {};
  for (const line of match[1].split("\n")) {
    const field = /^([A-Za-z][A-Za-z0-9-]*):\s+(.+)$/u.exec(line);
    if (!field || Object.hasOwn(metadata, field[1])) reject(category, `invalid frontmatter line in ${file}: ${line}`);
    metadata[field[1]] = field[2];
  }
  return { metadata, body: match[2].trim() };
}

function parseToml(file, category = "C001_SYNTAX") {
  const lines = read(file, category).split("\n");
  const root = {};
  let target = root;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trim();
    if (!line || line.startsWith("#")) continue;
    const section = /^\[([^\]]+)\]$/u.exec(line);
    if (section) {
      target = root;
      for (const part of section[1].split(".")) target = target[part] ??= {};
      continue;
    }
    const assignment = /^(?:"([^"]+)"|([A-Za-z_][A-Za-z0-9_]*))\s*=\s*(.*)$/u.exec(line);
    if (!assignment) reject(category, `unsupported TOML syntax in ${file}: ${lines[index]}`);
    const key = assignment[1] ?? assignment[2];
    let value = assignment[3];
    if (value.startsWith('"""')) {
      const chunks = [value.slice(3)];
      while (!chunks.at(-1).endsWith('"""')) {
        index += 1;
        if (index >= lines.length) reject(category, `unterminated TOML string: ${file}`);
        chunks.push(lines[index]);
      }
      chunks[chunks.length - 1] = chunks.at(-1).slice(0, -3);
      value = chunks.join("\n");
    } else if (/^"[\s\S]*"$/u.test(value)) {
      value = value.slice(1, -1);
    } else if (/^[0-9]+$/u.test(value)) {
      value = Number(value);
    } else {
      reject(category, `unsupported TOML value in ${file}: ${lines[index]}`);
    }
    target[key] = value;
  }
  return root;
}

function keysEqual(actual, expected) {
  const left = Object.keys(actual).sort();
  const right = Object.keys(expected).sort();
  return left.length === right.length && left.every((key, index) => key === right[index]);
}

function requirePattern(text, pattern, category, message) {
  if (!pattern.test(text)) reject(category, message);
}

function forbidPattern(text, pattern, category, message) {
  if (pattern.test(text)) reject(category, message);
}

function parseJson(file, category = "C001_SYNTAX") {
  try {
    return JSON.parse(read(file, category));
  } catch (error) {
    if (error instanceof ContractError) throw error;
    reject(category, `invalid JSON in ${file}: ${error.message}`);
  }
}

function checkFilePurposeHeader(file, owner) {
  const text = read(file);
  const match = /^# File Purpose Header\n\n```yaml\n([\s\S]*?)```\n/u.exec(text);
  if (!match) reject("C008_FILE_HEADERS", `missing File Purpose Header: ${file}`);
  const lines = match[1].split("\n").filter(Boolean);
  const fields = lines.map((line) => line.split(":", 1)[0]);
  const expected = ["purpose", "status", "read_when", "do_not_read_when", "contains", "owner", "update_policy"];
  if (JSON.stringify(fields) !== JSON.stringify(expected)) reject("C008_FILE_HEADERS", `noncanonical File Purpose Header fields: ${file}`);
  const values = Object.fromEntries(lines.map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 1).trim()]));
  if (!["draft", "ready", "blocked", "done", "closed", "not_applicable"].includes(values.status)) reject("C008_FILE_HEADERS", `invalid File Purpose Header status: ${file}`);
  const expectedOwner = path.basename(file) === "execution-record-schema.md" ? "stnl-execution-planner" : owner;
  if (values.owner !== expectedOwner) reject("C008_FILE_HEADERS", `wrong File Purpose Header owner: ${file}`);
  if ((text.match(/```yaml/gu) ?? []).length !== 1) reject("C008_FILE_HEADERS", `extra YAML block in execution resource: ${file}`);
}

const checkSchemas = {
  EXECUTE_SLICE: [
    "{",
    '  "status": "TESTS_PASS | TESTS_FAIL | TESTS_NOT_APPLICABLE | BLOCKED",',
    '  "automaticCheckRound": "1/5 | 2/5 | 3/5 | 4/5 | 5/5",',
    '  "head": "<semantic value>",',
    '  "discoverySources": "<semantic value>",',
    '  "discoveryActions": "<semantic value>",',
    '  "verificationTypesConsidered": "<semantic value>",',
    '  "nonApplicabilityRationale": "<semantic value>",',
    '  "noVerificationCommandConfirmation": "<semantic value>",',
    '  "commands": [{"command": "<full command>", "exit": 0}],',
    '  "resultOfEachCommandAndExitCode": "<semantic value>",',
    '  "selectedChecks": "<semantic value>",',
    '  "selectionRationale": "<semantic value>",',
    '  "coverage": "<semantic value>",',
    '  "failures": "<semantic value>",',
    '  "priorRoundFailure": "<semantic value>",',
    '  "correctionApplied": "<semantic value>",',
    '  "inSliceRationale": "<semantic value>",',
    '  "evidenceOrFailureSummary": "<semantic value>",',
    '  "affectedFilesOrBehaviors": "<semantic value>",',
    '  "blockers": "<semantic value>",',
    '  "unexpectedWorkspaceEffects": "<semantic value>",',
    '  "persistenceSummary": "<semantic value>"',
    "}",
  ],
  APPLY_FINDINGS: [
    "{",
    '  "status": "TESTS_PASS | TESTS_FAIL | TESTS_NOT_APPLICABLE | BLOCKED",',
    '  "automaticCheckRound": "1/5 | 2/5 | 3/5 | 4/5 | 5/5",',
    '  "head": "<semantic value>",',
    '  "discoverySources": "<semantic value>",',
    '  "discoveryActions": "<semantic value>",',
    '  "verificationTypesConsidered": "<semantic value>",',
    '  "nonApplicabilityRationale": "<semantic value>",',
    '  "noVerificationCommandConfirmation": "<semantic value>",',
    '  "commands": [{"command": "<full command>", "exit": 0}],',
    '  "resultOfEachCommandAndExitCode": "<semantic value>",',
    '  "selectedChecks": "<semantic value>",',
    '  "selectionRationale": "<semantic value>",',
    '  "coverage": "<semantic value>",',
    '  "findingsVerified": "<semantic value>",',
    '  "correctionsCovered": "<semantic value>",',
    '  "regressionsSelected": "<semantic value>",',
    '  "unsupportedActiveFindings": "<semantic value>",',
    '  "failures": "<semantic value>",',
    '  "evidenceOrFailureSummary": "<semantic value>",',
    '  "affectedFilesOrBehaviors": "<semantic value>",',
    '  "blockers": "<semantic value>",',
    '  "unexpectedWorkspaceEffects": "<semantic value>",',
    '  "persistenceSummary": "<semantic value>"',
    "}",
  ],
  VALIDATE_SLICE: [
    "{",
    '  "status": "PASS | NEEDS_FIX | BLOCKED",',
    '  "head": "<semantic value>",',
    '  "commands": [{"command": "<full command>", "exit": 0}],',
    '  "evidence": "<semantic value>",',
    '  "findingReferences": "<semantic value>",',
    '  "findingDispositions": "<semantic value>",',
    '  "blockers": "<semantic value>",',
    '  "unexpectedWorkspaceEffects": "<semantic value>",',
    '  "persistenceSummary": "<semantic value>"',
    "}",
  ],
};

function extractSchema(contract, operation) {
  const match = new RegExp(`## Schema ${operation}\\n\\n\\x60\\x60\\x60(?:text|json)\\n([\\s\\S]*?)\\x60\\x60\\x60`, "u").exec(contract);
  if (!match) reject("R007_OUTPUT_SCHEMA", `runner output schema is missing: ${operation}`);
  return match[1].split("\n").filter(Boolean);
}

function checkRunner(root, platform = null) {
  if (!fs.statSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new InfrastructureError(`not a directory: ${root}`);
  const codexFile = path.join(root, "codex/.codex/agents/stnl_validation_runner.toml");
  const claudeFile = path.join(root, "claude-code/.claude/agents/stnl-validation-runner.md");
  const readmeFile = path.join(root, "README.md");
  for (const file of [readmeFile, ...(platform === 'claude' ? [] : [codexFile]), ...(platform === 'codex' ? [] : [claudeFile])]) {
    if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) reject("R002_REGISTRY", `missing runner file: ${file}`);
  }
  const codex = platform === 'claude' ? null : parseToml(codexFile, "R013_SYNTAX");
  const claude = platform === 'codex' ? null : parseFrontmatter(claudeFile, "R013_SYNTAX");
  const expectedCodex = {
    name: "stnl_validation_runner",
    description: "Runner barato e isolado para checks de implementação, checks de findings e validação formal independente de uma slice.",
    model: "gpt-6-luna",
    model_reasoning_effort: "medium",
    developer_instructions: codex?.developer_instructions,
    agents: { max_depth: 1 },
  };
  if (codex && (!keysEqual(codex, expectedCodex) || Object.entries(expectedCodex).some(([key, value]) => key !== "developer_instructions" && key !== "agents" && codex[key] !== value) || codex.agents?.max_depth !== 1)) {
    reject("R001_ADAPTER_METADATA", "Codex runner adapter metadata changed");
  }
  const expectedClaude = {
    name: "stnl-validation-runner",
    description: expectedCodex.description,
    tools: "Read, Glob, Grep, Bash",
    model: "claude-sonnet-5",
    effort: "medium",
  };
  if (claude && (!keysEqual(claude.metadata, expectedClaude) || Object.entries(expectedClaude).some(([key, value]) => claude.metadata[key] !== value))) {
    reject("R001_ADAPTER_METADATA", "Claude runner adapter metadata changed");
  }
  if (platform === 'claude') {
    checkRunnerContract(claude.body, readmeFile, 'claude');
    checkClaudeObservationContract(claude.body);
    return;
  }
  if (platform === 'codex') {
    checkRunnerContract(String(codex.developer_instructions ?? "").trim(), readmeFile, 'codex');
    return;
  }
  const codexBody = String(codex.developer_instructions ?? "").trim();
  checkRunnerContract(codexBody, readmeFile, 'codex');
  checkRunnerContract(claude.body, readmeFile, 'claude');
  checkClaudeObservationContract(claude.body);
  checkRunnerParity(codexBody, claude.body);
}

function checkClaudeObservationContract(contract) {
  requirePattern(contract, /NATIVE_VERIFICATION_HELPER e NATIVE_ORIGIN_FILE são os paths absolutos não vazios de verificationHelper e originFile da reserva oficial/u,
    'R030_CLAUDE_OBSERVATION', 'Claude must use the admitted helper and origin');
  requirePattern(contract, /Execute uma vez antes do julgamento; use a observação real retornada e reporte seus comandos\/exits exatos/u,
    'R030_CLAUDE_OBSERVATION', 'Claude must execute the admitted recipe once and report its observation');
  requirePattern(contract, /A captura consome a observação salva e recusa divergência/u,
    'R030_CLAUDE_OBSERVATION', 'Claude capture must reject observation divergence');
  requirePattern(contract, /pending\/uncertain não permite uma segunda chamada/u,
    'R030_CLAUDE_OBSERVATION', 'Claude must block uncertain redispatch');
  requirePattern(contract, /retomada de persistência não cria invocação/u,
    'R030_CLAUDE_OBSERVATION', 'Claude persistence resume must not replay the recipe');
}

function checkRunnerParity(codex, claude) {
  if (codex !== claude) reject('R031_SEMANTIC_PARITY', 'runner semantic contracts must be identical; only native adapter metadata may differ');
}

function checkRunnerContract(contract, readmeFile, platform) {
  const privateClause=contract.split('# Conferência privada futura\n');
  const scope=privateClause[1]?.split('\n# Resposta semântica\n')[0]??'';
  if(privateClause.length!==2||!/^CONTRATO_CANONICO=stnl-validation-runner\/v16$/mu.test(contract)
    ||!contract.includes('A instrução de preflight literal abaixo vale somente para a modalidade literal vigente.')
    ||!['stnl-private-draft-v1 está restrito à fixture sintética','Cada cliente real exige qualificação própria',
      'Controlador e cliente selecionam explicitamente o mesmo perfil antes da admissão',
      'primeira rodada de VALIDATE_SLICE ordinário novo e não terminal','Sem seleção no legado, siga o protocolo literal',
      'exige parada sem fallback, troca de sessão, retransmissão ou substituição',
      'Somente o julgador original vinculado, depois de verify-native completo, pode ler e gravar o JSON integral no objeto pré-alocado designado na origem',
      'no mesmo turno, geração, sessão, diretório e contexto natural',
      'É proibido criar, trocar, renomear, remover, executar conteúdo, alterar permissões ou gravar controles.',
      'pelo descritor antes de truncar e depois da escrita','raiz privada 0700, arquivo regular 0600, dono, link único e identidade física',
      'Sem custódia exclusiva ou revisão integral, pare.',
      'validate-native-response-file --origin-file ORIGIN --response-file FILE','menor teto aplicável até 1048576 bytes',
      'valid-envelope, captured=false, comprimento e SHA-256','antes do primeiro terminal, no mesmo objeto e turno',
      'sem repetir a receita nem declarar êxito','primeira resposta oficial integral permanece a única fonte',
      'confronta comprimento, digest e todos os bytes antes da projeção','mantém negativas mesmo sem arquivo',
      'Só o controlador descarta o objeto após compromisso, leitura confirmada e liberação da retenção.'
    ].every(rule=>scope.includes(rule)))reject('R032_PRIVATE_DRAFT','private review authority or retention differs');
  forbidPattern(contract,/(?:permita|permite-se|pode|autorize) (?:usar fallback|trocar de modalidade|gravar controles|criar o rascunho|substituir o arquivo)/iu,
    'R032_PRIVATE_DRAFT','private review grants fallback or extra writes');

  requirePattern(contract, /^CONTRATO_CANONICO=stnl-validation-runner\/v[0-9]+$/mu, "R013_SYNTAX", "canonical runner contract ID is missing");
  const operations = /^OPERACOES_SUPORTADAS=([^\n]+)$/mu.exec(contract)?.[1];
  if (operations !== "EXECUTE_SLICE|APPLY_FINDINGS|VALIDATE_SLICE") reject("R004_OPERATION_SCOPE", `invalid runner operations: ${operations ?? "missing"}`);
  if (!contract.includes("STATUS_CHECKS=TESTS_PASS|TESTS_FAIL|TESTS_NOT_APPLICABLE|BLOCKED") || !contract.includes("STATUS_VALIDACAO=PASS|NEEDS_FIX|BLOCKED")) {
    reject("R006_VERDICTS", "runner statuses differ from the canonical protocol sets");
  }
  for (const [operation, expected] of Object.entries(checkSchemas)) {
    const actual = extractSchema(contract, operation);
    if (actual.length !== expected.length || actual.some((line, index) => line !== expected[index])) reject("R007_OUTPUT_SCHEMA", `${operation} output schema changed`);
  }
  if (platform === 'codex' || platform === 'claude') {
    requirePattern(contract, /responseVariant:"stnl-current-native-judgment-v1"[\s\S]{0,900}omita.*`head` e `requestSha256`/u,
      'R029_NATIVE_BINDING','native judgment variant must omit copied HEAD and request digest');
    requirePattern(contract, /nunca deduza a variante por campos ausentes/u,
      'R029_NATIVE_BINDING','native judgment variant requires explicit dispatch selection');
    requirePattern(contract, /^Se `origin\.responseVariant` estiver ausente e a entrada oficial incluir `stnl-current-validation-request-v3`[^\n]*stnl-current-validation-response-v1[^\n]*newFindings/mu,
      'R028_NATIVE_V3','native v3 response envelope/finding variant is missing');
    requirePattern(contract, /`severity` aceita somente `blocking` ou `advisory`; NEEDS_FIX exige pelo menos um finding `blocking` ativo/u,
      'R028_NATIVE_V3','native v3 finding severity is not bounded');
    requirePattern(contract, /Ecoe o digest literal fornecido pelo runtime; não recalcule hash ou owner/u,
      'R028_NATIVE_V3','native v3 request digest echo is missing');
  }
  for (const heading of ["EXECUTE_SLICE", "APPLY_FINDINGS", "VALIDATE_SLICE"]) {
    requirePattern(contract, new RegExp(`^# ${heading}$`, "mu"), "R004_OPERATION_SCOPE", `missing runner section: ${heading}`);
  }
  forbidPattern(contract, /^# (?:CLOSE|REPLAN|FINALIZE_SLICE|PARALLELIZE_SLICES|RUN_TESTS)$/mu, "R004_OPERATION_SCOPE", "runner contains a forbidden operation");
  requirePattern(contract, /`EXECUTE_SLICE` (?:and|e) `APPLY_FINDINGS`[\s\S]{0,220}rodada automática atual como `1\/5`, `2\/5`, `3\/5`, `4\/5` ou `5\/5`/u, "R004_OPERATION_SCOPE", "runner lacks its exact bounded input set");
  forbidPattern(contract, /(?:1\/4|2\/4|3\/4|4\/4)/u, "R004_OPERATION_SCOPE", "runner permits a fourth automatic round");
  requirePattern(contract, /conclusões do contexto principal como não verificadas/iu, "R014_INDEPENDENCE", "runner does not independently verify main-context claims");
  requirePattern(contract, /Leia somente o escopo necessário/iu, "R014_INDEPENDENCE", "runner read scope is not bounded");
  requirePattern(contract, /Não confie apenas em checkboxes ou em resultados anteriores/iu, "R014_INDEPENDENCE", "runner can trust historical claims without verification");

  const execute = /# EXECUTE_SLICE\n([\s\S]*?)# APPLY_FINDINGS\n/u.exec(contract)?.[1] ?? "";
  const findings = /# APPLY_FINDINGS\n([\s\S]*?)# VALIDATE_SLICE\n/u.exec(contract)?.[1] ?? "";
  requirePattern(contract, /# Canonical response gate\n\n?Field shape is strict at the JSON boundary:[\s\S]{0,1200}payload is one raw JSON object/u, "R026_OUTPUT_GATE", "runner lacks a byte-for-byte canonical semantic response gate");
  forbidPattern(contract, /^Retorne somente `PASS`, `NEEDS_FIX` ou `BLOCKED`\.[\s\S]{0,500}Em `Findings:`/mu, "R026_OUTPUT_GATE", "validation contract reintroduces a narrative output shape alongside the JSON gate");
  forbidPattern(contract, /(?:^|\n)Em `Findings:`, forneça uma disposição/iu, "R026_OUTPUT_GATE", "validation findings are not constrained to the semantic JSON field");
  requirePattern(contract, /`commands` is an array of objects with exactly `command` and integer `exit`/u, "R027_TUPLE_GRAMMAR", "runner does not state the exact semantic command tuple grammar");
  requirePattern(contract, /The machine-key schema is fixed[\s\S]{0,500}EXECUTE_SLICE[\s\S]{0,500}APPLY_FINDINGS[\s\S]{0,500}VALIDATE_SLICE/u, "R028_FIELD_SEQUENCE", "runner does not require the literal semantic field sequence at the final response gate");
  requirePattern(contract, /Field shape is strict at the JSON boundary:[\s\S]{0,500}every judgment property except `commands` is one scalar string[\s\S]{0,300}`commands` is an array of objects with exactly `command` and integer `exit`[\s\S]{0,300}payload is one raw JSON object/u, "R029_FIELD_SHAPE", "runner does not require scalar semantic fields outside Commands");
  if (platform === 'codex' || platform === 'claude') {
    requirePattern(contract, /Native mode without a broker requires explicit `automaticCheckRound` equal to `1\/5`, `2\/5`, `3\/5`, `4\/5`, or `5\/5`/u, 'R029_FIELD_SHAPE', 'native round requirement is missing');
    requirePattern(contract, /matching the admitted global round only for `EXECUTE_SLICE` and `APPLY_FINDINGS`/u, 'R029_FIELD_SHAPE', 'native round must match the admitted global round');
    requirePattern(contract, /No legacy `findingsCycle` diagnostic is supported/u, 'R029_FIELD_SHAPE', 'unsupported cycle diagnostics must not acquire authority');
    requirePattern(contract,/Only native transport is supported/u,'R029_FIELD_SHAPE','native-only transport contract is missing');
  }
  if (platform === 'codex' || platform === 'claude')requirePattern(contract,/Preserve the complete first concluded response; format refusal follows the current controller policy and never a manual replacement of those bytes/u,'R009_VALIDATION_ATTEMPT','native capture must preserve its first literal response without manual repair');
  for (const [operation, section] of [["EXECUTE_SLICE", execute], ["APPLY_FINDINGS", findings]]) {
    forbidPattern(section, /(?:crie|create|emita|emit|marque|mark).{0,80}(?:Validation Attempt|Effective Validation Base|PASS formal|conclusão `\[x\]`)/iu, "R015_CHECK_AUTHORITY", `${operation} claims formal authority`);
  }
  forbidPattern(contract, /(?:^|\n)(?:Edite|Edit|Aplique correções|Apply corrections|Crie subagentes|Create subagents)/iu, "R005_READ_ONLY", "runner permits mutation or delegation");
  requirePattern(contract, /Não (?:edite|implemente)[\s\S]{0,250}(?:código|code)/iu, "R005_READ_ONLY", "runner read-only boundary is missing");
  requirePattern(contract, /Não aplique correções[\s\S]{0,300}(?:lockfiles|commits|deploys|migrações|working tree)/iu, "R005_READ_ONLY", "runner mutation and cleanup prohibitions are incomplete");
  requirePattern(contract, /limpeza do working tree/iu, "R005_READ_ONLY", "runner working-tree cleanup prohibition is missing");
  requirePattern(contract, /Não crie subagentes nem delegue|Do not create subagents or delegate/iu, "R005_READ_ONLY", "runner no-delegation boundary is missing");
  forbidPattern(contract, /(?:você pode|você deve|é permitido|you may|you must|you can)[^\n]{0,80}(?:editar|edit|implementar|implement|aplicar correções|apply corrections|criar subagentes|create subagents|delegar|delegate)/iu, "R005_READ_ONLY", "runner includes affirmative mutation or delegation authority");
  requirePattern(contract, /TESTS_NOT_APPLICABLE[\s\S]{0,700}(?:descoberta objetiva|objective discovery)/iu, "R016_NOT_APPLICABLE", "non-applicability lacks objective discovery");
  requirePattern(contract, /TESTS_NOT_APPLICABLE[\s\S]{0,1200}(?:nenhum verification command|no verification command)/iu, "R016_NOT_APPLICABLE", "non-applicability permits verification commands");
  requirePattern(contract, /confirmação de que nenhum verification command foi executado/iu, "R016_NOT_APPLICABLE", "non-applicability lacks no-command confirmation");
  requirePattern(contract, /TESTS_NOT_APPLICABLE[\s\S]{0,900}(?:motivo objetivo|objective rationale)/iu, "R016_NOT_APPLICABLE", "non-applicability lacks an objective rationale");
  forbidPattern(contract, /(?:ferramenta ausente|missing tool).{0,120}TESTS_NOT_APPLICABLE|verification command.{0,100}(?:falh|fail).{0,100}TESTS_NOT_APPLICABLE/iu, "R016_NOT_APPLICABLE", "runner masks a blocker or failure as non-applicability");
  requirePattern(contract, /ferramenta ausente[\s\S]{0,500}(?:BLOCKED|TESTS_FAIL)/iu, "R016_NOT_APPLICABLE", "missing tools are not separated from non-applicability");
  forbidPattern(contract, /TESTS_NOT_APPLICABLE[^\n]{0,180}(?:comandos executados|verification commands executed)[^\n]{0,60}(?!nenhum|none)/iu, "R016_NOT_APPLICABLE", "non-applicability can include a verification command");
  requirePattern(contract, /NEEDS_FIX[\s\S]{0,700}(?:finding estruturado|structured finding)/iu, "R006_VERDICTS", "NEEDS_FIX lacks structured findings");
  requirePattern(contract, /NEEDS_FIX[^\n]{0,300}pode criar novos findings estruturados/iu, "R006_VERDICTS", "NEEDS_FIX cannot persist structured findings");
  requirePattern(contract, /`TESTS_PASS` exige[^\n]{0,160}exit code zero/iu, "R006_VERDICTS", "TESTS_PASS lacks zero-exit authority");
  requirePattern(contract, /Em `TESTS_PASS`[^\n]{0,260}`Tested scope`[^\n]{0,160}`Verification types considered`[^\n]{0,160}`Selected checks`[^\n]{0,160}`Coverage`[^\n]{0,120}(?:nunca podem ser exact `none`|must not be exact `none`)/iu, "R006_VERDICTS", "TESTS_PASS permits none in an objective summary field");
  requirePattern(contract, /`TESTS_FAIL` exige[^\n]{0,160}(?:comandos que falharam|commands that failed)/iu, "R006_VERDICTS", "TESTS_FAIL lacks command-failure evidence");
  requirePattern(contract, /`BLOCKED` exige[^\n]{0,180}(?:impossibilidade objetiva|objective impossibility)/iu, "R006_VERDICTS", "BLOCKED lacks an objective cause");
  requirePattern(contract, /Em `EXECUTE_SLICE` e `APPLY_FINDINGS`,[^\n]*teste, fixture ou asserção preparado pelo executor[^\n]*correção possível dentro do escopo aprovado e dos direitos existentes, retorne `TESTS_FAIL`/u, "R006_VERDICTS", "prepared in-scope check defects must remain bounded execution failures");
  requirePattern(contract, /Em `VALIDATE_SLICE`, defeito comprovado da entrega de testes já exigida pela autoridade atual[^\n]*preparada pelo executor nos paths aprovados da própria slice[^\n]*exige `NEEDS_FIX`[^\n]*finding de cobertura[^\n]*correção cabe no escopo aprovado e nos direitos existentes/u, "R006_VERDICTS", "formal test-delivery findings must remain demonstrated, required and authorized in the same slice");
  requirePattern(contract, /O finding identifica critério\/variante, contrato violado, evidência direta do defeito ou da omissão, path autorizado e correção mínima esperada/u, "R006_VERDICTS", "coverage finding lacks direct evidence, authority or a bounded correction");
  requirePattern(contract, /Todo finding exige violação demonstrada de requisito ou variante da autoridade atual[^\n]*path aprovado na própria slice/u, "R006_VERDICTS", "findings must demonstrate a violated current requirement on an authorized slice path");
  // Distribution contract only: this verifies instructions, not a finding's truth.
  requirePattern(contract, /Antes de alegar ausência de cobertura, compare o requisito\/variante da autoridade atual, a entrada efetivamente gravada ou fornecida ao check, a asserção esperada e o caminho produtor da entrada e do resultado/u, "R006_VERDICTS", "coverage review must compare requirement, effective input, assertion and producer");
  requirePattern(contract, /Inspecione as fixtures, asserções e o produtor pertinente no escopo[^\n]*considere suas transformações e chamadas[^\n]*forma literal da fixture ou pelo nome do teste/u, "R006_VERDICTS", "coverage cannot be inferred from fixture syntax or test naming");
  requirePattern(contract, /Aponte paths e trechos ou valores observados[^\n]*separe requisito exigido de melhoria opcional/u, "R006_VERDICTS", "coverage claims need concrete evidence and must distinguish optional improvements");
  requirePattern(contract, /Preferência por uma asserção mais forte ou por um formato não exigido não é defeito de cobertura/u, "R006_VERDICTS", "preference is not a requirement violation");
  requirePattern(contract, /Em VALIDATE_SLICE, `commands` é sempre um array não vazio de comandos de verificação realmente executados com seus exits[^\n]*NEEDS_FIX ou BLOCKED/u, "R009_VALIDATION_ATTEMPT", "formal commands must be nonempty actual verification results for every verdict");
  requirePattern(contract, /Discovery e inspeção não preenchem esse campo[^\n]*nunca invente um comando, um exit ou um check/u, "R009_VALIDATION_ATTEMPT", "formal commands cannot be discovery or fabricated evidence");
  requirePattern(contract, /ausência de prova, por si só, não identifica defeito corrigível/u, "R006_VERDICTS", "missing proof alone cannot authorize correction");
  requirePattern(contract, /Somente o executor corrige via `APPLY_FINDINGS`, seguido de `VALIDATE_SLICE`, nos budgets existentes/u, "R006_VERDICTS", "coverage correction bypasses the existing executor, validation or cost boundary");
  requirePattern(contract, /Fora dessa exceção, defeito do próprio script, fixture, quoting ou asserção[^\n]*continua exigindo `BLOCKED`[^\n]*Negação de sandbox ou permissão[^\n]*insumo realmente indisponível[^\n]*transporte, autoridade insuficiente[^\n]*exige `BLOCKED` em qualquer operação/u, "R006_VERDICTS", "unclassified check defects and objective environmental or authority blockers must remain BLOCKED");
  forbidPattern(contract, /(?:NEEDS_FIX|BLOCKED)[\s\S]{0,160}(?:(?<!não )proponha|create|(?<!não )crie) Effective Validation Base/iu, "R006_VERDICTS", "non-PASS verdict creates an effective base");
  requirePattern(contract, /fontes consultadas em `Discovery sources`[\s\S]{0,160}`Discovery actions`/iu, "R007_OUTPUT_SCHEMA", "discovery sources and actions are not distinct");
  requirePattern(contract, /`Findings verified`[^\n]{0,100}subconjunto canônico[^\n]{0,100}`Finding IDs`/iu, "R007_OUTPUT_SCHEMA", "verified findings are not constrained to the target subset");
  requirePattern(contract, /`Unsupported active findings`[^\n]{0,140}exatamente os findings ativos[^\n]{0,180}(?:nunca se sobrepõem|never overlap)/iu, "R007_OUTPUT_SCHEMA", "unsupported active findings are not the exact disjoint remainder");
  requirePattern(contract, /overlap[\s\S]{0,500}regressões[\s\S]{0,300}(?:NEEDS_FIX|BLOCKED)/iu, "R010_OVERLAP", "overlap and regression obligations are incomplete");
  requirePattern(contract, /Para cada overlap[^\n]{0,100}valide o comportamento atual e regressões/iu, "R010_OVERLAP", "overlap behavior/regression validation is missing");
  requirePattern(contract, /primeira tentativa[^\n]{0,40}`initial`[^\n]{0,80}`revalidation`/iu, "R009_VALIDATION_ATTEMPT", "attempt type progression is missing");
  requirePattern(contract, /campo semântico `findingDispositions`[^\n]{0,180}disposição para cada finding/iu, "R009_VALIDATION_ATTEMPT", "formal validation lacks per-finding disposition");
  requirePattern(contract, /`findingReferences` é exatamente `none`[^\n]{0,180}IDs canônicos `finding-01`, `finding-02`/u, "R009_VALIDATION_ATTEMPT", "validation finding references lack canonical IDs");
  requirePattern(contract, /`findingDispositions` é exatamente `none`[^\n]{0,200}`=active`, `=resolved` ou `=superseded`/u, "R009_VALIDATION_ATTEMPT", "validation finding dispositions lack canonical grammar");
  requirePattern(contract, /`findingReferences`: `finding-01` e `findingDispositions`: `finding-01=active`/u, "R009_VALIDATION_ATTEMPT", "new NEEDS_FIX finding lacks canonical response example");
  requirePattern(contract, /novo finding nasce `active`[^\n]{0,180}tentativa formal estritamente posterior/iu, "R009_VALIDATION_ATTEMPT", "new findings can be disposed at their origin attempt");
  requirePattern(contract, /PASS[^\n]{0,260}nenhuma disposição bloqueante ativa/iu, "R009_VALIDATION_ATTEMPT", "PASS may leave a blocking finding active");
  requirePattern(contract, /A ausência ou o valor pending desses campos finais desta tentativa não é causa de BLOCKED/u, "R009_VALIDATION_ATTEMPT", "runner requires fields produced only after its verdict");
  requirePattern(contract, /Para cada critério de aceitação aplicável[^\n]{0,220}evidência direta de check ou inspeção suficiente/u, "R009_VALIDATION_ATTEMPT", "runner does not require evidence for each acceptance criterion");
  requirePattern(contract, /Nunca retorne PASS enquanto algum critério aplicável estiver sem evidência suficiente/u, "R009_VALIDATION_ATTEMPT", "runner permits PASS with an unverified acceptance criterion");
  requirePattern(contract, /check marcado com exit não zero impede[^\n]*mesmo se uma execução posterior passar/u, "R009_VALIDATION_ATTEMPT", "runner may omit earlier failed verification");
  requirePattern(contract, /runner não cria nem edita scripts ou testes[^\n]*lacuna de cobertura/u, "R009_VALIDATION_ATTEMPT", "runner may prepare checks beyond its authority");
  requirePattern(contract, /Não use heredoc, here-string[^\n]*múltiplas camadas de quoting/u, "R009_VALIDATION_ATTEMPT", "runner depends on implicit shell temporary files");
  requirePattern(contract, /Não tente novamente por outro path, ferramenta, TMPDIR\/TMPPREFIX ou modo de permissão/u, "R009_VALIDATION_ATTEMPT", "runner may bypass a denied command");
  requirePattern(contract, /Não confunda ausência de teste prévio com impossibilidade de verificar/u, "R009_VALIDATION_ATTEMPT", "runner may block instead of verifying an accessible coverage gap");
  requirePattern(contract, /Checks nunca emitem[^\n]{0,160}(?:Validation Attempt|Effective Validation Base)/iu, "R015_CHECK_AUTHORITY", "check/formal authority separation is incomplete");
  requirePattern(contract, /Responda somente de forma compacta[^\n]{0,120}sem logs completos/iu, "R011_COMPACT_OUTPUT", "runner compact-output boundary is missing");
  requirePattern(contract, /nunca o reverta automaticamente/iu, "R005_READ_ONLY", "runner may automatically revert workspace effects");

  const readme = read(readmeFile, "R002_REGISTRY");
  for (const launcher of ["execution-continue.md", "execution-final-qa.md", "slice-execute.md", "slice-apply-findings.md", "slice-validate.md"]) {
    if (!readme.includes(launcher)) reject("R012_README", `runner README omits launcher: ${launcher}`);
  }
  forbidPattern(readme, /stnl-execution-closer|OPERATION=CLOSE|EXECUTION_(?:APPROVED|BLOCKED)/u, "R012_README", "README retains the removed execution closer contract");
  requirePattern(readme, /não existe fallback/iu, "R012_README", "README fallback boundary is missing");
  requirePattern(readme, /não existe passo manual adicional de testes/iu, "R012_README", "README manual-test-step boundary is missing");
  requirePattern(readme, /no mínimo uma vez e no máximo cinco vezes/iu, "R012_README", "README bounded automatic-round policy is missing");
  requirePattern(readme, /sem histórico da conversa[\s\S]{0,500}Históricos e logs completos não são encaminhados/iu, "R012_README", "README history/minimum-payload boundary is missing");
  if (platform === 'codex' || platform === 'claude') {
    requirePattern(readme,/Uma publicação interrompida retoma esses mesmos bytes sem novo spawn nem recipe/u,'R012_README','current publication recovery must reuse its captured proof');
    requirePattern(readme,/Pending\/uncertain não concede redispatch/u,'R012_README','uncertain native transport cannot create another invocation');
    requirePattern(readme,/Somente normalização explícita admitida pelo runtime cria um sucessor, preservando o episódio e saldo originais/u,'R012_README','current successor must retain the original episode budget');
  }
  requirePattern(readme, /quinta falha entra em `IMPLEMENTATION_RETRY_EXHAUSTED` ou `FINDINGS_RETRY_EXHAUSTED`[\s\S]{0,180}`VALIDATE_SLICE` é a única próxima operação/iu, "R012_README", "README final-round recovery is missing");
  requirePattern(readme, /última slice aberta[\s\S]{0,320}cobertura global[\s\S]{0,180}cross-slice[\s\S]{0,180}`BLOCKED`[\s\S]{0,80}`REPLAN`/iu, "R017_TERMINAL_VALIDATION", "README terminal semantic validation is missing");
  requirePattern(readme, /`COMPLETE`[\s\S]{0,260}runtime[\s\S]{0,260}ownership final[\s\S]{0,240}inspeção read-only[\s\S]{0,100}drift[\s\S]{0,520}REPLAN/iu, "R018_TERMINAL_INTEGRITY", "README terminal deterministic inspection is missing");
  requirePattern(readme, /fontes em `Discovery sources`, métodos em `Discovery actions`/iu, "R007_OUTPUT_SCHEMA", "README discovery labels are not canonical");
  forbidPattern(readme, /`Check discovery (?:sources|actions)`/iu, "R007_OUTPUT_SCHEMA", "README authorizes historical discovery labels");
}

function checkScout(root) {
  const codexFile = path.join(root, "codex/.codex/agents/stnl_spec_context_scout.toml");
  const claudeFile = path.join(root, "claude-code/.claude/agents/stnl-spec-context-scout.md");
  const codex = parseToml(codexFile, "S007_SYNTAX");
  const claude = parseFrontmatter(claudeFile, "S007_SYNTAX");
  const description = "Read-only exception scout for one explicitly authorized lifecycle evidence gap; never auto-select or delegate.";
  const expectedCodex = {
    name: "stnl_spec_context_scout", description, model: "gpt-6-luna", model_reasoning_effort: "medium",
    sandbox_mode: "read-only", approval_policy: "never", web_search: "disabled",
    developer_instructions: codex.developer_instructions, agents: { max_depth: 1 },
  };
  const expectedClaude = { name: "stnl-spec-context-scout", description, tools: "Read, Glob, Grep", model: "haiku", effort: "medium" };
  if (!keysEqual(codex, expectedCodex) || Object.entries(expectedCodex).some(([key, value]) => !["developer_instructions", "agents"].includes(key) && codex[key] !== value) || codex.agents?.max_depth !== 1) reject("S001_ADAPTER_METADATA", "Codex scout metadata changed");
  if (!keysEqual(claude.metadata, expectedClaude) || Object.entries(expectedClaude).some(([key, value]) => claude.metadata[key] !== value)) reject("S001_ADAPTER_METADATA", "Claude scout metadata changed");
  const contract = String(codex.developer_instructions ?? "").trim();
  if (contract !== claude.body) reject("S003_EQUIVALENCE", "scout platform contracts diverge");
  requirePattern(contract, /^CONTRACT_ID=stnl-spec-context-scout\/v[0-9]+$/mu, "S007_SYNTAX", "scout contract ID is missing");
  requirePattern(contract, /SCOUT_CALL=1\/1/u, "S004_BOUNDARIES", "scout bounded-call token is missing");
  requirePattern(contract, /Do not (?:write|edit|create|delete)[\s\S]{0,600}Do not (?:invoke Agent|spawn a subagent|delegate)/u, "S004_BOUNDARIES", "scout read-only or no-delegation boundary is missing");
  const schema = /```text\n([\s\S]*?)```/u.exec(contract)?.[1].split("\n").filter(Boolean) ?? [];
  const expected = ["Scope anchors:", "Current behavior:", "Existing authorities:", "Relevant tests:", "Observed constraints:", "Conflicts:", "Gaps:", "Exact references:", "Confidence:"];
  if (schema.length !== expected.length || schema.some((line, index) => line !== expected[index])) reject("S005_OUTPUT", "scout schema changed");
}

function checkSubagents(root, platform = null) {
  const expected = new Set([
    "README.md",
    "codex/.codex/agents/stnl_validation_runner.toml",
    "codex/.codex/agents/stnl_spec_context_scout.toml",
    "codex/package.json",
    "codex/package-lock.json",
    "codex/runtime/app-server-transport.mjs",
    "codex/runtime/native-independent-review-readback.mjs",
    "codex/runtime/native-interrupted-formal-inputs.mjs",
    "codex/runtime/native-interruption-readback.mjs",
    "codex/runtime/optional-formal-recovery-mode.mjs",
    "codex/runtime/optional-formal-validation.mjs",
    "codex/runtime/review-target.mjs",
    "codex/runtime/native-provider.mjs",
    "codex/runtime/offline-provider-context.mjs",
    "codex/runtime/usage-accounting.mjs",
    "codex/runtime/validation-runner.mjs",
    "claude-code/.claude/agents/stnl-validation-runner.md",
    "claude-code/.claude/agents/stnl-spec-context-scout.md",
  ]);
  const actual = new Set(realFiles(root)
    .map((file) => path.relative(root, file).split(path.sep).join("/")));
  if (actual.size !== expected.size || [...actual].some((file) => !expected.has(file))) reject("S002_REGISTRY", `subagent registry mismatch; actual=${JSON.stringify([...actual].sort())}`);
  checkRunner(root, platform);
  checkScout(root);
}

const launcherSpecs = {
  "spec-init": ["stnl-spec-lifecycle-manager", "MODE", "INIT", ["SPEC_PATH", "REQUIREMENTS_SOURCE"]],
  "spec-resume": ["stnl-spec-lifecycle-manager", "MODE", "RESUME", ["SPEC_PATH", "NEW_INFORMATION"]],
  "spec-readiness": ["stnl-spec-lifecycle-manager", "MODE", "READINESS", ["SPEC_PATH", "READINESS_SCOPE=GLOBAL"]],
  "spec-readiness-local": ["stnl-spec-lifecycle-manager", "MODE", "READINESS", ["SPEC_PATH", "READINESS_SCOPE=LOCAL", "READINESS_FOCUS"]],
  "spec-close": ["stnl-spec-lifecycle-manager", "MODE", "CLOSE", ["SPEC_PATH"]],
  "spec-test-runbook": ["stnl-spec-test-runbook", "OPERATION", "GENERATE_RUNBOOK", ["SPEC_PATH", "RUNBOOK_SCOPE", "RUNBOOK_SELECTION", "RUNBOOK_OPTIONS"]],
  "spec-roadmap-init": ["stnl-spec-roadmap", "OPERATION", "INIT", ["PROJECT_ROOT", "ROADMAP_PATH", "ROADMAP_SOURCE"]],
  "spec-roadmap-reconcile": ["stnl-spec-roadmap", "OPERATION", "RECONCILE", ["PROJECT_ROOT", "ROADMAP_PATH", "NEW_INFORMATION"]],
  "execution-plan": ["stnl-execution-planner", "OPERATION", "PLAN", ["SPEC_PATH"]],
  "execution-replan": ["stnl-execution-planner", "OPERATION", "REPLAN", ["SPEC_PATH", "REPLAN_REASON"]],
  "execution-plan-review": ["stnl-plan-reviewer", "OPERATION", "REVIEW_PLAN", ["SPEC_PATH"]],
  "slice-execute": ["stnl-slice-executor", "OPERATION", "EXECUTE_SLICE", ["SPEC_PATH", "SLICE"]],
  "slice-apply-findings": ["stnl-slice-executor", "OPERATION", "APPLY_FINDINGS", ["SPEC_PATH", "SLICE"]],
  "slice-validate": ["stnl-slice-quality-manager", "OPERATION", "VALIDATE_SLICE", ["SPEC_PATH", "SLICE"]],
};

function parseLauncher(file, spec) {
  const text = read(file, "L001_REGISTRY");
  const expected = [
    `Use ` + "`" + `${spec[0]}` + "`" + `.`,
    `${spec[1]}=${spec[2]}`,
    ...spec[3].map((name) => name.includes('=') ? name : `${name}={{${name}}}`),
    "",
    "Contexto adicional (opcional):",
    "",
  ].join("\n");
  if (text !== expected) reject("L004_INPUTS", `${file}: launcher must contain only the registered skill, operation, parameters, and optional context`);
  if (/__[^_\s]+__|BENCHMARK_SEQUENCE|MANAGED_WORKSPACE|CANDIDATE_EXECUTION_ROOT|runtime\/|broker|serializer|publisher/iu.test(text)) {
    reject("L010_MECHANICS", `${file}: internal mechanics leaked into a human launcher`);
  }
  return text;
}

function checkLaunchers(root) {
  const actual = Object.fromEntries(fs.readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md") && entry.name !== ".DS_Store" && !entry.name.startsWith("._"))
    .map((entry) => [entry.name.slice(0, -3), path.join(root, entry.name)]));
  const expected = {...launcherSpecs, "execution-continue": null, "execution-final-qa": null};
  if (!keysEqual(actual, expected)) reject("L001_REGISTRY", `launcher registry mismatch; actual=${JSON.stringify(Object.keys(actual).sort())}`);
  for (const [name, spec] of Object.entries(launcherSpecs)) parseLauncher(actual[name], spec);
  const continuation = read(actual["execution-continue"], "L001_REGISTRY");
  const category = "L020_CONTINUATION";
  const placeholders = continuation.match(/\{\{[^}]+\}\}/gu) ?? [];
  if (placeholders.length !== 1 || placeholders[0] !== "{{SPEC_PATH}}" || continuation.trimEnd().split("\n").length > 8)
    reject(category, "continuation must stay compact with only SPEC_PATH as an input");
  forbidPattern(continuation, /^(?:Use `stnl-|OPERATION=|SLICE=|MODE=)/mu, category, "continuation is not an isolated operation");
  requirePattern(continuation, /^Continue a execução já aprovada[^\n]*agente principal\.\nSPEC_PATH=\{\{SPEC_PATH\}\}$/mu, category, "continuation needs the approved coordinator request");
  requirePattern(continuation, /estado salvo[^\n]*handle pendente[^\n]*não abra outra nem repita etapas com prova válida/u, category, "continuation must preserve pending ownership and valid evidence");
  requirePattern(continuation, /validação formal independente[^\n]*sem pedir confirmação[^\n]*não trate o check de implementação como PASS formal/u, category, "continuation must coordinate independent validation without redundant confirmation");
  requirePattern(continuation, /Runbook[^\n]*após COMPLETE[^\n]*Pare antes do CLOSE[^\n]*bloqueio real[^\n]*Não execute RECONCILE nem merge/u, category, "continuation must preserve the QA handoff and explicit boundaries");
  requirePattern(continuation, /prompt copiável para um chat novo de QA final com o mesmo SPEC_PATH[^\n]*skill instalada[^\n]*sem oferecer CLOSE/u, category, "slice chat must provide a portable handoff without offering CLOSE");
  forbidPattern(continuation, /templates\/prompts\//u, category, "continuation must not depend on source templates");

  const qa = read(actual["execution-final-qa"], "L001_REGISTRY");
  const finalQa = "L021_FINAL_QA";
  if (JSON.stringify(qa.match(/\{\{[^}]+\}\}/gu)) !== '["{{SPEC_PATH}}"]' || qa.trimEnd().split("\n").length > 8)
    reject(finalQa, "final QA must stay compact with only SPEC_PATH");
  forbidPattern(qa, /^(?:Use `stnl-|OPERATION=|SLICE=|MODE=)/mu, finalQa, "final QA is a coordinator request");
  requirePattern(qa, /^Continue pelo QA final já aprovado desta SPEC como agente principal, usando a skill instalada `stnl-spec-test-runbook`\.\nSPEC_PATH=\{\{SPEC_PATH\}\}$/mu, finalQa, "final QA must route explicitly to the installed Runbook skill");
  forbidPattern(qa, /templates\/prompts\/|GENERATE_RUNBOOK/u, finalQa, "final QA cannot require a source template or become a generation-only request");
  requirePattern(qa, /COMPLETE atual[^\n]*Plan e nas Tasks aprovados\. Se faltar autorização, houver slice incompleta ou operação de slice pendente[^\n]*não inicie nem retome QA e não ofereça CLOSE[^\n]*Só após essa conferência[^\n]*mesmo QA já estiver pendente[^\n]*retome o handle existente antes de qualquer novo teste/u, finalQa, "QA must not start or offer CLOSE without admission");
  requirePattern(qa, /testes obrigatórios[^\n]*revisão estruturada[^\n]*host isolado autorizado[^\n]*informe o bloqueio[^\n]*HTML não é prova[^\n]*mantenha a SPEC aberta/u, finalQa, "QA must require evidence and independent review");
  requirePattern(qa, /Antes de oferecer ou executar CLOSE, exija AWAITING_HUMAN_CLOSE e confirme, por leitura, SPEC ativa e ready, COMPLETE atual e nenhuma operação pendente conhecida[^\n]*execute CLOSE somente se[^\n]*autorizou explicitamente[^\n]*mesma SPEC e este pedido de QA[^\n]*todas as condições foram verificadas[^\n]*verificações do publicador[^\n]*sozinho não autoriza fechar/u, finalQa, "QA must preserve the explicit decision and publisher gates");

}

function checkRepository(root) {
  for (const relative of ["targets", "agents/base"]) {
    if (fs.existsSync(path.join(root, relative))) reject("C019_REMOVED_ROOTS", `removed repository root was recreated: ${relative}`);
  }
  checkPortability(root);
  const skillsRoot = path.join(root, "skills");
  for (const relative of [
    "scripts/lib/skill-registry.mjs",
    "scripts/lib/skill-discovery.mjs",
    "scripts/lib/skill-routing.mjs",
    "integrations/codex/skill-discovery.mjs",
    "integrations/claude-code/skill-discovery.mjs",
  ]) {
    if (!fs.statSync(path.join(root, relative), { throwIfNoEntry: false })?.isFile()) reject("C017_SKILL_INTEGRATION", `missing skill integration: ${relative}`);
  }
  const workflowRoot = path.join(skillsRoot, "workflows");
  const domainRoot = path.join(skillsRoot, "domains");
  const operations = WORKFLOW_OPERATIONS;
  const registry = registrySkills();
  if (new Set(registry).size !== registry.length) reject("C002_SKILL_REGISTRY", "workflow and domain registries contain duplicate names");
  if (WORKFLOW_SKILLS.some((name) => DOMAIN_SKILLS.includes(name))) reject("C002_SKILL_REGISTRY", "workflow and domain registries overlap");

  function directSkillNames(directory) {
    if (!fs.statSync(directory, { throwIfNoEntry: false })?.isDirectory()) reject("C002_SKILL_REGISTRY", `missing skill family directory: ${directory}`);
    return fs.readdirSync(directory, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith("stnl-"))
      .map((entry) => entry.name)
      .sort();
  }

  const actualWorkflows = directSkillNames(workflowRoot);
  const actualDomains = directSkillNames(domainRoot);
  if (JSON.stringify(actualWorkflows) !== JSON.stringify([...WORKFLOW_SKILLS].sort())) reject("C002_SKILL_REGISTRY", `workflow skill registry mismatch: ${JSON.stringify(actualWorkflows)}`);
  if (JSON.stringify(actualDomains) !== JSON.stringify([...DOMAIN_SKILLS].sort())) reject("C002_SKILL_REGISTRY", `domain skill registry mismatch: ${JSON.stringify(actualDomains)}`);
  for (const name of registry) {
    if (fs.existsSync(path.join(skillsRoot, name))) reject("C002_SKILL_REGISTRY", `flat skill duplicate remains: skills/${name}`);
  }

  const requiredSections = ["Purpose", "Inputs", "Authority", "Minimum Reads", "Allowed Effects", "Blocks", "Output"];
  const genericTexts = [];
  for (const [name, expectedOperations] of Object.entries(operations)) {
    const file = path.join(workflowRoot, name, "SKILL.md");
    const { metadata, body } = parseFrontmatter(file);
    if (metadata.name !== name || !metadata.description) reject("C003_SKILL_SCHEMA", `invalid skill frontmatter: ${file}`);
    for (const section of requiredSections) if (!body.includes(`## ${section}`)) reject("C003_SKILL_SCHEMA", `${file}: missing ${section}`);
    const declaredOperations = [...body.matchAll(/^## ([A-Z][A-Z0-9_]*)$/gmu)].map((match) => match[1]).sort();
    if (JSON.stringify(declaredOperations) !== JSON.stringify([...expectedOperations].sort())) reject("C003_SKILL_SCHEMA", `${file}: operation set mismatch; expected=${JSON.stringify(expectedOperations)}, actual=${JSON.stringify(declaredOperations)}`);
    for (const folder of ["references", "templates", "examples", "evals"]) {
      const directory = path.join(workflowRoot, name, folder);
      if (!fs.statSync(directory, { throwIfNoEntry: false })?.isDirectory()) continue;
      for (const resource of realFiles(directory).filter((candidate) => candidate.endsWith(".md"))) checkFilePurposeHeader(resource, name);
    }
    if (!AUXILIARY_WORKFLOW_SKILLS.includes(name)) genericTexts.push([file, body]);
  }
  const lifecycleFile = path.join(workflowRoot, "stnl-spec-lifecycle-manager", "SKILL.md");
  const lifecycleSkill = parseFrontmatter(lifecycleFile);
  if (lifecycleSkill.metadata.name !== "stnl-spec-lifecycle-manager" || !lifecycleSkill.metadata.description) reject("C003_SKILL_SCHEMA", `invalid skill frontmatter: ${lifecycleFile}`);
  for (const name of DOMAIN_SKILLS) {
    const file = path.join(domainRoot, name, "SKILL.md");
    const { metadata, body } = parseFrontmatter(file);
    if (metadata.name !== name || !metadata.description || !body) reject("C003_SKILL_SCHEMA", `invalid domain skill schema: ${file}`);
  }
  const vendor = /\bCodex\b|\bClaude(?: Code)?\b|@agent-|stnl[_-]validation[_-]runner|fork_turns|\bgpt-[0-9]|\bhaiku\b|\bsonnet\b/iu;
  for (const [file, text] of genericTexts) if (vendor.test(text)) reject("C004_VENDOR_NEUTRALITY", `${file}: generic execution skill contains vendor invocation syntax`);
  const guides = ['stnl-slice-executor', 'stnl-slice-quality-manager'].map(name => {
    const base = path.join(workflowRoot, name);
    const skill = read(path.join(base, 'SKILL.md'));
    requirePattern(skill, /mandatory \[runner invocation guide\]\(references\/runner-invocation\.md\)[^\n]*installed skill[^\n]*before selecting or spawning/u,
      'C006_DISTRIBUTION', `${name}: installed runner guide is not a mandatory read`);
    const guide = read(path.join(base, 'references/runner-invocation.md'), 'C006_DISTRIBUTION');
    const body = guide.slice(guide.indexOf('# Native runner invocation'));
    for (const pattern of [/fork_turns:"none"/u, /complete selected candidate-distribution runner contract/u,
      /Missing independence, contract or official identity blocks before spawn/u, /without that contract is not the runner/u,
      /task-level instruction loading; it does not confer developer-level priority/u, /origin-bound receipt is mandatory/u,
      /reserve-dispatch[\s\S]*bind-native[\s\S]*verify-native[\s\S]*capture-native/u, /saved observation without replay/u,
      /Preserve uncertain dispatches|Never replay a pending or uncertain dispatch/u]) {
      requirePattern(body, pattern, 'C006_DISTRIBUTION', `${name}: runner guide loses a required integration guarantee`);
    }
    return body;
  });
  if (guides[0] !== guides[1]) reject('C006_DISTRIBUTION', 'installed runner invocation guides diverge');
  const allExecutionText = genericTexts.map(([, text]) => text).join("\n");
  for (const token of ["stnl-spec-execution-manager", "stnl-execution-closer", "OPERATION=CLOSE", "EXECUTION_APPROVED", "EXECUTION_BLOCKED", "FINALIZE_SLICE", "PARALLELIZE_SLICES", "EXECUTE_SLICES", "RUN_TESTS", "RETRY_TESTS", "FIX_TESTS", "TEST_SLICE", "TEST_FINDINGS", "VALIDATE_IMPLEMENTATION"]) {
    if (allExecutionText.includes(token)) reject("C009_REMOVED_TOKENS", `removed execution token remains: ${token}`);
  }
  const plannerContract = ["SKILL.md", "templates/plan.template.md", "templates/slice-plan.template.md"].map((relative) => read(path.join(workflowRoot, "stnl-execution-planner", relative))).join("\n");
  const globalPlanTemplate = read(path.join(workflowRoot, "stnl-execution-planner/templates/plan.template.md"));
  const detailedPlanTemplate = read(path.join(workflowRoot, "stnl-execution-planner/templates/slice-plan.template.md"));
  if (!globalPlanTemplate.includes("directory: `<artifact-relative physical target>`")) reject("C005_PATH_CARRIERS", "global Expected areas template must separate its semantic physical target from plain-text description");
  if (!detailedPlanTemplate.includes("## Authorized Areas\n\n- directory: `<artifact-relative authorized subtree or exact file>`")) reject("C005_PATH_CARRIERS", "detailed Likely Areas template must separate its implementation path from plain-text description");
  const taskContract = ["SKILL.md", "templates/tasks.template.md", "templates/slice-tasks.template.md"].map((relative) => read(path.join(workflowRoot, "stnl-execution-planner", relative))).join("\n");
  for (const [label, contract] of [["planning", plannerContract], ["tasks", taskContract]]) {
    if (!contract.includes("Requirements authority: sha256:<64hex>")) reject("C005_AUTHORITY_FIELDS", `${label} contract lacks exact Requirements authority field`);
    if (!contract.includes("Plan revision: <positive integer>")) reject("C005_AUTHORITY_FIELDS", `${label} contract lacks exact Plan revision field`);
  }

  const promptRoot = path.join(root, "templates/prompts");
  for (const file of realFiles(promptRoot).filter((candidate) => candidate.endsWith(".md"))) {
    const text = read(file);
    if (/SCOUT_CALL|stnl[-_]spec[-_]context[-_]scout|context[ -]scout/iu.test(text)) reject("C010_SCOUT_BOUNDARY", `launcher must not route to context scout: ${file}`);
    const promptName = path.basename(file);
    const unauthorizedRunbook = promptName === "execution-final-qa.md"
      ? /GENERATE_RUNBOOK/u.test(text)
      : /GENERATE_RUNBOOK|stnl-spec-test-runbook/u.test(text);
    if (promptName !== "spec-test-runbook.md" && unauthorizedRunbook) reject("C011_RUNBOOK_ISOLATION", `implicit path invokes runbook generation: ${file}`);
    if (!path.basename(file).startsWith("spec-roadmap-") && /stnl-spec-roadmap|OPERATION=(?:INIT|RECONCILE)/u.test(text)) reject("C018_ROADMAP_ISOLATION", `implicit path invokes roadmap operation: ${file}`);
  }

  checkLifecycleStatic(root);
  const executionSkills = [...EXECUTION_OPERATION_SKILLS];
  for (const runtime of ["execution-state.mjs", "validate-execution-state.mjs"]) {
    const files = executionSkills.map((name) => path.join(workflowRoot, name, "runtime", runtime));
    for (const file of files) if (!fs.statSync(file, { throwIfNoEntry: false })?.isFile()) reject("C006_DISTRIBUTION", `execution skill is missing shared runtime: ${file}`);
    const authority = fs.readFileSync(files[0]);
    for (const file of files.slice(1)) if (!authority.equals(fs.readFileSync(file))) reject("C006_DISTRIBUTION", `shared runtime copies differ: ${runtime}`);
  }
  for (const auxiliary of AUXILIARY_WORKFLOW_SKILLS) {
    const authorityRuntime = path.join(workflowRoot, auxiliary, "runtime/execution-state.mjs");
    if (!fs.statSync(authorityRuntime, { throwIfNoEntry: false })?.isFile()) reject("C006_DISTRIBUTION", `${auxiliary} is missing deterministic requirements-authority runtime`);
    if (!fs.readFileSync(path.join(workflowRoot, executionSkills[0], "runtime/execution-state.mjs")).equals(fs.readFileSync(authorityRuntime))) {
      reject("C006_DISTRIBUTION", `${auxiliary} requirements-authority runtime differs from execution authority`);
    }
  }
  const schemaFiles = executionSkills.map((name) => path.join(workflowRoot, name, "references/execution-record-schema.md")).filter((file) => fs.statSync(file, { throwIfNoEntry: false })?.isFile());
  if (schemaFiles.length < 2) reject("C006_DISTRIBUTION", "execution record schema is not distributed to its consumers");
  const schemaAuthority = fs.readFileSync(schemaFiles[0]);
  for (const file of schemaFiles.slice(1)) if (!schemaAuthority.equals(fs.readFileSync(file))) reject("C006_DISTRIBUTION", `execution record schema copies differ: ${file}`);

}

function checkPortability(root) {
  for (const relative of ["scripts/validate.sh", "scripts/smoke-structure.sh", "scripts/test-launcher-contract.sh", "scripts/test-validation-runner-contract.sh"]) {
    const text = read(path.join(root, relative));
    if (/(?:^|[\s"'])python(?:3)?(?:[\s"']|$)|check-contracts\.py|test-serial-workflow\.py/imu.test(text)) reject("C007_PORTABILITY", `required validation path retains Python: ${relative}`);
  }
  for (const obsolete of ["scripts/check-contracts.py", "scripts/test-serial-workflow.py"]) if (fs.existsSync(path.join(root, obsolete))) reject("C007_PORTABILITY", `obsolete Python validation entrypoint remains: ${obsolete}`);
}

function checkLifecycleStatic(root) {
  const lifecycle = path.join(root, "skills/workflows/stnl-spec-lifecycle-manager");
  const cases = parseJson(path.join(lifecycle, "evals/cases.json"), "C014_LIFECYCLE_CATALOG");
  if (!Array.isArray(cases) || cases.length < 15) reject("C014_LIFECYCLE_CATALOG", "lifecycle eval catalog is incomplete");
  const contracts = parseJson(path.join(lifecycle, "evals/contract-cases.json"), "C014_LIFECYCLE_CATALOG");
  const readiness = contracts.readiness;
  if (!Array.isArray(readiness) || JSON.stringify([...new Set(readiness.map((item) => item.scope))].sort()) !== JSON.stringify(["GLOBAL", "LOCAL"])) reject("C014_LIFECYCLE_CATALOG", "READINESS positive scopes changed");
  const invalid = ["local", "global", "localized", "LOCALIZED", "Local", "Global", "repository"];
  const negatives = contracts.readiness_scope_negative_controls;
  if (!Array.isArray(negatives) || JSON.stringify(negatives.map((item) => item.value)) !== JSON.stringify(invalid) || negatives.some((item) => item.negative_control !== true || item.expected_allowed !== false)) reject("C014_LIFECYCLE_CATALOG", "READINESS negative controls changed");
  const scoutExpected = new Set(["add_second_evidence_question", "expand_allowed_roots", "replace_bounded_search_with_repository_survey"]);
  const scoutControls = contracts.scout_scope_negative_controls;
  if (!Array.isArray(scoutControls) || scoutControls.some((item) => !scoutExpected.has(item.requested_change) || item.negative_control !== true || item.expected_allowed !== false) || new Set(scoutControls.map((item) => item.requested_change)).size !== scoutExpected.size) reject("C014_LIFECYCLE_CATALOG", "context-scout scope controls changed");
  const identifiers = Object.values(contracts).flatMap((group) => Array.isArray(group) ? group.filter((item) => item && typeof item === "object" && "id" in item).map((item) => item.id) : []);
  if (new Set(identifiers).size !== identifiers.length) reject("C014_LIFECYCLE_CATALOG", "duplicate lifecycle contract IDs");
  const publicFiles = [...realFiles(lifecycle).filter((file) => /\.(?:md|json|toml)$/u.test(file)), ...realFiles(path.join(root, "templates/prompts")).filter((file) => /^spec-.*\.md$/u.test(path.basename(file)))];
  for (const file of publicFiles) {
    const text = read(file);
    if (file.endsWith(".md") && /allowed_removed_ids|--global-readiness-confirmed/u.test(text)) reject("C015_LIFECYCLE_AUTHORITY", `legacy lifecycle authority remains: ${file}`);
    if (file.endsWith("contract-cases.json")) continue;
    if (/READINESS_SCOPE\s*=\s*(?!LOCAL\|GLOBAL|\{\{READINESS_SCOPE\}\})(?:local|global|localized|repository)|`(?:local|global|localized|repository)`/u.test(text)) reject("C016_READINESS_SCOPE", `noncanonical READINESS scope remains: ${file}`);
  }
  const lifecycleText = publicFiles.filter((file) => file.startsWith(lifecycle)).map((file) => read(file)).join("\n");
  const canonicalIds = read(path.join(lifecycle, "references/canonical-ids.md"));
  if (!/\bnever\s+(?:physically\s+)?remove,\s*renumber,\s*reuse,\s*(?:or\s+)?fill gaps\b/iu.test(canonicalIds)) {
    reject("C015_LIFECYCLE_AUTHORITY", "lifecycle contracts lack immutable IDs");
  }
  for (const [marker, label] of [
    ["retired_reason", "tombstone reason"],
    ["runtime/create-readiness-attestation.mjs", "attestation creator"], ["--readiness-attestation", "attestation binding"],
    ["CLOSE <TARGET>", "direct target-only CLOSE publisher binding"], ["Recheck backup digest before promotion", "post-rename verification"],
  ]) if (!lifecycleText.includes(marker)) reject("C015_LIFECYCLE_AUTHORITY", `lifecycle contracts lack ${label}`);
  if(/CLOSE\s+<TARGET>\s+<CANDIDATE>/u.test(lifecycleText))reject('C015_LIFECYCLE_AUTHORITY','external CLOSE candidate route remains');
  const readme = read(path.join(lifecycle, "README.md"));
  const ignored=read(path.join(root,'.gitignore'));
  if(!ignored.includes('.*.lifecycle.lock')||!ignored.includes('/tmp')||!readme.includes('materialRoot/lifecycle.lock')||!readme.includes('common lease remains outside'))reject('C015_LIFECYCLE_AUTHORITY','coordinated publisher locator or legacy exclusion contract is missing');
}

function parseArguments(argv) {
  if (argv.length < 3) throw new InfrastructureError("usage: check-contracts.mjs <launchers|validation-runner|subagents|repository> --root PATH [--executor PATH]");
  const scope = argv[0];
  if (!["launchers", "validation-runner", "subagents", "repository"].includes(scope)) throw new InfrastructureError(`unknown scope: ${scope}`);
  let root;
  let executor;
  let platform = null;
  const seen = new Set();
  for (let index = 1; index < argv.length; index += 2) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (!value) throw new InfrastructureError(`missing value for ${flag}`);
    if (seen.has(flag)) throw new InfrastructureError(`repeated argument: ${flag}`);
    seen.add(flag);
    if (flag === "--root") root = path.resolve(value);
    else if (flag === "--executor") executor = path.resolve(value);
    else if (flag === '--platform' && ['validation-runner', 'subagents'].includes(scope) && ['codex', 'claude'].includes(value)) platform = value;
    else throw new InfrastructureError(`unknown argument: ${flag}`);
  }
  if (!root) throw new InfrastructureError("--root is required");
  return { scope, root, executor, platform };
}

export function run(arguments_) {
  try {
    const { scope, root, platform } = parseArguments(arguments_);
    if (scope === "launchers") checkLaunchers(root);
    else if (scope === "validation-runner") checkRunner(root, platform);
    else if (scope === "subagents") checkSubagents(root, platform);
    else checkRepository(root);
    process.stdout.write(`PASS: semantic ${scope}${platform ? ` (${platform} only; aggregate parity not checked)` : ''} contract: ${root}\n`);
    return 0;
  } catch (error) {
    if (error instanceof ContractError) {
      process.stderr.write(`CONTRACT_ERROR[${error.category}]: ${error.message}\n`);
      return 1;
    }
    process.stderr.write(`INFRA_ERROR: ${error.message}\n`);
    return 2;
  }
}

const executed = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (executed) process.exitCode = run(process.argv.slice(2));
