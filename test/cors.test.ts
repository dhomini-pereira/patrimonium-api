import { describe, expect, it } from 'vitest';
import { getCorsOrigins } from '../src/shared/config/cors';

describe('origens CORS', () => {
  it('aceita qualquer origem em todos os ambientes', () => {
    expect(getCorsOrigins()).toBe(true);
  });
});
