# PLAN — antigravity-codex-hardening

| Campo | Valor |
|---|---|
| slug | `antigravity-codex-hardening` |
| data | 2026-11-18 |
| aprovado por | Zeus em `--full-auto` (gate 1) |
| branch base | `feat/multi-target` |
| tag de baseline | `pre-hardening` |
| commit de baseline | `fd89e0d7e7a0092caf355adecc8c067477961ca6` (`chore: antigravity bundle base before hardening`) |
| SHA do objeto de tag | `13675488364d0bc3ac7801eca52b56998c504f56` (tag anotada) |
| writer | hermes |
| fases | F0 → F4 + F5 (amendment) |

## 1. Objetivo

Duas frentes, uma por alvo:

1. **Antigravity** — alinhar o bundle emitido ao contrato público do host
   (`antigravity.google/docs/{subagents,rules,hooks,mcp}`) e **provar a carga dentro do
   app 2.32.2**. Hoje o bundle é estruturalmente válido e o `--check` fecha, mas três
   afirmações não têm prova: (a) quais chaves de frontmatter de agente o app lê; (b) se a
   restrição por especialista (`tools[]`, `commandExecutionPolicy`) é aplicada; (c) se
   `.agents/` de workspace é honrado, ou só o escopo global. O relatório atual declara
   `declared-unverified` para (b), o que é honesto, mas (a) contém uma afirmação **errada**:
   diz que o frontmatter de subagente "não é documentado". É documentado — em
   `antigravity.google/docs/subagents`. A aplicação no app 2.32.2 é que não foi observada.
2. **Codex** — endurecer quatro pontos onde o guard atual é permissivo ou frágil por
   construção (matcher não ancorado, `AGENTS.md` sem limite de tamanho, `shell_tool`
   implícito, correlação `turn_id → agente` inexistente).

O resultado aceitável é: nenhuma afirmação de enforcement sem evidência, e nenhuma
regressão nos 161 testes nem nos cinco `--check`.

## 2. Fases

### F0 — Preflight + pesquisa (owner: @hermes / @apollo)

- **Objetivo**: congelar o estado atual em commit + tag, medir a baseline, e levantar as
  fontes públicas que sustentam (ou derrubam) cada decisão das fases seguintes.
- **Arquivos-alvo**: nenhum arquivo de produto. Saída: `.pantheon/deepwork/antigravity-codex-hardening/`,
  `docs/research/2026-11-18-antigravity-codex.md` (novo, @apollo).
- **Critérios de aceitação**:
  - `F0-A1` — `git status --porcelain` capturado antes de qualquer escrita. Verificação: `git status --porcelain`.
  - `F0-A2` — baseline de testes verde, ≥161 casos. Verificação: `node --test tests/*.test.mjs`.
  - `F0-A3` — nota de pesquisa com URL + trecho citado por afirmação. Verificação: `test -s docs/research/2026-11-18-antigravity-codex.md`.
  - `F0-A4` — os cinco `--check` sem drift. Verificação: `npm run check`, `check:cline`, `check:codex`, `check:zcode`, `check:antigravity`.
- **Comando de verificação da fase**: `node --test tests/*.test.mjs && for c in check check:cline check:codex check:zcode check:antigravity; do npm run --silent $c || exit 1; done`

### F1 — Contrato Antigravity (owner: @hermes)

- **Objetivo**: emitir as chaves de frontmatter que o host documenta, com conjunto fechado e
  testado; remover o `mcpServers` por agente se o schema não for provado; corrigir o texto
  que afirma que o frontmatter não é documentado.
- **Arquivos-alvo**: `src/emit/antigravity-agents.mjs`, `src/emit/antigravity-report.mjs`,
  `src/emit/antigravity-validate.mjs`, `src/vocab/tables.mjs`, `tests/antigravity.test.mjs`.
- **Critérios de aceitação**:
  - `F1-A1` — `mainAgent`/`subagent` derivados do `mode` do IR (`primary` → `mainAgent: true, subagent: false`; `subagent` → o inverso; `all` → ambos `true`), sem inventar valor onde o IR é omisso. Verificação: `node --test tests/antigravity.test.mjs -k frontmatter`.
  - `F1-A2` — matcher do hook ancorado: `^(run_command|write_to_file|replace_file_content|multi_replace_file_content)$`, e o validador rejeita matcher não ancorado (substring não basta: `run_command_x` não pode casar). Verificação: `node --test tests/antigravity.test.mjs -k matcher`.
  - `F1-A3` — conjunto de chaves de frontmatter fechado (`name`, `description`, `model`, `commandExecutionPolicy`, `tools`, `skills`, `mainAgent`, `subagent`, e `mcpServers` só se F1-A4).
    Uma chave fora do conjunto falha um teste de contrato; nenhuma chave é escrita por acidente de IR futuro.
    Verificação: `node --test tests/antigravity.test.mjs -k frontmatter-keys`.
  - `F1-A4` — `mcpServers` por agente **só** permanece se o schema for provado por fonte pública; caso contrário é removido e o relatório diz por quê. Verificação: `node --test tests/antigravity.test.mjs -k mcp` + leitura da fonte em `docs/research/2026-11-18-antigravity-codex.md`.
  - `F1-A5` — o texto "frontmatter não documentado" deixa de existir; passa a "documentado em `antigravity.google/docs/subagents`; aplicação no app 2.32.2 não observada". Verificação: `! grep -rn "não documentado\|undocumented" src/emit/antigravity-*.mjs`.
- **Comando de verificação da fase**: `node --test tests/antigravity.test.mjs && npm run --silent check:antigravity`

### F2 — Prova no app (owner: usuário + @hermes)

- **Objetivo**: executar a lista "Como provar" do `dist/antigravity/README` dentro do app
  2.32.2 e registrar o que foi **observado**, separando observação de expectativa.
- **Arquivos-alvo**: `dist/antigravity/` (só leitura), `docs/research/2026-11-18-antigravity-codex.md`
  (seção "Observação no app 2.32.2"), `.pantheon/deepwork/antigravity-codex-hardening/status.json`.
- **Critérios de aceitação**:
  - `F2-A1` — os agentes aparecem no seletor do app a partir de `.agents/agents/` do workspace (ou o app só honra escopo global — hipótese a registrar, não a esconder).
  - `F2-A2` — invocação por nome de subagente ocorre, ou o modo de falha é descrito literalmente.
  - `F2-A3` — veredito por artefato registrado: `enforced-global` | `instrumented` | `prose-only` | `allowlist-only` | `declared-unverified`, sem inventar valor novo.
- **Comando de verificação da fase**: inspeção manual no app + `node dist/antigravity/.agents/hooks/guard-antigravity.mjs --self-test`.

### F3 — Hardening Codex (owner: @hermes)

- **Objetivo**: fechar os quatro pontos C-1..C-4 (detalhe na seção 4).
- **Arquivos-alvo**: `src/emit/codex-config.mjs`, `src/emit/codex-validate.mjs`,
  `src/emit/codex.mjs`, `src/assets/guard-codex.mjs`, `tests/codex.test.mjs`, `tests/hooks.test.mjs`.
- **Critérios de aceitação**:
  - `F3-A1` (C-1) — matcher ancorado `^(Bash|apply_patch|Edit|Write)$`; validador rejeita a forma não ancorada.
  - `F3-A2` (C-2) — `AGENTS.md` acima de 32768 B **falha o build** com a contagem no erro, em vez de gerar arquivo que o host truncaria.
  - `F3-A3` (C-3) — `[features] shell_tool = false` emitido quando o agente não tem `execShell`; ausente/quando há `execShell`.
  - `F3-A4` (C-4) — `SubagentStart` grava `turn_id → agent_type` em `.codex/guard-state/<session_id>.json` (TTL 1 h) e `PreToolUse` resolve o agente por `turn_id`, com precedência `PANTHEON_GUARD_AGENT` > `--agent` > state file > fail-open com mensagem em stderr. Status do controle permanece `instrumented`.
- **Comando de verificação da fase**: `node --test tests/codex.test.mjs && npm run --silent check:codex && node dist/codex/.codex/hooks/guard-codex.mjs --self-test`

### F4 — Gate (owner: @themis)

- **Objetivo**: revisão independente de segurança/correção nas duas frentes, com o baseline
  como régua.
- **Arquivos-alvo**: diff `pre-hardening..HEAD` inteiro (leitura).
- **Critérios de aceitação**:
  - `F4-A1` — nenhuma afirmação de enforcement novo sem evidência correspondente em `evidence/` ou na nota de pesquisa.
  - `F4-A2` — testes ≥161 verdes e os cinco `--check` sem drift; nenhum `dist/` fora do esperado.
- **Comando de verificação da fase**: `git diff pre-hardening..HEAD --stat && node --test tests/*.test.mjs`

## 3. Correções F1 (escopo fechado)

1. **`mainAgent` / `subagent` por modo.** Derivar do `mode` do IR, não de default do host:
   `primary` → `mainAgent: true`, `subagent: false`; `subagent` → `mainAgent: false`,
   `subagent: true`; `all` → ambos `true`. Hoje nenhum dos dois é emitido e o relatório
   declara que ambos defaultam para `true` — isso transforma todo especialista em agente
   de topo e é a hipótese mais provável de o app listar tudo de forma errada.
2. **Matcher ancorado.** `^(run_command|write_to_file|replace_file_content|multi_replace_file_content)$`.
   Sem âncoras, o matcher é substring: qualquer nome de ferramenta futuro que contenha
   `run_command` entra no hook sem revisão, e qualquer ferramenta que não contenha nenhum dos
   quatro escapa inteira. `src/emit/antigravity-validate.mjs` hoje só exige `includes(tool)`;
   passa a exigir igualdade com a constante ancorada.
3. **Conjunto de chaves de frontmatter fechado, com teste.** Um teste de contrato enumera as
   chaves permitidas e falha se o emitter escrever qualquer outra. Isso impede que uma
   mudança futura no IR injete chave nova em silêncio no frontmatter de agente.
4. **`mcpServers` por agente só se o schema for provado.** Se `docs/research` não trouxer
   página pública definindo a forma (`command`/`args`/`env`) no frontmatter de agente, o
   bloco é **removido** — servidores seguem no `mcp_config.json` do bundle, que é o caminho
   documentado. Meia declaração é pior que ausência: o host pode ignorar o bloco e o relatório
   passa a mentir por omissão.
5. **Correção factual no relatório.** Onde hoje está "frontmatter não documentado" /
   "undocumented" passa a: **"documentado em `antigravity.google/docs/subagents`; aplicação no
   app 2.32.2 não observada"**. O veredito continua `declared-unverified` até F2; o que muda é
   o motivo declarado.

## 4. Correções F3 (escopo fechado)

| ID | Correção | Estado atual medido | Alvo |
|---|---|---|---|
| C-1 | Matcher Codex ancorado | `CODEX_HOOK_MATCHER = 'Bash\|apply_patch\|Edit\|Write'` — **sem âncoras** | `^(Bash\|apply_patch\|Edit\|Write)$`, e o validador rejeita a forma não ancorada |
| C-2 | Teto de `AGENTS.md` | 8994 B hoje; nenhum limite no build; `32768` só citado em comentário de `codex.mjs` | build falha acima de 32768 B, mensagem com o tamanho real |
| C-3 | `[features] shell_tool` | ausente de `config.toml`; shell fica implícito | `shell_tool = false` quando o agente não declara `execShell` |
| C-4 | Correlação de agente | `PreToolUse` lê `PANTHEON_GUARD_AGENT` / `--agent` / `agent_type` do payload; sem `SubagentStart` | `SubagentStart` grava `turn_id → agent_type` em `.codex/guard-state/<session_id>.json` (TTL 1 h); `PreToolUse` resolve por `turn_id`; precedência `PANTHEON_GUARD_AGENT` > `--agent` > state file > fail-open com mensagem; status segue `instrumented` |

C-4 é correlação, **não** enforcement: o controle continua classificado `instrumented`
porque o estado vem de um hook que o host pode não disparar. Rebaixar para `enforced-global`
exigiria observação, que esta fase não produz.

## 5. Decisões fechadas

- **Nunca wrapper de `agy`.** Encapsular o binário para interceptar execução viola os ToS do
  app e não é engenharia de portabilidade — é contorno de host.
- **Nunca prometer enforcement não observado.** `enforced-global` exige observação no app;
  tudo o que depende do host e não foi visto fica `instrumented`, `prose-only`,
  `allowlist-only` ou `declared-unverified`.
- **`--check` estrutural em arquivo reescrito pelo setup.** `codex/setup.sh` e
  `zcode/setup.sh` reescrevem config com root absoluto; o `--check` valida estrutura e
  sufixo de path, nunca bytes literais de root.
- **Bifrost preferido, `webfetch` como fallback.** Pesquisa externa via Bifrost (search/research);
  `webfetch` só para URL conhecida. Limitação de Bifrost é reportada, não silenciada.
- **Vocabulário fechado**: `enforced-global` | `instrumented` | `prose-only` | `allowlist-only` |
  `declared-unverified`. Nenhum valor novo nesta fase; sinônimo inventado é regressão de contrato.
- **Nota de pesquisa é insumo, não prova.** Cada afirmação da nota carrega URL e trecho; trecho
  sem URL não sustenta decisão.

## 6. Riscos e rollback

| Risco | Probabilidade | Impacto | Mitigação | Rollback |
|---|---|---|---|---|
| App 2.32.2 ignora `.agents/agents/` de workspace (só escopo global) | Média | F2 não prova nada em workspace; relatório precisa rebaixar escopo | F2-A1 registra o modo de falha literal; bundle continua válido em escopo global | Reverter F2 (nenhum código); manter `declared-unverified` |
| MCP de workspace não honrado pelo host | Média | `mcpServers` por agente vira ruído | F1-A4 só mantém o bloco com schema provado | Remover o bloco (F1-A4), servidores ficam no `mcp_config.json` |
| `SubagentStart` não correlaciona (`turn_id` ausente ou diferente no `PreToolUse`) | Média | C-4 vira no-op silencioso | Precedência explícita + fail-open com mensagem; teste com payload sem `turn_id` | Reverter C-4 isoladamente; guard volta a `PANTHEON_GUARD_AGENT`/`--agent` |
| Hooks Codex sem trust (`/hooks` não aprovado pelo usuário) | Alta | Nenhum guard roda, e o relatório não pode afirmar o contrário | Status `instrumented` já assume isso; README instrui aprovação | Nenhum (é limitação do host, documentada) |
| Perda do trabalho não commitado | Baixa | Retrabalho das 16 alterações do bundle Antigravity | F0 commitou tudo antes de tocar código; tag anotada no commit | `git reset --hard pre-hardening` |
| `--check` deixa de fechar após F1/F3 | Baixa | Bloqueia F4 | F1/F3 rodam `--check` do próprio alvo antes de sair da fase | Reverter a fase; baseline na tag |

## 7. Critério de parada

Parar e reportar a Zeus — sem improvisar — se qualquer um ocorrer:

1. O app 2.32.2 **rejeita** os arquivos de agente (não lista, erro de parse, agente quebrado).
2. O MCP de workspace não é honrado e a única saída seria reescrever a configuração para escopo global.
3. C-4 precisa ser revertido porque `SubagentStart` não entrega `turn_id` correlacionável.
4. A correção exigiria reescrever o IR, migrar o bundle de MCP ou criar um alvo novo.
5. O `--check` não fecha sem relaxar a validação.

Fora dos gatilhos: nada de engenharia reversa do app (binário, IPC, patch de bundle) nem uso de
caminho não documentado para "fazer funcionar".

## 8. Fora de escopo

- Wrapper de `agy` ou qualquer interceptação do binário.
- Migração dos MCP para TypeScript (a decisão de manter Python fica como está).
- Novos alvos de emissão.
- Abas de cota / telemetria de uso.
- `GEMINI.md` (o bundle Antigravity usa `AGENTS.md`).
- `rules.json` / `agents.json` (formato do app, não do port).
- `skills.config` no Codex.
- Perfis Codex (`profile = ...`).

## Amendments

### F5 — instalador multiplataforma (2026-11-18)

**Motivo.** Os bundles instalam via `setup.sh` (POSIX). No Windows isso não existe,
o Python é `py -3`/`python`, a venv fica em `mcp/venv/Scripts/python.exe` e o home é
`%USERPROFILE%`. Um clone no Windows não instalava nenhum dos cinco alvos: o script
falhava antes de resolver o placeholder, e nenhum MCP subia. A correção não é um
`setup.ps1` paralelo — é uma implementação só, em Node, com as duas tabelas de
caminho explícitas.

**Escopo.**

1. **Fonte única** — `src/assets/installer.mjs`, emitido em cada bundle como
   `install/setup.mjs`. ESM puro, sem dependência nova, `js-yaml` continua sendo a
   única dep de runtime do projeto. Nenhum `child_process` com string concatenada:
   sempre `execFileSync` com array de argumentos; nada de `eval`.
2. **Plataforma explícita** — `--platform auto|posix|win32`; `auto` é
   `process.platform`. `win32` produz os caminhos Windows mesmo rodando em Linux, que
   é o que torna a metade Windows testável sem runner Windows.
3. **Descoberta de Python** — `PANTHEON_PYTHON` → `python3` → `python` → `py -3`
   (só win32), parando no primeiro que responder 3.11+. `PANTHEON_PYTHON` é
   instrução explícita: se estiver setado e não servir, o instalador falha em vez de
   escolher outro. Sem Python e **com** `mcp/requirements.txt`, falha com mensagem
   que lista o que foi tentado; sem servidores no bundle, não exige Python.
4. **Venv e pins** — `mcp/venv` com `mcp/venv/bin/python3` (posix) ou
   `mcp/venv/Scripts/python.exe` (win32), instalando `mcp/requirements.txt`.
5. **Placeholder** — `${PANTHEON_BUNDLE_ROOT}` resolvido em todos os arquivos
   gerados que o contenham, em qualquer alvo: `.mcp.json`,
   `.agents/mcp_config.json`, `.agents/hooks.json`, `.codex/config.toml`,
   `.codex/hooks.json`, `.zcode/config.json`. Caminhos normalizados com `/`; em win32
   o interpretador é trocado por `Scripts/python.exe`; o valor é escapado para a
   sintaxe do arquivo antes de entrar no JSON/TOML.
6. **Home por plataforma** — `os.homedir()` no posix; `USERPROFILE` (fallback
   `HOMEDRIVE`+`HOMEPATH`) no win32. Alvos globais: Antigravity MCP em
   `<home>/.gemini/config/mcp_config.json`, Codex em `$CODEX_HOME` ou
   `<home>/.codex`, Claude Code em `<home>/.claude`, zcode em `$ZCODE_HOME` ou
   `<home>/.zcode`. Só o que já existia escreve: `--install-mcp` (merge com `.bak`,
   chaves alheias preservadas) e `--install-agents` (personas do zcode em
   `<home>/.zcode/agents`, `.bak` por arquivo). Antigravity lê agentes do workspace
   `.agents/agents/` e não tem diretório de agente documentado em escopo de usuário:
   `--install-agents` ali não inventa caminho, apenas informa.
7. **Flags preservadas** — `--print` (imprime o resolvido, não escreve), `--dry-run`
   (lista o plano, não escreve), `--install-mcp`, `--install-agents`, com a mesma
   semântica de antes.
8. **Wrappers** — em cada bundle, `setup.sh` (`#!/bin/sh` +
   `exec node "$(dirname "$0")/install/setup.mjs" "$@"`) e `setup.cmd`
   (`@echo off` + `node "%~dp0install\setup.mjs" %*`). Os `setup.sh` por alvo
   (`antigravity/setup.sh`, `codex/setup.sh`, `mcp/setup.sh`, `zcode/setup.sh`)
   deixam de existir; a documentação aponta para os wrappers na raiz do bundle e
   declara o requisito Node 20+.
9. **Idempotência** — escrita só quando os bytes mudam; o merge de MCP compara o
   documento final e não regrava nem cria `.bak` novo quando nada mudou.

**Fora de escopo.** Os emissores de conteúdo (agentes/rules) ficam intactos; nenhuma
alegação de enforcement novo; nenhum alvo novo; nenhuma dependência de runtime
adicionada.

**Verificação.** `node --test tests/*.test.mjs`; build e `--check` dos cinco alvos;
quatro self-tests de guard; `--print` posix e `--platform win32 --print` a partir de
`dist/antigravity/install/setup.mjs`. Resultados em `evidence/run-2026-11-18.log`.

## Amendments

### A1 — 2026-11-18 — `.gitignore` passa a versionar `.pantheon/deepwork/**`

**Motivo:** o estado do deepwork (`PLAN.md`, `status.json`) e os logs de evidência
são o registro de por que cada decisão foi tomada. Com `*.log` ignorado e sem
exceção de diretório, um clone novo perdia `evidence/run-2026-11-18.log` e o
`status.json` que ele sustenta — e "nenhuma afirmação maior que a evidência" deixa
de ser auditável.

**Mudança:** exceções escopadas ao diretório, mantendo a regra global `*.log` para
todo o resto:

```
!.pantheon/deepwork/**
!.pantheon/deepwork/**/*.log
```

**Efeito:** nenhum artefato de produto muda; `dist/` e `.sources/` continuam
ignorados. Commit: `df800c1 chore: version deepwork state and evidence logs`.
