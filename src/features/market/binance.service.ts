import WebSocket from 'ws';
import logger from '../../core/config/logger';
import redisClient from '../../core/config/redis';

const BINANCE_WS_URL = 'wss://stream.binance.com:9443/ws/btcusdt@trade/ethusdt@trade/solusdt@trade';

export const TICK_RETENTION = {
  '1s': 10 * 60,       // 10 dakika
  '1m': 2 * 60 * 60,   // 2 saat
  '1h': 7 * 24 * 3600, // 7 gün
};

const SYMBOL_MAP: Record<string, { coin: string; symbol: string }> = {
  BTCUSDT: { coin: 'bitcoin', symbol: 'BTC' },
  ETHUSDT: { coin: 'ethereum', symbol: 'ETH' },
  SOLUSDT: { coin: 'solana', symbol: 'SOL' },
};

/** Akışın yazdığı sembol kodları (`BTC`, `ETH`, `SOL`) — tek kaynak `SYMBOL_MAP`. */
export function binanceSembolleri(): string[] {
  return Object.values(SYMBOL_MAP).map(v => v.symbol);
}

let ws: WebSocket | null = null;
const priceBuffer = new Map<string, number>();
let flushInterval: NodeJS.Timeout | null = null;

/**
 * ═══ BİNANCE AKIŞ BEKÇİSİ (fix/pro-veri-akisi-2-0, 2026-12-02) ═══════════
 *
 * 2.0 sunucusundan (sk dalı, "OLAY: market:ticks:BTC:1s durdu, süreç
 * ayaktaydı") taşındı. Eski hâl yalnız `close` olayında yeniden bağlanıyordu.
 * Yarı açık soket (TCP ölü ama `close` gelmiyor) ya da asılı el sıkışma
 * `close` ÜRETMEZ → fiyat yazımı SESSİZCE durur, süreç ayakta kalır, Pro
 * ekranında fiyat donar, grafik düz çizgiye döner. Kimse bağırmaz.
 *
 *   · Bekçi her `BEKCI_TUR_MS`de bakar: soket AÇIK ama `FIYAT_TAZE_MS`den
 *     uzun süredir mesaj yok → soket bırakılır, yeniden bağlanılır.
 *   · Soket AÇIK değil ve `ASKIDA_SOKET_MS`den uzun süredir öyle (asılı el
 *     sıkışma) → aynı.
 *   · Yeniden bağlanma üstel geri çekilir (5 sn → 60 sn tavan, ±%30 sarsıntı);
 *     Binance 418/429 derse `Retry-After`a uyulur (IP yasağını uzatmamak için).
 *   · Her soket olayı `ws !== soket` ise yok sayılır: bırakılmış eski soketin
 *     geç gelen `close`u ikinci bir yeniden bağlanma planlamaz.
 */
export const FIYAT_TAZE_MS = 5_000;
const BEKCI_TUR_MS = 1_000;
const YENIDEN_ILK_MS = 5_000;
const YENIDEN_TAVAN_MS = 60_000;
const EL_SIKISMA_MS = 10_000;
export const ASKIDA_SOKET_MS = EL_SIKISMA_MS + FIYAT_TAZE_MS;
export const YENIDEN_JITTER = 0.3;
export const RETRY_AFTER_TAVAN_MS = 24 * 60 * 60 * 1000;

export type BinanceSonHata = { status: number; retryAfterMs: number | null } | null;

let akisUrl = BINANCE_WS_URL;
let sonMesajMs = 0;
let bekci: NodeJS.Timeout | null = null;
let yenidenZamanlayici: NodeJS.Timeout | null = null;
let yenidenDeneme = 0;
let sonHata: BinanceSonHata = null;

export function binanceYenidenBaglanmaMs(n: number): number {
  return Math.min(YENIDEN_ILK_MS * 2 ** Math.max(0, n), YENIDEN_TAVAN_MS);
}

export function yenidenBaglanmaGecikmesi(deneme: number, hata: BinanceSonHata, rastgele: number): number {
  if (hata && (hata.status === 418 || hata.status === 429)) {
    return Math.min(RETRY_AFTER_TAVAN_MS, Math.max(hata.retryAfterMs ?? 0, YENIDEN_TAVAN_MS));
  }
  const taban = binanceYenidenBaglanmaMs(deneme);
  const carpan = 1 - YENIDEN_JITTER + 2 * YENIDEN_JITTER * Math.min(Math.max(rastgele, 0), 1);
  return Math.min(YENIDEN_TAVAN_MS, Math.max(1_000, Math.round(taban * carpan)));
}

/** `Retry-After` başlığı → ms (saniye ya da HTTP tarihi); okunamazsa null. */
export function retryAfterMs(ham: string | string[] | undefined, simdi: number = Date.now()): number | null {
  const v = Array.isArray(ham) ? ham[0] : ham;
  if (v === undefined || v.trim() === '') return null;
  const sn = Number(v);
  if (Number.isFinite(sn) && sn >= 0) return Math.round(sn * 1000);
  const t = Date.parse(v);
  return Number.isFinite(t) ? Math.max(0, t - simdi) : null;
}

export function wsSessizMi(simdi: number, sonMesaj: number, esikMs: number = FIYAT_TAZE_MS): boolean {
  return simdi - sonMesaj > esikMs;
}

type BekciSoketi = Pick<WebSocket, 'readyState' | 'terminate'>;

/** Bekçinin bir turu. Test için soket ve saat dışarıdan verilebilir. */
export function bekciTuru(simdi: number = Date.now(), soket: BekciSoketi | null = ws): void {
  if (!soket) return;
  if (soket.readyState === WebSocket.OPEN && wsSessizMi(simdi, sonMesajMs)) {
    logger.error(
      `🚨 Binance WebSocket SILENT for ${simdi - sonMesajMs}ms (> ${FIYAT_TAZE_MS}ms) — terminating to reconnect`,
    );
    soketiBirak(soket, 'silent');
  } else if (soket.readyState !== WebSocket.OPEN && wsSessizMi(simdi, sonMesajMs, ASKIDA_SOKET_MS)) {
    const hal = ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'][soket.readyState];
    logger.error(`🚨 Binance WebSocket stuck in ${hal} for ${simdi - sonMesajMs}ms — dropping to reconnect`);
    soketiBirak(soket, `stuck in ${hal}`);
  }
}

export function tradeMesajiIsle(data: WebSocket.RawData | string): void {
  try {
    const parsed = JSON.parse(data.toString());
    if (parsed.e === 'trade' && parsed.s && parsed.p) {
      const symbol = parsed.s.toUpperCase(); // e.g. BTCUSDT
      const price = parseFloat(parsed.p);
      priceBuffer.set(symbol, price);
    }
  } catch (err) {
    logger.error('Error parsing Binance message', { error: String(err) });
  }
}

export function startBinancePriceStream() {
  if (ws) return;

  if (!bekci) {
    bekci = setInterval(() => bekciTuru(), BEKCI_TUR_MS);
    bekci.unref?.();
  }

  logger.info('Starting Binance WebSocket stream for real-time prices...');
  const soket = new WebSocket(akisUrl, { handshakeTimeout: EL_SIKISMA_MS });
  ws = soket;
  sonMesajMs = Date.now();

  soket.on('open', () => {
    if (ws !== soket) return;
    sonMesajMs = Date.now();
    yenidenDeneme = 0;
    logger.info('✅ Binance WebSocket connected.');
    // Flush buffer to Redis every 500ms for high-frequency updates without overloading Redis
    if (flushInterval) clearInterval(flushInterval);
    flushInterval = setInterval(() => void flushPricesToRedis(), 500);
  });

  soket.on('message', (data: WebSocket.RawData) => {
    if (ws !== soket) return;
    sonMesajMs = Date.now();
    tradeMesajiIsle(data);
  });

  soket.on('close', () => soketiBirak(soket, 'closed'));

  soket.on('unexpected-response', (_req, res) => {
    if (ws !== soket) return;
    const status = res.statusCode ?? 0;
    sonHata = { status, retryAfterMs: retryAfterMs(res.headers['retry-after']) };
    logger.error('Binance WebSocket handshake rejected', { status, retryAfterMs: sonHata.retryAfterMs });
    res.resume();
    soketiBirak(soket, `HTTP ${status}`);
  });

  soket.on('error', err => {
    logger.error('Binance WebSocket error', { error: String(err) });
    soketiBirak(soket, 'error');
  });
}

function soketiBirak(soket: BekciSoketi, sebep: string) {
  const canli = ws !== null && soket === ws;
  if (canli) {
    ws!.removeAllListeners();
    ws!.on('error', () => undefined); // terminate sonrası geç hata süreci düşürmesin
  }
  try {
    soket.terminate();
  } catch (err) {
    logger.error('Binance WebSocket terminate failed', { error: String(err) });
  }
  if (!canli) return;
  cleanup();
  yenidenBaglanmayiPlanla(sebep);
}

function yenidenBaglanmayiPlanla(sebep: string) {
  if (yenidenZamanlayici) return;
  const gecikme = yenidenBaglanmaGecikmesi(yenidenDeneme, sonHata, Math.random());
  sonHata = null;
  yenidenDeneme++;
  logger.warn(`Binance WebSocket ${sebep}. Reconnecting in ${gecikme / 1000}s...`);
  yenidenZamanlayici = setTimeout(() => {
    yenidenZamanlayici = null;
    startBinancePriceStream();
  }, gecikme);
  yenidenZamanlayici.unref?.();
}

function cleanup() {
  if (flushInterval) clearInterval(flushInterval);
  flushInterval = null;
  ws = null;
}

/** Yalnız testler: akışı sahte bir adrese kurar / iç durumu okur / söker. */
export function __binanceAkisiniKurTest(url: string, sonMesaj?: number) {
  akisUrl = url;
  yenidenDeneme = 0;
  if (sonMesaj !== undefined) sonMesajMs = sonMesaj;
}
export function __binanceAkisDurumuTest(): { soket: WebSocket | null; planli: boolean; deneme: number } {
  return { soket: ws, planli: yenidenZamanlayici !== null, deneme: yenidenDeneme };
}
export function __binanceAkisiniSokTest(): void {
  if (bekci) clearInterval(bekci);
  bekci = null;
  if (yenidenZamanlayici) clearTimeout(yenidenZamanlayici);
  yenidenZamanlayici = null;
  if (ws) {
    ws.removeAllListeners();
    ws.on('error', () => undefined);
    try { ws.terminate(); } catch { /* test sökümü */ }
  }
  cleanup();
  akisUrl = BINANCE_WS_URL;
}


/**
 * Redis Pub/Sub channel — `market:price_update`. Her flush'ta o ankı taze
 * fiyatları yayınlar; `wssOnline.ts` subscriber'ı dinler ve tüm bağlı
 * client'lara fanout eder. iOS RealTimeService.swift line 755-760 zaten
 * `market:price_update` topic'i parse etmek üzere abone.
 *
 * Eski `startMarketPricePush()` 5sn snapshot broadcast yerine, her flush'ta
 * (500ms cadence + sadece yeni trade geldiyse) saliesine push.
 */
const MARKET_PRICE_UPDATE_CHANNEL = 'market:price_update';

async function flushPricesToRedis() {
  if (priceBuffer.size === 0) return;

  // Capture flush snapshot — buffer.clear() öncesinde fanout için saklanır.
  const snapshot: Record<string, number> = {};

  try {
    const now = Date.now();
    const currentMinuteSlot = Math.floor(now / 60_000);
    const currentHourSlot = Math.floor(now / 3_600_000);

    // 2026-05-03 — Live last-point update (canlı son nokta + boundary'de yeni).
    // 500ms flush cadence ile her cycle'da 1m & 1h key'lerinin son tick
    // slot'una bakılır:
    //   • Aynı dakika/saat slot ise → son tick'i zRem + zAdd (replace, fiyat
    //     değişimi son nokta'da görünür → chart canlı hareket eder)
    //   • Yeni dakika/saat slot ise → yeni tick append (yeni nokta açılır)
    // Pre-pipeline read: aktif buffer'daki coin'lerin son 1m/1h tick'leri.
    const lastTicksBySymbol: Record<string, { last1m?: string; last1h?: string }> = {};
    for (const [binanceSymbol] of priceBuffer.entries()) {
      const mapping = SYMBOL_MAP[binanceSymbol];
      if (!mapping) continue;
      const { symbol } = mapping;
      const [last1m] = await redisClient.zRange(`market:ticks:${symbol}:1m`, -1, -1);
      const [last1h] = await redisClient.zRange(`market:ticks:${symbol}:1h`, -1, -1);
      lastTicksBySymbol[symbol] = { last1m, last1h };
    }

    const pipeline = redisClient.multi();

    for (const [binanceSymbol, price] of priceBuffer.entries()) {
      const mapping = SYMBOL_MAP[binanceSymbol];
      if (!mapping) continue;

      const { coin, symbol } = mapping;
      const tickValue = `${now}:${price}`;

      // Snapshot: iOS payload format (`{ BTC: 78500.5, ETH: 3200.1, SOL: 190.2 }`).
      snapshot[symbol] = price;

      // 1. Update proxy current price (Zero Latency Grid Feed will read this)
      pipeline.setEx(`proxy:price:${coin}`, 60, price.toString());

      // 2. Tick history — sorted set (score = timestamp ms, value = "timestamp:price")
      // 1s: her flush (500ms) — son 10 dakika, raw stream
      pipeline.zAdd(`market:ticks:${symbol}:1s`, { score: now, value: tickValue });
      pipeline.zRemRangeByScore(`market:ticks:${symbol}:1s`, 0, now - TICK_RETENTION['1s'] * 1000);

      // 1m: aynı dakika ise son tick'i replace, yeni dakika ise append
      const last1m = lastTicksBySymbol[symbol]?.last1m;
      const last1mSlot = last1m ? Math.floor(parseInt(last1m.split(':')[0]) / 60_000) : -1;
      if (last1mSlot === currentMinuteSlot && last1m) {
        pipeline.zRem(`market:ticks:${symbol}:1m`, last1m);
      }
      pipeline.zAdd(`market:ticks:${symbol}:1m`, { score: now, value: tickValue });
      pipeline.zRemRangeByScore(`market:ticks:${symbol}:1m`, 0, now - TICK_RETENTION['1m'] * 1000);

      // 1h: aynı saat ise replace, yeni saat ise append
      const last1h = lastTicksBySymbol[symbol]?.last1h;
      const last1hSlot = last1h ? Math.floor(parseInt(last1h.split(':')[0]) / 3_600_000) : -1;
      if (last1hSlot === currentHourSlot && last1h) {
        pipeline.zRem(`market:ticks:${symbol}:1h`, last1h);
      }
      pipeline.zAdd(`market:ticks:${symbol}:1h`, { score: now, value: tickValue });
      pipeline.zRemRangeByScore(`market:ticks:${symbol}:1h`, 0, now - TICK_RETENTION['1h'] * 1000);
    }

    await pipeline.exec();
    // Clear buffer after successful flush
    priceBuffer.clear();

    // Saliesine fanout — Redis Pub/Sub kanalına publish et. wssOnline.ts
    // subscriber'ı dinler ve tüm client'lara WS frame olarak iletir.
    if (Object.keys(snapshot).length > 0) {
      const event = JSON.stringify({
        version: 'v1',
        type: 'MARKET_PRICE_UPDATE',
        payload: { prices: snapshot },
        meta: { ts: new Date(now).toISOString(), source: 'binance-stream' },
      });
      await redisClient.publish(MARKET_PRICE_UPDATE_CHANNEL, event);
    }
  } catch (err) {
    logger.error('Failed to flush Binance prices to Redis', { error: String(err) });
  }
}
