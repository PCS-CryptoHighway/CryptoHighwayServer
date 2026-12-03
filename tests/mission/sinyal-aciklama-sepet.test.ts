/**
 * SİNYAL AÇIKLAMASI SEPETİ/YÖNÜ YALANLAYAMAZ (2026-12-03)
 *
 * ═══ KAPATILAN KUSUR (telefon, 2026-12-02 kaydı) ════════════════════════
 * Sepet %100 BTC, EN+TR açıklama "BTC/ETH/SOL 50/30/20 … Yön: SHORT".
 * Açıklamayı sepetten türeten tek yer korpus betiğidir; panel formu yayındaki
 * metinle dolar ve Reader sepeti değiştirince ESKİ metin yeni sepetle
 * yazılıyordu (POST `createSignal` da, PATCH `updateCurrentSignal` da).
 *
 * ═══ KARAR: RET, YENİDEN TÜRETME DEĞİL ══════════════════════════════════
 * Reader sinyali panelden ELLE yazar — sunucu metni EZMEZ, çelişkiyi sebep
 * satırıyla söyler (`sinyal-aciklama-tutarlilik.ts`).
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ══════════════════════════════════════════════════
 * U1 2026-12-02 metni BTC %100 / LONG sepetle 4 çelişki verir (EN+TR × sepet+yön).
 * U2 Tutarlı korpus metni (tekli ve çoklu sepet, `BTCUSD` sembolü) 0 çelişki.
 * U4 Korpus üretecinin TÜM satırları (4 piyasa hâli × 7 sepet × 6 mercek) kendi
 *    sepet/yönüyle tutarlı; ve her satırın EN+TR metni denetçiye GÖRÜNÜR (yanlış
 *    sepet/yön verilince her satırda çelişki çıkar — denetçi kör değil).
 * U3 Serbest metin yanlış alarm üretmez ("short-term", "ETH üzerinde baskı" — mercek beyanı değil).
 * I1 Panel POST: eski metin + yeni sepet ⇒ 400 PANEL_VALIDATION, satır doğmaz.
 * I2 Panel PATCH (12-02'nin birebir yolu): yalnız sepet/yön ⇒ 400 (EN + kayıtlı TR);
 *    yalnız EN düzeltilirse TR yine durdurur; ikisi düzelince 200 ve metin
 *    Reader'ın yazdığı gibi kalır (ezilmez).
 * I3 Servis kapısı (Firebase `/intel` yolu): sepet değişimi eski metinle ret;
 *    tek başına kilit (`executeAllowed`) değişimi eski metin yüzünden ENGELLENMEZ.
 *
 * ═══ MUTASYON KANITI — tools/nobet/pnl_sinyal_mutasyon.py (S1–S16) ═════
 * Karne: tools/nobet/pnl-sinyal-mutasyon-karnesi.txt. Her test ≥2 mutasyonla
 * kırmızı. İlk turda S12 (PATCH yayındaki EN'e bakmaz) YEŞİL kaldı: iddia
 * `toContain('description: …')` idi ve "tr.description: …" satırı o alt-dizeyi
 * içeriyordu — iddialar SATIR BAŞINA çevrildi, S12 artık kırmızı.
 */
import request from 'supertest';
import prisma from '../../src/core/config/db';
import app from '../../src/app';
import { seed } from '../seed/seed.start';
import { resetDatabase } from '../utils/resetDatabase';
import * as cycleService from '../../src/features/mission/mission.cycle.service';
import { setSecureContext } from '../../src/core/config/context';
import { updateCurrentSignal } from '../../src/features/mission/mission.service';
import { aciklamaCeliskileri } from '../../src/features/mission/sinyal-aciklama-tutarlilik';
import { uret, type PiyasaDurumu } from '../../scripts/uret-mission-korpusu';

const ANAHTAR = 'aciklama-sepet-anahtari';

// 2026-12-02 kaydının metin biçimi (korpus `satirTuret` grameri).
const ESKI_EN =
  'BLEND lens on BTC/ETH/SOL 50/30/20. Basket-weighted change: 1h -0.12%, 24h -1.4%, 7d -6.2%. ' +
  'Direction: SHORT. 1h, 24h and 7d weigh equally. Simulated market on public price data.';
const ESKI_TR =
  'BTC/ETH/SOL 50/30/20 üzerinde HARMAN merceği. Sepet ağırlıklı değişim: 1 saat -0.12%, 24 saat -1.4%, 7 gün -6.2%. ' +
  'Yön: SHORT. 1 saat, 24 saat ve 7 gün eşit ağırlıkta. Halka açık fiyat verisi üzerinde simüle piyasa.';
const YENI_EN = 'BLEND lens on BTC. Direction: LONG. Reader: one asset, one click.';
const YENI_TR = 'BTC üzerinde HARMAN merceği. Yön: LONG. Tek varlık, tek tık.';

const UCLU = [
  { symbol: 'BTC', percentage: 50 },
  { symbol: 'ETH', percentage: 30 },
  { symbol: 'SOL', percentage: 20 },
];
const TEK_BTC = [{ symbol: 'BTC', percentage: 100 }];

const govde = (fazla: Record<string, unknown> = {}) => ({
  truePositionLabel: 'SHORT',
  currentMarket: 'BEARISH',
  marketTrend: 'DOWNTREND',
  trendValue: -0.3,
  mediumTermProbability: 'MEDIUM',
  mtpiValue: -0.28,
  longTermProbability: 'MEDIUM',
  ltpiValue: -0.41,
  description: ESKI_EN,
  executeAllowed: true,
  executeRules: [],
  assets: UCLU,
  tr: { description: ESKI_TR, reasoning: null },
  ...fazla,
});

const panel = (yol: string, yontem: 'post' | 'patch') =>
  request(app)[yontem](yol).set('X-Admin-Secret', ANAHTAR);

const admin = <T>(fn: () => Promise<T>) =>
  setSecureContext({ userId: 'test-admin', roles: ['ADMIN'], permissions: ['signal/CREATE', 'signal/READ'] }, fn) as Promise<T>;

/** Canlıdaki 12-02 kaydının birebir hâli: sepet BTC %100, metin eski. */
async function bayatKayit() {
  return prisma.mission.create({
    data: {
      truePositionLabel: 'LONG',
      currentMarket: 'BEARISH',
      marketTrend: 'DOWNTREND',
      trendValue: -0.3,
      mediumTermProbability: 'MEDIUM',
      mtpiValue: -0.28,
      longTermProbability: 'MEDIUM',
      ltpiValue: -0.41,
      description: ESKI_EN,
      assets: { create: [{ symbol: 'BTC', percentage: 100 }] },
    },
  });
}

describe('saf denetim', () => {
  it('🔴 U1 2026-12-02 metni BTC %100 / LONG ile 4 çelişki verir (EN+TR × sepet+yön)', () => {
    const c = aciklamaCeliskileri({
      description: ESKI_EN,
      trDescription: ESKI_TR,
      truePositionLabel: 'LONG',
      assets: [{ symbol: 'BTCUSD', percentage: 100 }],
    });
    expect(c.map(x => `${x.alan}/${x.tur}`).sort()).toEqual([
      'description/sepet',
      'description/yon',
      'tr.description/sepet',
      'tr.description/yon',
    ]);
    const sepet = c.find(x => x.alan === 'description' && x.tur === 'sepet')!;
    expect(sepet.metinde).toBe('BTC/ETH/SOL 50/30/20');
    expect(sepet.sinyalde).toBe('BTC 100');
    // Tekli TR biçimi de iddiadır: "ETH üzerinde … merceği" BTC sepetini yalanlar.
    const tekli = aciklamaCeliskileri({
      trDescription: 'ETH üzerinde HARMAN merceği. Tek varlık.',
      truePositionLabel: 'LONG',
      assets: TEK_BTC,
    });
    expect(tekli).toHaveLength(1);
    expect(tekli[0]).toMatchObject({ alan: 'tr.description', tur: 'sepet', metinde: 'ETH 100' });
  });

  it('🔴 U2 tutarlı korpus metni (tekli · çoklu · USD ekli sembol) çelişki vermez', () => {
    expect(
      aciklamaCeliskileri({
        description: YENI_EN,
        trDescription: YENI_TR,
        truePositionLabel: 'LONG',
        assets: [{ symbol: 'BTCUSD', percentage: 100 }],
      }),
    ).toEqual([]);
    expect(
      aciklamaCeliskileri({
        description: ESKI_EN,
        trDescription: ESKI_TR,
        truePositionLabel: 'SHORT',
        assets: [
          { symbol: 'BTCUSDT', percentage: 50 },
          { symbol: 'ETHUSD', percentage: 30 },
          { symbol: 'sol', percentage: 20 },
        ],
      }),
    ).toEqual([]);
  });

  it('🔴 U4 korpus üretecinin her satırı tutarlı VE denetçiye görünür (kör nokta yok)', () => {
    const durum = (s: Record<'BTC' | 'ETH' | 'SOL', [number, number, number]>): PiyasaDurumu => ({
      alindi: '2026-12-02T12:00:00.000Z',
      kaynak: 'SABIT:test',
      semboller: {
        BTC: { fiyat: 90000, yuzde1s: s.BTC[0], yuzde24s: s.BTC[1], yuzde7g: s.BTC[2] },
        ETH: { fiyat: 3000, yuzde1s: s.ETH[0], yuzde24s: s.ETH[1], yuzde7g: s.ETH[2] },
        SOL: { fiyat: 140, yuzde1s: s.SOL[0], yuzde24s: s.SOL[1], yuzde7g: s.SOL[2] },
      },
    });
    const haller = [
      durum({ BTC: [0.8, 6, 20], ETH: [0.5, 4, 12], SOL: [1.2, 7, 25] }), // boğa
      durum({ BTC: [-0.8, -6, -20], ETH: [-0.5, -4, -12], SOL: [-1.2, -7, -25] }), // ayı
      durum({ BTC: [0.1, 0.3, 0.5], ETH: [0, -0.2, 0.4], SOL: [0.05, 0.1, -0.3] }), // yatay (yön yok)
      durum({ BTC: [0.2, 6, -20], ETH: [0.1, 5, -15], SOL: [0, 4, -18] }), // karışık
    ];
    let satir = 0;
    const yonler = new Set<string>();
    for (const hal of haller) {
      for (const k of uret(hal)) {
        satir++;
        yonler.add(k.komut.truePositionLabel ?? 'NONE');
        const girdi = {
          description: k.komut.description,
          trDescription: k.tr.description,
          truePositionLabel: k.komut.truePositionLabel ?? null,
          assets: k.komut.assets,
        };
        expect({ id: `${k.sepet}×${k.mercek}`, c: aciklamaCeliskileri(girdi) }).toEqual({ id: `${k.sepet}×${k.mercek}`, c: [] });
        // Görünürlük: nakit sepeti hiçbir korpus satırının sepeti değil ⇒ EN ve TR sepet beyanı yakalanmalı.
        const yanlisSepet = aciklamaCeliskileri({ ...girdi, assets: [{ symbol: 'USDT', percentage: 100 }] });
        expect(yanlisSepet.filter(c => c.tur === 'sepet').map(c => c.alan).sort()).toEqual(['description', 'tr.description']);
        // Görünürlük: yön çevrilince EN ve TR yön beyanı yakalanmalı (yönsüz satır dahil).
        const ters = k.komut.truePositionLabel === 'LONG' ? 'SHORT' : 'LONG';
        const yanlisYon = aciklamaCeliskileri({ ...girdi, truePositionLabel: ters });
        expect(yanlisYon.filter(c => c.tur === 'yon').map(c => c.alan).sort()).toEqual(['description', 'tr.description']);
      }
    }
    // VAKUM KORUMASI: matris gerçekten koştu ve üç yön hâlinin üçü de görüldü.
    expect(satir).toBe(4 * 42);
    expect([...yonler].sort()).toEqual(['LONG', 'NONE', 'SHORT']);
  });

  it('🔴 U3 serbest metin yanlış alarm üretmez', () => {
    expect(
      aciklamaCeliskileri({
        description: 'BTC pressure pulls ETH and SOL down; short-term noise, long patience. Direction: none, hold.',
        trDescription: 'ETH üzerinde baskı var, BTC sakin. Yön: yok, bekle.',
        truePositionLabel: null,
        assets: TEK_BTC,
      }),
    ).toEqual([]);
  });
});

describe('panel ve servis kapısı', () => {
  beforeAll(async () => {
    await resetDatabase();
    await seed();
    process.env.ADMIN_API_SECRET = ANAHTAR;
    // Döngü yolu canlı fiyat çeker — bu süitin ölçtüğü şey metin kapısı.
    jest.spyOn(cycleService, 'ensureSignalCycleForSignal').mockResolvedValue(undefined as never);
  }, 90000);

  afterAll(async () => {
    jest.restoreAllMocks();
    await prisma.$disconnect();
  });

  afterEach(async () => {
    await prisma.contentTranslation.deleteMany({ where: { entityType: 'MISSION' } });
    await prisma.mission.deleteMany({});
  });

  it('🔴 I1 POST: eski metin + yeni sepet ⇒ 400 PANEL_VALIDATION, sebep satırı, satır DOĞMAZ', async () => {
    const res = await panel('/admin/intel', 'post').send(govde({ assets: TEK_BTC, truePositionLabel: 'LONG' }));
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PANEL_VALIDATION');
    // ⚠ SATIR BAŞI sorulur, alt-dize değil: "tr.description: …" satırı
    // "description: …" alt-dizesini İÇERİR — `toContain` EN satırı yokken de
    // yeşil kalırdı (mutasyon Mn bunu yakaladı).
    const satirlar: string[] = res.body.hatalar ?? [];
    expect(satirlar.some(l => l.startsWith('description: metin sepeti "BTC/ETH/SOL 50/30/20"'))).toBe(true);
    expect(satirlar.some(l => l.startsWith('description: metin yönü "SHORT"'))).toBe(true);
    expect(satirlar.some(l => l.startsWith('tr.description: metin sepeti "BTC/ETH/SOL 50/30/20"'))).toBe(true);
    expect(satirlar.some(l => l.startsWith('tr.description: metin yönü "SHORT"'))).toBe(true);
    expect(await prisma.mission.count()).toBe(0);
  }, 30000);

  it('🔴 I2 PATCH (12-02 yolu): sepet/yön değişir metin kalırsa ret; ikisi düzelince 200 ve metin EZİLMEZ', async () => {
    // VAKUM KORUMASI: tutarlı sinyal gerçekten yayınlanır.
    const ilk = await panel('/admin/intel', 'post').send(govde());
    expect(ilk.status).toBe(201);

    // 1) Yalnız sepet + yön — açıklama gönderilmez (yayındaki EN + kayıtlı TR denetlenir).
    const r1 = await panel('/admin/intel/current', 'patch').send({ assets: TEK_BTC, truePositionLabel: 'LONG' });
    expect(r1.status).toBe(400);
    expect(r1.body.code).toBe('PANEL_VALIDATION');
    const s1: string[] = r1.body.hatalar ?? [];
    expect(s1.some(l => l.startsWith('description: metin sepeti'))).toBe(true); // yayındaki EN
    expect(s1.some(l => l.startsWith('tr.description: metin sepeti'))).toBe(true); // kayıtlı TR
    const hala = await prisma.mission.findFirstOrThrow({ include: { assets: true } });
    expect(hala.assets).toHaveLength(3); // hiçbir şey yazılmadı

    // 2) Yalnız EN düzeltildi — kayıtlı TR hâlâ yalan söylüyor.
    const r2 = await panel('/admin/intel/current', 'patch').send({
      assets: TEK_BTC,
      truePositionLabel: 'LONG',
      description: YENI_EN,
    });
    expect(r2.status).toBe(400);
    const s2: string[] = r2.body.hatalar ?? [];
    expect(s2.length).toBeGreaterThan(0);
    expect(s2.some(l => l.startsWith('tr.description: metin sepeti'))).toBe(true);
    expect(s2.every(l => l.startsWith('tr.description'))).toBe(true); // EN artık temiz

    // 3) İkisi de düzeltildi ⇒ yazılır, metin Reader'ın yazdığı gibi kalır.
    const r3 = await panel('/admin/intel/current', 'patch').send({
      assets: TEK_BTC,
      truePositionLabel: 'LONG',
      description: YENI_EN,
      tr: { description: YENI_TR },
    });
    expect(r3.status).toBe(200);
    const son = await prisma.mission.findFirstOrThrow({ include: { assets: true } });
    expect(son.description).toBe(YENI_EN);
    expect(son.truePositionLabel).toBe('LONG');
    expect(son.assets.map(a => [a.symbol, Number(a.percentage)])).toEqual([['BTC', 100]]);
    const tr = await prisma.contentTranslation.findFirstOrThrow({
      where: { entityType: 'MISSION', entityId: son.id, field: 'description' },
    });
    expect(tr.value).toBe(YENI_TR);
  }, 30000);

  it('🔴 I3a servis (Firebase /intel yolu): yalnız sepet değişimi eski metinle REDDEDİLİR', async () => {
    const tutarli = await panel('/admin/intel', 'post').send(govde({ tr: undefined }));
    expect(tutarli.status).toBe(201);
    await expect(admin(() => updateCurrentSignal({ assets: TEK_BTC }))).rejects.toMatchObject({
      statusCode: 400,
      code: 'SIGNAL_DESCRIPTION_CONFLICT',
    });
    const hala = await prisma.mission.findFirstOrThrow({ include: { assets: true } });
    expect(hala.assets).toHaveLength(3);
  }, 30000);

  it('🔴 I3b servis: tek başına kilit değişimi bayat metin yüzünden ENGELLENMEZ (acil kilit açık kalır)', async () => {
    await bayatKayit();
    const sonuc = await admin(() => updateCurrentSignal({ executeAllowed: false }));
    expect((sonuc as { executeAllowed: boolean }).executeAllowed).toBe(false);
    const satir = await prisma.mission.findFirstOrThrow();
    expect(satir.executeAllowed).toBe(false);
    expect(satir.description).toBe(ESKI_EN); // dokunulmadı
  }, 30000);
});
