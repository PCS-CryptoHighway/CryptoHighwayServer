/**
 * SEZON 4 HAZIRLIĞI — `scripts/seed-season-4.ts` + `scripts/open-season-4.ts`
 * (2026-12-03 · kol S-sezon).
 *
 * Kaynak sezon, CANLI Sezon 3'ün birebir kademe tablosudur
 * (`fixtures/sezon-3-kademeler-canli-2026-12-03.json` — salt-okur ölçüm).
 *
 * ═══ YASALAR ═════════════════════════════════════════════════════════════
 *  S1 KURU      varsayılan koşu hiçbir şey yazmaz (Postgres READ ONLY işlem).
 *  S2 PENCERE   başlangıç = koşu anı, 30 gün; S3'ün `startsAt = önceki.endsAt`
 *               kuralı KOPYALANMADI (S3 bitişi 2026-10-18 → doğmadan biterdi).
 *  S3 YAPI      100 kademe = canlı S3 (Gold · item) · etiket Gold + eşyadan TÜRETİLİR
 *               (S3 kalıbı; canlı S3'ün bayat 28 etiketi taşınmaz — onarım #6) ·
 *               xpPerTier tek kaynak.
 *  S4 FREE      anahtar verilmezse premiumPackKey YOK → getSeasonHome yalnız FREE,
 *               hasPremium/premiumPurchasable false; açılış Free-only'yi KABUL eder.
 *  S5 OYUNCU    açılıştan sonra getSeasonHome available, tickSeasonXp sezon 4'e yazar.
 *  S6 TEKRAR    ikinci koşu no-op: ikinci sezon yok, pencere kaymaz, kademe değişmez.
 *  S7 VAAT      "2X HIGHWAY PASS XP" sezon yokken/karanlıkken takvimde yok, açılınca var.
 *  D1–D4        item eksik · açık sezon var · kaynak merdiven eksik · premium zinciri
 *               yok → DURDU ve HİÇBİR satır yazılmaz. D2b: "bitmemiş" ileride
 *               başlayacak SCHEDULED sezonu da kapsar (onarım #3).
 *  P1–P3        premium yalnız satılabilir zincirle: ilk koşuda ya da sonradan;
 *               açılışta zincir kırıksa DURDU. P2c/P2d: bitmiş sezona (ENDED ya da
 *               bitişi geçmiş) bağlanmaz (onarım #4).
 *  O1           açılış: penceresi kesişen başka açık sezon varsa DURDU.
 *  O2–O5        açılış doğrulaması `getActiveSeason`ten (/health status'e bakar, açılışı
 *               ayırt etmez); geciken açılışın karanlıkta geçen süresi ⚠ ile basılır,
 *               pencere değişmez; "≤1 dk sonra görünür" yalnız devir bekleyen sezonda
 *               (onarım #5).
 *  A8           `ALLOW_WRITE=1` (S3 alışkanlığı) tek başına KURU koşar ve bunu iki
 *               betik de sonucun üstünde SÖYLER (onarım #8).
 *
 * Mutasyon kanıtı: tools/nobet/sezon-4-mutasyon.sh
 * Koşum: npm run test:izole -- tests/season/sezon-4-hazirlik.test.ts
 */
import fs from 'fs';
import path from 'path';
import prisma from '../../src/core/config/db';
import redisClient from '../../src/core/config/redis';
import {
  __resetDoubleYieldCache,
  getSeasonHome,
  SEZON_PREMIUM_PACK_SONEKI,
  tickSeasonXp,
} from '../../src/features/season/season.service';
import { getEventCalendar } from '../../src/features/events/events.service';
import { processSeasonRollover } from '../../src/jobs/season-rollover.job';
import { SEASON_MAX_TIER, SEASON_XP_PER_TIER } from '../../src/features/season/season.config';
import {
  allowWriteUyarisi,
  argumanlariCoz,
  baslik,
  kademeEtiketi,
  KAYNAK_SEZON_KODU,
  sezon4Kur,
  Sezon4Secenek,
  SEZON_4_GUN,
  SEZON_4_KODU,
  SEZON_4_PREMIUM_ANAHTARI,
  VARSAYILAN_AD,
  main as seedMain,
} from '../../scripts/seed-season-4';
import { main as acilisMain, sezon4Ac } from '../../scripts/open-season-4';
import { resetDatabase } from '../utils/resetDatabase';

type Kademe = { tier: number; track: string; deltaGold: number; itemsJson: unknown[]; label: string | null };
type Fikstur = {
  sezon: { code: string; title: string; status: string; startsAt: string; endsAt: string; xpPerTier: number; maxTier: number; premiumPackKey: string };
  kademeler: Kademe[];
  katalog: Array<{ itemCode: string; name: string }>;
};
const S3: Fikstur = JSON.parse(
  fs.readFileSync(path.join(__dirname, 'fixtures/sezon-3-kademeler-canli-2026-12-03.json'), 'utf-8'),
);

const USER = 'sezon4HazirlikUser001';
/** Canlı ölçüm anına yakın sabit an — "şimdi" deterministik. */
const SIMDI = new Date('2026-12-03T05:00:00.000Z');
const DAKIKA = 60_000;
const GUN = 24 * 60 * DAKIKA;
const DY_KODU = 'double_yield_weekend--2026-12-04';

const secenek = (o: Partial<Sezon4Secenek> = {}): Sezon4Secenek => ({
  uygula: false,
  ad: VARSAYILAN_AD,
  premiumPackKey: null,
  simdi: SIMDI,
  ...o,
});

async function bayrak(key: string, enabled: boolean) {
  await prisma.featureFlag.upsert({
    where: { key },
    update: { enabled, rolloutPercent: 100 },
    create: { key, enabled, rolloutPercent: 100 },
  });
  await redisClient.del('feature-flags:all').catch(() => undefined);
}

async function katalogKur() {
  for (const k of S3.katalog) {
    await prisma.item.upsert({
      where: { itemCode: k.itemCode },
      update: {},
      create: { itemCode: k.itemCode, name: k.name, imageUrl: '', description: k.name, status: 'ACTIVE' },
    });
  }
}

async function kaynakKur() {
  const s = await prisma.seasonDefinition.create({
    data: {
      code: S3.sezon.code,
      title: S3.sezon.title,
      status: S3.sezon.status,
      active: true,
      startsAt: new Date(S3.sezon.startsAt),
      endsAt: new Date(S3.sezon.endsAt),
      xpPerTier: S3.sezon.xpPerTier,
      maxTier: S3.sezon.maxTier,
      premiumPackKey: S3.sezon.premiumPackKey,
    },
  });
  await prisma.seasonRewardTier.createMany({
    data: S3.kademeler.map(k => ({
      seasonId: s.id,
      tier: k.tier,
      track: k.track,
      deltaGold: k.deltaGold,
      itemsJson: k.itemsJson as never,
      label: k.label,
    })),
  });
}

async function premiumZinciriKur(active = true) {
  await prisma.storeProduct.upsert({
    where: { appleProductId: 'com.cryptohighway.pack.hpremium.s4' },
    update: { status: 'ACTIVE', productType: 'NON_CONSUMABLE' },
    create: {
      appleProductId: 'com.cryptohighway.pack.hpremium.s4',
      googleProductId: 'hpremium_s4_android_placeholder',
      productType: 'NON_CONSUMABLE',
      status: 'ACTIVE',
      priceTier: '2',
      defaultPrice: 4.99,
    },
  });
  await prisma.packDefinition.upsert({
    where: { key: SEZON_4_PREMIUM_ANAHTARI },
    update: { active },
    create: {
      key: SEZON_4_PREMIUM_ANAHTARI,
      appleProductId: 'com.cryptohighway.pack.hpremium.s4',
      googleProductId: 'hpremium_s4_android_placeholder',
      name: 'Highway Pass — Premium (Season 4)',
      gold: 0,
      itemsJson: [],
      priceUsd: 4.99,
      active,
    },
  });
}

async function s4() {
  return prisma.seasonDefinition.findUnique({ where: { code: SEZON_4_KODU } });
}

/** Seed (--uygula) → devir tiki → açılış (--uygula): Reader'ın tek komutunun karşılığı. */
async function kurVeAc(o: Partial<Sezon4Secenek> = {}) {
  const kur = await sezon4Kur(secenek({ uygula: true, ...o }));
  expect(kur.durum).toBe('YAZILDI');
  await processSeasonRollover(new Date(SIMDI.getTime() + DAKIKA));
  const ac = await sezon4Ac({ uygula: true, simdi: new Date(SIMDI.getTime() + DAKIKA) });
  expect(ac.durum).toBe('ACILDI');
}

beforeAll(async () => {
  await resetDatabase();
  await prisma.user.create({
    data: {
      id: USER,
      username: USER.toLowerCase(),
      email: `${USER.toLowerCase()}@cryptohighway.com`,
      name: USER,
      identities: { email: [`${USER.toLowerCase()}@cryptohighway.com`] },
      provider: 'password',
      platform: 'IOS',
      isVerified: true,
      status: 'ACTIVE',
    },
  });
}, 60000);

afterAll(async () => {
  await prisma.$disconnect();
  await redisClient.quit().catch(() => undefined);
});

beforeEach(async () => {
  await prisma.seasonXpEvent.deleteMany({});
  await prisma.userSeasonRewardClaim.deleteMany({});
  await prisma.userSeasonProgress.deleteMany({});
  await prisma.seasonDefinition.deleteMany({}); // kademeler cascade
  await prisma.liveEvent.deleteMany({});
  await prisma.packDefinition.deleteMany({ where: { key: SEZON_4_PREMIUM_ANAHTARI } });
  await prisma.storeProduct.deleteMany({ where: { appleProductId: 'com.cryptohighway.pack.hpremium.s4' } });
  await katalogKur();
  await kaynakKur();
  await bayrak('SEASON_ENABLED', true);
  await bayrak('EVENTS_ENABLED', true);
  await bayrak('ORDERS_ENABLED', false);
  __resetDoubleYieldCache();
});

describe('fikstür — canlı S3 (vakum koruması)', () => {
  it('100 kademe · FREE 7800 Gold/3 itemli · PREMIUM 17400 Gold/34 itemli · 15 kod', () => {
    const seri = (tr: string) => S3.kademeler.filter(k => k.track === tr);
    expect(S3.kademeler).toHaveLength(100);
    expect(seri('FREE').reduce((a, k) => a + k.deltaGold, 0)).toBe(7800);
    expect(seri('PREMIUM').reduce((a, k) => a + k.deltaGold, 0)).toBe(17400);
    expect(seri('FREE').filter(k => k.itemsJson.length > 0)).toHaveLength(3);
    expect(seri('PREMIUM').filter(k => k.itemsJson.length > 0)).toHaveLength(34);
    expect(S3.katalog).toHaveLength(15);
    expect(S3.sezon.xpPerTier).toBe(SEASON_XP_PER_TIER);
    expect(S3.sezon.maxTier).toBe(SEASON_MAX_TIER);
  });
});

describe('argümanlar', () => {
  it('varsayılan KURU KOŞU, ad "SEASON 4", premium yok', () => {
    expect(argumanlariCoz([], SIMDI)).toEqual({ uygula: false, ad: 'SEASON 4', premiumPackKey: null, simdi: SIMDI });
    expect(argumanlariCoz(['--uygula', '--ad', 'SEASON 4 · TEST'], SIMDI)).toMatchObject({ uygula: true, ad: 'SEASON 4 · TEST' });
    expect(argumanlariCoz([`--premium-pack-key=${SEZON_4_PREMIUM_ANAHTARI}`], SIMDI)).toMatchObject({
      premiumPackKey: SEZON_4_PREMIUM_ANAHTARI,
    });
  });

  it('bilinmeyen argüman, başka sezonun anahtarı ve boş ad HATA (sessiz kuru koşuya düşmez)', () => {
    expect(argumanlariCoz(['--uyguIa'], SIMDI)).toHaveProperty('hata');
    expect(argumanlariCoz(['--premium-pack-key', 'season_3__premium_pass'], SIMDI)).toHaveProperty('hata');
    expect(argumanlariCoz(['--ad', '   '], SIMDI)).toHaveProperty('hata');
  });

  it('tek geçerli premium anahtarı kalkanın sonek sözleşmesine uyar', () => {
    expect(SEZON_4_PREMIUM_ANAHTARI.endsWith(SEZON_PREMIUM_PACK_SONEKI)).toBe(true);
    expect(SEZON_4_PREMIUM_ANAHTARI).toBe(`${SEZON_4_KODU}${SEZON_PREMIUM_PACK_SONEKI}`);
  });
});

describe('S1 · kuru koşu', () => {
  it('PLAN döner, HİÇBİR satır yazmaz ve planı canlı S3 sayılarıyla basar', async () => {
    const once = { sezon: await prisma.seasonDefinition.count(), kademe: await prisma.seasonRewardTier.count() };
    const r = await sezon4Kur(secenek());
    expect(r.durum).toBe('PLAN');
    expect(await s4()).toBeNull();
    expect(await prisma.seasonDefinition.count()).toBe(once.sezon);
    expect(await prisma.seasonRewardTier.count()).toBe(once.kademe);
    const metin = r.satirlar.join('\n');
    expect(metin).toContain('KURU KOŞU');
    expect(metin).toContain('FREE şerit    : 50 kademe · 7800 Gold · 3 itemli kademe');
    expect(metin).toContain('PREMIUM şerit : 50 kademe · 17400 Gold · 34 itemli kademe — GİZLİ');
    expect(metin).toContain('etiket        : 100 kademe Gold + eşyadan türetilir · kaynaktan farklı 28 (kaynakta bayat)');
    expect(metin).toContain(`pencere       : ${SIMDI.toISOString()} → ${new Date(SIMDI.getTime() + 30 * GUN).toISOString()}`);
  });
});

describe('S2–S6 · yazım, açılış, oyuncu yüzeyi, tekrar', () => {
  it('S2 · pencere = koşu anı + 30 gün; S3 bitişine ZİNCİRLENMEZ; karanlık doğar', async () => {
    const r = await sezon4Kur(secenek({ uygula: true }));
    expect(r.durum).toBe('YAZILDI');
    const s = await s4();
    expect(s).not.toBeNull();
    expect(s!.startsAt.toISOString()).toBe(SIMDI.toISOString());
    expect(s!.startsAt.toISOString()).not.toBe(new Date(S3.sezon.endsAt).toISOString());
    expect(s!.endsAt.getTime() - s!.startsAt.getTime()).toBe(SEZON_4_GUN * GUN);
    expect(s!.endsAt.getTime()).toBeGreaterThan(SIMDI.getTime());
    expect(s!.status).toBe('SCHEDULED');
    expect(s!.active).toBe(false);
    expect(s!.title).toBe(baslik(VARSAYILAN_AD));
    expect(s!.title).toBe('HIGHWAY PASS — SEASON 4');
  });

  it('S3 · 100 kademe Gold/item canlı S3 ile birebir; etiket Gold + eşyadan TÜRETİLİR; xpPerTier tek kaynaktan', async () => {
    await sezon4Kur(secenek({ uygula: true }));
    const s = await s4();
    expect(s!.xpPerTier).toBe(SEASON_XP_PER_TIER);
    expect(s!.maxTier).toBe(SEASON_MAX_TIER);
    const yazilan = await prisma.seasonRewardTier.findMany({
      where: { seasonId: s!.id },
      orderBy: [{ tier: 'asc' }, { track: 'asc' }],
    });
    expect(yazilan).toHaveLength(100);
    const beklenen = [...S3.kademeler].sort((a, b) => a.tier - b.tier || a.track.localeCompare(b.track));
    expect(yazilan.map(k => [k.tier, k.track, k.deltaGold, k.itemsJson])).toEqual(
      beklenen.map(k => [k.tier, k.track, k.deltaGold, k.itemsJson]),
    );
    // Onarım #6 — etiket kaynağın bayat etiketi değil, verdiği şeyin kendisi:
    for (const k of yazilan) {
      expect(k.label).toBe(kademeEtiketi(k.track, k.deltaGold, k.itemsJson as never));
    }
    const etiket = (tier: number, track: string) => yazilan.find(k => k.tier === tier && k.track === track)!.label;
    expect(etiket(2, 'PREMIUM')).toBe('Premium · +250 Gold · 1× ITM_001'); // S3'te "Premium · +250 Gold" (bayat)
    expect(etiket(45, 'PREMIUM')).toBe('Premium · +600 Gold · 1× ITM_001'); // S3'te "Premium · +600 Gold" (bayat)
  });

  it('S3b · etiket kalıbı YENİ METİN DEĞİL: canlı S3\'ün tutarlı 72 etiketini harfi harfine üretir, yalnız bayat 28\'i düzeltir', () => {
    const uyan = S3.kademeler.filter(k => k.label === kademeEtiketi(k.track, k.deltaGold, k.itemsJson as never));
    const bayat = S3.kademeler.filter(k => k.label !== kademeEtiketi(k.track, k.deltaGold, k.itemsJson as never));
    expect(uyan).toHaveLength(72);
    expect(bayat).toHaveLength(28);
    // Bayat olanların HEPSİ aynı şekilde bayat: eşya eklenmiş, etiket eşyasız kalmış.
    for (const k of bayat) {
      expect(k.itemsJson.length).toBeGreaterThan(0);
      expect(k.label).toBe(kademeEtiketi(k.track, k.deltaGold, []));
    }
    // İki eşyalı kalıp (S3 tier 50 PREMIUM) kaynakla birebir — ayraçlar dahil.
    const t50 = S3.kademeler.find(k => k.tier === 50 && k.track === 'PREMIUM')!;
    expect(kademeEtiketi(t50.track, t50.deltaGold, t50.itemsJson as never)).toBe(t50.label);
    expect(t50.label).toBe('Premium · +2000 Gold · 1× ITM_001 + 3× REFINEMENT_BOOST_SCROLL');
  });

  it('S4 · Free-first: açılış anahtarsız sezonu KABUL eder; ön kontrol yazmaz', async () => {
    await sezon4Kur(secenek({ uygula: true }));
    const on = await sezon4Ac({ uygula: false, simdi: SIMDI });
    expect(on.durum).toBe('HAZIR');
    expect((await s4())!.active).toBe(false);
    expect(on.satirlar.join('\n')).toContain('premiumPackKey YOK → yalnız ücretsiz şerit');
    const ac = await sezon4Ac({ uygula: true, simdi: SIMDI });
    expect(ac.durum).toBe('ACILDI');
    expect((await s4())!.active).toBe(true);
    await processSeasonRollover(new Date(SIMDI.getTime() + DAKIKA));
    expect((await s4())!.status).toBe('ACTIVE');
  });

  it('S4/S5 · getSeasonHome: available, yalnız FREE şerit, premium satılamaz; tickSeasonXp sezon 4e yazar', async () => {
    await kurVeAc();
    const an = new Date(SIMDI.getTime() + 2 * DAKIKA);
    const home = await getSeasonHome(USER, an);
    expect(home.available).toBe(true);
    expect(home.season?.code).toBe(SEZON_4_KODU);
    expect(home.season?.archived).toBe(false);
    expect(home.season?.hasPremium).toBe(false);
    expect(home.season?.premiumPurchasable).toBe(false);
    expect(home.season?.xpPerTier).toBe(SEASON_XP_PER_TIER);
    expect(home.tiers).toHaveLength(SEASON_MAX_TIER);
    expect(home.tiers!.every(t => t.track === 'FREE')).toBe(true);
    expect(home.dailyQuota?.length).toBeGreaterThan(0);

    await tickSeasonXp(USER, 'LOGIN', 1, an);
    const s = await s4();
    const ilerleme = await prisma.userSeasonProgress.findUnique({
      where: { userId_seasonId: { userId: USER, seasonId: s!.id } },
    });
    expect(ilerleme?.xp).toBe(100);
    expect(await prisma.seasonXpEvent.count({ where: { userId: USER, seasonId: s!.id } })).toBe(1);
  });

  it('S6 · ikinci koşu no-op: ikinci sezon yok, pencere kaymaz, kademe/bayrak değişmez', async () => {
    await kurVeAc();
    const once = await s4();
    const sezonSayisi = await prisma.seasonDefinition.count();
    const kademeSayisi = await prisma.seasonRewardTier.count();

    const ikinci = await sezon4Kur(secenek({ uygula: true, simdi: new Date(SIMDI.getTime() + 60 * DAKIKA) }));
    expect(ikinci.durum).toBe('ZATEN_VAR');
    const sonra = await s4();
    expect(await prisma.seasonDefinition.count()).toBe(sezonSayisi);
    expect(await prisma.seasonRewardTier.count()).toBe(kademeSayisi);
    expect(sonra!.startsAt.toISOString()).toBe(once!.startsAt.toISOString());
    expect(sonra!.endsAt.toISOString()).toBe(once!.endsAt.toISOString());
    expect(sonra!.updatedAt.toISOString()).toBe(once!.updatedAt.toISOString());
    expect(sonra!.active).toBe(true);

    const ikinciAcilis = await sezon4Ac({ uygula: true, simdi: new Date(SIMDI.getTime() + 61 * DAKIKA) });
    expect(ikinciAcilis.durum).toBe('ZATEN_ACIK');
  });
});

describe('S7 · "2X HIGHWAY PASS XP" — sezon yok → yok; sezon 4 açılınca → var', () => {
  it('karanlık seed vaat ettirmez; açılış ettirir', async () => {
    await prisma.liveEvent.create({
      data: {
        code: DY_KODU,
        title: '2X HIGHWAY PASS XP',
        type: 'DOUBLE_YIELD',
        status: 'SCHEDULED',
        active: true,
        startsAt: new Date('2026-12-04T18:00:00Z'),
        endsAt: new Date('2026-12-06T22:00:00Z'),
        rewardConfigJson: [],
      },
    });
    const yakinda = async () => ((await getEventCalendar(USER, SIMDI)).soon ?? []).map(e => e.code);

    expect(await yakinda()).not.toContain(DY_KODU); // sezon yok
    await sezon4Kur(secenek({ uygula: true }));
    expect(await yakinda()).not.toContain(DY_KODU); // seed'lendi ama KARANLIK
    await sezon4Ac({ uygula: true, simdi: SIMDI });
    expect(await yakinda()).toContain(DY_KODU); // açıldı → 2× gerçekten işleyecek
  });
});

describe('D1–D4 · DURDU kapıları — hiçbir satır yazılmaz', () => {
  it('D1 · katalogda olmayan item kodu', async () => {
    await prisma.item.delete({ where: { itemCode: 'ITM_015' } });
    const r = await sezon4Kur(secenek({ uygula: true }));
    expect(r.durum).toBe('DURDU');
    expect(r.satirlar.join('\n')).toContain('ITM_015');
    expect(await s4()).toBeNull();
  });

  it('D2 · bitmemiş başka bir sezon varken "şimdi" başlatılmaz', async () => {
    await prisma.seasonDefinition.create({
      data: {
        code: 'season_zincir',
        title: 'HIGHWAY PASS — ZINCIR',
        status: 'ACTIVE',
        active: true,
        startsAt: new Date(SIMDI.getTime() - GUN),
        endsAt: new Date(SIMDI.getTime() + 5 * GUN),
      },
    });
    const r = await sezon4Kur(secenek({ uygula: true }));
    expect(r.durum).toBe('DURDU');
    expect(await s4()).toBeNull();
  });

  it('D2b · ileride başlayacak (SCHEDULED, henüz başlamamış) bir sezon varken de "şimdi" başlatılmaz', async () => {
    // Kural "bitmemiş" der, "şu an açık" değil: önceden seed'lenmiş bir ardıl S4'le
    // aynı takvimde yarışırdı (devirde ikisi birden ACTIVE olur, ilerleme el değiştirir).
    await prisma.seasonDefinition.create({
      data: {
        code: 'season_planli',
        title: 'HIGHWAY PASS — PLANLI',
        status: 'SCHEDULED',
        active: false,
        startsAt: new Date(SIMDI.getTime() + 10 * GUN),
        endsAt: new Date(SIMDI.getTime() + 40 * GUN),
      },
    });
    const r = await sezon4Kur(secenek({ uygula: true }));
    expect(r.durum).toBe('DURDU');
    expect(r.satirlar.join('\n')).toContain('season_planli');
    expect(await s4()).toBeNull();
    expect(await prisma.seasonRewardTier.count()).toBe(S3.kademeler.length); // yalnız kaynak
  });

  it('D3 · kaynak merdivende eksik kademe', async () => {
    const kaynak = await prisma.seasonDefinition.findUnique({ where: { code: KAYNAK_SEZON_KODU } });
    await prisma.seasonRewardTier.delete({
      where: { seasonId_tier_track: { seasonId: kaynak!.id, tier: 37, track: 'FREE' } },
    });
    const r = await sezon4Kur(secenek({ uygula: true }));
    expect(r.durum).toBe('DURDU');
    expect(r.satirlar.join('\n')).toContain('37/FREE');
    expect(await s4()).toBeNull();
  });

  it('D4 · premium istendi ama zincir yok (paket/Apple ürünü)', async () => {
    const r = await sezon4Kur(secenek({ uygula: true, premiumPackKey: SEZON_4_PREMIUM_ANAHTARI }));
    expect(r.durum).toBe('DURDU');
    expect(r.satirlar.join('\n')).toContain(`PackDefinition '${SEZON_4_PREMIUM_ANAHTARI}' YOK`);
    expect(await s4()).toBeNull();
  });
});

describe('P1–P3 · premium yalnız satılabilir zincirle', () => {
  it('P1 · zincir tamsa ilk koşuda anahtar yazılır → PREMIUM şerit görünür', async () => {
    await premiumZinciriKur(true);
    await kurVeAc({ premiumPackKey: SEZON_4_PREMIUM_ANAHTARI });
    expect((await s4())!.premiumPackKey).toBe(SEZON_4_PREMIUM_ANAHTARI);
    const home = await getSeasonHome(USER, new Date(SIMDI.getTime() + 2 * DAKIKA));
    expect(home.season?.hasPremium).toBe(true);
    expect(home.tiers).toHaveLength(SEASON_MAX_TIER * 2);
  });

  it('P2 · sonradan bağlama: kuru koşu yazmaz, --uygula YALNIZ anahtarı yazar', async () => {
    await kurVeAc();
    const once = await s4();
    await premiumZinciriKur(true);
    const plan = await sezon4Kur(secenek({ premiumPackKey: SEZON_4_PREMIUM_ANAHTARI, simdi: new Date(SIMDI.getTime() + GUN) }));
    expect(plan.durum).toBe('PREMIUM_PLAN');
    expect((await s4())!.premiumPackKey).toBeNull();
    const bagla = await sezon4Kur(
      secenek({ uygula: true, premiumPackKey: SEZON_4_PREMIUM_ANAHTARI, simdi: new Date(SIMDI.getTime() + GUN) }),
    );
    expect(bagla.durum).toBe('PREMIUM_BAGLANDI');
    const sonra = await s4();
    expect(sonra!.premiumPackKey).toBe(SEZON_4_PREMIUM_ANAHTARI);
    expect(sonra!.startsAt.toISOString()).toBe(once!.startsAt.toISOString());
    expect(sonra!.endsAt.toISOString()).toBe(once!.endsAt.toISOString());
  });

  it('P2b · sonradan bağlama da zincirsiz DURUR', async () => {
    await kurVeAc();
    const r = await sezon4Kur(secenek({ uygula: true, premiumPackKey: SEZON_4_PREMIUM_ANAHTARI }));
    expect(r.durum).toBe('DURDU');
    expect((await s4())!.premiumPackKey).toBeNull();
  });

  it('P2c · bitmiş sezona premium BAĞLANMAZ — bitişi geçmiş (devir gecikmiş) ya da ENDED → DURDU', async () => {
    await kurVeAc();
    await premiumZinciriKur(true); // zincir satılabilir: DURDU'nun tek sebebi sezonun bitmiş olması
    const bitisSonrasi = new Date(SIMDI.getTime() + (SEZON_4_GUN + 1) * GUN);
    // (a) bitişi geçmiş ama devir tiki henüz gelmemiş: status hâlâ ACTIVE
    expect((await s4())!.status).toBe('ACTIVE');
    const a = await sezon4Kur(secenek({ uygula: true, premiumPackKey: SEZON_4_PREMIUM_ANAHTARI, simdi: bitisSonrasi }));
    expect(a.durum).toBe('DURDU');
    expect((await s4())!.premiumPackKey).toBeNull();
    // (b) devir tikledi: ENDED
    await processSeasonRollover(bitisSonrasi);
    expect((await s4())!.status).toBe('ENDED');
    const b = await sezon4Kur(secenek({ uygula: true, premiumPackKey: SEZON_4_PREMIUM_ANAHTARI, simdi: bitisSonrasi }));
    expect(b.durum).toBe('DURDU');
    expect(b.satirlar.join('\n')).toContain('yalnız açık sezona bağlanır');
    expect((await s4())!.premiumPackKey).toBeNull();
  });

  it('P2d · elle erken bitirilmiş sezon (ENDED ama penceresi açık) da premium almaz', async () => {
    await kurVeAc();
    await premiumZinciriKur(true);
    await prisma.seasonDefinition.update({ where: { code: SEZON_4_KODU }, data: { status: 'ENDED' } });
    const pencereIcinde = new Date(SIMDI.getTime() + 2 * GUN);
    const r = await sezon4Kur(secenek({ uygula: true, premiumPackKey: SEZON_4_PREMIUM_ANAHTARI, simdi: pencereIcinde }));
    expect(r.durum).toBe('DURDU');
    expect((await s4())!.premiumPackKey).toBeNull();
  });

  it('P3 · açılış: anahtar var ama paket pasifleşmiş → DURDU, bayrak kalkmaz', async () => {
    await premiumZinciriKur(true);
    expect((await sezon4Kur(secenek({ uygula: true, premiumPackKey: SEZON_4_PREMIUM_ANAHTARI }))).durum).toBe('YAZILDI');
    await prisma.packDefinition.update({ where: { key: SEZON_4_PREMIUM_ANAHTARI }, data: { active: false } });
    const r = await sezon4Ac({ uygula: true, simdi: SIMDI });
    expect(r.durum).toBe('DURDU');
    expect(r.satirlar.join('\n')).toContain('premium satılabilir');
    expect((await s4())!.active).toBe(false);
  });
});

describe('O1 · açılış — çakışma', () => {
  it('penceresi kesişen başka açık sezon varsa açılmaz', async () => {
    expect((await sezon4Kur(secenek({ uygula: true }))).durum).toBe('YAZILDI');
    await prisma.seasonDefinition.create({
      data: {
        code: 'season_cakisan',
        title: 'HIGHWAY PASS — CAKISAN',
        status: 'SCHEDULED',
        active: true,
        startsAt: new Date(SIMDI.getTime() + 10 * GUN),
        endsAt: new Date(SIMDI.getTime() + 40 * GUN),
      },
    });
    const r = await sezon4Ac({ uygula: true, simdi: SIMDI });
    expect(r.durum).toBe('DURDU');
    expect(r.satirlar.join('\n')).toContain('season_cakisan');
    expect((await s4())!.active).toBe(false);
  });
});

describe('O2–O5 · açılış doğrulaması — /health değil getActiveSeason (onarım #5)', () => {
  it('O2 · seed + devir tiki, açılış YOK → "HENÜZ GÖRÜNMEZ — active=false" (eski /health doğrulaması burada GEÇERDİ)', async () => {
    // Devir işi sezonu ACTIVE yapar ama `active`e dokunmaz; /health'in sezon bloğu
    // yalnız status'e baktığı için "ŞU AN AKTİF SEZON YOK" satırı zaten kalkmış olur.
    expect((await sezon4Kur(secenek({ uygula: true }))).durum).toBe('YAZILDI');
    const an = new Date(SIMDI.getTime() + DAKIKA);
    await processSeasonRollover(an);
    expect((await s4())!.status).toBe('ACTIVE');
    const on = await sezon4Ac({ uygula: false, simdi: an });
    expect(on.durum).toBe('HAZIR');
    const metin = on.satirlar.join('\n');
    expect(metin).toContain('görünürlük: HENÜZ GÖRÜNMEZ — active=false (açılış koşmadı)');
    expect(metin).not.toContain('OYUNCUYA GÖRÜNÜR');
  });

  it('O3 · devirden ÖNCE açılış → "HENÜZ GÖRÜNMEZ — status=SCHEDULED"; devirden sonra ön kontrol → "OYUNCUYA GÖRÜNÜR"', async () => {
    expect((await sezon4Kur(secenek({ uygula: true }))).durum).toBe('YAZILDI');
    const ac = await sezon4Ac({ uygula: true, simdi: SIMDI });
    expect(ac.durum).toBe('ACILDI');
    expect(ac.satirlar.join('\n')).toContain('görünürlük: HENÜZ GÖRÜNMEZ — status=SCHEDULED');
    expect(ac.satirlar.join('\n')).toContain('Doğrulama: ≤1 dk sonra');
    const an = new Date(SIMDI.getTime() + DAKIKA);
    await processSeasonRollover(an);
    const dogrula = await sezon4Ac({ uygula: false, simdi: an });
    expect(dogrula.durum).toBe('ZATEN_ACIK');
    expect(dogrula.satirlar.join('\n')).toContain(`görünürlük: OYUNCUYA GÖRÜNÜR — getActiveSeason → ${SEZON_4_KODU}`);
  });

  it('O4 · açılış GECİKİRSE karanlıkta geçen süre ⚠ ile basılır, pencere DEĞİŞMEZ; açılmış sezonda uyarı yok', async () => {
    expect((await sezon4Kur(secenek({ uygula: true }))).durum).toBe('YAZILDI');
    const once = await s4();
    const gec = new Date(SIMDI.getTime() + 2 * GUN);
    await processSeasonRollover(gec);
    const ac = await sezon4Ac({ uygula: true, simdi: gec });
    expect(ac.durum).toBe('ACILDI');
    expect(ac.satirlar.join('\n')).toContain('⚠ KARANLIKTA GEÇEN: 48.0 sa');
    const sonra = await s4();
    expect(sonra!.startsAt.toISOString()).toBe(once!.startsAt.toISOString()); // canlı sözleşme: pencere oynamaz
    expect(sonra!.endsAt.toISOString()).toBe(once!.endsAt.toISOString());
    // Açılmış sezonun yeniden ön kontrolünde "karanlık" yoktur — oyuncu onu görüyor.
    const tekrar = await sezon4Ac({ uygula: false, simdi: new Date(SIMDI.getTime() + 3 * GUN) });
    expect(tekrar.durum).toBe('ZATEN_ACIK');
    expect(tekrar.satirlar.join('\n')).not.toContain('KARANLIKTA GEÇEN');
  });

  it('O5 · pencere BİTMİŞ açık sezon: "pencere bitti" der, "≤1 dk sonra görünür" sözü VERMEZ', async () => {
    await kurVeAc();
    const bitisSonrasi = new Date(SIMDI.getTime() + (SEZON_4_GUN + 1) * GUN);
    await processSeasonRollover(bitisSonrasi); // status ENDED
    const r = await sezon4Ac({ uygula: false, simdi: bitisSonrasi });
    expect(r.durum).toBe('ZATEN_ACIK');
    const metin = r.satirlar.join('\n');
    expect(metin).toContain('görünürlük: HENÜZ GÖRÜNMEZ — pencere bitti');
    expect(metin).not.toContain('devir işi (her dakika) ACTIVE yapınca görünür');
    expect(metin).not.toContain('Doğrulama: ≤1 dk sonra');
  });

  it('O4b · KONTROL: zincirli komut (seed && açılış, aynı dakika) uyarı basmaz', async () => {
    expect((await sezon4Kur(secenek({ uygula: true }))).durum).toBe('YAZILDI');
    const ac = await sezon4Ac({ uygula: true, simdi: new Date(SIMDI.getTime() + DAKIKA) });
    expect(ac.durum).toBe('ACILDI');
    expect(ac.satirlar.join('\n')).not.toContain('KARANLIKTA GEÇEN');
  });
});

describe('A8 · ALLOW_WRITE=1 (S3 alışkanlığı) tek başına KURU koşar ve bunu SÖYLER (onarım #8)', () => {
  const UYARI = 'ALLOW_WRITE=1 bu betikte YAZDIRMAZ';

  it('saf kural: yalnız ALLOW_WRITE=1 verilip --uygula verilmediğinde uyarı', () => {
    expect(allowWriteUyarisi({ ALLOW_WRITE: '1' }, false)).toContain('--uygula');
    expect(allowWriteUyarisi({ ALLOW_WRITE: '1' }, true)).toBeNull();
    expect(allowWriteUyarisi({}, false)).toBeNull();
  });

  it('iki betiğin main()i de uyarıyı basar ve hiçbir şey yazmaz', async () => {
    const eski = process.env.ALLOW_WRITE;
    const basilan: string[] = [];
    const casus = jest.spyOn(console, 'log').mockImplementation((...a: unknown[]) => {
      basilan.push(a.join(' '));
    });
    try {
      process.env.ALLOW_WRITE = '1';
      const sezonSayisi = await prisma.seasonDefinition.count();
      expect(await seedMain([])).toBe(0); // KURU koşu → PLAN
      expect(await prisma.seasonDefinition.count()).toBe(sezonSayisi);
      expect(basilan.join('\n')).toContain(UYARI);
      basilan.length = 0;
      expect(await acilisMain([])).toBe(1); // season_4 yok → DURDU, yazım yok
      expect(basilan.join('\n')).toContain(UYARI);
    } finally {
      casus.mockRestore();
      if (eski === undefined) delete process.env.ALLOW_WRITE;
      else process.env.ALLOW_WRITE = eski;
    }
  });
});
