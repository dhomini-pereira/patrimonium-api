import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from '../../shared/database/client';
import { requireAuth } from '../../shared/auth/middleware';

const money = z.string().regex(/^\d+(?:\.\d{1,2})?$/);

export async function wealthRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAuth);

  app.get('/api/v1/goals', async (request, reply) => {
    const rows = await sql`SELECT * FROM goals WHERE family_id = ${request.auth.familyId} ORDER BY created_at DESC`;
    return reply.send({ data: rows });
  });
  app.post('/api/v1/goals', async (request, reply) => {
    const schema = z.object({
      name: z.string().min(1).max(255),
      targetAmount: money,
      deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      icon: z.string().max(50).optional(),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR' } });
    const [row] = await sql`
      INSERT INTO goals (family_id, name, target_amount, deadline, icon)
      VALUES (${request.auth.familyId}, ${parsed.data.name}, ${parsed.data.targetAmount}, ${parsed.data.deadline ?? null}, ${parsed.data.icon ?? null})
      RETURNING *
    `;
    return reply.code(201).send({ data: row });
  });

  app.post('/api/v1/goals/:id/contributions', async (request, reply) => {
    const params = z.object({ id: z.uuid() }).safeParse(request.params);
    const body = z.object({
      amount: money,
      contributedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      transactionId: z.uuid().optional(),
    }).safeParse(request.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR' } });

    const result = await sql.begin(async (tx) => {
      const [goal] = await tx<{ id: string }[]>`
        SELECT id FROM goals WHERE id = ${params.data.id} AND family_id = ${request.auth.familyId} FOR UPDATE
      `;
      if (!goal) throw new Error('NOT_FOUND');
      await tx`
        INSERT INTO goal_contributions (goal_id, family_id, transaction_id, amount, contributed_on, contributed_by)
        VALUES (${goal.id}, ${request.auth.familyId}, ${body.data.transactionId ?? null}, ${body.data.amount}, ${body.data.contributedOn}, ${request.auth.userId})
      `;
      const [updated] = await tx<{ id: string }[]>`
        UPDATE goals
        SET current_amount = current_amount + ${body.data.amount},
            status = CASE
              WHEN current_amount + ${body.data.amount} >= target_amount THEN 'completed'
              ELSE status
            END,
            updated_at = NOW()
        WHERE id = ${goal.id} RETURNING id
      `;
      return updated;
    }).catch((error: unknown) => error instanceof Error && error.message === 'NOT_FOUND' ? null : Promise.reject(error));
    if (!result) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Meta não encontrada.' } });
    return reply.code(201).send({ data: result });
  });

  app.get('/api/v1/assets', async (request, reply) => {
    const rows = await sql`SELECT * FROM assets WHERE family_id = ${request.auth.familyId} ORDER BY name`;
    return reply.send({ data: rows });
  });
  app.post('/api/v1/assets', async (request, reply) => {
    const schema = z.object({
      name: z.string().min(1).max(255),
      category: z.string().min(1).max(50),
      acquisitionDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
      acquisitionCost: money.optional(),
      currentValue: money,
      installmentPlan: z.object({
        amount: money,
        count: z.number().int().min(1).max(360),
        firstDueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      }).optional(),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR' } });
    const row = await sql.begin(async (tx) => {
      const [asset] = await tx`
        INSERT INTO assets (family_id, name, category, acquisition_date, acquisition_cost, current_value)
        VALUES (${request.auth.familyId}, ${parsed.data.name}, ${parsed.data.category},
                ${parsed.data.acquisitionDate ?? null}, ${parsed.data.acquisitionCost ?? null}, ${parsed.data.currentValue})
        RETURNING *
      `;
      const plan = parsed.data.installmentPlan;
      if (plan) {
        for (let index = 0; index < plan.count; index += 1) {
          await tx`
            INSERT INTO transactions (
              family_id, created_by, kind, status, source_type, source_id,
              installment_number, installments_count, description, amount,
              occurred_on, affects_balance, notes
            ) VALUES (
              ${request.auth.familyId}, ${request.auth.userId}, 'expense', 'planned',
              'asset_installment', ${asset.id},
              ${index + 1}, ${plan.count},
              ${`${parsed.data.name} · Parcela ${index + 1}/${plan.count}`},
              ${plan.amount},
              (${plan.firstDueOn}::date + (${index} * INTERVAL '1 month'))::date,
              false, ${parsed.data.name}
            )
          `;
        }
      }
      return asset;
    });
    return reply.code(201).send({ data: row });
  });

  app.get('/api/v1/investments', async (request, reply) => {
    const rows = await sql`SELECT * FROM investments WHERE family_id = ${request.auth.familyId} ORDER BY name`;
    return reply.send({ data: rows });
  });
  app.post('/api/v1/investments', async (request, reply) => {
    const schema = z.object({
      name: z.string().min(1).max(255),
      institution: z.string().max(100).optional(),
      kind: z.string().min(1).max(50),
      currentValue: money,
      contributionTotal: money.optional(),
      startedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR' } });
    const [row] = await sql`
      INSERT INTO investments (family_id, name, institution, kind, current_value, contribution_total, started_on)
      VALUES (${request.auth.familyId}, ${parsed.data.name}, ${parsed.data.institution ?? null},
              ${parsed.data.kind}, ${parsed.data.currentValue}, ${parsed.data.contributionTotal ?? '0'}, ${parsed.data.startedOn ?? null})
      RETURNING *
    `;
    return reply.code(201).send({ data: row });
  });

  app.get('/api/v1/debt', async (request, reply) => {
    const rows = await sql`SELECT * FROM debts WHERE family_id = ${request.auth.familyId} ORDER BY name`;
    return reply.send({ data: rows });
  });
  app.post('/api/v1/debt', async (request, reply) => {
    const schema = z.object({
      name: z.string().min(1).max(255),
      kind: z.string().min(1).max(50),
      principalAmount: money,
      currentBalance: money,
      interestRate: z.string().regex(/^\d+(?:\.\d{1,4})?$/).optional(),
      monthlyPayment: money.optional(),
      dueDay: z.number().int().min(1).max(31).optional(),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR' } });
    const [row] = await sql`
      INSERT INTO debts (family_id, name, kind, principal_amount, current_balance, interest_rate, monthly_payment, due_day)
      VALUES (${request.auth.familyId}, ${parsed.data.name}, ${parsed.data.kind}, ${parsed.data.principalAmount},
              ${parsed.data.currentBalance}, ${parsed.data.interestRate ?? null}, ${parsed.data.monthlyPayment ?? null}, ${parsed.data.dueDay ?? null})
      RETURNING *
    `;
    return reply.code(201).send({ data: row });
  });

  app.get('/api/v1/wealth', async (request, reply) => {
    const familyId = request.auth.familyId;
    const [assets] = await sql<{ total: string }[]>`SELECT COALESCE(SUM(current_value), 0)::text AS total FROM assets WHERE family_id = ${familyId}`;
    const [investments] = await sql<{ total: string }[]>`SELECT COALESCE(SUM(current_value), 0)::text AS total FROM investments WHERE family_id = ${familyId}`;
    const [debts] = await sql<{ total: string }[]>`SELECT COALESCE(SUM(current_balance), 0)::text AS total FROM debts WHERE family_id = ${familyId} AND status = 'active'`;
    const [balance] = await sql<{ confirmed_balance: string }[]>`SELECT confirmed_balance::text FROM balance_state WHERE family_id = ${familyId}`;
    const assetsTotal = assets.total;
    const investmentsTotal = investments.total;
    const debtsTotal = debts.total;
    const netWorth = await sql<{ value: string }[]>`
      SELECT (${assetsTotal}::numeric + ${investmentsTotal}::numeric - ${debtsTotal}::numeric)::text AS value
    `;
    return reply.send({
      data: {
        confirmedBalance: balance?.confirmed_balance ?? '0.00',
        assets: assetsTotal,
        investments: investmentsTotal,
        debts: debtsTotal,
        netWorth: netWorth[0].value,
      },
    });
  });
}
