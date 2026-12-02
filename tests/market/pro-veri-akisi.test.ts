/**
 * PRO VERİ AKIŞI — 2.0 sunucusundan taşınan dört koruma (fix/pro-veri-akisi-2-0)
 *
 *  A · Binance akış bekçisi: AÇIK ama sessiz soket / asılı el sıkışma bırakılır
 *      ve yeniden bağlanma planlanır; geri çekilme 418/429'da Retry-After'a uyar.
 *  B · WS nabzı: pong vermeyen istemci soketi bir tur sonra terminate edilir.
 *  C · Açılış fiyat anlık görüntüsü: yalnız TAZE tikler; bütçe aşılırsa kare yok.
 *  D · Grafik geçmişi: Redis'ten yalnız saklama penceresi (BY SCORE) okunur.
 *
 * Gerçek Redis / gerçek Binance yok: dış uçlar sahte, her iddia AYIRT EDİLEBİLİR
 * değer ister (boş/0 yeşil sayılmaz).
 *
 * MUTASYONLAR (her biri en az bir testi kırmalı):
 *  M1 bekciTuru: `wsSessizMi(simdi, sonMesajMs)` → `false`        ⇒ A1 kırmızı
 *  M2 yenidenBaglanmaGecikmesi: 418/429 dalı sökülür               ⇒ A3 kırmızı
 *  M3 fiyatAnlik: tazelik süzgeci (`continue`) sökülür             ⇒ C2 kırmızı
 *  M4 wsNabiz: `ws.terminate()` sökülür                            ⇒ B1 kırmızı
 *  M5 getTickHistory: `0, -1` aralığına geri döner                 ⇒ D1 kırmızı
 */
import { EventEmitter } from 'events';
import WebSocket from 'ws';

jest.mock('../../src/core/config/redis', () => ({
  __esModule: true,
  default: {
    get: jest.fn().mockResolvedValue(null),
    setEx: jest.fn(),
    zRange: jest.fn().mockResolvedValue([]),
    zRangeWithScores: jest.fn().mockResolvedValue([]),
  },
}));

import redisClient from '../../src/core/config/redis';
import {
  bekciTuru,
  yenidenBaglanmaGecikmesi,
  retryAfterMs,
  wsSessizMi,
  FIYAT_TAZE_MS,
  ASKIDA_SOKET_MS,
  TICK_RETENTION,
  __binanceAkisiniKurTest,
  __binanceAkisDurumuTest,
  __binanceAkisiniSokTest,
} from '../../src/features/market/binance.service';
import { fiyatAnlikKaresi, butceliFiyatAnlikKaresi, tikCoz } from '../../src/sockets/fiyatAnlik';
import { wsNabziKur } from '../../src/sockets/wsNabiz';
import { getChart } from '../../src/features/market/market.service';

afterEach(() => {
  __binanceAkisiniSokTest();
  jest.useRealTimers();
});

describe('A · Binance akış bekçisi', () => {
  const sahteSoket = (readyState: number) => ({ readyState, terminate: jest.fn() });

  it('A1 · AÇIK ama FIYAT_TAZE_MS boyunca sessiz soket bırakılır', () => {
    const simdi = 1_000_000;
    __binanceAkisiniKurTest('ws://127.0.0.1:1', simdi - FIYAT_TAZE_MS - 1);
    const s = sahteSoket(WebSocket.OPEN);
    bekciTuru(simdi, s as never);
    expect(s.terminate).toHaveBeenCalledTimes(1);
  });

  it('A1b · AÇIK ve taze mesajlı soket DOKUNULMAZ', () => {
    const simdi = 1_000_000;
    __binanceAkisiniKurTest('ws://127.0.0.1:1', simdi - 100);
    const s = sahteSoket(WebSocket.OPEN);
    bekciTuru(simdi, s as never);
    expect(s.terminate).not.toHaveBeenCalled();
  });

  it('A2 · CONNECTING durumunda ASKIDA_SOKET_MS aşılınca bırakılır, öncesinde bırakılmaz', () => {
    const simdi = 2_000_000;
    __binanceAkisiniKurTest('ws://127.0.0.1:1', simdi - ASKIDA_SOKET_MS + 500);
    const erken = sahteSoket(WebSocket.CONNECTING);
    bekciTuru(simdi, erken as never);
    expect(erken.terminate).not.toHaveBeenCalled();

    __binanceAkisiniKurTest('ws://127.0.0.1:1', simdi - ASKIDA_SOKET_MS - 1);
    const asili = sahteSoket(WebSocket.CONNECTING);
    bekciTuru(simdi, asili as never);
    expect(asili.terminate).toHaveBeenCalledTimes(1);
  });

  it('A3 · 429/418 → Retry-After\'a uyulur (en az 60 sn); düz hata üstel + tavanlı', () => {
    expect(yenidenBaglanmaGecikmesi(0, { status: 429, retryAfterMs: 120_000 }, 0.5)).toBe(120_000);
    expect(yenidenBaglanmaGecikmesi(0, { status: 418, retryAfterMs: null }, 0.5)).toBe(60_000);
    expect(yenidenBaglanmaGecikmesi(0, null, 0.5)).toBe(5_000);
    expect(yenidenBaglanmaGecikmesi(1, null, 0.5)).toBe(10_000);
    expect(yenidenBaglanmaGecikmesi(10, null, 1)).toBe(60_000);
    // sarsıntı ±%30
    expect(yenidenBaglanmaGecikmesi(0, null, 0)).toBe(3_500);
    expect(yenidenBaglanmaGecikmesi(0, null, 1)).toBe(6_500);
  });

  it('A4 · Retry-After saniye ve HTTP tarihi okunur; boş → null', () => {
    expect(retryAfterMs('30')).toBe(30_000);
    expect(retryAfterMs(new Date(10_000 + 45_000).toUTCString(), 10_000)).toBe(45_000);
    expect(retryAfterMs('')).toBeNull();
    expect(retryAfterMs(undefined)).toBeNull();
    expect(wsSessizMi(10_000, 4_000)).toBe(true);
    expect(wsSessizMi(10_000, 6_000)).toBe(false);
  });

  it('A5 · gerçek soket: sunucu sessiz kalınca bekçi soketi düşürür ve yeniden bağlanma PLANLAR', async () => {
    const { WebSocketServer } = await import('ws');
    const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise(r => wss.once('listening', r));
    const port = (wss.address() as { port: number }).port;
    const { startBinancePriceStream } = await import('../../src/features/market/binance.service');
    try {
      __binanceAkisiniKurTest(`ws://127.0.0.1:${port}`);
      startBinancePriceStream();
      await new Promise(r => wss.once('connection', r));
      const ilk = __binanceAkisDurumuTest().soket;
      await new Promise<void>(r => {
        const t = setInterval(() => {
          if (ilk && ilk.readyState === WebSocket.OPEN) { clearInterval(t); r(); }
        }, 5);
      });
      // Sunucu hiç mesaj yollamıyor: bekçi turunu "6 sn sonra" koştur.
      bekciTuru(Date.now() + FIYAT_TAZE_MS + 1_000);
      const d = __binanceAkisDurumuTest();
      expect(d.soket).toBeNull();
      expect(d.planli).toBe(true);
      expect(d.deneme).toBe(1);
    } finally {
      __binanceAkisiniSokTest();
      await new Promise(r => wss.close(r));
    }
  });
});

describe('B · WS nabzı', () => {
  class SahteWss extends EventEmitter {
    clients = new Set<EventEmitter & { isAlive?: boolean; ping: jest.Mock; terminate: jest.Mock }>();
  }
  const soket = () => Object.assign(new EventEmitter(), { ping: jest.fn(), terminate: jest.fn() });

  it('B1 · pong vermeyen soket ikinci turda terminate edilir; pong veren yaşar', () => {
    jest.useFakeTimers();
    const wss = new SahteWss();
    const durdur = wsNabziKur(wss as never, 1_000);
    const olu = soket();
    const canli = soket();
    wss.clients.add(olu);
    wss.clients.add(canli);
    wss.emit('connection', olu);
    wss.emit('connection', canli);

    jest.advanceTimersByTime(1_000); // tur 1: ikisine ping
    expect(olu.ping).toHaveBeenCalledTimes(1);
    expect(canli.ping).toHaveBeenCalledTimes(1);
    canli.emit('pong');

    jest.advanceTimersByTime(1_000); // tur 2: ölü düşer
    expect(olu.terminate).toHaveBeenCalledTimes(1);
    expect(canli.terminate).not.toHaveBeenCalled();
    expect(canli.ping).toHaveBeenCalledTimes(2);
    durdur();
  });

  it('B2 · istemci mesajı da canlılık sayılır', () => {
    jest.useFakeTimers();
    const wss = new SahteWss();
    const durdur = wsNabziKur(wss as never, 1_000);
    const s = soket();
    wss.clients.add(s);
    wss.emit('connection', s);
    jest.advanceTimersByTime(1_000);
    s.emit('message', 'x');
    jest.advanceTimersByTime(1_000);
    expect(s.terminate).not.toHaveBeenCalled();
    durdur();
  });
});

describe('C · açılış fiyat anlık görüntüsü', () => {
  const sahteRedis = (tikler: Record<string, string | undefined>) => ({
    zRange: jest.fn(async (anahtar: string) => {
      const sym = anahtar.split(':')[2];
      return tikler[sym] ? [tikler[sym] as string] : [];
    }),
  });

  it('C1 · taze tikler fiyat + asOf ile gider', async () => {
    const simdi = 50_000;
    const r = sahteRedis({ BTC: `${simdi - 400}:91234.5`, ETH: `${simdi - 900}:3210.25` });
    const k = await fiyatAnlikKaresi(r as never, simdi, ['BTC', 'ETH', 'SOL']);
    expect(k).toEqual({
      type: 'market:price_update',
      payload: { prices: { BTC: 91234.5, ETH: 3210.25 }, asOf: { BTC: simdi - 400, ETH: simdi - 900 } },
    });
    expect(r.zRange).toHaveBeenCalledWith('market:ticks:BTC:1s', -1, -1);
  });

  it('C2 · bayat tik (FIYAT_TAZE_MS dışında) GİTMEZ; hepsi bayatsa kare yok', async () => {
    const simdi = 100_000;
    const r = sahteRedis({ BTC: `${simdi - 400}:91234.5`, SOL: `${simdi - FIYAT_TAZE_MS - 1}:150` });
    const k = await fiyatAnlikKaresi(r as never, simdi, ['BTC', 'SOL']);
    expect(k?.payload.prices).toEqual({ BTC: 91234.5 });
    expect(k?.payload.asOf).toEqual({ BTC: simdi - 400 });

    const yalnizBayat = sahteRedis({ SOL: `${simdi - 60_000}:150` });
    expect(await fiyatAnlikKaresi(yalnizBayat as never, simdi, ['SOL'])).toBeNull();
  });

  it('C3 · bütçe aşılırsa ya da okuma düşerse kare yok', async () => {
    const yavas = () => new Promise<never>(() => undefined);
    expect(await butceliFiyatAnlikKaresi(yavas, 20)).toBeNull();
    expect(await butceliFiyatAnlikKaresi(() => Promise.reject(new Error('redis')), 20)).toBeNull();
    const kare = { type: 'market:price_update' as const, payload: { prices: { BTC: 1 }, asOf: { BTC: 1 } } };
    expect(await butceliFiyatAnlikKaresi(async () => kare, 50)).toBe(kare);
    expect(tikCoz('bozuk')).toBeNull();
  });
});

describe('D · grafik geçmişi saklama penceresi', () => {
  it('D1 · 1s grafiği Redis\'ten yalnız son 10 dakikayı SKOR ile ister', async () => {
    const z = redisClient.zRangeWithScores as unknown as jest.Mock;
    z.mockResolvedValueOnce([{ value: '9000:999', score: 9000 }]);
    const once = Date.now();
    const seri = await getChart('BTC', '1s');
    const sonra = Date.now();
    expect(seri).toEqual([[9000, 999]]);
    const [anahtar, alt, ust, secenek] = z.mock.calls[0];
    expect(anahtar).toBe('market:ticks:BTC:1s');
    expect(secenek).toEqual({ BY: 'SCORE' });
    expect(alt).toBeGreaterThanOrEqual(once - TICK_RETENTION['1s'] * 1000);
    expect(alt).toBeLessThanOrEqual(sonra - TICK_RETENTION['1s'] * 1000);
    expect(ust).toBeGreaterThanOrEqual(once);
  });
});

describe('E · /market/prices › olcum (2.0 REST yedeği)', () => {
  it('E1 · taze kare → sembol başına { price, asOf, tazeMs }; kare yoksa / okuma düşerse {}', async () => {
    const { fiyatOlcumu } = await import('../../src/sockets/fiyatAnlik');
    const kare = {
      type: 'market:price_update' as const,
      payload: { prices: { BTC: 91234.5, ETH: 3210.25 }, asOf: { BTC: 7_000, ETH: 7_500 } },
    };
    expect(await fiyatOlcumu(async () => kare)).toEqual({
      BTC: { price: 91234.5, asOf: 7_000, tazeMs: FIYAT_TAZE_MS },
      ETH: { price: 3210.25, asOf: 7_500, tazeMs: FIYAT_TAZE_MS },
    });
    expect(await fiyatOlcumu(async () => null)).toEqual({});
    expect(await fiyatOlcumu(() => Promise.reject(new Error('redis')))).toEqual({});
  });

  it('E2 · handler yanıtı `data` (eski sözleşme) + `olcum` (yalnız taze tik) taşır', async () => {
    const simdi = Date.now();
    (redisClient.zRange as unknown as jest.Mock).mockImplementation(async (k: string) =>
      k === 'market:ticks:BTC:1s' ? [`${simdi - 200}:90000.5`] : k === 'market:ticks:SOL:1s' ? [`${simdi - 60_000}:150`] : [],
    );
    const { getPricesHandler } = await import('../../src/features/market/market.controller');
    const json = jest.fn();
    await getPricesHandler({} as never, { json } as never, jest.fn());
    expect(json).toHaveBeenCalledTimes(1);
    const govde = json.mock.calls[0][0];
    expect(govde).toHaveProperty('data');
    expect(govde.olcum).toEqual({ BTC: { price: 90000.5, asOf: simdi - 200, tazeMs: FIYAT_TAZE_MS } });
  });
});
