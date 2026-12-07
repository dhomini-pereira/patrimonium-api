import type { FastifyReply, FastifyRequest } from 'fastify';
import { sql } from '../database/client';
import { verifyAccessToken } from './jwt';

declare module 'fastify' {
  interface FastifyRequest {
    auth: {
      userId: string;
      familyId: string;
      sessionId: string;
    };
  }
}

export async function requireAuth(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  const authorization = request.headers.authorization;
  if (!authorization?.startsWith('Bearer ')) {
    return reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'Autenticação necessária.' } });
  }

  let claims: ReturnType<typeof verifyAccessToken>;
  try {
    claims = verifyAccessToken(authorization.slice(7));
  } catch {
    return reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'Sessão inválida ou expirada.' } });
  }

  const [session] = await sql`
    SELECT s.id
    FROM auth_sessions s
    JOIN users u ON u.id = s.user_id
    JOIN families f ON f.id = u.family_id
    WHERE s.id = ${claims.sessionId}
      AND s.user_id = ${claims.sub}
      AND u.family_id = ${claims.familyId}
      AND f.status = 'active'
      AND u.deleted_at IS NULL
      AND s.revoked_at IS NULL
      AND s.expires_at > NOW()
  `;
  if (!session) {
    return reply.code(401).send({ error: { code: 'UNAUTHORIZED', message: 'Sessão revogada ou expirada.' } });
  }

  request.auth = { userId: claims.sub, familyId: claims.familyId, sessionId: claims.sessionId };
}
