import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { sql } from '../../shared/database/client';
import { createAccessToken } from '../../shared/auth/jwt';
import { requireAuth } from '../../shared/auth/middleware';
import { emitFamilyUpdate, revokeUserSockets } from '../../shared/realtime';

const hashInvitation = (code: string): string => createHash('sha256').update(code).digest('hex');

export async function familyRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAuth);

  app.post('/api/v1/family/invitations', async (request, reply) => {
    const code = randomBytes(18).toString('base64url');
    const invitation = await sql.begin(async (tx) => {
      await tx`SELECT id FROM families WHERE id = ${request.auth.familyId} FOR UPDATE`;
      const [{ count }] = await tx<{ count: number }[]>`
        SELECT COUNT(*)::int AS count
        FROM users
        WHERE family_id = ${request.auth.familyId} AND deleted_at IS NULL
      `;
      if (count >= 2) return null;

      const [created] = await tx<{ expires_at: Date }[]>`
        INSERT INTO family_invitations (family_id, created_by, token_hash, expires_at)
        VALUES (${request.auth.familyId}, ${request.auth.userId}, ${hashInvitation(code)}, NOW() + interval '24 hours')
        RETURNING expires_at
      `;
      return created;
    });
    if (!invitation) {
      return reply.code(409).send({
        error: { code: 'ACCOUNT_LIMIT', message: 'Este Núcleo Familiar já possui duas contas.' },
      });
    }

    return reply.code(201).send({ data: { code, expiresAt: invitation.expires_at } });
  });

  app.post('/api/v1/family/affiliations', async (request, reply) => {
    const parsed = z.object({ code: z.string().min(20).max(64) }).safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: 'Informe um código de convite válido.' } });
    }

    const outcome = await sql.begin(async (tx) => {
      const [invitation] = await tx<{ id: string; family_id: string }[]>`
        SELECT i.id, i.family_id
        FROM family_invitations i
        JOIN families f ON f.id = i.family_id AND f.status = 'active'
        WHERE i.token_hash = ${hashInvitation(parsed.data.code)}
          AND i.redeemed_at IS NULL
          AND i.expires_at > NOW()
        FOR UPDATE OF i
      `;
      if (!invitation) return 'INVALID_INVITATION' as const;
      if (invitation.family_id === request.auth.familyId) return 'SAME_FAMILY' as const;

      await tx`
        SELECT id FROM families
        WHERE id IN (${request.auth.familyId}, ${invitation.family_id})
        ORDER BY id
        FOR UPDATE
      `;
      const [{ count: targetMembers }] = await tx<{ count: number }[]>`
        SELECT COUNT(*)::int AS count
        FROM users
        WHERE family_id = ${invitation.family_id} AND deleted_at IS NULL
      `;
      if (targetMembers >= 2) return 'ACCOUNT_LIMIT' as const;

      const [{ count: sourceMembers }] = await tx<{ count: number }[]>`
        SELECT COUNT(*)::int AS count
        FROM users
        WHERE family_id = ${request.auth.familyId} AND deleted_at IS NULL
      `;
      if (sourceMembers !== 1) return 'SOURCE_NOT_PERSONAL' as const;

      const [sourceData] = await tx<{ has_data: boolean }[]>`
        SELECT (
          EXISTS (SELECT 1 FROM transactions WHERE family_id = ${request.auth.familyId}) OR
          EXISTS (SELECT 1 FROM balance_ledger WHERE family_id = ${request.auth.familyId}) OR
          EXISTS (SELECT 1 FROM categories WHERE family_id = ${request.auth.familyId}) OR
          EXISTS (SELECT 1 FROM credit_cards WHERE family_id = ${request.auth.familyId}) OR
          EXISTS (SELECT 1 FROM card_purchases WHERE family_id = ${request.auth.familyId}) OR
          EXISTS (SELECT 1 FROM card_invoices WHERE family_id = ${request.auth.familyId}) OR
          EXISTS (SELECT 1 FROM invoice_payments WHERE family_id = ${request.auth.familyId}) OR
          EXISTS (SELECT 1 FROM subscriptions WHERE family_id = ${request.auth.familyId}) OR
          EXISTS (SELECT 1 FROM calendar_events WHERE family_id = ${request.auth.familyId}) OR
          EXISTS (SELECT 1 FROM goals WHERE family_id = ${request.auth.familyId}) OR
          EXISTS (SELECT 1 FROM assets WHERE family_id = ${request.auth.familyId}) OR
          EXISTS (SELECT 1 FROM investments WHERE family_id = ${request.auth.familyId}) OR
          EXISTS (SELECT 1 FROM debts WHERE family_id = ${request.auth.familyId}) OR
          EXISTS (SELECT 1 FROM wealth_snapshots WHERE family_id = ${request.auth.familyId}) OR
          EXISTS (SELECT 1 FROM financial_health_scores WHERE family_id = ${request.auth.familyId}) OR
          EXISTS (SELECT 1 FROM audit_logs WHERE family_id = ${request.auth.familyId}) OR
          EXISTS (
            SELECT 1 FROM balance_state
            WHERE family_id = ${request.auth.familyId} AND confirmed_balance <> 0
          )
        ) AS has_data
      `;
      if (sourceData.has_data) return 'SOURCE_NOT_EMPTY' as const;

      await tx`
        UPDATE users SET family_id = ${invitation.family_id}, updated_at = NOW()
        WHERE id = ${request.auth.userId}
      `;
      await tx`
        UPDATE family_invitations SET redeemed_at = NOW()
        WHERE id = ${invitation.id}
      `;
      await tx`
        UPDATE auth_sessions SET revoked_at = NOW()
        WHERE user_id = ${request.auth.userId} AND id <> ${request.auth.sessionId}
      `;
      await tx`
        UPDATE refresh_tokens SET revoked_at = NOW()
        WHERE user_id = ${request.auth.userId} AND session_id <> ${request.auth.sessionId}
      `;
      await tx`
        UPDATE refresh_tokens SET family_id = ${invitation.family_id}
        WHERE user_id = ${request.auth.userId}
          AND session_id = ${request.auth.sessionId}
          AND revoked_at IS NULL
      `;
      await tx`DELETE FROM balance_state WHERE family_id = ${request.auth.familyId}`;
      await tx`DELETE FROM family_preferences WHERE family_id = ${request.auth.familyId}`;
      await tx`DELETE FROM families WHERE id = ${request.auth.familyId}`;

      return 'AFFILIATED' as const;
    });

    if (outcome !== 'AFFILIATED') {
      const messages = {
        INVALID_INVITATION: { status: 404, code: 'INVITATION_NOT_FOUND', message: 'O convite é inválido, expirou ou já foi usado.' },
        SAME_FAMILY: { status: 409, code: 'ALREADY_IN_FAMILY', message: 'Esta conta já pertence a esse Núcleo Familiar.' },
        ACCOUNT_LIMIT: { status: 409, code: 'ACCOUNT_LIMIT', message: 'Este Núcleo Familiar já possui duas contas.' },
        SOURCE_NOT_PERSONAL: { status: 409, code: 'SOURCE_NOT_PERSONAL', message: 'A afiliação está disponível apenas para um espaço pessoal.' },
        SOURCE_NOT_EMPTY: { status: 409, code: 'SOURCE_NOT_EMPTY', message: 'Antes de se afiliar, remova os dados financeiros do espaço pessoal.' },
      }[outcome];
      return reply.code(messages.status).send({
        error: { code: messages.code, message: messages.message },
      });
    }

    const [membership] = await sql<{ family_id: string }[]>`
      SELECT family_id FROM users WHERE id = ${request.auth.userId}
    `;
    revokeUserSockets(request.auth.userId);
    emitFamilyUpdate(membership.family_id);
    return reply.send({
      data: {
        familyId: membership.family_id,
        accessToken: createAccessToken({
          sub: request.auth.userId,
          familyId: membership.family_id,
          sessionId: request.auth.sessionId,
        }),
      },
    });
  });
}
