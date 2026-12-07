import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { marketQuoteRoutes } from '../src/modules/market-quotes/routes';

describe('market quote endpoint', () => {
  let app: ReturnType<typeof Fastify>;
  const fetchMock = vi.fn();

  beforeEach(async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
    app = Fastify();
    await app.register(marketQuoteRoutes);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    vi.unstubAllGlobals();
  });

  it('returns Bitcoin, MXRF11 and USD prices in BRL and caches the provider response', async () => {
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          bitcoin: { brl: 300000, brl_24h_change: 1.25, last_updated_at: 1796600000 },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          chart: {
            result: [
              {
                meta: {
                  regularMarketPrice: 9.5,
                  regularMarketChangePercent: -0.5,
                  regularMarketTime: 1796600000,
                },
              },
            ],
          },
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          chart: {
            result: [
              {
                meta: {
                  regularMarketPrice: 5.7,
                  regularMarketChangePercent: 0.2,
                  regularMarketTime: 1796600000,
                },
              },
            ],
          },
        }),
      });

    const first = await app.inject({ method: 'GET', url: '/api/v1/market-quotes' });
    const second = await app.inject({ method: 'GET', url: '/api/v1/market-quotes' });

    expect(first.statusCode).toBe(200);
    expect(first.json().data.map((quote: { symbol: string }) => quote.symbol)).toEqual([
      'BTC',
      'MXRF11',
      'USD',
    ]);
    expect(first.json().data.map((quote: { price: number }) => quote.price)).toEqual([
      300000,
      9.5,
      5.7,
    ]);
    expect(first.headers['cache-control']).toBe('public, max-age=60');
    expect(second.json()).toEqual(first.json());
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
