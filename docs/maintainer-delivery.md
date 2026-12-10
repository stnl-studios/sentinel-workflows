# Entrega para mantenedores

Integrar uma PR, qualificar uma bancada e publicar uma release são três decisões separadas. Um PASS só vale para o que foi executado, no código e no ambiente registrados.

## 1. Integrar uma PR

1. Confirme repositório, branch de destino e autorização explícita para integrar. Registre na PR a issue, o escopo, os SHAs de base e head e a evidência dos checks. Anote comandos, sistema, versões relevantes, resultados e o que foi pulado ou não executado.
2. Valide no Codex de acordo com o escopo da mudança e registre o resultado. Na mesma PR, confira os arquivos distribuídos para Claude Code: preserve as diferenças de cada cliente e corrija divergências de comportamento. Se a distribuição não foi alterada, registre como verificou isso. Essa conferência não é prova de execução no Claude Code.
3. Antes do squash, confirme que a PR continua no repositório e destino esperados, head e base ainda correspondem à evidência, critérios de aceite foram atendidos e não há checks obrigatórios pendentes. Se os SHAs mudaram, reavalie e atualize a evidência; se o squash não estiver disponível, pare. Não substitua por merge commit ou rebase.
4. Depois do squash, confira o SHA integrado na branch de destino. Verifique que o squash tem como único pai a base conferida e que sua árvore corresponde ao resultado de integração revisado (por exemplo, a árvore do head testado se a base era ancestral dele). Registre o SHA e o aceite antes de mover a issue para Done. Confirme à parte a atualização por fast-forward da `main` local quando a máquina estiver disponível; se não atualizou, registre como pendente.

## 2. Qualificar uma bancada

Fixe o SHA completo medido, o perfil, o ambiente e os critérios de qualificação antes de rodar. Guarde o relatório e os resultados de todos os cenários previstos, incluindo falhas e dados ausentes. Só trate o resultado como oficial quando a evidência satisfizer os critérios da [bancada](../benchmarks/sentinel/bench/READINESS.md). Testes focados, diagnósticos segmentados e rodadas incompletas não qualificam uma bancada.

## 3. Publicar uma release

Confirme autorização separada para publicar, a versão, o SHA fonte, o ambiente de publicação e as evidências exigidas para a entrega. Se a release depender de resultados oficiais de benchmark, verifique a qualificação para a fonte que será publicada. Registre o que de fato foi publicado. O squash de uma PR não autoriza criar tag, publicar pacote ou atualizar uma instalação.

**Exemplo:** uma PR que só muda documentação pode passar na revisão em Codex e nos checks de links e, com autorização, entrar na `main`. Isso não qualifica a suíte completa, não transforma resultados de benchmark em oficiais e não publica uma versão.
