import { describe, expect, it } from 'vitest';
import { moneyToCents } from '../src/shared/http/decimal';

describe('precisão monetária', () => {
  it('converte reais inteiros sem ponto flutuante', () => {
    expect(moneyToCents('10')).toBe(1000);
  });

  it('converte reais e centavos exatamente', () => {
    expect(moneyToCents('123.45')).toBe(12345);
  });

  it('aceita centavo único com preenchimento', () => {
    expect(moneyToCents('1.5')).toBe(150);
  });
});
