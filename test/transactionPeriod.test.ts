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

import { transactionRoutes } from '../src/modules/transactions/routes';

describe('lançamentos mensais', () => {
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

  it('inclui parcelas e projeta assinaturas e recorrências sem materializá-las', async () => {
    mocks.execute.mockImplementation((query: string) => {
      if (query.includes('FROM transactions t')) {
        return Promise.resolve([
          {
            id: 'subscription-weekly-charge',
            entry_type: 'transaction',
            kind: 'expense',
            status: 'confirmed',
            description: 'Assinatura semanal',
            amount: '10.00',
            occurred_on: '2027-02-06',
            category_name: 'Serviços',
            card_name: null,
            installment_number: null,
            installments_count: null,
            due_on: null,
            source_type: 'manual',
            subscription_id: 'subscription-weekly',
          },
          {
            id: 'asset-installment-3',
            entry_type: 'transaction',
            kind: 'expense',
            status: 'planned',
            description: 'Carro · Parcela 3/10',
            amount: '1500.00',
            occurred_on: '2027-02-10',
            category_name: null,
            card_name: null,
            installment_number: null,
            installments_count: null,
            due_on: null,
            source_type: 'asset_installment',
            subscription_id: null,
          },
        ]);
      }
      if (query.includes('FROM card_installments ci')) {
        return Promise.resolve([
          {
            id: 'installment-3',
            entry_type: 'card_installment',
            kind: 'expense',
            status: 'planned',
            description: 'Parcela do carro',
            amount: '1500.00',
            occurred_on: '2027-02-10',
            category_name: 'Veículo',
            card_name: 'Cartão Azul',
            installment_number: 3,
            installments_count: 10,
            due_on: '2027-02-10',
            source_type: 'card',
            subscription_id: null,
          },
        ]);
      }
      if (query.includes('FROM subscriptions s')) {
        return Promise.resolve([
          {
            id: 'subscription-monthly',
            name: 'Assinatura mensal',
            amount: '59.90',
            periodicity: 'monthly',
            next_charge_on: '2026-12-31',
            category_name: 'Serviços',
          },
          {
            id: 'subscription-weekly',
            name: 'Assinatura semanal',
            amount: '10.00',
            periodicity: 'weekly',
            next_charge_on: '2027-01-30',
            category_name: 'Serviços',
          },
          {
            id: 'subscription-yearly',
            name: 'Assinatura anual',
            amount: '120.00',
            periodicity: 'yearly',
            next_charge_on: '2024-02-29',
            category_name: 'Serviços',
          },
        ]);
      }
      if (query.includes('FROM transaction_recurrences recurrence')) {
        return Promise.resolve([
          {
            id: 'salary-recurrence',
            name: 'Salário',
            kind: 'income',
            amount: '5000.00',
            business_day_number: 5,
            starts_on: '2026-12-01',
            category_id: null,
          },
        ]);
      }
      throw new Error(`Consulta inesperada: ${query}`);
    });

    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/transactions?month=2027-02',
    });

    const data = response.json().data;
    expect(response.statusCode).toBe(200);
    expect(data).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          entry_type: 'card_installment',
          description: 'Parcela do carro',
          installment_number: 3,
          installments_count: 10,
          amount: '1500.00',
          occurred_on: '2027-02-10',
        }),
        expect.objectContaining({
          entry_type: 'transaction',
          description: 'Carro · Parcela 3/10',
          status: 'planned',
          amount: '1500.00',
          occurred_on: '2027-02-10',
          source_type: 'asset_installment',
        }),
        expect.objectContaining({
          entry_type: 'subscription',
          description: 'Assinatura mensal',
          amount: '59.90',
          occurred_on: '2027-02-28',
        }),
        ...['2027-02-13', '2027-02-20', '2027-02-27'].map(
          (date) =>
            expect.objectContaining({
              entry_type: 'subscription',
              description: 'Assinatura semanal',
              occurred_on: date,
            }),
        ),
        expect.objectContaining({
          entry_type: 'transaction',
          description: 'Assinatura semanal',
          occurred_on: '2027-02-06',
        }),
        expect.objectContaining({
          entry_type: 'subscription',
          description: 'Assinatura anual',
          occurred_on: '2027-02-28',
        }),
        expect.objectContaining({
          entry_type: 'recurrence',
          description: 'Salário',
          amount: '5000.00',
          occurred_on: '2027-02-05',
          recurrence_id: 'salary-recurrence',
        }),
      ]),
    );
    expect(
      data.filter(
        (entry: { entry_type: string; description: string }) =>
          entry.entry_type === 'subscription' &&
          entry.description === 'Assinatura semanal',
      ).map((entry: { occurred_on: string }) => entry.occurred_on),
    ).toEqual(['2027-02-13', '2027-02-20', '2027-02-27']);
    expect(mocks.execute.mock.calls).toHaveLength(4);
    expect(mocks.execute.mock.calls.every(([query]) =>
      !String(query).includes('recurring_transactions'),
    )).toBe(true);
    const installmentsCall = mocks.execute.mock.calls.find(([query]) =>
      String(query).includes('ci.id::text AS id'),
    );
    const installmentsQuery = String(installmentsCall?.[0]);
    expect(installmentsQuery).toContain('ci.installment_number');
    expect(installmentsQuery).toContain('ci.due_date');
    expect(installmentsCall?.[1]).toEqual(
      expect.arrayContaining(['2027-02-01', '2027-03-01']),
    );
  });

  it('rejeita meses inválidos sem consultar o banco', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/transactions?month=2026-13',
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('VALIDATION_ERROR');
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('confirma uma recorrência no dia previsto e aplica o valor ao saldo uma única vez', async () => {
    const recurrenceId = '55555555-5555-4555-8555-555555555555';
    let inserted = false;
    mocks.execute.mockImplementation((query: string) => {
      if (query.includes('FROM transaction_recurrences')) {
        return Promise.resolve([{
          id: recurrenceId,
          category_id: null,
          name: 'Salário',
          kind: 'income',
          amount: '5000.00',
          business_day_number: 5,
          starts_on: '2026-12-01',
        }]);
      }
      if (query.includes('FROM transactions') && query.includes('recurrence_id')) {
        return Promise.resolve(inserted ? [{ id: 'confirmed-transaction' }] : []);
      }
      if (query.includes('INSERT INTO transactions')) {
        inserted = true;
        return Promise.resolve([{ id: 'confirmed-transaction' }]);
      }
      if (query.includes('FROM balance_state') && query.includes('FOR UPDATE')) {
        return Promise.resolve([{ confirmed_balance: '0.00', version: 1 }]);
      }
      if (query.includes('AS balance_after')) {
        return Promise.resolve([{ balance_after: '5000.00' }]);
      }
      return Promise.resolve([]);
    });

    const response = await app.inject({
      method: 'POST',
      url: `/api/v1/transaction-recurrences/${recurrenceId}/confirm`,
      payload: { occurredOn: '2027-02-05' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.id).toBe('confirmed-transaction');
    const repeatedResponse = await app.inject({
      method: 'POST',
      url: `/api/v1/transaction-recurrences/${recurrenceId}/confirm`,
      payload: { occurredOn: '2027-02-05' },
    });

    expect(repeatedResponse.statusCode).toBe(200);
    expect(mocks.execute.mock.calls.filter(([query]) =>
      String(query).includes('INSERT INTO balance_ledger'),
    )).toHaveLength(1);
  });

  it('rejeita a confirmação em data diferente do dia útil calculado', async () => {
    const recurrenceId = '55555555-5555-4555-8555-555555555555';
    mocks.execute.mockImplementation((query: string) =>
      query.includes('FROM transaction_recurrences')
        ? Promise.resolve([{
            id: recurrenceId,
            category_id: null,
            name: 'Salário',
            kind: 'income',
            amount: '5000.00',
            business_day_number: 5,
            starts_on: '2026-12-01',
          }])
        : Promise.resolve([]),
    );

    const response = await app.inject({
      method: 'POST',
      url: `/api/v1/transaction-recurrences/${recurrenceId}/confirm`,
      payload: { occurredOn: '2027-02-08' },
    });

    expect(response.statusCode).toBe(400);
    expect(mocks.execute.mock.calls.some(([query]) =>
      String(query).includes('INSERT INTO transactions'),
    )).toBe(false);
  });

  it('returns a full installment schedule with paid and pending statuses', async () => {
    mocks.execute.mockImplementationOnce(() =>
      Promise.resolve([
        {
          name: 'Carro',
          installment_number: 1,
          installments_count: 3,
          due_on: '2027-01-07',
          status: 'paid',
        },
        {
          name: 'Carro',
          installment_number: 2,
          installments_count: 3,
          due_on: '2027-02-07',
          status: 'pending',
        },
        {
          name: 'Carro',
          installment_number: 3,
          installments_count: 3,
          due_on: '2027-03-07',
          status: 'pending',
        },
      ]),
    );

    const response = await app.inject({
      method: 'GET',
      url: '/api/v1/installment-plans/asset/11111111-1111-4111-8111-111111111111',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data).toEqual({
      name: 'Carro',
      installments: [
        {
          installment_number: 1,
          installments_count: 3,
          due_on: '2027-01-07',
          status: 'paid',
        },
        {
          installment_number: 2,
          installments_count: 3,
          due_on: '2027-02-07',
          status: 'pending',
        },
        {
          installment_number: 3,
          installments_count: 3,
          due_on: '2027-03-07',
          status: 'pending',
        },
      ],
    });
  });

  it('creates a custom installment series as future planned transactions', async () => {
      mocks.execute.mockReset().mockResolvedValue([]);

      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/installment-plans',
        payload: {
          name: 'Dividendos',
          kind: 'income',
          amount: '320.00',
          count: 3,
          firstDueOn: '2027-01-07',
        },
      });

      expect(response.statusCode).toBe(201);
      expect(response.json().data).toMatchObject({
        name: 'Dividendos',
        count: 3,
      });
      expect(mocks.execute).toHaveBeenCalledTimes(3);
      expect(mocks.execute.mock.calls.every(([query]) =>
        String(query).includes("'installment_plan'") &&
        String(query).includes("'planned'") &&
        String(query).includes('INTERVAL'),
      )).toBe(true);
      expect(mocks.execute.mock.calls.map(([, values]) => values)).toEqual(
        expect.arrayContaining([
          expect.arrayContaining(['Dividendos · Parcela 1/3', '320.00', '2027-01-07', 0]),
          expect.arrayContaining(['Dividendos · Parcela 2/3', '320.00', '2027-01-07', 1]),
          expect.arrayContaining(['Dividendos · Parcela 3/3', '320.00', '2027-01-07', 2]),
        ]),
      );
  });
});
