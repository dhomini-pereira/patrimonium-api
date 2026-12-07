import type { FastifyInstance } from 'fastify';
import { sql } from '../../shared/database/client';
import { requireAuth } from '../../shared/auth/middleware';

export async function balanceRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAuth);

  app.get('/api/v1/balance', async (request, reply) => {
    const [balance] = await sql`
      SELECT confirmed_balance::text, version, updated_at
      FROM balance_state
      WHERE family_id = ${request.auth.familyId}
    `;
    return balance ? reply.send({ data: balance }) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Saldo não encontrado.' } });
  });

  app.get('/api/v1/balance/ledger', async (request, reply) => {
    const rows = await sql`
      SELECT id, kind, amount_delta::text, balance_after::text, description, occurred_at, created_at
      FROM balance_ledger
      WHERE family_id = ${request.auth.familyId}
      ORDER BY occurred_at DESC, created_at DESC
      LIMIT 500
    `;
    return reply.send({ data: rows });
  });
}
