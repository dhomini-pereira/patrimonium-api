import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from '../../shared/database/client';
import { requireAuth } from '../../shared/auth/middleware';

const money = z.string().regex(/^\d+(?:\.\d{1,2})?$/).refine(
  (value) => Number(value) > 0,
  'O valor deve ser maior que zero.',
);

const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1900 || month < 1 || month > 12 || day < 1) return false;
  const date = new Date(Date.UTC(year, month - 1, day, 12));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() + 1 === month &&
    date.getUTCDate() === day;
});

export async function transactionRecurrenceRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAuth);

  app.get('/api/v1/transaction-recurrences', async (request, reply) => {
    const rows = await sql`
      SELECT *
      FROM transaction_recurrences
      WHERE family_id = ${request.auth.familyId}
      ORDER BY status, name
    `;
    return reply.send({ data: rows });
  });

  app.post('/api/v1/transaction-recurrences', async (request, reply) => {
    const parsed = z.object({
      name: z.string().trim().min(1).max(255),
      kind: z.enum(['income', 'expense']),
      amount: money,
      businessDayNumber: z.number().int().min(1).max(5),
      startsOn: dateKey,
      categoryId: z.uuid().optional(),
    }).safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } });
    }

    const [row] = await sql`
      INSERT INTO transaction_recurrences (
        family_id, created_by, category_id, name, kind, amount,
        business_day_number, starts_on
      ) VALUES (
        ${request.auth.familyId}, ${request.auth.userId}, ${parsed.data.categoryId ?? null},
        ${parsed.data.name}, ${parsed.data.kind}, ${parsed.data.amount},
        ${parsed.data.businessDayNumber}, ${parsed.data.startsOn}
      )
      RETURNING *
    `;
    return reply.code(201).send({ data: row });
  });

  app.patch('/api/v1/transaction-recurrences/:id', async (request, reply) => {
    const params = z.object({ id: z.uuid() }).safeParse(request.params);
    const body = z.object({ status: z.enum(['active', 'paused']) }).safeParse(request.body);
    if (!params.success || !body.success) {
      return reply.code(400).send({ error: { code: 'VALIDATION_ERROR' } });
    }

    const [row] = await sql`
      UPDATE transaction_recurrences
      SET status = ${body.data.status}, updated_at = NOW()
      WHERE id = ${params.data.id} AND family_id = ${request.auth.familyId}
      RETURNING *
    `;
    if (!row) {
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: 'Recorrência não encontrada.' },
      });
    }
    return reply.send({ data: row });
  });
}
