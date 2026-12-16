Continue a execução já aprovada desta SPEC como agente principal.
SPEC_PATH={{SPEC_PATH}}

Leia o Plan e as Tasks aprovados e inspecione o estado salvo. Se houver um handle pendente, retome a mesma operação; não abra outra nem repita etapas com prova válida.
Siga os handoffs das slices em ordem, com implementação e validação formal independente, sem pedir confirmação entre etapas já autorizadas. Registre o PASS formal final e o estado COMPLETE; não trate o check de implementação como PASS formal.
Se o Runbook estiver no plano, pare após COMPLETE e entregue um prompt copiável para um chat novo de QA final com o mesmo SPEC_PATH, usando a skill instalada, sem depender do repositório do Sentinel, sem oferecer CLOSE. Pare antes do CLOSE e diante de falta de aprovação, decisão material, permissão necessária ou bloqueio real. Não execute RECONCILE nem merge.
