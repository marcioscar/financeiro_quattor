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
- **EVO API / W12** (`app/models/evo.server.ts`): fetches active students from `https://evo-integracao-api.w12app.com.br`. Returns Excel (.xlsx) parsed with the `xlsx` package. Auth is Basic (DNS + secret key).
- **Local Excel file** (`app/dados/Contas_receber.xlsx`): `recebimentos.server.ts` reads this file from disk to sum the "Valor baixa" column. The file is uploaded via the home route action and overwritten at `app/dados/`.

### Route modules

| Route | Purpose |
|---|---|
| `home.tsx` | Dashboard with KPI cards and Recharts charts (revenue, expenses, active students, cancellations) |
| `despesas.tsx` | Expenses CRUD with file upload to PocketBase |
| `receitas.tsx` | Revenue entries CRUD |
| `folha.tsx` | Payroll/salary management |
| `cancelamentos.tsx` | Membership cancellation tracking |
| `contas.tsx` | Expense account categories |
| `treinos.tsx` | Workout programs CRUD |
| `ponto.tsx` | Timeclock/attendance records |
| `treinos.pdf.tsx`, `ponto.pdf.tsx`, `ponto.espelho-pdf.tsx`, `ponto.espelho-todos-pdf.tsx` | PDF exports using `@react-pdf/renderer` |

### Conciliação dos cartões (Stone)

`/conciliacao` baixa da API de conciliação da Stone os arquivos diários dos dois StoneCodes da Quattor (`app/lib/stone.ts`) para `stone_arquivos` e mostra cada depósito (`payments`, um por bandeira e tipo, igual à linha "RECEBIMENTO STONE" do extrato). Confirmar o dia cria uma receita Débito/Crédito por depósito com `origem_stone = "STONECODE|ID"` (idempotente). A partir de `INICIO_CONCILIACAO` (01/12/2026) os cartões entram **só** por aqui: `importarExtratoReceitas` ignora as linhas "RECEBIMENTO STONE" desde essa data.

### Fluxo de caixa

`/fluxo_caixa` (mesmo esquema do brassacoAdm) mostra o fluxo **previsto**, só a partir de `INICIO_FLUXO` (01/12/2026, `app/lib/fluxo.ts`). As entradas vêm das parcelas de cartão e dos cheques ainda "previsto" na coleção `Recebivel` do recepcao. Essa coleção é só lida daqui. O valor de cada parcela é o bruto × a relação líquido/bruto medida nos depósitos da Stone (`stone_arquivos`). As saídas são as despesas não pagas e a folha não paga. Os saldos que o usuário informa ficam em `saldos`, e a eles se somam as receitas e as despesas pagas até hoje (o previsto de hoje só tem o que ainda está em aberto).

### Repasse de professores (código vindo do recepcao)

`app/features/repasse-professores/` + `routes/repasse-professores*.tsx` são uma cópia do Gerencial › Repasse de professores do projeto **recepcao** (mesmo banco Mongo `quattor`), sem a conferência por aula dada (D3), que depende da agenda/turmas do recepcao. As coleções `Aluno`, `Turma`, `PlanoContratado`, `AjusteContrato` e `RepasseProfessorMes` pertencem ao recepcao: o `schema.prisma` daqui declara só os campos usados. **Nunca rode `prisma db push`** com este schema. Ao mudar a regra do repasse no recepcao, replique aqui.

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
EVO_USER                      # EVO/W12 API: academy DNS
EVO_SECRET                    # EVO/W12 API: secret key
TELEGRAM_BOT_TOKEN            # alerta de vencimentos (bot do @BotFather)
TELEGRAM_CHAT_ID              # um ou mais chat ids, separados por vírgula
ALERTA_TOKEN                  # protege GET /api/alerta-vencimentos?token=...
STONE_KEY                     # API de conciliação da Stone (mesma STONE_CONCILIACAO_CHAVE_1 do recepcao)
```

### Deployment

Docker multi-stage build exposes port 3001. The `app/dados/` directory (local Excel files) is copied into the image — if these files change at runtime they are written back to the same path via `writeFileSync`.
