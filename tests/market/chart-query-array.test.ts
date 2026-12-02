/**
 * PUBLIC SINIRDA TEKRARLANAN QUERY — `as string` iddiası 500 ürettiriyordu.
 * (PK-teknik-07 · 2026-08-22)
 *
 * ═══ ÇİVİLENEN ═══════════════════════════════════════════════════════════
 * `GET /market/chart?symbol=BTC&symbol=ETH` — Express tekrarlanan anahtarı
 * DİZİ verir. `(req.query.symbol as string)` bir denetim değil bir iddiadır;
 * dizi `getChart`e geçip `symbol.toUpperCase()`i patlatıyor, errorMiddleware
 * bunu 500'e yükseltiyordu. Rota `app.use(authenticator)`dan ÖNCE mount —
 * yani 500 KİMLİKSİZ üretilebiliyordu.
 *
 * ═══ NİYE "200 DÖNDÜ" YETMEZ (kapı kendi kurulumunu ölçmemeli) ═══════════
 * Sadece `expect(status).toBe(200)` yazsaydım kapı zayıf olurdu: handler
 * sessizce YANLIŞ seriyi (ETH) döndürse ya da her şeyi varsayılana düşürse
 * yine 200 görürdüm. Bu yüzden dış uçlar (CoinGecko / Redis tick) AYIRT
 * EDİLEBİLİR veri döndürecek şekilde sahtelendi ve testler GÖVDENİN HANGİ
 * KAYNAKTAN geldiğini iddia eder:
 *   • bitcoin serisi  → [[1_000, 111]]
 *   • ethereum serisi → [[2_000, 222]]
 *   • Redis tick      → [[9_000, 999]]
 * Böylece "ilk değer alındı mı", "tek seri mi", "hangi kod yolu koştu"
 * sorularının üçü de gövdeden okunur.
 *
 * ═══ VAKUM KORUMASI ══════════════════════════════════════════════════════
 * Boş gövde (`data: []`) bu serviste BAŞARISIZLIĞIN de şeklidir:
 * `getCoinGeckoChart` her hatayı yutup `[]` döner, bilinmeyen sembol de `[]`
 * döner. Bu yüzden hiçbir test `[]`i yeşil saymaz — her iddia DOLU ve
 * BEKLENEN diziye eşitlik ister, ayrıca hangi dış ucun çağrıldığı (veya
 * ÇAĞRILMADIĞI) ayrıca doğrulanır.
 *
 * ═══ MUTASYON ════════════════════════════════════════════════════════════
 * `src/core/http/query.ts` gövdesi `return value as string`e çevrilirse:
 *   • dizi testi → 500 (TypeError)
 *   • interval testi → tick yolu yerine CoinGecko yolu (yanlış seri)
 * İkisi de KIRMIZI olmalıdır.
 */

// Redis GERÇEK bağlantı kurmamalı: `getCoinGeckoChart` cache okumasını
// try/catch DIŞINDA yapar (`const cached = await redisClient.get(...)`),
// yani kapalı istemci burada düz 500 üretir ve testler kusurdan BAĞIMSIZ
// kızarırdı — yani sahte kırmızı.
jest.mock('../../src/core/config/redis', () => ({
  __esModule: true,
  default: {
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue('OK'),
    setEx: jest.fn().mockResolvedValue('OK'),
    del: jest.fn().mockResolvedValue(1),
    zRangeWithScores: jest.fn().mockResolvedValue([]),
    isOpen: false,
  },
  publisher: { publish: jest.fn().mockResolvedValue(1), setEx: jest.fn().mockResolvedValue('OK') },
  subscriber: { subscribe: jest.fn(), unsubscribe: jest.fn(), isOpen: false },
  redisOptions: { url: 'redis://localhost:6379' },
  initRedis: jest.fn().mockResolvedValue(undefined),
}));

// CoinGecko'ya GERÇEK ağ isteği atılmamalı (yavaş + kararsız + rate-limit).
jest.mock('axios', () => {
  const get = jest.fn();
  return {
    __esModule: true,
    default: { get, post: jest.fn(), put: jest.fn(), delete: jest.fn(), create: jest.fn(() => ({ get })) },
    get,
    post: jest.fn(),
    isAxiosError: () => false,
  };
});

import request from 'supertest';
import app from '../../src/app';
import axios from 'axios';
import redisClient from '../../src/core/config/redis';

const BITCOIN_SERISI = [[1000, 111]];
const ETHEREUM_SERISI = [[2000, 222]];
/** Redis tick kaydı `"<ts>:<fiyat>"` biçiminde tutulur (market.service.ts). */
const TICK_KAYITLARI = [{ value: '9000:999', score: 9000 }];
const TICK_SERISI = [[9000, 999]];

const axiosGet = axios.get as jest.Mock;
const redisGet = redisClient.get as unknown as jest.Mock;
const redisZRange = redisClient.zRangeWithScores as unknown as jest.Mock;

beforeEach(() => {
  // `clearMocks: true` (jest.config.js) her testte implementasyonları da
  // sıfırlar; bu yüzden HER testte yeniden kurulmaları ZORUNLU.
  redisGet.mockResolvedValue(null); // cache DAİMA soğuk → kod yolu gerçekten koşsun
  redisZRange.mockResolvedValue(TICK_KAYITLARI);
  axiosGet.mockImplementation(async (url: string) => {
    if (String(url).includes('/coins/bitcoin/market_chart')) return { data: { prices: BITCOIN_SERISI } };
    if (String(url).includes('/coins/ethereum/market_chart')) return { data: { prices: ETHEREUM_SERISI } };
    throw new Error(`beklenmeyen dış çağrı: ${url}`);
  });
});

describe('GET /market/chart — tekrarlanan query anahtarı (public sınır)', () => {
  it('?symbol=BTC&symbol=ETH → 200 ve TEK seri: İLK değer (BTC)', async () => {
    const res = await request(app).get('/market/chart?symbol=BTC&symbol=ETH');

    // Kusur duruyorken burası 500'dür (TypeError: symbol.toUpperCase is not a function).
    expect(res.status).toBe(200);
    // Boş dizi bu serviste HATA şeklidir — asla yeşil sayılmaz.
    expect(res.body.data).toEqual(BITCOIN_SERISI);
    // "Tek seri" iddiası: ethereum ucuna HİÇ gidilmemiş olmalı.
    expect(axiosGet).toHaveBeenCalledTimes(1);
    expect(String(axiosGet.mock.calls[0][0])).toContain('/coins/bitcoin/market_chart');
  });

  it('?interval=1m&interval=1D → İLK değer (1m) tick yolunu seçer, CoinGecko’ya gidilmez', async () => {
    // Bu test niye status'e değil KOD YOLUNA bakıyor: interval dizisi bugün
    // 500 ÜRETMEZ — `intervalToDays` bilinmeyen değeri sessizce 1 güne düşürür
    // ve 200 döner. Yani "200 mü?" sorusu bu kusuru GÖREMEZ. Görünür fark
    // kaynaktır: '1m' bir TICK interval'idir → Redis; dizi ise CoinGecko.
    const res = await request(app).get('/market/chart?symbol=BTC&interval=1m&interval=1D');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(TICK_SERISI);
    // fix/pro-veri-akisi-2-0: tick yolu artık saklama penceresini SKOR ile okur.
    expect(redisZRange).toHaveBeenCalledWith('market:ticks:BTC:1m', expect.any(Number), expect.any(Number), { BY: 'SCORE' });
    expect(axiosGet).not.toHaveBeenCalled();
  });

  it('tek değerli istek DEĞİŞMEDİ: ?symbol=ETH&interval=1D → ethereum serisi', async () => {
    const res = await request(app).get('/market/chart?symbol=ETH&interval=1D');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(ETHEREUM_SERISI);
    expect(String(axiosGet.mock.calls[0][0])).toContain('/coins/ethereum/market_chart');
  });

  it('boş dize hâlâ BTC’ye düşer: ?symbol= → bitcoin serisi (`??` değil `||` kararının kapısı)', async () => {
    // `firstQuery(...) ?? 'BTC'` yazılsaydı `''` yakalanmaz, getChart('')
    // koşar ve BOŞ grafik dönerdi. Bu kapı o sessiz gerilemeyi kırmızı yapar.
    const res = await request(app).get('/market/chart?symbol=');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(BITCOIN_SERISI);
  });

  it('nesne biçimli query de çökertmez: ?symbol[x]=BTC → varsayılan BTC', async () => {
    // Express'in query çözümleyicisi biçime göre nesne üretebilir; `as string`
    // onu da susturur ve aynı TypeError'a götürürdü.
    const res = await request(app).get('/market/chart?symbol[x]=BTC');

    expect(res.status).toBe(200);
    expect(res.body.data).toEqual(BITCOIN_SERISI);
  });
});
