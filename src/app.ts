import 'reflect-metadata';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import { authRoutes } from './modules/auth/routes';
import { balanceRoutes } from './modules/balance/routes';
import { transactionRoutes } from './modules/transactions/routes';
import { transactionRecurrenceRoutes } from './modules/transaction-recurrences/routes';
import { creditCardRoutes } from './modules/credit-cards/routes';
import { planningRoutes } from './modules/planning/routes';
import { wealthRoutes } from './modules/wealth/routes';
import { analyticsRoutes } from './modules/analytics/routes';
import { familyRoutes } from './modules/family/routes';
import { marketQuoteRoutes } from './modules/market-quotes/routes';
import { getCorsOrigins } from './shared/config/cors';
import { env } from './shared/config/env';
import { logger } from './shared/logger';
import { emitFamilyUpdate } from './shared/realtime';

export async function buildApp() {
  const app = Fastify({ logger: false });

  await app.register(helmet);
  await app.register(cors, {
    origin: getCorsOrigins(env.CORS_ORIGIN, env.NODE_ENV),
    credentials: true,
  });
  await app.register(rateLimit, { max: 200, timeWindow: '1 minute' });
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'Patrimonium API', version: '2.0.0' },
      servers: [{ url: `http://localhost:${env.PORT}` }],
    },
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });

  app.setErrorHandler((error, request, reply) => {
    const statusCodeValue = error && typeof error === 'object' && 'statusCode' in error
      ? (error as { statusCode?: unknown }).statusCode
      : undefined;
    const statusCode = typeof statusCodeValue === 'number' ? statusCodeValue : 500;
    const message = error instanceof Error ? error.message : 'Erro interno.';
    logger.error('request_failed', {
      method: request.method,
      url: request.url,
      statusCode,
      message,
      correlationId: request.id,
    });
    return reply.code(statusCode).send({
      error: {
        code: statusCode < 500 ? 'REQUEST_ERROR' : 'INTERNAL_ERROR',
        message: statusCode < 500 ? message : 'Erro interno.',
      },
    });
  });

  app.addHook('onResponse', (request, reply, done) => {
    const changedMethods = ['POST', 'PUT', 'PATCH', 'DELETE'];
    const familyId = request.auth?.familyId;
    if (familyId && changedMethods.includes(request.method) && reply.statusCode < 400) {
      emitFamilyUpdate(familyId);
    }
    done();
  });

  const healthCheck = async () => ({ status: 'ok', timestamp: new Date().toISOString() });
  app.get('/health', healthCheck);
  app.get('/api/health', healthCheck);
  await app.register(authRoutes);
  await app.register(familyRoutes);
  await app.register(balanceRoutes);
  await app.register(transactionRoutes);
  await app.register(transactionRecurrenceRoutes);
  await app.register(creditCardRoutes);
  await app.register(planningRoutes);
  await app.register(wealthRoutes);
  await app.register(analyticsRoutes);
  await app.register(marketQuoteRoutes);

  return app;
}
