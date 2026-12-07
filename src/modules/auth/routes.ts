import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import argon2 from 'argon2';
import { sql } from '../../shared/database/client';
import { createAccessToken, createRefreshToken, hashRefreshToken } from '../../shared/auth/jwt';
import { requireAuth } from '../../shared/auth/middleware';
import { revokeSessionSockets } from '../../shared/realtime';

const registerSchema = z.object({
  name: z.string().trim().min(2).max(255),
  email: z.email().max(255),
  password: z.string().min(8).max(128),
  familyId: z.uuid({
    error: 'Informe o ID da família no formato UUID. Códigos de convite devem ser usados após o cadastro.',
  }).optional(),
});

const loginSchema = z.object({
  email: z.email(),
  password: z.string().min(1).max(128),
});
const sessionLifetimeDays = 7;

function unauthorized(message = 'Credenciais inválidas.') {
  return { error: { code: 'UNAUTHORIZED', message } };
}

export async function authRoutes(app: FastifyInstance): Promise<void> {
  app.post('/api/v1/auth/register', async (request, reply) => {
    const parsed = registerSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } });

    const passwordHash = await argon2.hash(parsed.data.password);
    try {
      const result = await sql.begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${parsed.data.email}))`;
        let familyId = parsed.data.familyId;
        if (!familyId) {
          const [family] = await tx<{ id: string }[]>`
            INSERT INTO families (name) VALUES ('Núcleo Familiar') RETURNING id
          `;
          familyId = family.id;
          await tx`INSERT INTO family_preferences (family_id) VALUES (${familyId})`;
          await tx`INSERT INTO balance_state (family_id) VALUES (${familyId})`;
        } else {
          const [family] = await tx<{ id: string }[]>`
            SELECT id FROM families WHERE id = ${familyId} AND status = 'active' FOR UPDATE
          `;
          if (!family) throw new Error('FAMILY_NOT_FOUND');
          const [{ count }] = await tx<{ count: number }[]>`
            SELECT COUNT(*)::int AS count FROM users WHERE family_id = ${familyId} AND deleted_at IS NULL
          `;
          if (count >= 2) throw new Error('ACCOUNT_LIMIT');
        }

        const [existing] = await tx<{ id: string }[]>`SELECT id FROM users WHERE email = ${parsed.data.email}`;
        if (existing) throw new Error('EMAIL_EXISTS');

        const [user] = await tx<{ id: string; name: string; email: string }[]>`
          INSERT INTO users (family_id, name, email, password_hash)
          VALUES (${familyId}, ${parsed.data.name}, ${parsed.data.email}, ${passwordHash})
          RETURNING id, name, email
        `;
        return { user, familyId: familyId as string };
      });

      return await createSession(reply, result.user.id, result.familyId, request.headers['user-agent'] ?? 'unknown');
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (message === 'FAMILY_NOT_FOUND') return reply.code(404).send({ error: { code: 'FAMILY_NOT_FOUND', message: 'Família não encontrada.' } });
      if (message === 'ACCOUNT_LIMIT') return reply.code(409).send({ error: { code: 'ACCOUNT_LIMIT', message: 'A família já possui duas contas.' } });
      if (message === 'EMAIL_EXISTS') return reply.code(409).send({ error: { code: 'EMAIL_EXISTS', message: 'Este e-mail já está cadastrado.' } });
      throw error;
    }
  });

  app.post('/api/v1/auth/login', async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } });

    const [user] = await sql<{ id: string; family_id: string; password_hash: string; name: string; email: string }[]>`
      SELECT id, family_id, password_hash, name, email
      FROM users
      WHERE email = ${parsed.data.email} AND deleted_at IS NULL
    `;
    if (!user || !(await argon2.verify(user.password_hash, parsed.data.password))) {
      return reply.code(401).send(unauthorized());
    }
    return await createSession(reply, user.id, user.family_id, request.headers['user-agent'] ?? 'unknown');
  });

  app.post('/api/v1/auth/refresh', async (request, reply) => {
    const parsed = z.object({ refreshToken: z.string().min(20) }).safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR' } });

    const tokenHash = hashRefreshToken(parsed.data.refreshToken);
    const [stored] = await sql<{ id: string; session_id: string; user_id: string; family_id: string; expires_at: Date; revoked_at: Date | null }[]>`
      SELECT id, session_id, user_id, family_id, expires_at, revoked_at
      FROM refresh_tokens
      WHERE token_hash = ${tokenHash}
    `;
    if (!stored || stored.revoked_at || stored.expires_at <= new Date()) {
      return reply.code(401).send(unauthorized('Refresh token inválido ou expirado.'));
    }

    const [session] = await sql<{
      revoked_at: Date | null;
      expires_at: Date;
      deleted_at: Date | null;
      family_id: string;
      family_status: string;
    }[]>`
      SELECT s.revoked_at, s.expires_at, u.deleted_at, u.family_id, f.status AS family_status
      FROM auth_sessions s
      JOIN users u ON u.id = s.user_id
      JOIN families f ON f.id = u.family_id
      WHERE s.id = ${stored.session_id} AND s.user_id = ${stored.user_id}
    `;
    if (
      !session ||
      session.revoked_at ||
      session.expires_at <= new Date() ||
      session.deleted_at ||
      session.family_id !== stored.family_id ||
      session.family_status !== 'active'
    ) {
      return reply.code(401).send(unauthorized('Sessão revogada ou expirada.'));
    }

    const newRefreshToken = createRefreshToken();
    await sql.begin(async (tx) => {
      await tx`UPDATE refresh_tokens SET revoked_at = NOW(), rotated_at = NOW(), replaced_by = gen_random_uuid() WHERE id = ${stored.id}`;
      await tx`
        INSERT INTO refresh_tokens (session_id, user_id, family_id, token_hash, expires_at)
        VALUES (${stored.session_id}, ${stored.user_id}, ${stored.family_id}, ${hashRefreshToken(newRefreshToken)}, NOW() + (${sessionLifetimeDays} * interval '1 day'))
      `;
      await tx`
        UPDATE auth_sessions
        SET expires_at = NOW() + (${sessionLifetimeDays} * interval '1 day')
        WHERE id = ${stored.session_id} AND revoked_at IS NULL
      `;
    });

    const [user] = await sql<{ id: string; name: string; email: string }[]>`
      SELECT id, name, email FROM users WHERE id = ${stored.user_id} AND deleted_at IS NULL
    `;
    if (!user) return reply.code(401).send(unauthorized());

    return reply.send({
      user,
      accessToken: createAccessToken({ sub: stored.user_id, familyId: stored.family_id, sessionId: stored.session_id }),
      refreshToken: newRefreshToken,
    });
  });

  app.post('/api/v1/auth/logout', { preHandler: requireAuth }, async (request, reply) => {
    await sql`UPDATE auth_sessions SET revoked_at = NOW() WHERE id = ${request.auth.sessionId}`;
    await sql`UPDATE refresh_tokens SET revoked_at = NOW() WHERE session_id = ${request.auth.sessionId}`;
    revokeSessionSockets(request.auth.sessionId);
    return reply.code(204).send();
  });

  app.get('/api/v1/auth/me', { preHandler: requireAuth }, async (request, reply) => {
    const [user] = await sql<{ id: string; name: string; email: string }[]>`
      SELECT id, name, email FROM users WHERE id = ${request.auth.userId} AND deleted_at IS NULL
    `;
    return user ? reply.send({ user, familyId: request.auth.familyId }) : reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Usuário não encontrado.' } });
  });
}

async function createSession(reply: FastifyReply, userId: string, familyId: string, deviceName: string) {
  const [session] = await sql<{ id: string }[]>`
    INSERT INTO auth_sessions (user_id, device_name, expires_at)
    VALUES (${userId}, ${deviceName.slice(0, 100)}, NOW() + (${sessionLifetimeDays} * interval '1 day'))
    RETURNING id
  `;
  const refreshToken = createRefreshToken();
  await sql`
    INSERT INTO refresh_tokens (session_id, user_id, family_id, token_hash, expires_at)
    VALUES (${session.id}, ${userId}, ${familyId}, ${hashRefreshToken(refreshToken)}, NOW() + (${sessionLifetimeDays} * interval '1 day'))
  `;
  const [user] = await sql<{ id: string; name: string; email: string }[]>`
    SELECT id, name, email FROM users WHERE id = ${userId}
  `;
  return reply.code(201).send({
    user,
    familyId,
    accessToken: createAccessToken({ sub: userId, familyId, sessionId: session.id }),
    refreshToken,
  });
}
