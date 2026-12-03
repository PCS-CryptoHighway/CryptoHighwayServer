/**
 * GÜNLÜK SERİ P1X'İ — GÜNÜN İLK ZİNCİRİNE, OLAY SIRASINDAN BAĞIMSIZ (2026-12-03)
 *
 * ═══ KAPATILAN KUSUR (B turu H-streak-7, koddan) ══════════════════════════
 * `recordActivity` "günün ilk zinciri" bayrağını SERİ dalından türetiyordu:
 * yalnız "dün aktif" ve "boşluk" dallarında `type === 'EXECUTE'` oluyor,
 * "bugün zaten aktif" dalında HİÇ true olmuyordu. REACTION yazan üç eylem
 * (sinyal Uygula · elle pozisyon kapatma · Daily Challenge talebi)
 * `lastActiveDate`i bugüne çekiyor. Günün ilk kaydı REACTION olunca aynı
 * günün ilk LFA zinciri "aynı gün" dalına düşüyor ve günlük P1X o gün HİÇ
 * ödenmiyordu. Activity'nin olağan akışı (önce sinyali UYGULA, sonra LFA)
 * bunu her gün üretiyordu — ağırlık merdiveni 1: SESSİZ KAYIP.
 *
 * ═══ NİYET (kod değil, kaynak) ═══════════════════════════════════════════
 *  · `docs/SISTEM-KARTI-GUNLUK-SINYAL-STREAK.md` §3: LFA zinciri "günün ilk
 *    zincirinde günlük P1X"; sinyal REACTION'ı "zincir sayacına ve günlük
 *    P1X'e dokunmaz".
 *  · REACTION çağrı yerlerinin yorumu: "zincir bonusu LFA'nın".
 *  · Ekranın vaadi: StreakHub "Yarınki zincir: +NK P1X".
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ══════════════════════════════════════════════════
 *  S1 Aynı gün REACTION → EXECUTE: ödül BİR kez, tutar seri × 1000.
 *  S2 Aynı gün EXECUTE → REACTION (→ EXECUTE): ödül BİR kez.
 *  S3 Aynı gün EXECUTE → EXECUTE: ödül BİR kez; ikinci zincir "ilk" değildir.
 *  S4 Ertesi gün yeniden BİR kez — gün EXECUTE ile de REACTION ile de
 *     açılsa; dünün sayacı bugünü kapatmaz.
 *  S5 Misafir (rewardEligible=false): ödeme 0, seri yine ilerler.
 *  S6 idempotencyKey `streak-daily:<user>:<gün>` çifte ödemeyi keser; replay
 *     olan çağrının cevabı da ödemiş gibi konuşmaz ('0').
 *  S7 Seri sayacı davranışı değişmedi (REACTION → EXECUTE aynı gün seriyi
 *     İKİ kez artırmaz; zincir sayaçları eskisi gibi).
 *  S8 Kırık seriye hangi eylemle dönülürse dönülsün satır aynı: zincir sayısı
 *     yeni seriyle başlar (önce sinyal gelince 46 → 47 oluyordu), rekor kalır.
 *
 * ═══ SAAT ═══════════════════════════════════════════════════════════════
 * Gün sınırı bu süitin konusu — zamanlamaya bırakılmaz. Yalnız `Date`
 * sahtelenir (öğlen UTC'ye sabit); zamanlayıcılar GERÇEK kalır ki Prisma'nın
 * işlem zaman aşımları ve sürücü soketleri olağan çalışsın.
 */
import { Prisma } from '@prisma/client';
import prisma from '../../src/core/config/db';
import { recordActivity } from '../../src/features/mission/mission.progress.service';
import { createMemoryCore } from '../../src/features/memoryCore/memoryCore.service';

const GUN_1 = new Date('2030-01-10T12:00:00.000Z');
const GUN_2 = new Date('2030-01-11T12:00:00.000Z');
const GUN_3 = new Date('2030-01-12T12:00:00.000Z');

// `Date` DIŞINDA her şey gerçek.
const GERCEK_KALANLAR = [
  'hrtime',
  'nextTick',
  'performance',
  'queueMicrotask',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'requestIdleCallback',
  'cancelIdleCallback',
  'setImmediate',
  'clearImmediate',
  'setInterval',
  'clearInterval',
  'setTimeout',
  'clearTimeout',
] as const;

const KOSU = Date.now().toString(36); // modül yüklenirken GERÇEK saat — kimlik tekilliği
let sira = 0;

async function oyuncu(etiket: string, opts: { isGuest?: boolean } = {}): Promise<string> {
  sira += 1;
  const id = `seri${KOSU}${sira}${etiket}`.slice(0, 40);
  await prisma.user.create({
    data: {
      id,
      username: id.toLowerCase(),
      email: `${id.toLowerCase()}@cryptohighway.test`,
      name: id,
      identities: {},
      provider: 'password',
      platform: 'IOS',
      status: 'ACTIVE',
      isGuest: opts.isGuest ?? false,
      isVerified: !(opts.isGuest ?? false),
    },
  });
  await createMemoryCore(id);
  return id;
}

const bakiye = async (userId: string): Promise<Prisma.Decimal> =>
  (await prisma.memoryCore.findUniqueOrThrow({ where: { userId } })).p1xBalance;

const odulSatirlari = (userId: string) =>
  prisma.economyMutation.findMany({
    where: { userId, kind: 'STREAK_DAILY_REWARD' },
    orderBy: { idempotencyKey: 'asc' },
    select: { idempotencyKey: true, deltaP1x: true },
  });

const anahtar = (userId: string, gun: Date) => `streak-daily:${userId}:${gun.toISOString().slice(0, 10)}`;

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: [...GERCEK_KALANLAR], now: GUN_1 });
});

afterEach(() => {
  jest.useRealTimers();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('günlük seri P1X — günün ilk zinciri, olay sırasından bağımsız', () => {
  it('🔴 VAKUM KORUMASI: sahte saat gerçekten günü belirliyor', async () => {
    expect(new Date().toISOString()).toBe(GUN_1.toISOString());
    const u = await oyuncu('vakum');
    const r = await recordActivity(u, 'EXECUTE', 0);
    const p = await prisma.userMissionProgress.findUniqueOrThrow({ where: { userId: u } });
    expect(p.dailyChainDate?.toISOString()).toBe('2030-01-10T00:00:00.000Z');
    expect(r.dailyP1xReward).toBe('1000');
    expect((await odulSatirlari(u)).map(s => s.idempotencyKey)).toEqual([anahtar(u, GUN_1)]);
  }, 30000);

  it('🔴 S1 REACTION → EXECUTE (aynı gün): ödül BİR kez, tutar seri × 1000', async () => {
    const u = await oyuncu('re');
    const once = await bakiye(u);

    const reaksiyon = await recordActivity(u, 'REACTION', 0);
    expect(reaksiyon.dailyP1xReward).toBe('0'); // REACTION ödemez
    expect(reaksiyon.isFirstChainOfDay).toBe(false);
    expect(reaksiyon.progress.currentStreak).toBe(1);

    const zincir = await recordActivity(u, 'EXECUTE', 0);
    expect(zincir.isFirstChainOfDay).toBe(true); // ESKİ KURAL: false — kusurun kendisi
    expect(zincir.dailyP1xReward).toBe('1000');

    const ikinci = await recordActivity(u, 'EXECUTE', 0);
    expect(ikinci.isFirstChainOfDay).toBe(false);
    expect(ikinci.dailyP1xReward).toBe('0');

    const satirlar = await odulSatirlari(u);
    expect(satirlar.map(s => s.idempotencyKey)).toEqual([anahtar(u, GUN_1)]);
    expect(satirlar[0].deltaP1x.toString()).toBe('1000');
    expect((await bakiye(u)).minus(once).toString()).toBe('1000');
  }, 30000);

  it('🔴 S1b birden çok REACTION önce gelse de ilk EXECUTE ödenir (sinyal + elle kapatma + talep)', async () => {
    const u = await oyuncu('rre');
    const once = await bakiye(u);
    await recordActivity(u, 'REACTION', 0);
    await recordActivity(u, 'REACTION', 0);
    await recordActivity(u, 'REACTION', 0);
    const zincir = await recordActivity(u, 'EXECUTE', 0);
    expect(zincir.isFirstChainOfDay).toBe(true);
    expect(zincir.dailyP1xReward).toBe('1000');
    expect(await odulSatirlari(u)).toHaveLength(1);
    expect((await bakiye(u)).minus(once).toString()).toBe('1000');
  }, 30000);

  it('🔴 S2 EXECUTE → REACTION → EXECUTE (aynı gün): ödül BİR kez', async () => {
    const u = await oyuncu('er');
    const once = await bakiye(u);

    const zincir = await recordActivity(u, 'EXECUTE', 0);
    expect(zincir.isFirstChainOfDay).toBe(true);
    expect(zincir.dailyP1xReward).toBe('1000');

    const reaksiyon = await recordActivity(u, 'REACTION', 0);
    expect(reaksiyon.dailyP1xReward).toBe('0');

    const sonra = await recordActivity(u, 'EXECUTE', 0);
    expect(sonra.isFirstChainOfDay).toBe(false); // REACTION sayacı SIFIRLAMAZ
    expect(sonra.dailyP1xReward).toBe('0');

    expect(await odulSatirlari(u)).toHaveLength(1);
    expect((await bakiye(u)).minus(once).toString()).toBe('1000');
  }, 30000);

  it('🔴 S3 EXECUTE → EXECUTE (aynı gün): ödül BİR kez, ikinci zincir "ilk" değil', async () => {
    const u = await oyuncu('ee');
    const once = await bakiye(u);

    const ilk = await recordActivity(u, 'EXECUTE', 0);
    const ikinci = await recordActivity(u, 'EXECUTE', 0);

    expect(ilk.isFirstChainOfDay).toBe(true);
    expect(ilk.dailyP1xReward).toBe('1000');
    expect(ikinci.isFirstChainOfDay).toBe(false);
    expect(ikinci.dailyP1xReward).toBe('0');
    expect(await odulSatirlari(u)).toHaveLength(1);
    expect((await bakiye(u)).minus(once).toString()).toBe('1000');
  }, 30000);

  it('🔴 S4 ERTESİ GÜN yeniden BİR kez — gün EXECUTE ile de REACTION ile de açılsa', async () => {
    const u = await oyuncu('gun');
    const once = await bakiye(u);

    // GÜN 1 — REACTION ile açılır.
    await recordActivity(u, 'REACTION', 0);
    expect((await recordActivity(u, 'EXECUTE', 0)).dailyP1xReward).toBe('1000'); // seri 1

    // GÜN 2 — EXECUTE ile açılır: dünün sayacı (1) bugünü KAPATMAZ.
    jest.setSystemTime(GUN_2);
    const gun2 = await recordActivity(u, 'EXECUTE', 0);
    expect(gun2.isFirstChainOfDay).toBe(true);
    expect(gun2.progress.currentStreak).toBe(2);
    expect(gun2.dailyP1xReward).toBe('2000'); // seri 2 × 1000
    expect((await recordActivity(u, 'REACTION', 0)).dailyP1xReward).toBe('0');
    expect((await recordActivity(u, 'EXECUTE', 0)).dailyP1xReward).toBe('0');

    // GÜN 3 — yine REACTION ile açılır.
    jest.setSystemTime(GUN_3);
    const r3 = await recordActivity(u, 'REACTION', 0);
    expect(r3.progress.currentStreak).toBe(3);
    const gun3 = await recordActivity(u, 'EXECUTE', 0);
    expect(gun3.isFirstChainOfDay).toBe(true);
    expect(gun3.dailyP1xReward).toBe('3000'); // seri 3 × 1000 — vaat (currentStreak+1)K ile aynı

    const satirlar = await odulSatirlari(u);
    expect(satirlar.map(s => s.idempotencyKey)).toEqual([
      anahtar(u, GUN_1),
      anahtar(u, GUN_2),
      anahtar(u, GUN_3),
    ]);
    expect(satirlar.map(s => s.deltaP1x.toString())).toEqual(['1000', '2000', '3000']);
    expect((await bakiye(u)).minus(once).toString()).toBe('6000');
  }, 30000);

  it('🔴 S5 MİSAFİR (rewardEligible=false): REACTION → EXECUTE ödemez, seri ilerler', async () => {
    const u = await oyuncu('misafir', { isGuest: true });
    const once = await bakiye(u);

    await recordActivity(u, 'REACTION', 0);
    const zincir = await recordActivity(u, 'EXECUTE', 0);

    expect(zincir.isFirstChainOfDay).toBe(true); // zincir GERÇEKTEN günün ilki
    expect(zincir.dailyP1xReward).toBe('0'); // ama para YOK
    expect(zincir.progress.currentStreak).toBe(1);
    expect(await odulSatirlari(u)).toHaveLength(0);
    expect((await bakiye(u)).equals(once)).toBe(true);
  }, 30000);

  it('🔴 S6 idempotencyKey çifte ödemeyi keser — replay cevabı da "0" der', async () => {
    // Kapı 2'yi kapı 1'den AYIRMAK için yapay durum: bugünün ödül satırı VAR
    // ama bugünün zincir sayacı 0 (olağan akışta oluşmaz — kapı 1 aynı tx'te
    // sayacı 1'e çeker). Soru: fasad anahtarı yakalayıp parayı tutuyor mu?
    const u = await oyuncu('replay');
    await prisma.economyMutation.create({
      data: {
        idempotencyKey: anahtar(u, GUN_1),
        userId: u,
        kind: 'STREAK_DAILY_REWARD',
        source: 'GAMEPLAY',
        deltaP1x: new Prisma.Decimal(1000),
      },
    });
    const once = await bakiye(u);

    const zincir = await recordActivity(u, 'EXECUTE', 0);

    expect(zincir.isFirstChainOfDay).toBe(true); // zincir sırası doğru söylenir
    expect(zincir.dailyP1xReward).toBe('0'); // ödenmeyen para söylenmez
    expect(await odulSatirlari(u)).toHaveLength(1);
    expect((await bakiye(u)).equals(once)).toBe(true);
  }, 30000);

  it('S7 seri sayacı değişmedi: REACTION → EXECUTE aynı gün seriyi BİR kez artırır, zincir sayaçları eskisi gibi', async () => {
    const u = await oyuncu('sayac');

    const r = await recordActivity(u, 'REACTION', 0);
    expect(r.progress.currentStreak).toBe(1);
    expect(r.progress.dailyChainCount).toBe(0);
    expect(r.progress.currentChainCount).toBe(0);
    expect(r.progress.totalExecutions).toBe(0);

    const e = await recordActivity(u, 'EXECUTE', 0);
    expect(e.progress.currentStreak).toBe(1); // aynı gün — ikinci kez artmaz
    expect(e.progress.longestStreak).toBe(1);
    expect(e.progress.dailyChainCount).toBe(1);
    expect(e.progress.currentChainCount).toBe(1);
    expect(e.progress.totalExecutions).toBe(1);
    expect(e.streakBroken).toBe(false);

    // Ertesi gün REACTION: seri +1, bugünün zinciri 0'dan başlar, çok-günlük sayaç korunur.
    jest.setSystemTime(GUN_2);
    const r2 = await recordActivity(u, 'REACTION', 0);
    expect(r2.progress.currentStreak).toBe(2);
    expect(r2.progress.dailyChainCount).toBe(0);
    expect(r2.progress.currentChainCount).toBe(1);

    // İki gün boşluk: seri 1'e döner, kırılma söylenir.
    jest.setSystemTime(new Date('2030-01-14T12:00:00.000Z'));
    const k = await recordActivity(u, 'EXECUTE', 0);
    expect(k.streakBroken).toBe(true);
    expect(k.brokenFrom).toBe(2);
    expect(k.progress.currentStreak).toBe(1);
    expect(k.isFirstChainOfDay).toBe(true);
    expect(k.dailyP1xReward).toBe('1000');
  }, 30000);

  it('🔴 S8 KIRIK SERİ: önce sinyal de gelse LFA da gelse satır AYNI — eski zincir sayısı geri gelmez', async () => {
    const kirikDonus = async (etiket: string, sira: Array<'EXECUTE' | 'REACTION'>) => {
      const u = await oyuncu(etiket);
      await prisma.userMissionProgress.create({
        data: {
          userId: u,
          currentStreak: 12,
          longestStreak: 12,
          lastActiveDate: new Date('2030-01-07T00:00:00.000Z'), // 8'i ve 9'u kaçırdı
          currentChainCount: 46,
          longestChainCount: 46,
          dailyChainCount: 3,
          dailyChainDate: new Date('2030-01-07T00:00:00.000Z'),
        },
      });
      const zincirler: number[] = [];
      for (const tip of sira) zincirler.push((await recordActivity(u, tip, 0)).progress.currentChainCount);
      const satir = {
        ...(await prisma.userMissionProgress.findUniqueOrThrow({ where: { userId: u } })),
        id: '', userId: '', createdAt: null, updatedAt: null, // oyuncuya özgü alanlar karşılaştırılmaz
      };
      const odul = (await odulSatirlari(u)).map(s => [s.idempotencyKey === anahtar(u, GUN_1), s.deltaP1x.toString()]);
      return { zincirler, satir, odul };
    };

    const sinyalOnce = await kirikDonus('kirikre', ['REACTION', 'EXECUTE']);
    const lfaOnce = await kirikDonus('kirikee', ['EXECUTE', 'REACTION']);

    expect(sinyalOnce.zincirler).toEqual([0, 1]); // ESKİ KOD: [46, 47]
    expect(lfaOnce.zincirler).toEqual([1, 1]);
    expect(sinyalOnce.satir).toEqual(lfaOnce.satir);
    expect(sinyalOnce.satir).toMatchObject({
      currentStreak: 1,
      longestStreak: 12,
      longestChainCount: 46, // rekor kalır
      dailyChainCount: 1,
      lastBrokenFrom: 12,
      lastBrokenAt: new Date('2030-01-08T00:00:00.000Z'),
    });
    // Ödül iki sırada da günün ilk zincirine, aynı anahtarla, bir kez.
    expect(sinyalOnce.odul).toEqual([[true, '1000']]);
    expect(lfaOnce.odul).toEqual([[true, '1000']]);
  }, 30000);
});
