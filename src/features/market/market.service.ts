import axios from 'axios';
import redisClient from '../../core/config/redis';
import logger from '../../core/config/logger';
import { TICK_RETENTION } from './binance.service';

const COINGECKO_BASE = 'https://api.coingecko.com/api/v3';
const CACHE_TTL = 30; // 30 saniye cache

// Symbol → CoinGecko ID mapping
const SYMBOL_TO_COINGECKO: Record<string, string> = {
  BTC: 'bitcoin',
  ETH: 'ethereum',
  SOL: 'solana',
};

const COINGECKO_TO_SYMBOL: Record<string, string> = {
  bitcoin: 'BTC',
  ethereum: 'ETH',
  solana: 'SOL',
};

// Kısa interval'ler için tick resolution mapping
const TICK_INTERVALS = ['1s', '1m', '1h'] as const;
type TickInterval = typeof TICK_INTERVALS[number];

function isTickInterval(interval: string): interval is TickInterval {
  return TICK_INTERVALS.includes(interval as TickInterval);
}

/**
 * Tüm coinlerin anlık fiyatları — Redis cache'ten
 */
export async function getPrices(): Promise<Record<string, number>> {
  const prices: Record<string, number> = {};

  for (const [symbol, coinId] of Object.entries(SYMBOL_TO_COINGECKO)) {
    const cached = await redisClient.get(`proxy:price:${coinId}`);
    if (cached) {
      prices[symbol] = parseFloat(cached);
    }
  }

  return prices;
}

/**
 * Fiyat grafiği — interval'e göre:
 *   1s, 1m, 1h → Redis tick history'den
 *   1D, 7D, 1M, 3M, 1Y, ALL → CoinGecko market_chart'tan
 */
export async function getChart(symbol: string, interval: string = '1D'): Promise<number[][]> {
  const sym = symbol.toUpperCase();

  // Kısa interval: Redis tick history
  if (isTickInterval(interval)) {
    return getTickHistory(sym, interval);
  }

  // FIX (audit #35): bilinmeyen interval sessizce 1 güne default oluyordu → uyar (görünür).
  // NOT: interval case-sensitive KALMALI — '1m' (dakika, tick) ile '1M' (ay) ayrımı CASE ile
  // yapılır; blanket upper/lowercase normalize bunları çakıştırıp tick yolunu bozar.
  const KNOWN_LONG_INTERVALS = ['1D', '7D', '1M', '3M', '1Y', 'ALL'];
  if (!KNOWN_LONG_INTERVALS.includes(interval)) {
    logger.warn('market.getChart.unknown_interval', { interval, symbol: sym });
  }

  // Uzun interval: CoinGecko
  const days = intervalToDays(interval);
  return getCoinGeckoChart(sym, days);
}

/**
 * Redis tick history'den fiyat çek
 */
async function getTickHistory(symbol: string, interval: TickInterval): Promise<number[][]> {
  const key = `market:ticks:${symbol}:${interval}`;
  // fix/pro-veri-akisi-2-0 (2.0 sunucusundan) — yalnız saklama penceresindeki
  // tikler. Budama (`zRemRangeByScore`) yalnız o sembol flush edilince koşar;
  // akış durup geri gelince pencere dışı eski tikler kümede kalır ve grafik
  // saatler öncesine uzanan düz bir çizgi + sıçrama çizerdi.
  const simdi = Date.now();
  const ticks = await redisClient.zRangeWithScores(key, simdi - TICK_RETENTION[interval] * 1000, simdi, {
    BY: 'SCORE',
  });

  return ticks.map(({ value }) => {
    const [tsStr, priceStr] = value.split(':');
    return [parseFloat(tsStr), parseFloat(priceStr)];
  });
}

/**
 * CoinGecko market_chart proxy (uzun periyotlar)
 */
async function getCoinGeckoChart(symbol: string, days: number): Promise<number[][]> {
  const coinId = SYMBOL_TO_COINGECKO[symbol];
  if (!coinId) return [];

  // 2026-05-03 — CoinGecko free tier `days=max` çoğu zaman 401/403 dönüyor
  // (Pro endpoint). 365'e cap'liyoruz ki ALL sekmesi boş gelmesin. Free
  // tier 365 day'e kadar interval=daily veriyor — kullanıcıya yıllık
  // history yeterli, "max" Pro tier upgrade ile gelecek.
  const cgDays = Math.min(days, 365);
  const cacheKey = `market:chart:${coinId}:${cgDays}`;
  const cached = await redisClient.get(cacheKey);
  if (cached) return JSON.parse(cached);

  try {
    const { data } = await axios.get(`${COINGECKO_BASE}/coins/${coinId}/market_chart`, {
      params: { vs_currency: 'usd', days: cgDays },
      headers: { 'User-Agent': 'CryptoHighway-Server/Proxy' },
      timeout: 10000,
    });

    const prices = data.prices || [];
    const ttl = cgDays <= 1 ? 60 : cgDays >= 365 ? 3600 : 300;
    await redisClient.setEx(cacheKey, ttl, JSON.stringify(prices));
    return prices;
  } catch (err: any) {
    logger.warn('Market chart fetch failed', { symbol, days, error: err.message });
    return [];
  }
}

function intervalToDays(interval: string): number {
  switch (interval) {
    case '1D': return 1;
    case '7D': return 7;
    case '1M': return 30;
    case '3M': return 90;
    case '1Y': return 365;
    case 'ALL': return 1825;
    default: return 1;
  }
}

/**
 * 24h ticker stats — CoinGecko markets proxy
 */
export async function getTickers(): Promise<any[]> {
  const cacheKey = 'market:tickers';
  const cached = await redisClient.get(cacheKey);
  if (cached) return JSON.parse(cached);

  try {
    const ids = Object.values(SYMBOL_TO_COINGECKO).join(',');
    const { data } = await axios.get(`${COINGECKO_BASE}/coins/markets`, {
      params: {
        vs_currency: 'usd',
        ids,
        order: 'market_cap_desc',
        sparkline: false,
        price_change_percentage: '1h,24h,7d',
      },
      headers: { 'User-Agent': 'CryptoHighway-Server/Proxy' },
      timeout: 10000,
    });

    const tickers = (data || []).map((coin: any) => ({
      symbol: COINGECKO_TO_SYMBOL[coin.id] || coin.symbol.toUpperCase(),
      name: coin.name,
      image: coin.image,
      currentPrice: coin.current_price,
      high24h: coin.high_24h,
      low24h: coin.low_24h,
      priceChange24h: coin.price_change_24h,
      priceChangePercentage24h: coin.price_change_percentage_24h,
      priceChangePercentage1h: coin.price_change_percentage_1h_in_currency,
      priceChangePercentage7d: coin.price_change_percentage_7d_in_currency,
      totalVolume: coin.total_volume,
      marketCap: coin.market_cap,
    }));

    await redisClient.setEx(cacheKey, CACHE_TTL, JSON.stringify(tickers));
    return tickers;
  } catch (err: any) {
    logger.warn('Market tickers fetch failed', { error: err.message });
    return [];
  }
}

/**
 * Coin bilgisi — açıklama, link'ler
 */
export async function getCoinInfo(symbol: string): Promise<any | null> {
  const coinId = SYMBOL_TO_COINGECKO[symbol.toUpperCase()];
  if (!coinId) return null;

  const cacheKey = `market:info:${coinId}`;
  const cached = await redisClient.get(cacheKey);
  if (cached) return JSON.parse(cached);

  try {
    const { data } = await axios.get(`${COINGECKO_BASE}/coins/${coinId}`, {
      params: {
        localization: false,
        tickers: false,
        market_data: false,
        community_data: false,
        developer_data: false,
      },
      headers: { 'User-Agent': 'CryptoHighway-Server/Proxy' },
      timeout: 10000,
    });

    const info = {
      symbol: symbol.toUpperCase(),
      name: data.name,
      description: data.description?.en || '',
      image: data.image?.large || '',
      links: {
        homepage: data.links?.homepage?.[0] || '',
        twitter: data.links?.twitter_screen_name || '',
        reddit: data.links?.subreddit_url || '',
      },
    };

    await redisClient.setEx(cacheKey, 3600, JSON.stringify(info)); // 1 saat cache
    return info;
  } catch (err: any) {
    logger.warn('Coin info fetch failed', { symbol, error: err.message });
    return null;
  }
}
