import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
}));

vi.mock('../src/shared/database/client', () => {
  const run = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.reduce(
      (result, part, index) => result + part + (index < values.length ? `$${index + 1}` : ''),
      '',
    );
    return mocks.execute(query, values);
  };
  const fakeSql = Object.assign(run, {
    begin: async (callback: (transaction: typeof run) => Promise<unknown>) =>
      callback(run),
  });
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

import { wealthRoutes } from '../src/modules/wealth/routes';

describe('patrimônio financiado', () => {
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    vi.clearAllMocks();
    mocks.execute.mockImplementation((query: string) => {
      if (query.includes('INSERT INTO assets')) return Promise.resolve([{ id: 'asset-id' }]);
      if (query.includes('INSERT INTO transactions')) return Promise.resolve([]);
      throw new Error(`Consulta inesperada: ${query}`);
    });
    app = Fastify();
    await app.register(wealthRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('creates planned monthly transactions for every asset installment', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/assets',
      payload: {
        name: 'Carro',
        category: 'Veículos',
        currentValue: '150000.00',
        installmentPlan: {
          amount: '1500.00',
          count: 3,
          firstDueOn: '2027-01-31',
        },
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().data.id).toBe('asset-id');
    const installmentCalls = mocks.execute.mock.calls.filter(([query]) =>
      String(query).includes('INSERT INTO transactions'),
    );
    expect(installmentCalls).toHaveLength(3);
    expect(installmentCalls[0][0]).toContain("'planned'");
    expect(installmentCalls[0][0]).toContain("'asset_installment'");
    expect(installmentCalls[0][0]).toContain('INTERVAL');
    expect(installmentCalls.map(([, values]) => values)).toEqual(
      expect.arrayContaining([
        expect.arrayContaining(['Carro · Parcela 1/3', '1500.00', '2027-01-31', 0]),
        expect.arrayContaining(['Carro · Parcela 2/3', '1500.00', '2027-01-31', 1]),
        expect.arrayContaining(['Carro · Parcela 3/3', '1500.00', '2027-01-31', 2]),
      ]),
    );
  });

  it('rejects invalid installment counts without writing to the database', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/assets',
      payload: {
        name: 'Carro',
        category: 'Veículos',
        currentValue: '150000.00',
        installmentPlan: {
          amount: '1500.00',
          count: 0,
          firstDueOn: '2027-01-31',
        },
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('VALIDATION_ERROR');
    expect(mocks.execute).not.toHaveBeenCalled();
  });
});
