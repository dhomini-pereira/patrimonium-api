import { Server as SocketServer } from 'socket.io';
import { buildApp } from './app';
import { env } from './shared/config/env';
import { logger } from './shared/logger';
import { verifyAccessToken } from './shared/auth/jwt';
import { attachRealtimeServer } from './shared/realtime';
import { sql } from './shared/database/client';
import { getCorsOrigins } from './shared/config/cors';

async function start(): Promise<void> {
  const app = await buildApp();
  const io = new SocketServer(app.server, {
    cors: { origin: getCorsOrigins(env.CORS_ORIGIN, env.NODE_ENV), credentials: true },
  });
  attachRealtimeServer(io);

  io.use(async (socket, next) => {
    try {
      const token = typeof socket.handshake.auth.token === 'string' ? socket.handshake.auth.token : '';
      const claims = verifyAccessToken(token);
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
      if (!session) throw new Error('UNAUTHORIZED');
      socket.data.auth = claims;
      next();
    } catch {
      next(new Error('UNAUTHORIZED'));
    }
  });
  io.on('connection', (socket) => {
    const auth = socket.data.auth as { familyId: string; sub: string; sessionId: string } | undefined;
    if (!auth) return;
    socket.join(`family:${auth.familyId}`);
    socket.join(`user:${auth.sub}`);
    socket.join(`session:${auth.sessionId}`);
  });

  await app.listen({ port: env.PORT, host: '0.0.0.0' });
  logger.info('Patrimonium API started', { httpPort: env.PORT });
}

void start();
