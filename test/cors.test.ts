import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';

describe('política CORS', () => {
  it('permite preflight de qualquer origem sem credenciais', async () => {
    const app = await buildApp();
    await app.ready();

    try {
      const response = await app.inject({
        method: 'OPTIONS',
        url: '/api/v1/auth/login',
        headers: {
          origin: 'https://any-origin.example',
          'access-control-request-method': 'POST',
          'access-control-request-headers': 'authorization,content-type',
        },
      });

      expect(response.statusCode).toBe(204);
      expect(response.headers['access-control-allow-origin']).toBe('*');
      expect(response.headers['access-control-allow-credentials']).toBeUndefined();
    } finally {
      await app.close();
    }
  });
});
