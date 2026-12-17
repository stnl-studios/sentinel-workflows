# Exemplo de pedido de continuidade

Copie [`execution-continue.md`](../templates/prompts/execution-continue.md) no chat que coordena as slices e substitua `{{SPEC_PATH}}` pelo caminho real. É um pedido ao agente principal para continuar o plano aprovado, não uma operação nova do runtime.

## Três chats, um estado salvo

1. **Planejamento:** prepare SPEC, Plan e Tasks e pare para aprovação.
2. **Slices:** um coordenador avança por todas as slices aprovadas. Cada etapa nova de execução, validação independente ou correção admitida usa um agente limpo, com apenas o escopo e a evidência pertinentes. Se já existir uma operação pendente, respeite sua identidade e recupere o handle em vez de abrir outra. Registre o último PASS formal e a confirmação de `COMPLETE`. Se o Runbook estiver no plano, pare aqui, sem rodá-lo nesse chat.
3. **Runbook:** abra um chat novo e cole o prompt de QA que o agente entregou com o mesmo `SPEC_PATH`. Ele usa as skills instaladas; o projeto não precisa ter os templates do Sentinel. Neste repositório, há também uma [cópia do prompt](../templates/prompts/execution-final-qa.md). O coordenador lê o estado salvo e inicia só os testes finais autorizados, sem pedir outro comando. Não relance slices concluídas nem repita testes com evidência válida. Sem PASS final ou com operação pendente, ainda não inicie os testes finais. Gerar o HTML não é executar testes; caso obrigatório que não rodou permanece pendente.

## Distinção de RESUME

MODE=RESUME altera o contexto documental e exige NEW_INFORMATION. Para apenas retomar execução aprovada após interrupção, use o pedido acima e o handoff atual, sem inventar NEW_INFORMATION nem executar CLOSE.

No QA final, o resumo **Aceite com evidência** é separado das marcações locais do HTML. Use o relatório somente leitura descrito na skill do Runbook para atualizar esse resumo sem repetir testes.


## Se a execução parar no meio

- Use o mesmo pedido de continuidade com o caminho real da SPEC. Se houver handle existente, preserve-o; não envie de novo o prompt de executar ou validar a slice como se fosse uma operação nova.
- Se o revisor não aparecer na consulta, isso não prova que ele encerrou. Testes incompletos e testes completos sem parecer ficam pendentes; não repita os comandos nem marque PASS. Se o parecer original foi salvo, conclua somente aquela captura/publicação. Se o controlador já reteve um parecer independente autenticado, siga o ID retornado por `settle-retained-review`. Timeout que deixou uma tarefa viva em segundo plano não é término.
- **Trocou de máquina e ficou sem o handle?** Mantenha a SPEC, o código e os Plan/Tasks canônicos acessíveis no novo checkout. Não copie os temporários do Sentinel. Inspecione a slice necessária com `inspect-request --spec-path SPEC_PATH --slice SLICE --operation VALIDATE_SLICE --request-id REQUEST_ID`. Use um ID estável para o pedido; inspecionar não roda testes.
- Se o resultado for `current`, siga apenas o handoff e preserve qualquer PASS que o leitor ainda verifique. Se for `documentary-resumption`, um recibo copiado pode ser histórico, mas não comprova PASS no novo checkout. Siga a revisão documental da skill: revise o escopo existente sem REPLAN, preserve os arquivos originais e valide só a slice solicitada e as dependências cuja prova não puder ser confirmada. Não reexecute o fluxo inteiro. Se o Plan/Tasks necessário não estiver acessível, pare e recupere esse documento; não invente o escopo.

### Se a pasta de execução não veio para o checkout

Quando só a SPEC e os Plan/Tasks canônicos estão disponíveis, o coordenador pode usar o caminho de recuperação abaixo com o `runtime/preparation-draft.mjs` do planejador. Não copie `execution/`, cache, diretórios de scratch ou handles absolutos de outro host.

1. Rode `preparation-draft.mjs inspect-resume --spec-path SPEC_PATH`. A inspeção é somente leitura e devolve o digest dos arquivos presentes, ou aponta o arquivo obrigatório ausente. Não inicie testes se faltar um documento. Se a inspeção indicar um rascunho local, use a captura, aprovação ou revisão já registrada; não abra outra recuperação.
2. Se retornar `CANONICAL_DRAFT_RECOVERY`, reserve uma preparação técnica de destino com `prepare-task-candidate.mjs --spec-path SPEC_PATH --operation PLAN`. Aqui `PLAN` é só o tipo de alocação inicial: **não reescreva o plano nem execute REPLAN**. Use o caminho retornado em `preparation-draft.mjs capture-resume --spec-path SPEC_PATH --candidate-execution-root ROOT --expected-resume-decision-sha256 DIGEST`. Repetir com a mesma origem reaproveita a captura.
3. Sem prova válida, `AWAITING_USER_APPROVAL` pede uma única aprovação da nova captura, sem alterar os editáveis. Com prova válida, `AWAITING_INDEPENDENT_REVIEW` dispensa repetir a decisão humana, mas não o parecer independente nem as proteções da instalação local. Em ambos os casos siga o handoff normal de revisão e valide só a operação solicitada e as dependências sem evidência atual.

**Prova portátil opcional, gerenciada pelo operador.** Se houver um emissor de aprovações configurado, `preparation-draft.mjs export-approval --spec-path SPEC_PATH --candidate-execution-root ROOT --repository-id ID` fornece o enunciado e os bytes a assinar de uma aprovação inicial canônica já registrada, antes da publicação. O emissor autorizado valida a origem da decisão e assina os bytes com Ed25519; o Sentinel não cria chaves, não assina e não publica automaticamente. O envelope tem os campos `statement` e `signature` (assinatura em base64url). Na recuperação, passe `--portable-proof-file FILE --repository-id ID --trusted-key-file FILE --trusted-key-sha256 sha256:HEX`. ID e pin de SHA-256 da chave pública SPKI DER precisam vir da política confiável local, nunca do checkout, do envelope ou da escolha autônoma do agente. O arquivo da chave pública deve estar fora do checkout. Sem uma política confiável já fornecida, não invente uma: use o caminho de nova aprovação. A assinatura sozinha não basta; os requisitos, os arquivos editáveis e os arquivos revisados da nova captura têm de coincidir. Uma aprovação recuperada não transfere PASS, estado de execução ou orçamento histórico.

Os [prompts de operação](../templates/prompts/) são formulários curtos: substitua os campos obrigatórios pelos dados reais e remova o contexto opcional se não usar. Para retomar execução aprovada, use o prompt de continuidade acima, não o formulário documental `MODE=RESUME`.

No HTML do Runbook, **Import results JSON** importa resultados para os cenários da mesma versão do HTML. Quando a geração incluir resultados atuais do QA final, **Download results JSON** exporta esse arquivo. Se o HTML rejeitar um arquivo de outra versão, use o par HTML/JSON da mesma geração. A importação não executa testes nem altera o aceite com evidência.

### Revisão depois do QA final

Quando o fluxo aprovado exigir Runbook, não ofereça CLOSE só porque o HTML foi gerado. Com os cenários obrigatórios comprovados, use a etapa de revisão estruturada da skill do Runbook: um parecer independente e somente leitura por repo alterado, no diff exato. Não rode `/review` em paralelo e não repita uma revisão válida. Se a revisão ou o ambiente não puder ser comprovado, mostre o bloqueio. Com `AWAITING_HUMAN_CLOSE`, SPEC ativa e ready, `COMPLETE` atual e sem operação pendente conhecida, peça a decisão explícita de CLOSE. Se o usuário já autorizou o CLOSE para essa SPEC e esse pedido de QA, só use essa decisão depois de comprovar todas as condições do usuário. O publicador ainda confere seus próprios bloqueios durante o CLOSE autorizado; não faça uma publicação só pra verificar. O prompt de QA não autoriza CLOSE por si só.

Se quiser autorizar o fechamento já no pedido de QA, acrescente ao prompt: “Autorizo o CLOSE desta SPEC somente se todos os testes obrigatórios passarem e a revisão estiver sem pendências.” Se a autorização ou qualquer prova faltar, não feche.

**Pré-requisito da revisão estruturada:** use o executável e o perfil isolado, autenticado e autorizado para revisão, já configurados. Se o agente ainda não os conhece, informe no chat de QA os caminhos absolutos do executável e do perfil isolado (não envie credenciais). A sessão comum do Codex ou do Claude Code não substitui esse perfil. Sem um perfil autorizado, o agente registra o bloqueio da revisão e mantém a SPEC aberta, sem mexer na instalação.
