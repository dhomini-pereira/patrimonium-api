import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from '../../shared/database/client';
import { requireAuth } from '../../shared/auth/middleware';

const money = z.string().regex(/^\d+(?:\.\d{1,2})?$/);

export async function planningRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAuth);

  app.get('/api/v1/subscriptions', async (request, reply) => {
    const rows = await sql`SELECT * FROM subscriptions WHERE family_id = ${request.auth.familyId} ORDER BY next_charge_on`;
    return reply.send({ data: rows });
  });
  app.post('/api/v1/subscriptions', async (request, reply) => {
    const schema = z.object({
      name: z.string().min(1).max(255),
      amount: money,
      periodicity: z.enum(['monthly', 'yearly', 'weekly']),
      nextChargeOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR' } });
    const [row] = await sql`
      INSERT INTO subscriptions (family_id, name, amount, periodicity, next_charge_on)
      VALUES (${request.auth.familyId}, ${parsed.data.name}, ${parsed.data.amount}, ${parsed.data.periodicity}, ${parsed.data.nextChargeOn})
      RETURNING *
    `;
    return reply.code(201).send({ data: row });
  });
  app.patch('/api/v1/subscriptions/:id', async (request, reply) => {
    const params = z.object({ id: z.uuid() }).safeParse(request.params);
    const body = z.object({
      status: z.enum(['active', 'paused', 'cancelled']),
    }).safeParse(request.body);
    if (!params.success || !body.success) {
      return reply.code(400).send({ error: { code: 'VALIDATION_ERROR' } });
    }

    const [row] = await sql`
      UPDATE subscriptions
      SET status = ${body.data.status},
          paused_at = CASE
            WHEN ${body.data.status} = 'paused' THEN COALESCE(paused_at, NOW())
            ELSE NULL
          END,
          cancelled_at = CASE
            WHEN ${body.data.status} = 'cancelled' THEN COALESCE(cancelled_at, NOW())
            ELSE NULL
          END
      WHERE id = ${params.data.id} AND family_id = ${request.auth.familyId}
      RETURNING *
    `;
    if (!row) {
      return reply.code(404).send({
        error: { code: 'NOT_FOUND', message: 'Assinatura não encontrada.' },
      });
    }
    return reply.send({ data: row });
  });

  app.get('/api/v1/calendar', async (request, reply) => {
    const rows = await sql`
      SELECT * FROM calendar_events
      WHERE family_id = ${request.auth.familyId}
      ORDER BY starts_on
    `;
    return reply.send({ data: rows });
  });
  app.post('/api/v1/calendar/events', async (request, reply) => {
    const schema = z.object({
      title: z.string().min(1).max(255),
      description: z.string().max(2000).optional(),
      eventType: z.enum(['reminder', 'due', 'invoice', 'installment', 'subscription', 'goal', 'commitment']),
      startsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      endsOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR' } });
    const [row] = await sql`
      INSERT INTO calendar_events (
        family_id, created_by, title, description, event_type, starts_on, ends_on
      ) VALUES (
        ${request.auth.familyId}, ${request.auth.userId}, ${parsed.data.title},
        ${parsed.data.description ?? null}, ${parsed.data.eventType}, ${parsed.data.startsOn}, ${parsed.data.endsOn ?? null}
      ) RETURNING *
    `;
    return reply.code(201).send({ data: row });
  });
}
