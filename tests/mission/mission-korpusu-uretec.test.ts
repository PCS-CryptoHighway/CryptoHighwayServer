/**
 * MISSION KORPUSU ÜRETECİ NÖBETİ — `scripts/uret-mission-korpusu.ts`
 * (motor:mission-sinyal-korpusu · PARK-PROD · 2026-09-10)
 *
 * ═══ YASALAR ═══════════════════════════════════════════════════════════
 *  Y1 DETERMİNİZM  Aynı girdi → aynı çıktı (derin eşit); kimlik durumdan
 *                  bağımsız (boğa ve ayı aynı id kümesini verir).
 *  Y2 HACİM+ŞEMA   ≥40 satır; her satır sunucunun KENDİ zod şemasından
 *                  geçer; varlık yüzdeleri 100; semboller kapsam içi ve
 *                  döngü ölçeğinde (`BTCUSD`); sayılar [-1, 1]; createdAt
 *                  artan; sonuncu = geniş sepet × BLEND (güncel sinyal).
 *  Y3 KURAL        Boğa → LONG/BULLISH/UPTREND; ayı → SHORT/BEARISH/
 *                  DOWNTREND; yatay → yön YOK + BLOCK; karışık → COUNTER-
 *                  MOVE; sepet ağırlığı aritmetiği doğru.
 *  Y4 GERÇEK KAPI  Yönlü etiketleri `sinyalYonunuTuret` kabul eder; yönsüz
 *                  satırda `checkExecuteGate` gerçekten BLOK der.
 *  Y5 DİL          Para vaadi / aciliyet: 4 durumda 0 isabet; tarayıcı canlı.
 *  Y6 KAPSAM       Sepetler ∪ = ILAN_EDILEN_COINLER; COIN_ID anahtarları aynı.
 *  Y7 GİRDİ        Eksik/bozuk `--sabit` uydurulmaz, reddedilir.
 *  Y8 DB           Kuru koşu YAZMAZ; `--yaz` yazar; ikinci koşu idempotent;
 *                  durum değişince aynı id'ler güncellenir, createdAt sabit;
 *                  `getCurrentSignal` sırası (createdAt desc) sonuncuyu verir.
 *  Y9 TÜRKÇE YÜZDE Türkçe metin oyunun biçimiyle yazar (`-%0,19`), İngilizce
 *                  "-0.19%" değil; canlı sayım betiği ikisini ayırır, yazmaz.
 *
 * Mutasyon kanıtı: tools/plan/kanit/mutasyon_mission_korpusu.py
 * Koşum: npm run test:izole -- tests/mission/mission-korpusu-uretec.test.ts
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import prisma from '../../src/core/config/db';
import { resetDatabase } from '../utils/resetDatabase';
import { ILAN_EDILEN_COINLER } from '../../src/features/market/coin-kapsami';
import { createSignalCommandSchema } from '../../src/features/mission/mission.schema';
import { checkExecuteGate, sinyalYonunuTuret } from '../../src/features/mission/mission.service';
import { normalizeTradingSymbol } from '../../src/features/mission/mission.cycle.service';
import {
  CIKIS,
  COIN_ID,
  EN_AZ_SATIR,
  ESIK,
  MERCEKLER,
  SEPETLER,
  YASAK_KALIPLAR,
  durumuDogrula,
  main,
  uret,
  yasakTara,
  type KorpusSatiri,
  type PiyasaDurumu,
} from '../../scripts/uret-mission-korpusu';

const durum = (
  ad: string,
  s: Record<'BTC' | 'ETH' | 'SOL', [number, number, number, number]>,
): PiyasaDurumu => ({
  alindi: '2026-09-10T12:00:00.000Z',
  kaynak: `SABİT:test-${ad}`,
  semboller: {
    BTC: { fiyat: s.BTC[0], yuzde1s: s.BTC[1], yuzde24s: s.BTC[2], yuzde7g: s.BTC[3] },
    ETH: { fiyat: s.ETH[0], yuzde1s: s.ETH[1], yuzde24s: s.ETH[2], yuzde7g: s.ETH[3] },
    SOL: { fiyat: s.SOL[0], yuzde1s: s.SOL[1], yuzde24s: s.SOL[2], yuzde7g: s.SOL[3] },
  },
});

const BOGA = durum('boga', { BTC: [80000, 0.8, 6, 20], ETH: [2600, 0.5, 4, 12], SOL: [140, 1.2, 7, 25] });
const AYI = durum('ayi', { BTC: [70000, -0.8, -6, -20], ETH: [2200, -0.5, -4, -12], SOL: [110, -1.2, -7, -25] });
const YATAY = durum('yatay', { BTC: [77000, 0.1, 0.3, 0.5], ETH: [2450, 0.0, -0.2, 0.4], SOL: [130, 0.05, 0.1, -0.3] });
const KARISIK = durum('karisik', { BTC: [77000, 0.2, 6, -20], ETH: [2450, 0.1, 5, -15], SOL: [130, 0.0, 4, -18] });

const bul = (satirlar: KorpusSatiri[], sepet: string, mercek: string): KorpusSatiri => {
  const s = satirlar.find(x => x.sepet === sepet && x.mercek === mercek);
  if (!s) throw new Error(`satır yok: ${sepet} × ${mercek}`);
  return s;
};

let tmp: string;
const dosya = (ad: string, d: PiyasaDurumu): string => {
  const p = path.join(tmp, `${ad}.json`);
  fs.writeFileSync(p, JSON.stringify(d));
  return p;
};
const kosum = async (argv: string[]) => {
  const satirlar: string[] = [];
  const kod = await main(argv, m => satirlar.push(m));
  return { kod, cikti: satirlar.join('\n') };
};

beforeAll(async () => {
  await resetDatabase();
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mission-korpusu-'));
}, 60000);

describe('Y1 · DETERMİNİZM', () => {
  it('🔴 aynı girdi → derin eşit çıktı; kimlikler durumdan bağımsız', () => {
    const a = uret(BOGA);
    const b = uret(BOGA);
    expect(a).toEqual(b);
    const c = uret(AYI);
    expect(c.map(x => x.id)).toEqual(a.map(x => x.id));
    expect(c.map(x => x.komut.trendValue)).not.toEqual(a.map(x => x.komut.trendValue));
    // uuid biçimi — `reactToSignal` şeması `id: uuid` ister.
    for (const s of a) expect(s.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe('Y2 · HACİM + ŞEMA', () => {
  const satirlar = uret(BOGA);

  it('🔴 ≥40 satır ve matris tam (sepet × mercek)', () => {
    expect(EN_AZ_SATIR).toBe(40);
    expect(satirlar.length).toBeGreaterThanOrEqual(EN_AZ_SATIR);
    expect(satirlar.length).toBe(SEPETLER.length * MERCEKLER.length);
    expect(new Set(satirlar.map(s => s.id)).size).toBe(satirlar.length);
  });

  it('🔴 her satır sunucunun kendi zod şemasından geçer; alanlar dolu; sayılar sınırda', () => {
    for (const s of satirlar) {
      expect(() => createSignalCommandSchema.parse(s.komut)).not.toThrow();
      for (const alan of ['description', 'reasoning', 'currentMarket', 'marketTrend', 'mediumTermProbability', 'longTermProbability'] as const) {
        expect((s.komut[alan] as string).length).toBeGreaterThan(0);
      }
      for (const n of [s.komut.trendValue, s.komut.mtpiValue, s.komut.ltpiValue]) {
        expect(n).toBeGreaterThanOrEqual(-1);
        expect(n).toBeLessThanOrEqual(1);
      }
      expect(s.komut.assets.reduce((t, a) => t + a.percentage, 0)).toBe(100);
      for (const a of s.komut.assets) {
        expect(a.symbol).toMatch(/USD$/);
        expect(normalizeTradingSymbol(a.symbol)).toBe(a.symbol);
      }
      expect(s.tr.description.length).toBeGreaterThan(0);
      expect(s.tr.reasoning.length).toBeGreaterThan(0);
      expect(s.komut.executeRules.length).toBe(1);
    }
  });

  it('🔴 createdAt artan; sonuncu = BTC-ETH-SOL × BLEND (getCurrentSignal bunu güncel sayar)', () => {
    for (let i = 1; i < satirlar.length; i++) {
      expect(Date.parse(satirlar[i].createdAt)).toBeGreaterThan(Date.parse(satirlar[i - 1].createdAt));
    }
    const son = satirlar[satirlar.length - 1];
    expect(son.sepet).toBe('BTC-ETH-SOL');
    expect(son.mercek).toBe('BLEND');
  });
});

describe('Y3 · KURAL — yön, etiket, ağırlık', () => {
  it('🔴 boğa: BTC × MOMENTUM → LONG · BULLISH · UPTREND · HIGH/HIGH · APPLY_DISPLAYED', () => {
    const s = bul(uret(BOGA), 'BTC', 'MOMENTUM');
    expect(s.komut.truePositionLabel).toBe('LONG');
    expect(s.komut.currentMarket).toBe('BULLISH');
    expect(s.komut.marketTrend).toBe('UPTREND');
    expect(s.komut.mtpiValue).toBe(1); // clamp(6/5)
    expect(s.komut.ltpiValue).toBe(1); // clamp(20/15)
    expect(s.komut.mediumTermProbability).toBe('HIGH');
    expect(s.komut.longTermProbability).toBe('HIGH');
    expect(s.komut.trendValue).toBe(1);
    expect(s.komut.executeRules[0].action).toBe('APPLY_DISPLAYED');
    expect(s.komut.warningLabel).toBeUndefined();
  });

  it('🔴 ayı: BTC × MOMENTUM → SHORT · BEARISH · DOWNTREND', () => {
    const s = bul(uret(AYI), 'BTC', 'MOMENTUM');
    expect(s.komut.truePositionLabel).toBe('SHORT');
    expect(s.komut.currentMarket).toBe('BEARISH');
    expect(s.komut.marketTrend).toBe('DOWNTREND');
    expect(s.komut.trendValue).toBe(-1);
  });

  it('🔴 yatay: her satırda yön YOK, etiket boş, warning NO DIRECTION, tek kural BLOCK', () => {
    const satirlar = uret(YATAY);
    for (const s of satirlar) {
      expect(s.komut.truePositionLabel).toBeUndefined();
      expect(s.komut.warningLabel).toBe('NO DIRECTION');
      expect(s.komut.executeRules).toEqual([
        { label: 'No direction', cohort: 'ALL', action: 'BLOCK', blockMessage: 'No direction under this lens today. Hold.' },
      ]);
      expect(Math.abs(s.komut.trendValue)).toBeLessThan(ESIK);
      expect(s.komut.mediumTermProbability).toBe('LOW');
    }
  });

  it('🔴 karışık: MOMENTUM LONG + COUNTER-MOVE · WEEKLY SHORT + COUNTER-MOVE · CONFIRMATION yön YOK', () => {
    const satirlar = uret(KARISIK);
    const m = bul(satirlar, 'BTC', 'MOMENTUM');
    expect(m.komut.truePositionLabel).toBe('LONG');
    expect(m.komut.warningLabel).toBe('COUNTER-MOVE');
    const w = bul(satirlar, 'BTC', 'WEEKLY');
    expect(w.komut.truePositionLabel).toBe('SHORT');
    expect(w.komut.warningLabel).toBe('COUNTER-MOVE');
    const c = bul(satirlar, 'BTC', 'CONFIRMATION');
    expect(c.komut.truePositionLabel).toBeUndefined();
    expect(c.komut.trendValue).toBe(0);
    expect(c.komut.executeRules[0].action).toBe('BLOCK');
  });

  it('🔴 sepet ağırlığı: BTC/ETH 50/50 24h = (6+4)/2 = 5 → o = 1; 50/30/20 sepeti 3 varlık taşır', () => {
    const satirlar = uret(BOGA);
    const p = bul(satirlar, 'BTC-ETH', 'MOMENTUM');
    expect(p.girdi.yuzde24s).toBe(5);
    expect(p.girdi.o).toBe(1);
    expect(p.komut.assets).toEqual([{ symbol: 'BTCUSD', percentage: 50 }, { symbol: 'ETHUSD', percentage: 50 }]);
    const u = bul(satirlar, 'BTC-ETH-SOL', 'BLEND');
    expect(u.komut.assets.map(a => a.percentage)).toEqual([50, 30, 20]);
    // 7g: 0.5·20 + 0.3·12 + 0.2·25 = 18.6
    expect(u.girdi.yuzde7g).toBe(18.6);
  });
});

describe('Y4 · GERÇEK KAPI — servisle uyum', () => {
  it('🔴 yönlü etiketleri `sinyalYonunuTuret` kabul eder', () => {
    for (const s of [...uret(BOGA), ...uret(AYI), ...uret(KARISIK)]) {
      if (!s.komut.truePositionLabel) continue;
      expect(() => sinyalYonunuTuret(s.komut.truePositionLabel)).not.toThrow();
    }
  });

  it('🔴 yönsüz satırda `checkExecuteGate` BLOK der (oturumsuz oyuncu, cohort ALL)', async () => {
    const s = bul(uret(YATAY), 'BTC', 'BLEND');
    const kapi = await checkExecuteGate('00000000-0000-4000-8000-000000000000', {
      executeAllowed: s.komut.executeAllowed,
      executeRules: s.komut.executeRules,
    });
    expect(kapi.blocked).toBe(true);
    expect((kapi as { message?: string }).message).toBe('No direction under this lens today. Hold.');
    const y = bul(uret(BOGA), 'BTC', 'BLEND');
    const acik = await checkExecuteGate('00000000-0000-4000-8000-000000000000', {
      executeAllowed: y.komut.executeAllowed,
      executeRules: y.komut.executeRules,
    });
    expect(acik.blocked).toBe(false);
  });
});

describe('Y5 · DİL — para vaadi / aciliyet 0', () => {
  it('🔴 dört durumda 0 isabet; tarayıcı canlı', () => {
    for (const d of [BOGA, AYI, YATAY, KARISIK]) expect(yasakTara(uret(d))).toEqual([]);
    expect(YASAK_KALIPLAR.length).toBeGreaterThanOrEqual(25);
    const bozuk = uret(BOGA).slice(0, 1);
    bozuk[0].komut.description += ' Guaranteed profit.';
    expect(yasakTara(bozuk).length).toBeGreaterThan(0);
    const bozukTR = uret(BOGA).slice(0, 1);
    bozukTR[0].tr.description += ' Son şans, gerçek para.';
    expect(yasakTara(bozukTR).length).toBeGreaterThan(0);
  });
});

describe('Y6 · KAPSAM', () => {
  it('🔴 sepetlerin birleşimi = ILAN_EDILEN_COINLER; COIN_ID anahtarları aynı', () => {
    const birlesim = new Set<string>();
    for (const s of SEPETLER) for (const c of Object.keys(s.pay)) birlesim.add(c);
    expect([...birlesim].sort()).toEqual([...ILAN_EDILEN_COINLER].sort());
    expect(Object.keys(COIN_ID).sort()).toEqual([...ILAN_EDILEN_COINLER].sort());
  });
});

describe('Y7 · GİRDİ — uydurma yok', () => {
  it('🔴 eksik sembol / sonsuz sayı / bozuk tarih reddedilir', () => {
    const eksik = JSON.parse(JSON.stringify(BOGA)) as PiyasaDurumu;
    delete (eksik.semboller as Partial<typeof eksik.semboller>).SOL;
    expect(() => durumuDogrula(eksik)).toThrow(/SOL/);
    const bozuk = JSON.parse(JSON.stringify(BOGA)) as PiyasaDurumu;
    (bozuk.semboller.BTC as { yuzde24s: unknown }).yuzde24s = 'çok';
    expect(() => durumuDogrula(bozuk)).toThrow(/BTC\.yuzde24s/);
    expect(() => durumuDogrula({ ...BOGA, alindi: 'dün' })).toThrow(/alindi/);
    expect(durumuDogrula(JSON.parse(JSON.stringify(BOGA)))).toEqual(BOGA);
  });
});

describe('Y8 · DB — kuru yazmaz, --yaz idempotent, güncelleme yerinde', () => {
  const beklenenVarlik = SEPETLER.reduce((t, s) => t + Object.keys(s.pay).length, 0) * MERCEKLER.length;

  it('🔴 kuru koşu Mission sayısını değiştirmez; --cikti dosyaya yazar', async () => {
    const once = await prisma.mission.count();
    const cikti = path.join(tmp, 'kuru.json');
    const r = await kosum(['--sabit', dosya('boga', BOGA), '--cikti', cikti]);
    expect(r.kod).toBe(CIKIS.TAMAM);
    expect(r.cikti).toContain('YAZILMADI (kuru koşu)');
    expect(await prisma.mission.count()).toBe(once);
    const json = JSON.parse(fs.readFileSync(cikti, 'utf8'));
    expect(json.satirSayisi).toBeGreaterThanOrEqual(EN_AZ_SATIR);
    expect(json.kurallar.ESIK).toBe(ESIK);
  });

  it('🔴 --yaz yazar; ikinci --yaz aynı sayı ve aynı id kümesi', async () => {
    const satirlar = uret(BOGA);
    const r1 = await kosum(['--sabit', dosya('boga', BOGA), '--yaz']);
    expect(r1.kod).toBe(CIKIS.TAMAM);
    expect(await prisma.mission.count()).toBe(satirlar.length);
    expect(await prisma.missionAsset.count()).toBe(beklenenVarlik);
    expect(await prisma.contentTranslation.count({ where: { entityType: 'MISSION', locale: 'tr' } })).toBe(satirlar.length * 2);

    const r2 = await kosum(['--sabit', dosya('boga', BOGA), '--yaz']);
    expect(r2.kod).toBe(CIKIS.TAMAM);
    expect(await prisma.mission.count()).toBe(satirlar.length);
    expect(await prisma.missionAsset.count()).toBe(beklenenVarlik);
    const idler = (await prisma.mission.findMany({ select: { id: true } })).map(m => m.id).sort();
    expect(idler).toEqual(satirlar.map(s => s.id).sort());
  });

  it('🔴 durum değişince aynı satırlar güncellenir: id ve createdAt sabit, içerik yeni', async () => {
    const hedef = bul(uret(BOGA), 'BTC', 'MOMENTUM');
    const once = await prisma.mission.findUniqueOrThrow({ where: { id: hedef.id } });
    expect(once.trendValue).toBe(1);
    expect(once.truePositionLabel).toBe('LONG');

    const r = await kosum(['--sabit', dosya('ayi', AYI), '--yaz']);
    expect(r.kod).toBe(CIKIS.TAMAM);
    expect(await prisma.mission.count()).toBe(uret(AYI).length);
    const sonra = await prisma.mission.findUniqueOrThrow({ where: { id: hedef.id }, include: { assets: true } });
    expect(sonra.trendValue).toBe(-1);
    expect(sonra.truePositionLabel).toBe('SHORT');
    expect(sonra.createdAt.toISOString()).toBe(once.createdAt.toISOString());
    expect(sonra.assets.map(a => a.symbol)).toEqual(['BTCUSD']);

    // Yatay duruma geçince yönlü etiket NULL'a döner (güncelleme eski etiketi bırakmaz).
    await kosum(['--sabit', dosya('yatay', YATAY), '--yaz']);
    const yatay = await prisma.mission.findUniqueOrThrow({ where: { id: hedef.id } });
    expect(yatay.truePositionLabel).toBeNull();
    expect(yatay.warningLabel).toBe('NO DIRECTION');
  });

  it('🔴 güncel sinyal (createdAt desc) = üretecin sonuncu satırı', async () => {
    const satirlar = uret(YATAY);
    const guncel = await prisma.mission.findFirst({ orderBy: { createdAt: 'desc' }, include: { assets: true } });
    expect(guncel?.id).toBe(satirlar[satirlar.length - 1].id);
    expect(guncel?.assets.map(a => a.percentage).sort()).toEqual([20, 30, 50]);
    const tr = await prisma.contentTranslation.findUnique({
      where: { entityType_entityId_locale_field: { entityType: 'MISSION', entityId: guncel!.id, locale: 'tr', field: 'description' } },
    });
    expect(tr?.value).toContain('HARMAN merceği');
  });
});

describe('Y9 · TÜRKÇE YÜZDE — oyunun biçimi', () => {
  it('🔴 TR metin -%20,00 · +%0,20 · %0,00 yazar; İngilizce metin değişmedi', () => {
    const s = bul(uret(KARISIK), 'BTC', 'MOMENTUM');
    expect(s.tr.description).toContain('1 saat +%0,20, 24 saat +%6,00, 7 gün -%20,00. Yön:');
    expect(s.komut.description).toContain('1h +0.20%, 24h +6.00%, 7d -20.00%. Direction:');
    // İşaret YUVARLANMIŞ değerden: -0,004 eksi sıfır değil, işaretsiz sıfırdır (iOS `formattedPercent`).
    const kusurat = durum('kusurat', { BTC: [77000, -0.004, 0, 0.5], ETH: [2450, 0, 0, 0], SOL: [130, 0, 0, 0] });
    const k = bul(uret(kusurat), 'BTC', 'BLEND').tr;
    expect(k.description).toContain('1 saat %0,00, 24 saat %0,00, 7 gün +%0,50.');
    expect(k.reasoning).toContain('(1 saat %0,00, 24 saat %0,00, 7 gün +%0,50)');
    for (const d of [BOGA, AYI, YATAY, KARISIK]) {
      for (const r of uret(d)) expect(`${r.tr.description} ${r.tr.reasoning}`).not.toMatch(/\d%/);
    }
  });

  it('🔴 canlı sayım betiği: eski biçimi sayar, yeni biçimi saymaz, yazamaz', async () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { olc } = require('../../tools/prod-yaz/sinyal-yuzde-oku');
    const n = uret(BOGA).length; // Y8 korpusu bu DB'de duruyor
    const temiz = { satir: n, ingilizceYuzde: 0 };
    expect(await olc(prisma)).toEqual({ saltOkur: 'on', aciklama: temiz, gerekce: temiz, ekrandaki: { satir: 1, ingilizceYuzde: 0 } });

    const guncel = await prisma.mission.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
    await prisma.contentTranslation.updateMany({
      where: { entityType: 'MISSION', entityId: guncel.id, locale: 'tr', field: 'description' },
      data: { value: 'BTC üzerinde HARMAN merceği. Sepet ağırlıklı değişim: 1 saat -0.19%.' },
    });
    expect(await olc(prisma)).toMatchObject({ aciklama: { satir: n, ingilizceYuzde: 1 }, ekrandaki: { satir: 1, ingilizceYuzde: 1 } });
  });
});
