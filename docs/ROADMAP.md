# Roadmap — decisões futuras

Duas decisões já tomadas, mais a fila de alvos e o hardening pendente, registrados
com as incertezas que faltam resolver. Hipóteses estão marcadas como hipóteses;
nada aqui deve ser lido como capacidade verificada do host alvo.

## 1. Migrar os MCP servers de Python para TypeScript nativo

### Contexto verificado

- Hoje o bundle Claude Code carrega 2 servidores Python (`memory_mcp.py`,
  `mcp_resources.py`) + 3 módulos de apoio, exigindo **Python 3.11 + venv**
  criada pelo instalador `install/setup.mjs` (iniciado por `setup.sh`/`setup.cmd`).
  Esse é o único atrito de instalação que o OpenCode não cobrava.
- O host alvo já é Node-based, e o próprio `pantheon-port` é ESM/Node sem build
  step — então TypeScript unifica a linguagem do projeto inteiro.
- Rust foi considerado e descartado por ora: só volta a fazer sentido se for
  requisito distribuir um binário único sem runtime Node.

### Riscos a verificar antes de decidir

| Risco | Por que importa | Como provar |
|---|---|---|
| SQLite FTS5 + ranking BM25 em Node | `memory_mcp.py` depende disso; sem FTS5 a paridade de busca quebra e a migração perde o ponto | Spike com o driver candidato: criar tabela FTS5, rodar `MATCH` ordenado por `bm25()` |
| Resource templates no SDK MCP de TypeScript | `pantheon-resources` não expõe tool: expõe 10 resources em URIs `pantheon://` | Confirmar suporte a template com parâmetro (`{name}`, `{slug}`, `{path}`) sem perda |

Candidatos de driver para o spike: `node:sqlite` nativo, `better-sqlite3` com
binário pré-compilado. Qualquer um deles serve **se** expuser FTS5 e não exigir
toolchain de compilação no install.

### Decisão

TypeScript é o alvo preferido. Ordem sugerida: `memory` primeiro (maior valor e
maior risco de FTS5, então prova cedo), `resources` depois.

Critérios de aceitação da migração:

| Critério | Definição |
|---|---|
| Paridade de tools/resources | 1:1 com os servidores Python, mesmos nomes |
| Banco SQLite | mesmos nomes de arquivo e mesmo schema, para não invalidar dados existentes |
| Instalação | nenhuma dependência de compilação nativa no install |
| Python | `install/setup.mjs` deixa de ser obrigatório |

Risco aceito: se FTS5 não estiver disponível em nenhum candidato, a decisão
volta para a mesa — não se reimplementa ranking BM25 em JS como paliativo.

## 2. Aba de Cotas e Gastos no estilo do `opencode-quota`

### Contexto factual

- `opencode-quota` lê o banco local do OpenCode e um catálogo de preços
  (models.dev) para reportar tokens e custo por agente/fase/sessão.

### Correção de premissa

"100% compatível" não é alcançável entre hosts, porque a **fonte de dados é
específica do host**. O OpenCode tem `opencode.db` com essa informação; o alvo
não tem o mesmo banco. O que é portável é o *conceito de UI* — tabela por
agente/fase/sessão, custo em USD, janela de N dias — nunca o extrator.

O trabalho real, portanto, é um **adapter de extração por host** com um contrato
comum:

```js
{ session, agent, phase, model, inputTokens, outputTokens, usd }
```

Incerteza em aberto: de onde o alvo expõe uso de tokens e custo de forma
programática (transcripts locais por sessão? comando de custo? API?). Isso está
listado como pergunta aberta abaixo, não como capacidade existente.

### Decisão

Construir a aba **depois** da migração TS, atrás da interface de adapter, e
nunca assumir paridade de números entre hosts: cada visão declara a cobertura da
fonte que a alimenta (agente, fase, sessão ou apenas total).

## 3. Fila de alvos do compilador

| ordem | alvo | estado | o que muda no compilador |
|---|---|---|---|
| 1 | Cline | **implementado** (`--target cline`) | mantém granularidade por agente; arquivo markdown com extensão `.md` (o loader só lê `.md`/`.markdown`/`.txt`), sem frontmatter, agente único (sem subagentes), sem tools; workflows em `.clinerules/workflows/`; custo de contexto medido e orçamento de 60k caracteres |
| 2 | Codex | **implementado** (`--target codex`) | um `.toml` por agente (só `name`/`description`/`developer_instructions` — política não é por agente), `AGENTS.md` só com as instructions compartilhadas (as 5 `zeus-*` vão para `zeus.toml`), skills em `.agents/skills/`, MCP e hooks em `.codex/config.toml`/`hooks.json`, `install/setup.mjs` resolvendo o placeholder, escritor de TOML próprio e guard com normalizador que reusa a matriz |
| 3 | zcode (Z.AI) | **implementado** (`--target zcode`) | sem artefato por agente que um bundle possa instalar, então as 14 personas viram seções de um `AGENTS.md` único (as 5 `zeus-*` dentro da seção do zeus); skills em `.agents/skills/` (raiz compatível) e **não** também em `.zcode/skills/`; `.zcode/config.json` com `mcp.servers` + `hooks` (JSON gerado como objeto, sem comentários); `.agents/mcp.json` **não** emitido (`.zcode` vence sem merge); `install/setup.mjs` revalida o JSON depois da substituição; guard com normalizador que reusa a matriz, `instrumented` só com binding explícito |
| 4 | Antigravity | **implementado** (`--target antigravity`) | `AGENTS.md` só com as instruções compartilhadas, 14 custom agents em `.agents/agents/` com `tools[]`/`skills[]` **declarados** — aplicação `declared-unverified` até a prova no app (F2) —, 19 rules em `.agents/rules/` (`model_decision`; as `zeus-*` separadas pelo limite de 24 KB), 25 skills, `.agents/mcp_config.json` e `.agents/hooks.json` com guard global, `install/setup.mjs` resolvendo os dois JSON; só o hook global é `enforced-global`, e pendente de prova de execução |
| 5 | Zed | futuro | rules + context servers (MCP), sem noção de subagente por arquivo; a verificar |

Consequência arquitetural: o IR atual assumia **um artefato por agente** e nenhuma
noção de conteúdo que não fosse markdown. Codex não exigiu granularidade nova de
artefato (ele também tem um arquivo por agente), mas exigiu duas coisas que o IR
não carregava: um **escritor de TOML** e o **conteúdo dos servidores MCP dentro do
IR** (`bundle.mcp`), para que o emitter continue sem tocar no filesystem nem em
`src/parse/`. Ambos existem; o teste arquitetural cobre o Codex do mesmo jeito que
o Cline. zcode foi além: como o alvo não tem artefato por agente, o IR existente
bastou — o que ele exigiu foi um **terceiro formato de config** (JSON gerado como
objeto, não por concatenação), um instalador que revalida o JSON depois da
substituição e a decisão explícita de **não** emitir `.agents/mcp.json` nem
`.zcode/skills/`, para não criar duas fontes de verdade no mesmo escopo.

## 4. Hardening do harness (prioridade sobre novos alvos)

O que os gates existentes validam: parser (14/14), IR, forma do frontmatter
emitido, allowlist de tools, `--check` byte a byte (exceto `.mcp.json`,
`.codex/config.toml`, `.codex/hooks.json` e `.zcode/config.json`, que são
estruturais), idempotência, a
matriz do guard com payloads sintéticos, e os adaptadores Codex e zcode rodando
sobre os bundles gerados.

**Lacuna crítica:** nenhum teste prova que um host real carrega o bundle — e o
enforcement por especialista **não existe em nenhum dos cinco alvos**. O achado,
com a evidência que o sustenta:

| Alvo | Evidência | Consequência |
|---|---|---|
| Claude Code | o campo `agent_type` do payload do hook **nunca foi observado**; só há evidência secundária | sem `agent_type` o hook falha aberto → `prose-only` |
| Codex | schema oficial do `PreToolUse` lido: `session_id`, `transcript_path`, `cwd`, `hook_event_name`, `model`, `permission_mode`, `turn_id`, `tool_name`, `tool_use_id`, `tool_input` — nenhum campo de identidade de agente | a ligação é explícita (`PANTHEON_GUARD_AGENT`/`--agent`); sem ela, `prose-only` |
| Cline | sem hooks | `prose-only` |
| zcode | schema oficial do `PreToolUse` lido: `tool_name`, `tool_input`, `tool_use_id`, `session_id`, `transcript_path`, `cwd`, `permission_mode`, `hook_event_name` — nenhum campo de identidade (`agent_type` só existe, opcional, em `SessionStart`); além disso o host **ignora** qualquer bloco `hooks` em escopo de projeto | ligação explícita (`PANTHEON_GUARD_AGENT`/`--agent`); sem ela, `prose-only`; e o hook só roda depois de instalar o config em `~/.zcode/cli/config.json` |
| Antigravity | o `PreToolUse` documentado (`.agents/hooks.json`) recebe `toolCall{name,args}` + campos comuns e **nenhuma identidade de agente**; `tools[]`/`skills[]`/`commandExecutionPolicy` estão documentados em `antigravity.google/docs/subagents`, mas a aplicação no app 2.32.2 **não foi observada** | por especialista: `declared-unverified` (o artefato declara, o host não provou aplicar). Global: o hook é `enforced-global` **só** depois de provar que o host executa `.agents/hooks.json`; sem essa observação, `instrumented` |

Portanto a matriz por especialista é **convenção de prompt** nos cinco alvos e o
hook emitido é `instrumented`, nunca `enforced` — exceto nos dois casos globais
abaixo. Os status `enforced-global` são exatamente **dois**:

1. a deny list de `.claude/settings.json`, que o host aplica sem depender de
   identidade de agente;
2. o hook global de `.agents/hooks.json` do Antigravity, **pendente de prova**
   (§"Como provar" passo 6): se o host não for observado executando o hook, o
   status desce para `instrumented`.

`tools[]` e `skills[]` do Antigravity ficam em `declared-unverified`: o artefato
declara a restrição, a aplicação no app 2.32.2 não foi observada.

**Mitigações consideradas e rejeitadas:**

- **Sessão dedicada por especialista** (um host por agente, para que a política
  global bastasse): quebra a orquestração — `Task`/`Agent` precisa de vários
  especialistas na mesma sessão, e delegação entre processos não tem superfície
  no host.
- **Bundle por agente** (artefatos e política por especialista): também quebra a
  orquestração e não resolve nada — o host carrega o bundle da sessão, não do
  agente; sem identidade na chamada, o hook segue sem saber quem chamou.

O que resta é documentar a convenção (é o que `PORTABILITY.md` faz) e manter o
hook como instrumentação, não como gate.

Checklist, em ordem:

1. Smoke test de carga no alvo real: sessão mínima (o agente aparece na lista? o
   hook dispara? o MCP responde `memory_store`/`memory_search`?).
2. Prova do `agent_type` pelo modo `--log` do guard (Claude Code) e do payload
   real pelo `--log` do adaptador (Codex). Mesmo provado, o status continua
   `instrumented` (binding opt-in por chamada), não enforcement.
3. Validar MCP ponta a ponta (`setup.sh`/`setup.cmd` → venv → tool responde), com
   Python 3.11 disponível.
4. Só depois: novo alvo.

Critério de saída: os três primeiros itens verificados e registrados com data e
comando. Nada disso foi executado; todos os itens seguem pendentes.

## 5. Perguntas abertas

| # | Pergunta | Bloqueia | Primeiro passo |
|---|---|---|---|
| 1 | FTS5 + BM25 disponíveis em `node:sqlite` ou `better-sqlite3` pré-compilado? | Migração do `memory` | spike de 30 min: DDL FTS5 + query `bm25()` |
| 2 | O SDK MCP TS expõe resource templates parametrizados (`{name}`, `{slug}`, `{path}`)? | Migração do `resources` | ler a doc do SDK e montar 1 template de teste |
| 3 | Onde o host alvo expõe tokens/custo de forma programática? | Aba de cotas | inspecionar transcripts/CLI do host |
| 4 | `pantheon-resources` precisa de raiz configurável mesmo após a migração? | Escopo do `resources` | revisar como a raiz é resolvida hoje em `mcp_resources.py` |

Nenhuma dessas perguntas tem resposta aqui. Enquanto estiverem abertas, os itens
acima são direção, não compromisso de entrega.
