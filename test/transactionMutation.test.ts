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
    begin: async (callback: (transaction: typeof run) => Promise<unknown>) => callback(run),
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

import { transactionRoutes } from '../src/modules/transactions/routes';

describe('edição e exclusão de lançamentos manuais', () => {
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = Fastify();
    await app.register(transactionRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('edita lançamento manual planejado sem movimentar o saldo', async () => {
    mocks.execute
      .mockResolvedValueOnce([{
        id: '22222222-2222-4222-8222-222222222222',
        source_type: 'manual',
        kind: 'expense',
        status: 'planned',
        amount: '100.00',
        description: 'Conta antiga',
        occurred_on: '2026-12-01',
        category_id: null,
        notes: null,
        affects_balance: false,
      }])
      .mockResolvedValueOnce([{
        id: '22222222-2222-4222-8222-222222222222',
        description: 'Conta atualizada',
        amount: '125.00',
        status: 'planned',
      }]);

    const response = await app.inject({
      method: 'PATCH',
      url: '/api/v1/transactions/22222222-2222-4222-8222-222222222222',
      payload: { description: 'Conta atualizada', amount: '125.00' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.description).toBe('Conta atualizada');
    expect(mocks.execute).toHaveBeenCalledTimes(2);
    expect(mocks.execute.mock.calls[1][0]).toContain('UPDATE transactions');
  });

  it('não permite editar uma parcela pelo endpoint de lançamento manual', async () => {
    mocks.execute.mockResolvedValueOnce([{
      id: '22222222-2222-4222-8222-222222222222',
      source_type: 'asset_installment',
      kind: 'expense',
      status: 'planned',
      amount: '100.00',
      description: 'Carro · Parcela 1/10',
      occurred_on: '2026-12-01',
      category_id: null,
      notes: null,
      affects_balance: false,
    }]);

    const response = await app.inject({
      method: 'PATCH',
      url: '/api/v1/transactions/22222222-2222-4222-8222-222222222222',
      payload: { description: 'Alteração indevida' },
    });

    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('NOT_EDITABLE');
    expect(mocks.execute).toHaveBeenCalledTimes(1);
  });

  it('exclui lançamento confirmado com estorno no saldo', async () => {
    mocks.execute
      .mockResolvedValueOnce([{
        id: '22222222-2222-4222-8222-222222222222',
        source_type: 'manual',
        kind: 'expense',
        status: 'confirmed',
        amount: '100.00',
        description: 'Compra',
        occurred_on: '2026-12-01',
      }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ confirmed_balance: '500.00', version: 1 }])
      .mockResolvedValueOnce([{ balance_after: '600.00' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);

    const response = await app.inject({
      method: 'DELETE',
      url: '/api/v1/transactions/22222222-2222-4222-8222-222222222222',
    });

    expect(response.statusCode).toBe(204);
    const ledgerInsert = mocks.execute.mock.calls.find(([query]) =>
      String(query).includes('INSERT INTO balance_ledger'),
    );
    expect(ledgerInsert?.[1]).toContain('100.00');
    expect(mocks.execute.mock.calls.find(([query]) =>
      String(query).includes('UPDATE transactions'),
    )?.[0]).toContain("status = 'cancelled'");
  });
});
