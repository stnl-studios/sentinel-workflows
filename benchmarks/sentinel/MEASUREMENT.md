# Política de medição da bancada Sentinel

Um teste de PR prova um comportamento. Uma campanha mede o comportamento e o
custo observado de um conjunto de tarefas sob condições declaradas. Um não
substitui o outro.

| Situação | O que rodar | O que isso autoriza afirmar |
| --- | --- | --- |
| Alteração com alcance conhecido | Testes offline do contrato afetado e de seus consumidores; inclua um controle negativo e valide a estrutura quando pertinente. | Os comportamentos exercitados passaram nesta revisão. |
| Mudança transversal, empacotamento ou alcance incerto | Bateria determinística do repositório em ambiente que suporte os cenários. `npm test` já inclui a suíte offline da bancada; não rode de novo por hábito. | A cobertura que de fato executou; informe falhas e lacunas sem escondê-las. |
| Marco integrado com uma pergunta de medição | Campanha com modelo, deliberadamente aprovada, fora do GitHub Actions e sem usá-la como condição de merge ou release. | Somente os efeitos e recursos comparáveis demonstrados pela evidência. |

Use `npm run benchmark:test` para a suíte do motor da bancada. Se o launcher
mudou, rode também o contrato separado: `node --test benchmarks/sentinel/launcher.test.mjs`.
Use `npm run benchmark:profile` para conferir o perfil sem chamar modelos.
Nenhum desses comandos qualifica uma medição ao vivo.

## Antes de autorizar uma campanha

1. **Pergunta e controle.** Registre o que se quer medir, a variável que pode
   mudar e os resultados que seriam inconclusivos. Para evolução do Sentinel,
   mantenha os modelos, esforços e controles fixos; para comparar
   modelo/esforço, fixe a revisão do Sentinel e declare uma etapa e um ator por
   comparação (podem abranger vários casos), além de quais campos variam. Se
   um papel compartilhado também mudar outra etapa, o comparador rejeita a
   comparação. Uma troca simultânea de motor e de modelo não responde a
   nenhuma das duas perguntas isoladamente.
2. **Revisões e condições.** Registre os commits exatos e já integrados da
   referência e candidata, as identidades da bancada, fixture e oráculo, CLI,
   protocolo e política de contexto, e a matriz de casos/repetições. Registre
   também host/Node e condições relevantes (por exemplo, concorrência e carga).
   A revisão padrão no perfil não substitui a verificação do commit que se
   pretende medir. Se a referência histórica não for comparável, mantenha-a
   como histórico e planeje um novo par, sem redefinir a referência após ver o
   resultado.
3. **Admissão.** A
   [qualificação e o preflight](bench/README.md#commands) são obrigatórios
   para rodar em modo oficial. O preflight sem modelo não é execução completa.
   Ausência de qualificação não autoriza promover uma rodada de diagnóstico.
   Confirme autorização para a campanha e recursos antes de qualquer chamada;
   um teto de tokens observados não é limite garantido de cobrança.

## Depois: o que publicar

- Use o [comparador existente](bench/README.md#optional-controlled-comparison) com o contrato e os IDs das duas
  campanhas. Preserve os resultados originais, inclusive falhas, lacunas,
  células não iniciadas e retomadas não verificadas. Compare as mesmas células,
  sem selecionar a melhor repetição. Não interprete números descritivos de
  `INCOMPLETE` ou `NOT_COMPARABLE` como efeito medido.
- Um **PASS** de produto prova o oráculo daquela célula, não a qualidade da
  medição, o Runbook Final ou a revisão do diff. Um **COMPARABLE** não torna a
  execução oficial, nem prova causa, significância ou aprovação de release.
  Mantenha resultados oficiais e diagnósticos identificados separadamente.
- Relate tempos de parede e de turnos separadamente, sem somar turnos
  sobrepostos como duração da campanha. Informe os tokens reportados, a
  completude e as lacunas; cache e reasoning são subconjuntos. Se o consumo,
  a configuração efetiva ou o ambiente não está comprovado, não preencha com
  zero nem calcule economia de cobrança. Um número parcial deve permanecer
  parcial.
- Preserve a proveniência do [histórico de validação](VALIDATION.md) e da
  [bancada anterior](../legacy/sentinel-todo). Um histórico oficial para outro
  motor, fixture ou cobertura não é evidência da revisão de hoje.

**Exemplo:** a candidata parece quatro minutos mais rápida e as duas rodadas
têm PASS. Se a candidata usou um fixture diferente, a comparação não mede
ganho do Sentinel. Se o fixture é o mesmo, mas faltam dados de tokens de um
turno, isso não é zero: a resposta sobre consumo é incompleta, mesmo que o
tempo de parede esteja disponível.
