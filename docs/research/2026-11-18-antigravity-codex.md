# Antigravity + Codex — nota de pesquisa (2026-11-18)

Deepwork: `antigravity-codex-hardening` (fases F1 Antigravity / F3 Codex).
Branch: `feat/multi-target`. Baseline: tag `pre-hardening`.

Toda linha abaixo carrega **URL**, **data de acesso** e **autoridade**. A nota é
insumo, não prova: o que sustenta uma decisão é o trecho citado na fonte oficial,
e o que não foi observado fica em **LACUNAS** em vez de ser afirmado.

Legenda de autoridade:

| Valor | Significado |
|---|---|
| `oficial-primária` | página/documentação do próprio fornecedor do host |
| `oficial-secundária` | fonte oficial de terceiro (registry/índice), não a doc do host |
| `terciária` | fonte não confiável; nunca sustenta decisão sozinha |
| `empírica` | medido neste repositório / nesta máquina |

## Achados

| ID | Afirmação registrada | Fonte (URL) | Data | Autoridade | Trecho / observação |
|---|---|---|---|---|---|
| A2 | O Antigravity App carrega MCP servers de `.agents/mcp_config.json` **do workspace** e também de `~/.gemini/config/mcp_config.json` | https://antigravity.google/docs/customization-discovery | 2026-11-18 | `oficial-primária` | “Available on: Antigravity App, Antigravity CLI”. O caminho de workspace é, portanto, **válido** — a afirmação anterior (“`.agents/mcp_config.json` não é publicado”) estava desatualizada. |
| A5 | `mcpServers` no frontmatter de subagente é tipado `object[]`, default `[]`; **as chaves internas de cada objeto não são documentadas** | https://antigravity.google/docs/subagents | 2026-11-18 | `oficial-primária` (tipo/default) | Tipo `object[]` + default `[]` constam na tabela de frontmatter. Nenhum exemplo oficial mostra a forma interna (`command`/`args`/`env` ou referência por nome). Fonte secundária (não confiável) sugere referência por nome, o que conflita com `object[]`; o conflito foi registrado e **não** adotado. |
| A8 | `mainAgent` e `subagent` têm default **`true`**; `mainAgent` = agente selecionável como agente primário; `subagent` = invocável via `invoke_subagent` | https://antigravity.google/docs/subagents | 2026-11-18 | `oficial-primária` | Tabela de frontmatter: ambos booleanos, default `true`. Com o default, **todo** especialista fica selecionável como primário — a hipótese mais provável de o seletor do app listar 14 agentes de topo. |
| A9 | `tools`, `skills` e `commandExecutionPolicy` são publicados na tabela de frontmatter do custom agent; `tools[]` é a **lista explícita de tools permitidas ao subagente** | https://antigravity.google/docs/subagents | 2026-11-18 | `oficial-primária` | Seção “Frontmatter configuration (YAML)”: “`tools` \| `string[]` \| `[]` \| Explicit list of tools permitted for this subagent (for example, `view_file`, `replace_file_content`, `grep_search`, `run_command`).” — “`commandExecutionPolicy` \| `string` \| `sandbox` \| Auto-execution policy for shell commands (`off`, `auto`, `eager`, `sandbox`).” — “`skills` / `plugins` \| `string[]` \| `[]` \| Skill paths (for example, `skills/my-helper-skill`) or plugin dependencies.” A página documenta o **contrato**, não a execução: a aplicação no app 2.32.2 continua não observada até F2 (“Como provar”, passo 6). |
| A-hooks | Hooks do Antigravity App vivem em `.agents/hooks.json` (workspace) ou `~/.gemini/config/hooks.json` (global); `hooks.json` mapeia nome → eventos; `PreToolUse`/`PostToolUse` aceitam `matcher` **regex** (`""`/`"*"` casa tudo, `"browser_.*"` casa prefixo, e alternação na própria regex casa vários nomes); o stdin de `PreToolUse` é `toolCall{name,args}` + `stepIdx` + campos comuns (`conversationId`, `workspacePaths`, …, **sem identidade de agente**); o stdout é **um JSON plano** com `decision` obrigatório (`allow`, `auto_approve`, `deny`, `ask`, `force_ask`, `deny_unless_prior_grant`) e `deny` bloqueia a execução imediatamente | https://antigravity.google/docs/hooks | 2026-11-18 | `oficial-primária` | “In the Antigravity App, hooks are configured in a `hooks.json` file located in your customization directory: Workspace level: `.agents/hooks.json` in your workspace root.” / “you can use a regular expression in the `matcher` field”. **Execução pelo host não observada** — é o passo 6 de “Como provar”; sem ele o hook é `instrumented`, não `enforced-global`. |
| A6 | Primeira menção a custom agents na v2.6.0 (2026-08-07); v2.15.0 (2026-09-18) traz “Custom agent controls”; **a versão exata de introdução do contrato de frontmatter não é documentada** | https://antigravity.google/docs/changelog/ | 2026-11-18 | `oficial-primária` | App instalado é 2.32.2 e suporta custom agents. A versão em que cada chave passou a ser lida não é rastreável no changelog — logo, não se afirma “desde a vX”. |
| C1 | Release estável do Codex é **0.170.0** | https://api.github.com/repos/openai/codex/releases/latest | 2026-11-18 | `oficial-primária` (registry oficial do projeto) | Resposta JSON traz `"html_url":"https://github.com/openai/codex/releases/tag/rust-v0.170.0"`. Baseline declarada no `PORTABILITY.md` do Codex. O delta de comportamento por versão desde 0.134 **não foi verificado** — não se afirma compatibilidade além do baseline medido. |
| C2 | `project_doc_max_bytes` tem **32 KiB de default**; o truncamento do `AGENTS.md` está confirmado na página de troubleshooting; **“silencioso” não está documentado explicitamente** | https://learn.chatgpt.com/docs/agent-configuration/agents-md.md | 2026-11-18 | `oficial-primária` | Default `32768` e truncamento constam. A palavra “silently/silencioso” **não** aparece: o build passa a falhar acima do teto em vez de depender de uma afirmação não publicada. |
| C3 | Perfis vivem em `$CODEX_HOME/<nome>.config.toml`; `profile`/`profiles` são **ignorados** no `.codex/config.toml` de projeto | https://learn.chatgpt.com/docs/config-reference.md | 2026-11-18 | `oficial-primária` | Confirma que a configuração por perfil não é um caminho de projeto; nada foi emitido para perfis. |
| C5 | `turn_id` aparece em `PreToolUse` **e** em `SubagentStart`, com a mesma descrição e `session_id` compartilhado (“Subagent hooks use the parent session id”) — **indício forte, igualdade NÃO verificada**. `PreModelRequest` recebe `turn_id` **+** `agent_id`/`agent_type`, o que sugere turn próprio de subagente | https://learn.chatgpt.com/docs/hooks.md | 2026-11-18 | `oficial-primária` (campos) / `não verificada` (igualdade) | O mesmo nome de campo e a sessão compartilhada são condição necessária, não suficiente. Nenhuma página afirma que o `turn_id` de `SubagentStart` é o mesmo que o do `PreToolUse` seguinte. Por isso C-4 **não** foi implementado. |
| C7 | `matcher` é regex; a cobertura mapeia shell/unified exec para `Bash` e `apply_patch`/`Edit`/`Write` para escrita; os exemplos TOML oficiais usam `^Bash$`; **não existe tool `BashOutput` documentada** | https://learn.chatgpt.com/docs/hooks.md | 2026-11-18 | `oficial-primária` | Exemplos oficiais ancorados (`^Bash$`) justificam `^(Bash\|apply_patch\|Edit\|Write)$`. O bundle não cita a tool inexistente: não é emitida nem usada em matcher. |
| C7-extra | `apply_patch` casa por alias `Edit`/`Write`, mas o **payload** traz `tool_name: "apply_patch"` | https://learn.chatgpt.com/docs/hooks.md | 2026-11-18 | `oficial-primária` | O matcher precisa cobrir os aliases; o adapter normaliza `apply_patch` a partir de `tool_name` e extrai paths do corpo do patch. |

## LACUNAS (experimentos pendentes)

Nenhum item abaixo foi executado. Cada um tem um resultado observável; sem ele,
nada é afirmado no bundle.

### L1 — A5: forma interna de `mcpServers` no frontmatter de agente

- **Pergunta**: qual forma de `mcpServers` um custom agent aceita sem travar?
- **Experimento**: em um agente probe, gerar três variantes do campo —
  (a) chave única `nome: {command,args,env}`; (b) objeto `{name: ...}`; (c) lista
  de strings com nomes de servidores — uma por execução, e invocar o subagente.
- **Critério**: qual variante carrega o agente e resolve o servidor; qualquer
  variante que trave ou faça o agente desaparecer do seletor é rejeitada.
- **Estado no bundle**: campo **removido** do frontmatter (degradação consciente,
  registrada no `PORTABILITY.md`); MCP vem do workspace via
  `.agents/mcp_config.json` (A2).

### L2 — C5: `turn_id` de `SubagentStart` é o mesmo do `PreToolUse`?

- **Pergunta**: é possível correlacionar automaticamente agente e chamada de
  ferramenta?
- **Experimento**: registrar dois hooks (`PreToolUse` e `SubagentStart`) que
  anexam `{turn_id, agent_id, agent_type, session_id, ts}` a um `.jsonl`; invocar
  um subagente que faça uma chamada de ferramenta; comparar os registros.
- **Critério de aceitação**: para uma mesma invocação, o `turn_id` gravado pelo
  `SubagentStart` aparece em pelo menos um `PreToolUse` do subagente, com
  `session_id` igual. Só então o binding automático pode existir como
  `instrumented`.
- **Estado no bundle**: C-4 **adiado**; binding continua manual
  (`PANTHEON_GUARD_AGENT` / `--agent`). Hipótese registrada em
  `src/emit/codex-report.mjs` e `codex/README.md`.

### L3 — C7: matcher `Bash` vs `^Bash$` sobre `apply_patch`

- **Pergunta**: um matcher ancorado perde algum casamento que a forma não
  ancorada fazia?
- **Experimento**: com `^Bash$` registrado, executar (a) um comando de shell,
  (b) um `apply_patch`; repetir com `Bash` e com `^(Bash|apply_patch|Edit|Write)$`.
- **Critério**: a forma ancorada dispara para shell e escrita, e não dispara
  para um nome que apenas **contenha** `Bash`.
- **Estado no bundle**: matcher emitido **ancorado**; nenhuma tool fora das
  documentadas é citada.

### L4 — C2: `AGENTS.md` de 40 KiB gera aviso de truncamento?

- **Pergunta**: o host avisa quando trunca o `AGENTS.md` acima de
  `project_doc_max_bytes`?
- **Experimento**: gerar um `AGENTS.md` de 40 KiB (40960 B), abrir o Codex 0.170.0
  e procurar qualquer aviso no log/saída da sessão.
- **Critério**: o aviso existe (e é registrado) ou não existe. Se não existir, o
  truncamento é silencioso **na prática** — o que não é o mesmo que documentado,
  e o relatório deve dizer exatamente isso.
- **Estado no bundle**: o build **falha** acima de 32768 B com a contagem real,
  sem depender da existência do aviso.
