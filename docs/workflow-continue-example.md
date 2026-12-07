# Exemplo de pedido de continuidade

Este é um pedido ao agente principal para coordenar operações existentes, não um launcher ou uma operação nova do runtime.

Continue a execução já aprovada deste trabalho.
SPEC_PATH={{SPEC_PATH}}

Leia Plan/Tasks aprovados e inspecione o estado atual. Recupere qualquer operação pendente pelo handle existente antes de seguir o handoff. Mantenha validação independente e os limites de correção. Solicite julgamento terminal explícito somente quando exigido pelo fluxo. Pare antes do CLOSE e em decisões materiais, permissões ou bloqueios reais. Não execute RECONCILE, merge ou mudanças de escopo por inferência.

## Três chats, um estado salvo

1. **Planejamento:** prepare SPEC, Plan e Tasks e pare para aprovação.
2. **Slices:** um coordenador avança por todas as slices aprovadas. Cada etapa nova de execução, validação independente ou correção admitida usa um agente limpo, com apenas o escopo e a evidência pertinentes. Se já existir uma operação pendente, respeite sua identidade e recupere o handle em vez de abrir outra. Registre o último PASS formal e a confirmação de `COMPLETE`. Se o Runbook estiver no plano, pare aqui, sem rodá-lo nesse chat.
3. **Runbook:** abra um chat novo e envie `continue` com `SPEC_PATH={{SPEC_PATH}}`. O coordenador lê o estado salvo e inicia só os testes finais autorizados, sem pedir outro comando. Não relance slices concluídas nem repita testes com evidência válida. Sem PASS final ou com operação pendente, ainda não inicie os testes finais. Gerar o HTML não é executar testes; caso obrigatório que não rodou permanece pendente.

## Distinção de RESUME

MODE=RESUME altera o contexto documental e exige NEW_INFORMATION. Para apenas retomar execução aprovada após interrupção, use o pedido acima e o handoff atual, sem inventar NEW_INFORMATION nem executar CLOSE.

No QA final, o resumo **Aceite com evidência** é separado das marcações locais do HTML. Use o relatório somente leitura descrito na skill do Runbook para atualizar esse resumo sem repetir testes.


## Se a execução parar no meio

- Use o mesmo pedido de continuidade com o caminho real da SPEC. Se houver handle existente, preserve-o; não envie de novo o prompt de executar ou validar a slice como se fosse uma operação nova.
- Se o revisor não aparecer na consulta, isso não prova que ele encerrou. Testes incompletos e testes completos sem parecer ficam pendentes; não repita os comandos nem marque PASS. Se o parecer original foi salvo, conclua somente aquela captura/publicação. Se o controlador já reteve um parecer independente autenticado, siga o ID retornado por `settle-retained-review`. Timeout que deixou uma tarefa viva em segundo plano não é término.
- **Trocou de máquina e ficou sem o handle?** Mantenha a SPEC, o código e os Plan/Tasks canônicos acessíveis no novo checkout. Não copie os temporários do Sentinel. Inspecione a slice necessária com `inspect-request --spec-path SPEC_PATH --slice SLICE --operation VALIDATE_SLICE --request-id REQUEST_ID`. Use um ID estável para o pedido; inspecionar não roda testes.
- Se o resultado for `current`, siga apenas o handoff e preserve qualquer PASS que o leitor ainda verifique. Se for `documentary-resumption`, um recibo copiado pode ser histórico, mas não comprova PASS no novo checkout. Siga a revisão documental da skill: revise o escopo existente sem REPLAN, preserve os arquivos originais e valide só a slice solicitada e as dependências cuja prova não puder ser confirmada. Não reexecute o fluxo inteiro. Se o Plan/Tasks necessário não estiver acessível, pare e recupere esse documento; não invente o escopo.

Os [prompts de operação](../templates/prompts/) são formulários curtos: substitua os campos obrigatórios pelos dados reais e remova o contexto opcional se não usar. Para retomar execução aprovada, use o exemplo acima, não o formulário documental `MODE=RESUME`.

No HTML do Runbook, **Import results JSON** importa resultados para os cenários da mesma versão do HTML. Quando a geração incluir resultados atuais do QA final, **Download results JSON** exporta esse arquivo. Se o HTML rejeitar um arquivo de outra versão, use o par HTML/JSON da mesma geração. A importação não executa testes nem altera o aceite com evidência.

### Revisão depois do QA final

Quando o fluxo aprovado exigir Runbook, não ofereça CLOSE só porque o HTML foi gerado. Com os cenários obrigatórios comprovados, use a etapa de revisão estruturada da skill do Runbook: um parecer independente e somente leitura por repo alterado, no diff exato. Não rode `/review` em paralelo e não repita uma revisão válida. Se a revisão ou o ambiente não puder ser comprovado, mostre o bloqueio. Com tudo pronto, peça a decisão explícita de CLOSE, sem fechar automaticamente.
