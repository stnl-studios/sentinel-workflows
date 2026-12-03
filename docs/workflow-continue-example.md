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
