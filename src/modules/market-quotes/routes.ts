import type { FastifyInstance } from 'fastify';
import { logger } from '../../shared/logger';

interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: {
        regularMarketPrice?: number;
        regularMarketChangePercent?: number;
        regularMarketTime?: number;
      };
    } | null>;
  };
}

interface BitcoinResponse {
  bitcoin?: {
    brl?: number;
    brl_24h_change?: number;
    last_updated_at?: number;
  };
}

interface MarketQuote {
  symbol: string;
  name: string;
  price: number;
  changePercent24h: number | null;
  updatedAt: string | null;
}

interface CachedQuotes {
  expiresAt: number;
  data: MarketQuote[];
}

let cachedQuotes: CachedQuotes | null = null;
const cacheDurationMs = 60_000;

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 Patrimonium/1.0' },
    signal: AbortSignal.timeout(8_000),
  });
  if (!response.ok) {
    throw new Error(`Market data provider returned HTTP ${response.status}`);
  }
  return response.json() as Promise<T>;
}

function chartQuote(response: YahooChartResponse, symbol: string, name: string): MarketQuote {
  const meta = response.chart?.result?.[0]?.meta;
  if (!meta || typeof meta.regularMarketPrice !== 'number' || meta.regularMarketPrice <= 0) {
    throw new Error(`Market data provider returned no price for ${symbol}`);
  }
  return {
    symbol,
    name,
    price: meta.regularMarketPrice,
    changePercent24h:
      typeof meta.regularMarketChangePercent === 'number'
        ? meta.regularMarketChangePercent
        : null,
    updatedAt:
      typeof meta.regularMarketTime === 'number'
        ? new Date(meta.regularMarketTime * 1000).toISOString()
        : null,
  };
}

export async function marketQuoteRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/v1/market-quotes', async (_request, reply) => {
    if (cachedQuotes && cachedQuotes.expiresAt > Date.now()) {
      reply.header('Cache-Control', 'public, max-age=60');
      return reply.send({ data: cachedQuotes.data });
    }

    try {
      const [bitcoinResponse, mxrfResponse, dollarResponse] = await Promise.all([
        fetchJson<BitcoinResponse>(
          'https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=brl&include_24hr_change=true&include_last_updated_at=true',
        ),
        fetchJson<YahooChartResponse>(
          'https://query1.finance.yahoo.com/v8/finance/chart/MXRF11.SA?range=1d&interval=1d',
        ),
        fetchJson<YahooChartResponse>(
          'https://query1.finance.yahoo.com/v8/finance/chart/BRL=X?range=1d&interval=1d',
        ),
      ]);
      const bitcoin = bitcoinResponse.bitcoin;
      if (typeof bitcoin?.brl !== 'number' || bitcoin.brl <= 0) {
        throw new Error('Market data provider returned no Bitcoin price');
      }

      const quotes: MarketQuote[] = [
        {
          symbol: 'BTC',
          name: 'Bitcoin',
          price: bitcoin.brl,
          changePercent24h:
            typeof bitcoin.brl_24h_change === 'number' ? bitcoin.brl_24h_change : null,
          updatedAt:
            typeof bitcoin.last_updated_at === 'number'
              ? new Date(bitcoin.last_updated_at * 1000).toISOString()
              : null,
        },
        chartQuote(mxrfResponse, 'MXRF11', 'MXRF11'),
        chartQuote(dollarResponse, 'USD', 'Dólar americano'),
      ];
      cachedQuotes = { data: quotes, expiresAt: Date.now() + cacheDurationMs };
      reply.header('Cache-Control', 'public, max-age=60');
      return reply.send({ data: quotes });
    } catch (error) {
      logger.warn('market_quotes_unavailable', {
        error: error instanceof Error ? error.message : 'Unknown error',
      });
      return reply.code(502).send({
        error: {
          code: 'MARKET_QUOTES_UNAVAILABLE',
          message: 'Não foi possível carregar as cotações agora. Tente novamente em instantes.',
        },
      });
    }
  });
}
