import { describe, expect, it } from 'vitest';
import { nthRioBusinessDay } from '../src/modules/transactions/businessDay';

describe('dias úteis no Rio de Janeiro', () => {
  it('counts Monday through Friday and excludes the Good Friday holiday', () => {
    expect(nthRioBusinessDay(2027, 3, 20)).toBe('2027-03-29');
  });

  it('excludes the local São Sebastião holiday', () => {
    expect(nthRioBusinessDay(2027, 1, 13)).toBe('2027-01-21');
  });

  it('rejects invalid business-day ordinals', () => {
    expect(() => nthRioBusinessDay(2027, 1, 24)).toThrow(RangeError);
  });
});
