import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
}));

vi.mock('../src/shared/database/client', () => {
  const fakeSql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.reduce(
      (result, part, index) => result + part + (index < values.length ? `$${index + 1}` : ''),
      '',
    );
    return mocks.execute(query, values);
  };
  return { sql: fakeSql };
});

vi.mock('../src/shared/auth/middleware', () => ({
  requireAuth: async (request: {
    auth: { userId: string; familyId: string; sessionId: string };
  }) => {
    request.auth = {
      userId: '33333333-3333-4333-8333-333333333333',
      familyId: '11111111-1111-4111-8111-111111111111',
      sessionId: '44444444-4444-4444-8444-444444444444',
    };
  },
}));

import { analyticsRoutes } from '../src/modules/analytics/routes';

describe('rotas analíticas', () => {
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = Fastify();
    await app.register(analyticsRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('retorna a série mensal agregada para o período solicitado', async () => {
    const rows = [
      {
        month: '2026-09-01',
        confirmed_income: '5000.00',
        confirmed_expenses: '3500.00',
        planned_commitments: '450.00',
        planned_expenses: '450.00',
        planned_income: '0.00',
        upcoming_planned_income: '0.00',
        upcoming_planned_expenses: '450.00',
        closing_balance: '12000.00',
      },
    ];
    mocks.execute.mockResolvedValueOnce(rows);

    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/analytics/cashflow?months=4',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual(rows);
    expect(mocks.execute.mock.calls[0][1]).toEqual([
      3,
      '11111111-1111-4111-8111-111111111111',
      '11111111-1111-4111-8111-111111111111',
    ]);
    expect(mocks.execute.mock.calls[0][0]).toContain(
      "NOW() AT TIME ZONE 'America/Sao_Paulo'",
    );
    expect(mocks.execute.mock.calls[0][0]).not.toContain('CURRENT_DATE');
  });

  it('rejeita períodos fora do intervalo permitido sem consultar o banco', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/analytics/cashflow?months=13',
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('VALIDATION_ERROR');
    expect(mocks.execute).not.toHaveBeenCalled();
  });
});
