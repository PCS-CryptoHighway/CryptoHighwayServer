/**
 * SİNYAL PANELİ — kapı, doğrulama ve TR yazımı (21.304 · 2026-09-21)
 *
 * ═══ NEDEN VAR ══════════════════════════════════════════════════════════
 * Sinyal içeriği bugüne kadar YALNIZ bir betikle yazıldı (canlıda bir kez,
 * 2026-09-11) ve elle değiştirmenin yolu curl'dü. Panel bu yolu açıyor; bu
 * süit panelin SÖZLEŞMESİNİ çiviler:
 *
 *   1. Kapı: anahtar yoksa/yanlışsa yazılmaz (401).
 *   2. Ekranın görünmez kuralları: `mediumTermProbability`/`longTermProbability`
 *      ekranda ÇİZİLMEZ ama iOS decode'u için zorunludur — panel boş geçirmez.
 *   3. Ölçek: `mtpi/ltpi/trend` [-1, +1] dışındaysa grafik ile yazı birbirini
 *      yalanlar (halka dolu, yazı "3.70") — panel reddeder.
 *   4. Yüzdeler: tam sayı ve toplam 100 (ekran `Double`ı ham basıyor).
 *   5. Para etiği: "guaranteed profit" gibi metin yazılamaz.
 *   6. TR metin GERÇEKTEN yazılır — bugün var olmayan tek yazma yolu buydu.
 *   7. Güncelleme sayaçları KORUR (yeni satır açmaz).
 *
 * ⚠ `ensureSignalCycleForSignal` sabitlenir: o yol canlı fiyat çeker ve bu
 * süitin ölçtüğü şey döngü değil, PANELDİR.
 */
import request from 'supertest';
import prisma from '../../src/core/config/db';
import app from '../../src/app';
import { seed } from '../seed/seed.start';
import { resetDatabase } from '../utils/resetDatabase';
import * as cycleService from '../../src/features/mission/mission.cycle.service';

const ANAHTAR = 'panel-test-anahtari';

const govde = (fazla: Record<string, unknown> = {}) => ({
  truePositionLabel: 'LONG',
  currentMarket: 'BULLISH',
  marketTrend: 'UPTREND',
  trendValue: 0.42,
  mediumTermProbability: 'HIGH',
  mtpiValue: 0.31,
  longTermProbability: 'MEDIUM',
  ltpiValue: 0.12,
  description: 'Basket leans to majors.',
  executeAllowed: true,
  executeRules: [],
  assets: [
    { symbol: 'BTC', percentage: 60 },
    { symbol: 'ETH', percentage: 40 },
  ],
  ...fazla,
});

const panel = (yol: string, yontem: 'get' | 'post' | 'patch', anahtar: string | null = ANAHTAR) => {
  const r = request(app)[yontem](yol);
  return anahtar === null ? r : r.set('X-Admin-Secret', anahtar);
};

beforeAll(async () => {
  await resetDatabase();
  await seed();
  process.env.ADMIN_API_SECRET = ANAHTAR;
  // Döngü yolu canlı fiyat çeker — panelin ölçümü değil.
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

describe('/admin/intel — kapı', () => {
  it('🔴 anahtarsız istek 401 — ve HİÇBİR satır doğmaz', async () => {
    const res = await panel('/admin/intel', 'post', null).send(govde());
    expect(res.status).toBe(401);
    expect(await prisma.mission.count()).toBe(0);
  }, 30000);

  it('🔴 yanlış anahtar 401', async () => {
    const res = await panel('/admin/intel', 'post', 'yanlis').send(govde());
    expect(res.status).toBe(401);
    expect(await prisma.mission.count()).toBe(0);
  }, 30000);

  it('🔴 sunucuda anahtar YOKSA 503 — "anahtarın yanlış" ile "kapı hiç kurulmamış" AYRI şeydir', async () => {
    // Canlıda ölçülemeyen tek şey buydu: env okuma izni yok, ve iki arıza aynı
    // 401'i veriyordu. Panel 401 deyince Reader kendi anahtarını suçlar; oysa
    // sunucuda ADMIN_API_SECRET hiç tanımlı olmayabilir. Kapı artık konuşuyor.
    const yedek = process.env.ADMIN_API_SECRET;
    delete process.env.ADMIN_API_SECRET;
    try {
      const res = await panel('/admin/intel', 'post').send(govde());
      expect(res.status).toBe(503);
      expect(String(res.body.message)).toContain('ADMIN_API_SECRET');
      expect(await prisma.mission.count()).toBe(0);
    } finally {
      process.env.ADMIN_API_SECRET = yedek;
    }
  }, 30000);
});

describe('/admin/intel — ekranın görünmez kuralları', () => {
  it('🔴 VAKUM KORUMASI: geçerli gövde GERÇEKTEN yazılır (kapı yanlış sebeple yeşil olmasın)', async () => {
    const res = await panel('/admin/intel', 'post').send(govde());
    expect(res.status).toBe(201);
    const satir = await prisma.mission.findFirstOrThrow({ include: { assets: true } });
    expect(satir.currentMarket).toBe('BULLISH');
    expect(satir.assets).toHaveLength(2);
  }, 30000);

  it('🔴 ekranda GÖRÜNMEYEN zorunlu alan boşsa yazılmaz (iOS kartı "UNKNOWN"a düşerdi)', async () => {
    const eksik = govde();
    delete (eksik as Record<string, unknown>).mediumTermProbability;
    const res = await panel('/admin/intel', 'post').send(eksik);
    expect(res.status).toBe(400);
    // ⚠ Yalnız 400 sormak YETMEZ: zod şeması da bu alanı zorunlu tutuyor ve
    // panel kapısı SÖKÜLSE BİLE 400 dönerdi (mutasyon M4 bunu yakaladı).
    // Panelin KENDİ sebep listesi sorulur — kapı buradan konuşur.
    expect(res.body.code).toBe('PANEL_VALIDATION');
    expect((res.body.hatalar ?? []).join(' ')).toContain('mediumTermProbability');
    expect(await prisma.mission.count()).toBe(0);
  }, 30000);

  it('🔴 ölçek dışı MTPI reddedilir (halka dolu ama yazı "3.70" derdi)', async () => {
    const res = await panel('/admin/intel', 'post').send(govde({ mtpiValue: 3.7 }));
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('mtpiValue');
    expect(await prisma.mission.count()).toBe(0);
  }, 30000);

  it('🔴 toplam 100 değilse yazılmaz', async () => {
    const res = await panel('/admin/intel', 'post').send(
      govde({ assets: [{ symbol: 'BTC', percentage: 60 }, { symbol: 'ETH', percentage: 30 }] }),
    );
    expect(res.status).toBe(400);
    // Aynı gerekçe (M2): zod da toplam-100 istiyor; panelin kapısı ayrı sorulur.
    expect(res.body.code).toBe('PANEL_VALIDATION');
    expect((res.body.hatalar ?? []).join(' ')).toContain('toplam');
    expect(await prisma.mission.count()).toBe(0);
  }, 30000);

  it('🔴 ondalık yüzde reddedilir (ekran "%22.5" basar, geçmiş kartı keser)', async () => {
    const res = await panel('/admin/intel', 'post').send(
      govde({ assets: [{ symbol: 'BTC', percentage: 60.5 }, { symbol: 'ETH', percentage: 39.5 }] }),
    );
    expect(res.status).toBe(400);
    expect(await prisma.mission.count()).toBe(0);
  }, 30000);

  it('sembol BÜYÜK HARFE çevrilir (ekran ham basıyor: "Spot btc")', async () => {
    const res = await panel('/admin/intel', 'post').send(
      govde({ assets: [{ symbol: 'btc', percentage: 60 }, { symbol: 'eth', percentage: 40 }] }),
    );
    expect(res.status).toBe(201);
    const satir = await prisma.mission.findFirstOrThrow({ include: { assets: true } });
    expect(satir.assets.map(a => a.symbol).sort()).toEqual(['BTC', 'ETH']);
  }, 30000);
});

describe('/admin/intel — para etiği', () => {
  it('🔴 yasak dil yazılamaz (para vaadi)', async () => {
    const res = await panel('/admin/intel', 'post').send(
      govde({ description: 'Guaranteed profit this week.' }),
    );
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toContain('YASAK DİL');
    expect(await prisma.mission.count()).toBe(0);
  }, 30000);

  it('🔴 yasak dil TÜRKÇE alanda da yakalanır', async () => {
    const res = await panel('/admin/intel', 'post').send(
      govde({ tr: { description: 'Bu hafta risksiz kazanç.' } }),
    );
    expect(res.status).toBe(400);
    expect(await prisma.mission.count()).toBe(0);
  }, 30000);
});

describe('/admin/intel — TR metin ve okuma', () => {
  it('🔴 ASIL İDDİA: TR metin GERÇEKTEN yazılır ve okuma ucundan geri gelir', async () => {
    const yazim = await panel('/admin/intel', 'post').send(
      govde({ tr: { description: 'Sepet ağırlığı majörlerde.', reasoning: 'Haftalık yapı bozulmadı.' } }),
    );
    expect(yazim.status).toBe(201);

    const satir = await prisma.mission.findFirstOrThrow();
    const ceviriler = await prisma.contentTranslation.findMany({
      where: { entityType: 'MISSION', entityId: satir.id, locale: 'tr' },
    });
    expect(ceviriler.map(c => c.field).sort()).toEqual(['description', 'reasoning']);

    const okuma = await panel('/admin/intel/current', 'get');
    expect(okuma.status).toBe(200);
    expect(okuma.body.data.tr.description).toBe('Sepet ağırlığı majörlerde.');
    expect(okuma.body.data.assets).toHaveLength(2);
  }, 30000);
});

describe('/admin/intel/current — güncelleme', () => {
  it('🔴 güncelleme SAYAÇLARI KORUR ve yeni satır açmaz', async () => {
    await panel('/admin/intel', 'post').send(govde());
    const once = await prisma.mission.findFirstOrThrow();
    await prisma.mission.update({ where: { id: once.id }, data: { executeCount: 7, reactionCount: 3 } });

    const res = await panel('/admin/intel/current', 'patch').send({
      currentMarket: 'BEARISH',
      tr: { description: 'Güncellendi.' },
    });
    expect(res.status).toBe(200);

    const sonra = await prisma.mission.findFirstOrThrow();
    expect(sonra.id).toBe(once.id);
    expect(sonra.currentMarket).toBe('BEARISH');
    expect(sonra.executeCount).toBe(7);
    expect(sonra.reactionCount).toBe(3);
    expect(await prisma.mission.count()).toBe(1);

    const ceviri = await prisma.contentTranslation.findFirstOrThrow({
      where: { entityType: 'MISSION', entityId: once.id, field: 'description' },
    });
    expect(ceviri.value).toBe('Güncellendi.');
  }, 30000);

  it('KONTROL: yeni sinyal AYRI satır doğurur (iki düğme iki şey yapar)', async () => {
    await panel('/admin/intel', 'post').send(govde());
    await panel('/admin/intel', 'post').send(govde({ currentMarket: 'NEUTRAL' }));
    expect(await prisma.mission.count()).toBe(2);
    const okuma = await panel('/admin/intel/current', 'get');
    expect(okuma.body.data.currentMarket).toBe('NEUTRAL');
  }, 30000);
});
