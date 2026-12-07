import Fastify from 'fastify';
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  execute: vi.fn(),
  createAccessToken: vi.fn(() => 'new-access-token'),
  createRefreshToken: vi.fn(() => 'test-refresh-token-12345678901234567890'),
  hashRefreshToken: vi.fn(() => 'refresh-token-hash'),
}));

vi.mock('../src/shared/database/client', () => {
  const fakeSql = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const query = strings.reduce(
      (result, part, index) => result + part + (index < values.length ? `$${index + 1}` : ''),
      '',
    );
    return mocks.execute(query, values);
  };
  return {
    sql: Object.assign(fakeSql, {
      begin: (callback: (transaction: typeof fakeSql) => unknown) => callback(fakeSql),
    }),
  };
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

vi.mock('../src/shared/auth/jwt', () => ({
  createAccessToken: mocks.createAccessToken,
  createRefreshToken: mocks.createRefreshToken,
  hashRefreshToken: mocks.hashRefreshToken,
}));

import { authRoutes } from '../src/modules/auth/routes';
import { familyRoutes } from '../src/modules/family/routes';

describe('rotas do Núcleo Familiar', () => {
  let app: ReturnType<typeof Fastify>;

  beforeEach(async () => {
    vi.clearAllMocks();
    app = Fastify();
    await app.register(authRoutes);
    await app.register(familyRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('cria uma conta e um espaço pessoal sem exigir família no cadastro', async () => {
    mocks.execute
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: '11111111-1111-4111-8111-111111111111' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: '33333333-3333-4333-8333-333333333333',
          name: 'Mariana Oliveira',
          email: 'mariana@example.com',
        },
      ])
      .mockResolvedValueOnce([{ id: '44444444-4444-4444-8444-444444444444' }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: '33333333-3333-4333-8333-333333333333',
          name: 'Mariana Oliveira',
          email: 'mariana@example.com',
        },
      ]);

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Mariana Oliveira',
        email: 'mariana@example.com',
        password: 'secure-password',
      },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json().familyId).toBe(
      '11111111-1111-4111-8111-111111111111',
    );
    expect(
      mocks.execute.mock.calls.some(([query]) =>
        String(query).includes('INSERT INTO families'),
      ),
    ).toBe(true);
    for (const [query, values] of mocks.execute.mock.calls) {
      if (String(query).includes('INSERT INTO auth_sessions')) {
        expect(values).toContain(7);
      }
      if (String(query).includes('INSERT INTO refresh_tokens')) {
        expect(values).toContain(7);
      }
    }
  });

  it('rejeita código de convite enviado como familyId com uma orientação clara', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        name: 'Mariana Oliveira',
        email: 'mariana@example.com',
        password: 'secure-password',
        familyId: 'invite-code-not-a-uuid',
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.details.fieldErrors.familyId[0]).toContain(
      'Códigos de convite devem ser usados após o cadastro',
    );
    expect(mocks.execute).not.toHaveBeenCalled();
  });

  it('renova a sessão e o refresh token por mais sete dias', async () => {
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    mocks.execute
      .mockResolvedValueOnce([{
        id: 'refresh-row',
        session_id: '44444444-4444-4444-8444-444444444444',
        user_id: '33333333-3333-4333-8333-333333333333',
        family_id: '11111111-1111-4111-8111-111111111111',
        expires_at: expiresAt,
        revoked_at: null,
      }])
      .mockResolvedValueOnce([{
        revoked_at: null,
        expires_at: expiresAt,
        deleted_at: null,
        family_id: '11111111-1111-4111-8111-111111111111',
        family_status: 'active',
      }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{
        id: '33333333-3333-4333-8333-333333333333',
        name: 'Mariana Oliveira',
        email: 'mariana@example.com',
      }]);

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/refresh',
      payload: { refreshToken: 'r'.repeat(48) },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().refreshToken).toBe('test-refresh-token-12345678901234567890');
    expect(mocks.execute.mock.calls.some(([query, values]) =>
      String(query).includes('UPDATE auth_sessions') && values.includes(7),
    )).toBe(true);
    expect(mocks.execute.mock.calls.some(([query, values]) =>
      String(query).includes('INSERT INTO refresh_tokens') && values.includes(7),
    )).toBe(true);
  });

  it('cria convite de uso único armazenando apenas o hash do código', async () => {
    const expiresAt = new Date('2026-12-07T12:00:00.000Z');
    mocks.execute
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ count: 1 }])
      .mockResolvedValueOnce([{ expires_at: expiresAt }]);

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/family/invitations',
    });
    const body = response.json();
    const insert = mocks.execute.mock.calls.find(([query]) =>
      String(query).includes('INSERT INTO family_invitations'),
    );

    expect(response.statusCode).toBe(201);
    expect(body.data.code).toHaveLength(24);
    expect(body.data.expiresAt).toBe(expiresAt.toISOString());
    expect(insert?.[1][2]).toBe(
      createHash('sha256').update(body.data.code).digest('hex'),
    );
    expect(insert?.[1][2]).not.toBe(body.data.code);
  });

  it('recusa convites inválidos sem alterar a conta', async () => {
    mocks.execute.mockResolvedValueOnce([]);

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/family/affiliations',
      payload: { code: 'a'.repeat(24) },
    });

    expect(response.statusCode).toBe(404);
    expect(response.json().error.code).toBe('INVITATION_NOT_FOUND');
    expect(mocks.execute).toHaveBeenCalledTimes(1);
  });

  it('não permite que um Núcleo Familiar ultrapasse duas contas', async () => {
    mocks.execute
      .mockResolvedValueOnce([
        {
          id: '55555555-5555-4555-8555-555555555555',
          family_id: '22222222-2222-4222-8222-222222222222',
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ count: 2 }]);

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/family/affiliations',
      payload: { code: 'd'.repeat(24) },
    });

    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('ACCOUNT_LIMIT');
    expect(mocks.execute).toHaveBeenCalledTimes(3);
  });

  it('vincula uma conta vazia e devolve um token para o novo Núcleo Familiar', async () => {
    mocks.execute
      .mockResolvedValueOnce([
        {
          id: '55555555-5555-4555-8555-555555555555',
          family_id: '22222222-2222-4222-8222-222222222222',
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ count: 1 }])
      .mockResolvedValueOnce([{ count: 1 }])
      .mockResolvedValueOnce([{ has_data: false }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        { family_id: '22222222-2222-4222-8222-222222222222' },
      ]);

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/family/affiliations',
      payload: { code: 'b'.repeat(24) },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json().data.familyId).toBe(
      '22222222-2222-4222-8222-222222222222',
    );
    expect(response.json().data.accessToken).toBe('new-access-token');
    expect(mocks.createAccessToken).toHaveBeenCalledWith({
      sub: '33333333-3333-4333-8333-333333333333',
      familyId: '22222222-2222-4222-8222-222222222222',
      sessionId: '44444444-4444-4444-8444-444444444444',
    });
  });

  it('não move dados financeiros junto com a afiliação', async () => {
    mocks.execute
      .mockResolvedValueOnce([
        {
          id: '55555555-5555-4555-8555-555555555555',
          family_id: '22222222-2222-4222-8222-222222222222',
        },
      ])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ count: 1 }])
      .mockResolvedValueOnce([{ count: 1 }])
      .mockResolvedValueOnce([{ has_data: true }]);

    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/family/affiliations',
      payload: { code: 'c'.repeat(24) },
    });

    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe('SOURCE_NOT_EMPTY');
    expect(mocks.execute).toHaveBeenCalledTimes(5);
  });
});
