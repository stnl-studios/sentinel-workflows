# Entrega para mantenedores

Integrar uma PR, qualificar uma bancada e publicar uma release são três decisões separadas. Um PASS só vale para o que foi executado, no código e no ambiente registrados.

## 1. Integrar uma PR

1. Confirme repositório, branch de destino e autorização explícita para integrar. Registre na PR a issue, o escopo, os SHAs de base e head e a evidência dos checks. Anote comandos, sistema, versões relevantes, resultados e o que foi pulado ou não executado.
2. Valide a mudança de forma independente no Codex. Se o comportamento do cliente mudou, execute no Codex a ação afetada e registre a ação e o resultado observado; um teste offline de pacote não substitui essa execução. Para documentação, registre a revisão feita no Codex e os checks pertinentes. Na mesma PR, confira os arquivos distribuídos para Claude Code: preserve as diferenças de cada cliente e corrija divergências de comportamento. Se a distribuição não foi alterada, registre como verificou isso. Essa conferência não é prova de execução no Claude Code.
3. Antes do squash, confirme que a PR continua no repositório e destino esperados, head e base ainda correspondem à evidência, os critérios de aceite foram atendidos e todos os checks obrigatórios passaram para a árvore a integrar. Se a base tiver commits que o head não contém, valide também a árvore combinada, não apenas o head. Se os SHAs mudaram, reavalie e atualize a evidência. Na integração, use o SHA esperado do head para rejeitar alterações concorrentes. Se a evidência estiver incompleta ou o squash não estiver disponível, pare. Não substitua por merge commit ou rebase.
4. Depois do squash, confira o SHA integrado na branch de destino. Verifique que o squash tem como único pai a base conferida e que sua árvore corresponde ao resultado de integração revisado (por exemplo, a árvore do head testado se a base era ancestral dele). Registre o SHA e o aceite antes de mover a issue para Done. Confirme à parte a atualização por fast-forward da `main` local quando a máquina estiver disponível; se não atualizou, registre como pendente.

## 2. Qualificar uma bancada

Com autorização separada para medir, fixe o SHA completo, o perfil e o ambiente conforme a [política de medição](../benchmarks/sentinel/MEASUREMENT.md). Guarde os resultados de todos os cenários previstos, incluindo falhas e dados ausentes. Siga o [procedimento de uso oficial](../benchmarks/sentinel/bench/README.md): valide as provas da referência para obter o certificado, confira a compatibilidade do alvo na pré-checagem e só então faça uma nova medição em modo oficial. O diagnóstico original continua diagnóstico; testes focados e rodadas incompletas não qualificam a bancada.

## 3. Publicar uma release

Confirme autorização separada para publicar, a versão, o SHA fonte, o ambiente de publicação e as evidências exigidas para a entrega. Uma campanha de benchmark não é condição de merge ou release. Se as notas da versão trouxerem uma afirmação baseada em benchmark oficial, confira se a medição qualificada sustenta a afirmação para o SHA citado. Registre o que de fato foi publicado. O squash de uma PR não autoriza criar tag, publicar pacote ou atualizar uma instalação.

**Exemplo:** uma PR que só muda documentação pode passar na revisão em Codex e nos checks de links e, com autorização, entrar na `main`. Isso não qualifica a suíte completa, não transforma resultados de benchmark em oficiais e não publica uma versão.
