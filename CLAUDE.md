# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev          # dev server at http://localhost:5173 (HMR enabled)
npm run build        # production build
npm run start        # serve production build (port 3001 in Docker)
npm run typecheck    # react-router typegen + tsc (no test suite)
```

There is no test suite. Type checking is the main correctness gate.

## Architecture

This is a financial management system for Quattor Academia (a gym). It uses **React Router v7** (SSR, file-based routing) with **Prisma + MongoDB** as the database, **TailwindCSS v4**, and shadcn/ui components.

### Data flow

Routes in `app/routes/*.tsx` handle both loader (data fetching) and action (mutations) via React Router conventions. All DB access happens in server-only model files (`app/models/*.server.ts`) — never import these in client components.

- `app/db.server.ts` — singleton Prisma client (dev-safe global pattern)
- `app/models/*.server.ts` — all Prisma queries and external API calls
- `app/routes.ts` — explicit route config (not filesystem-based)
- `app/routes/_layout.tsx` — shared shell: sidebar + logo header wrapping all routes

### External integrations

- **PocketBase** (`app/models/pocketbase.server.ts`): file storage for receipts (`recibo_path`) and bank slips (`boleto_path`) attached to `despesas`. Authenticates as admin per upload, retries up to 3 times on 5xx/network errors.
- **EVO / W12: desativada, não usar.** Alunos ativos, evasão e notas fiscais vêm do banco do recepcao (mesmo Mongo): `models/alunos.server.ts` (planos vigentes, regra igual ao Gerencial do recepcao), `contarCancelamentosNoMes` em `models/cancelamentos.server.ts` (fichas de cancelamento, sem as revertidas) e `models/notas-fiscais.server.ts` (coleção `NotaFiscal`, Focus NFe; o histórico antigo da EVO em `notas_fiscais_mes` é só lido).

### Route modules

| Route | Purpose |
|---|---|
| `home.tsx` | Painel: KPIs do mês (faturamento, despesas, lucro, alunos ativos, ticket, ponto de equilíbrio, evasão, em aberto), vencimentos e gráficos |
| `despesas.tsx` | Expenses CRUD with file upload to PocketBase |
| `receitas.tsx` | Revenue entries CRUD |
| `folha.tsx` | Payroll/salary management |
| `cancelamentos.tsx` | Membership cancellation tracking |
| `contas.tsx` | Expense account categories |
| `treinos.tsx` | Workout programs CRUD |
| `ponto.tsx` | Timeclock/attendance records |
| `treinos.pdf.tsx`, `ponto.pdf.tsx`, `ponto.espelho-pdf.tsx`, `ponto.espelho-todos-pdf.tsx` | PDF exports using `@react-pdf/renderer` |

### Conciliação dos cartões (Stone)

`/conciliacao` baixa da API de conciliação da Stone os arquivos diários dos dois StoneCodes da Quattor (`app/lib/stone.ts`) para `stone_arquivos` e mostra cada depósito (`payments`, um por bandeira e tipo, igual à linha "RECEBIMENTO STONE" do extrato). Confirmar o dia cria uma receita Débito/Crédito por depósito com `origem_stone = "STONECODE|ID"` (idempotente). Os arquivos (baixados desde `INICIO_DOWNLOAD_STONE`, 02/10/2026) também alimentam `stone_parcelas` (líquido e data prevista de cada parcela, e quando foi paga) e os `ajustes` de cada arquivo (cancelamentos e chargebacks cobrados, ajustes entre carteiras): depositado = parcelas pagas + ajustes, ao centavo. Com isso a tela confere previsto x pago e compara as vendas de cartão lançadas no recepcao (`Recebivel`) com as capturas das maquininhas. A partir de `INICIO_CONCILIACAO` (01/12/2026) os cartões entram **só** por aqui. As vendas da recepção são casadas com as das maquininhas pelo código da Stone (`Recebivel.stoneId` = `acquirerTransactionKey`). A importação do extrato do Itaú nas Receitas foi retirada; as receitas antigas importadas guardam `origem_extrato_hash` e aparecem com o badge "Extrato".

### Fluxo de caixa

`/fluxo_caixa` (mesmo esquema do brassacoAdm) mostra o fluxo **previsto**, só a partir de `INICIO_FLUXO` (01/12/2026, `app/lib/fluxo.ts`). As entradas vêm das parcelas de cartão e dos cheques ainda "previsto" na coleção `Recebivel` do recepcao. Essa coleção é só lida daqui. O valor de cada parcela é o bruto × a relação líquido/bruto medida nos depósitos da Stone (`stone_arquivos`). As saídas são as despesas não pagas e a folha não paga. Os saldos que o usuário informa ficam em `saldos`, e a eles se somam as receitas e as despesas pagas até hoje (o previsto de hoje só tem o que ainda está em aberto).

### Repasse de professores (código vindo do recepcao)

`app/features/repasse-professores/` + `routes/repasse-professores*.tsx` são uma cópia do Gerencial › Repasse de professores do projeto **recepcao** (mesmo banco Mongo `quattor`), sem a conferência por aula dada (D3), que depende da agenda/turmas do recepcao. As coleções `Aluno`, `Turma`, `PlanoContratado`, `AjusteContrato` e `RepasseProfessorMes` pertencem ao recepcao: o `schema.prisma` daqui declara só os campos usados. **Nunca rode `prisma db push`** com este schema. Ao mudar a regra do repasse no recepcao, replique aqui.

### Conector MCP (só leitura)

`POST /mcp/<FINANCEIRO_MCP_CHAVE>` (ou `POST /mcp` com `Authorization: Bearer <chave>`) é um servidor MCP feito à mão (`app/models/mcp.server.ts`, rota `routes/mcp.ts`, fora do layout): "streamable HTTP" sem sessão, cada POST é JSON-RPC e a resposta vem em JSON. Serve para o Claude (Duet, claude.ai) acompanhar o financeiro, com as ferramentas `pendencias_conciliacao`, `contas_a_pagar` e `fluxo_de_caixa`, que reaproveitam as funções de model das telas. **Nenhuma ferramenta escreve, lança, dá baixa ou paga**; a única gravação é a mesma da tela Conciliação (baixar da Stone os arquivos que faltam, quando são poucos). Sem a variável no servidor o conector fica desligado (401). No Claude: Configurações → Conectores → Adicionar conector personalizado, com `https://<domínio>/mcp/<chave>`.

### Component organization

- `app/components/ui/` — shadcn/ui components (Button, Card, Dialog, etc.)
- `app/components/{feature}/` — feature-specific dialogs and tables (e.g. `despesas/`, `folha/`, `ponto/`)
- `app/components/columns-desp.tsx`, `app/components/desp-table.tsx` — TanStack Table setup for expenses

### Utility libraries

- `app/lib/despesas-calendar.ts` — UTC-safe month boundary helpers (`limitesMesCivilUTC`, `despesaCaiNoMesCivil`)
- `app/lib/upload-errors.ts` — typed JSON error helpers for file upload actions
- `app/lib/utils.ts` — `cn()` (Tailwind class merge), `toTitleCase()`, `parseLocalDate()`

### Required environment variables

```
DATABASE_URL                  # MongoDB connection string
POCKETBASE_URL                # PocketBase instance URL
POCKETBASE_ADMIN_EMAIL
POCKETBASE_ADMIN_PASSWORD
POCKETBASE_COLLECTION         # default: arquivos_compartilhados
POCKETBASE_FIELD              # default: documento
TELEGRAM_BOT_TOKEN            # alerta de vencimentos (bot do @BotFather)
TELEGRAM_CHAT_ID              # um ou mais chat ids, separados por vírgula
ALERTA_TOKEN                  # protege GET /api/alerta-vencimentos?token=...
STONE_KEY                     # API de conciliação da Stone (mesma STONE_CONCILIACAO_CHAVE_1 do recepcao)
FINANCEIRO_MCP_CHAVE          # liga o conector MCP só de leitura (gerar com `openssl rand -hex 24`)
```

### Deployment

Docker multi-stage build exposes port 3001. The `app/dados/` directory (local Excel files) is copied into the image — if these files change at runtime they are written back to the same path via `writeFileSync`.
