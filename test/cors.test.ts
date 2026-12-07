import { describe, expect, it } from 'vitest';
import { getCorsOrigins } from '../src/shared/config/cors';

describe('origens CORS', () => {
  it('inclui origens localhost e loopback comuns apenas em desenvolvimento', () => {
    const origins = getCorsOrigins('https://app.example.test', 'development');
    expect(origins).toContain('https://app.example.test');
    expect(origins).toContain('http://127.0.0.1:4173');
  });

  it('mantém em produção somente as origens configuradas', () => {
    expect(getCorsOrigins('https://app.example.test', 'production'))
      .toEqual(['https://app.example.test']);
  });

  it('preserva a configuração explícita de origem universal', () => {
    expect(getCorsOrigins('*', 'development')).toBe(true);
  });
});
