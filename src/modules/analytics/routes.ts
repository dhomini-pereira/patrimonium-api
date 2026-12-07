import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from '../../shared/database/client';
import { requireAuth } from '../../shared/auth/middleware';

export async function analyticsRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAuth);

  app.get('/api/v1/analytics/overview', async (request, reply) => {
    const familyId = request.auth.familyId;
    const [balance] = await sql<{ confirmed_balance: string }[]>`
      SELECT confirmed_balance::text FROM balance_state WHERE family_id = ${familyId}
    `;
    const [income] = await sql<{ total: string }[]>`
      SELECT COALESCE(SUM(amount), 0)::text AS total FROM transactions
      WHERE family_id = ${familyId} AND kind = 'income' AND status = 'confirmed' AND deleted_at IS NULL
        AND occurred_on >= date_trunc('month', NOW() AT TIME ZONE 'America/Sao_Paulo')::date
        AND occurred_on < (date_trunc('month', NOW() AT TIME ZONE 'America/Sao_Paulo') + interval '1 month')::date
    `;
    const [expense] = await sql<{ total: string }[]>`
      SELECT COALESCE(SUM(amount), 0)::text AS total FROM transactions
      WHERE family_id = ${familyId} AND kind = 'expense' AND status = 'confirmed' AND deleted_at IS NULL
      AND source_type <> 'invoice_payment'
        AND occurred_on >= date_trunc('month', NOW() AT TIME ZONE 'America/Sao_Paulo')::date
        AND occurred_on < (date_trunc('month', NOW() AT TIME ZONE 'America/Sao_Paulo') + interval '1 month')::date
    `;
    const [commitments] = await sql<{ total: string }[]>`
      SELECT COALESCE(SUM(amount), 0)::text AS total FROM transactions
      WHERE family_id = ${familyId} AND status = 'planned' AND deleted_at IS NULL
    `;
    const [upcomingCommitments] = await sql<{ total: string }[]>`
      SELECT COALESCE(SUM(amount), 0)::text AS total FROM transactions
      WHERE family_id = ${familyId}
        AND kind = 'expense'
        AND status = 'planned'
        AND deleted_at IS NULL
        AND occurred_on >= (NOW() AT TIME ZONE 'America/Sao_Paulo')::date
        AND occurred_on < (NOW() AT TIME ZONE 'America/Sao_Paulo')::date + interval '30 days'
    `;
    return reply.send({
      data: {
        confirmedBalance: balance?.confirmed_balance ?? '0.00',
        confirmedIncome: income.total,
        confirmedExpenses: expense.total,
        plannedCommitments: commitments.total,
        upcomingCommitments: upcomingCommitments.total,
      },
    });
  });

  app.get('/api/v1/analytics/cashflow', async (request, reply) => {
    const parsed = z.object({
      months: z.coerce.number().int().min(1).max(12).default(12),
    }).safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: 'Informe um período entre 1 e 12 meses.' } });
    }

    const rows = await sql`
      WITH periods AS (
        SELECT generate_series(
          date_trunc('month', NOW() AT TIME ZONE 'America/Sao_Paulo') - make_interval(months => ${parsed.data.months - 1}),
          date_trunc('month', NOW() AT TIME ZONE 'America/Sao_Paulo'),
          interval '1 month'
        )::date AS month
      )
      SELECT
        periods.month::text AS month,
        COALESCE(SUM(t.amount) FILTER (
          WHERE t.kind = 'income' AND t.status = 'confirmed'
        ), 0)::text AS confirmed_income,
        COALESCE(SUM(t.amount) FILTER (
          WHERE t.kind = 'expense'
            AND t.status = 'confirmed'
            AND t.source_type <> 'invoice_payment'
        ), 0)::text AS confirmed_expenses,
        COALESCE(SUM(t.amount) FILTER (
          WHERE t.status = 'planned'
        ), 0)::text AS planned_commitments,
        COALESCE(SUM(t.amount) FILTER (
          WHERE t.kind = 'expense' AND t.status = 'planned'
        ), 0)::text AS planned_expenses,
        COALESCE(SUM(t.amount) FILTER (
          WHERE t.kind = 'income' AND t.status = 'planned'
        ), 0)::text AS planned_income,
        COALESCE(SUM(t.amount) FILTER (
          WHERE t.kind = 'income'
            AND t.status = 'planned'
            AND t.occurred_on >= (NOW() AT TIME ZONE 'America/Sao_Paulo')::date
        ), 0)::text AS upcoming_planned_income,
        COALESCE(SUM(t.amount) FILTER (
          WHERE t.kind = 'expense'
            AND t.status = 'planned'
            AND t.occurred_on >= (NOW() AT TIME ZONE 'America/Sao_Paulo')::date
        ), 0)::text AS upcoming_planned_expenses,
        COALESCE((
          SELECT SUM(ledger.amount_delta)::text
          FROM balance_ledger ledger
          WHERE ledger.family_id = ${request.auth.familyId}
            AND ledger.occurred_at < (
              (periods.month + interval '1 month')::date::timestamp
              AT TIME ZONE 'America/Sao_Paulo'
            )
        ), '0.00') AS closing_balance
      FROM periods
      LEFT JOIN transactions t
        ON t.family_id = ${request.auth.familyId}
        AND t.status IN ('confirmed', 'planned')
        AND t.deleted_at IS NULL
        AND t.occurred_on >= periods.month
        AND t.occurred_on < (periods.month + interval '1 month')::date
      GROUP BY periods.month
      ORDER BY periods.month
    `;
    return reply.send({ data: rows });
  });

  app.get('/api/v1/financial-health', async (request, reply) => {
    const [row] = await sql`
      SELECT * FROM financial_health_scores
      WHERE family_id = ${request.auth.familyId}
      ORDER BY period_end DESC
      LIMIT 1
    `;
    return reply.send({
      data: row ?? {
        totalScore: null,
        indicators: {
          savingsCapacity: null,
          incomeCommitment: null,
          emergencyReserve: null,
          budgetOrganization: null,
          debtExposure: null,
        },
      },
    });
  });
}
