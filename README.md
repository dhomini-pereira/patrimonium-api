# Patrimonium API

API financeira privada do Patrimonium, construída com Fastify, TypeScript strict, PostgreSQL e Drizzle ORM.

## Tecnologias

- Node.js 24
- Fastify
- Drizzle ORM
- PostgreSQL
- Zod
- Argon2
- JWT
- Socket.io
- Winston
- Swagger/OpenAPI
- Vitest
- Docker
- npm

## Desenvolvimento

```bash
npm install
cp .env.example .env
npm run db:migrate
npm run dev
```

## Deploy na Render via GHCR

O workflow `.github/workflows/deploy.yml` chama o pipeline compartilhado, que constrói a imagem Docker para `linux/amd64`, publica `ghcr.io/dhomini-pereira/patrimonium-api` com as tags `latest` e `sha-<commit>`, e solicita à Render o deploy da tag imutável daquele commit.

Configure o secret `RENDER_DEPLOY_HOOK_URL` no repositório GitHub com o deploy hook do serviço Render. Como o pacote GHCR é privado por padrão, crie na Render uma credencial de registro chamada `patrimonium-api-ghcr`, usando seu usuário GitHub e um Personal Access Token com permissão `read:packages`; o nome deve corresponder ao `render.yaml`. Alternativamente, torne o pacote público e remova `image.creds` do Blueprint.

O Blueprint gera `JWT_SECRET` e `JWT_REFRESH_SECRET`; informe `DATABASE_URL` de um PostgreSQL acessível pela Render e `CORS_ORIGIN` com a origem HTTPS do frontend, por exemplo `https://patrimonium-web.pages.dev`. Após o primeiro deploy, aplique as migrações no container com `node dist/shared/database/migrate.js` antes de usar a API.

A Render executa o servidor HTTP e Socket.IO no mesmo container. A URL pública do serviço serve tanto para a API quanto para o WebSocket. O workflow reutilizável está em `infrastructure/.github/workflows/deploy-backend.yaml`.

`npm run db:migrate` aplica as migrações em uma transação e registra cada versão em `schema_migrations`. Tabelas incompatíveis da instalação legada são preservadas com o prefixo `legacy_`; categorias compatíveis são copiadas para o schema atual.

Com Docker Desktop ativo:

```bash
docker compose up --build
```

## Scripts

```bash
npm run build
npm test
npm run db:migrate
npm run db:reset
npm run db:generate
npm run db:push
```

`npm run db:reset` apaga e recria todo o schema `public` e seus dados. Por segurança, só funciona com `DATABASE_URL` apontando para `localhost/patrimonium_db` e confirmação explícita:

```powershell
$env:PATRIMONIUM_RESET_CONFIRM = "patrimonium_db"
npm run db:reset
Remove-Item Env:\PATRIMONIUM_RESET_CONFIRM
```

Use somente quando puder perder todos os dados locais.

## Documentação

Após iniciar a API:

- Health: `http://localhost:3333/health`
- Swagger: `http://localhost:3333/docs`

## Modelo financeiro

O sistema utiliza um único `Meu Saldo` familiar armazenado em `balance_state` e atualizado por um ledger append-only em `balance_ledger`.

- Receitas confirmadas aumentam Meu Saldo.
- Despesas confirmadas reduzem Meu Saldo.
- Movimentos planejados não alteram Meu Saldo.
- Compras no cartão não alteram Meu Saldo imediatamente.
- Pagamentos de fatura reduzem Meu Saldo uma vez e não duplicam as compras.
- Metas e avaliações patrimoniais não alteram Meu Saldo automaticamente.

`GET /api/v1/transactions?month=AAAA-MM` retorna os lançamentos do mês junto às parcelas de cartão e às ocorrências previstas das assinaturas ativas. As parcelas vêm de `card_installments` e mantêm seu número/total; assinaturas são projetadas pela periodicidade a partir de `next_charge_on`, sem criar linhas em `transactions`. Compras no cartão são representadas pelas parcelas, evitando repetir o valor total da compra.

Sessões web e mobile usam refresh tokens com validade deslizante de sete dias. Cada renovação rotaciona o refresh token e estende a validade da sessão; a sessão expira após sete dias sem renovação.

## Resumo analítico

- `GET /api/v1/analytics/overview` inclui, além do resumo do mês, despesas planejadas com vencimento nos próximos 30 dias em `upcomingCommitments`.
- `GET /api/v1/analytics/cashflow?months=12` retorna até 12 períodos mensais com receitas/despesas confirmadas, valores planejados e saldo histórico ao fim de cada mês. O saldo histórico é reconstruído a partir das variações registradas no ledger.
- `GET /api/v1/transactions?month=AAAA-MM` também inclui recorrências em dia útil e parcelas de bens. A previsão web parte do saldo confirmado e soma somente compromissos planejados com data atual ou futura, evitando contar lançamentos já confirmados novamente.
- `GET /api/v1/market-quotes` retorna Bitcoin, MXRF11 e USD convertidos para BRL, com cache de 60 segundos.

Metas (`/api/v1/goals`), bens (`/api/v1/assets`), investimentos (`/api/v1/investments`) e dívidas (`/api/v1/debt`) são registros manuais. Assinaturas (`/api/v1/subscriptions`) geram somente projeções visuais; não existe geração automática de transações recorrentes.

Ao cadastrar um bem com `installmentPlan` (`amount`, `count` e `firstDueOn`), a API cria as parcelas mensais como transações de despesa planejadas vinculadas ao bem. Elas aparecem em `/api/v1/transactions?month=AAAA-MM` sem alterar o saldo confirmado.

## Cadastro e Núcleo Familiar

O cadastro sem `familyId` cria um espaço pessoal, sem vincular a conta a outra família. A afiliação é feita depois do login:

- `POST /api/v1/family/invitations` cria um convite de uso único, válido por 24 horas.
- `POST /api/v1/family/affiliations` recebe `{ "code": "..." }` e vincula a conta ao núcleo do convite.
- Cada Núcleo Familiar pode ter até duas contas. A conta que vai se vincular precisa estar em um espaço pessoal sem dados financeiros.
- A migração `0004_family_invitations` é aplicada por `npm run db:migrate`.

O campo `familyId` no cadastro permanece disponível para compatibilidade com clientes existentes; o app mobile não o solicita nem o envia.
