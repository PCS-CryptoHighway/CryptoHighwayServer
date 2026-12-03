/**
 * LFA TAHTASI GERÇEK ÖDÜLÜNÜ SÖYLER — önizleme = gece işçisinin ödediği (2026-12-03).
 *
 * ═══ KAPATILAN KUSUR ═══════════════════════════════════════════════════════
 * LFA ödülünü yalnız gece işçisi verir (`lfa-leaderboard-reward.worker.ts#REWARD_TABLE`;
 * `scheduler.ts` LFA'yı atlar). Ekrandaki "NE KAZANIRSIN" şeridi ise ödenmeyen
 * `LeaderboardRewardConfig`i okuyordu: 1. sıraya "APS Master" vaat ediliyor, Primal eşya
 * veriliyordu. Oyuncu kazanacağından azını okuyordu.
 *
 * ═══ NE PİNLENİYOR ═════════════════════════════════════════════════════════
 *  L1  GERÇEK DAĞITIM: 101 oyunculu tahta gece işçisinden geçer; her sıranın aldığı kademe
 *      ve adet, önizlemenin o sıra için söylediğidir. 101. sıra ödül almaz, vaat de edilmez.
 *      (Ödenmeyen konfigürasyon DB'de DURUR — canlıdaki hâl.)
 *  L2  Vaat yalnız işçinin gerçekten ödediği dönemlerde: cron çağrıları kaynaktan okunur.
 *  L3  Yanıt, App Store'daki 1.3'ün modeliyle çözülür (dosya okunur).
 *  L4  Kademe adları uygulamanın iki dilinde de HAZIR ve aynı yazılı — yeni metin yok.
 *  L5  Öbür tahtalar değişmedi (market konfigürasyondan, streak ödülsüz).
 *  L6  İşçi dosyasını içe aktarmak dağıtım ZAMANLAMAZ (API süreci ikinci bir gece kurmaz).
 *
 * Mutasyon: tools/plan/kanit/mutasyon_acik_emir_lfa_odul.py
 */
jest.mock('../../src/features/notification/notification.queue', () => ({
  sendNotificationEvent: jest.fn().mockResolvedValue(undefined),
  sendNotificationEventBulk: jest.fn().mockResolvedValue(undefined),
}));

import fs from 'fs';
import path from 'path';
import cron from 'node-cron';
import { LeaderboardPeriodType } from '@prisma/client';
import prisma from '../../src/core/config/db';
import redisClient from '../../src/core/config/redis';
import { invalidateBotIdentityCache } from '../../src/features/bots/bot.identity';
import { getRewardPreviewHandler } from '../../src/features/leaderboard/reward/leaderboard.reward.controller';
import { sendNotificationEvent } from '../../src/features/notification/notification.queue';
import { __processLeaderboardRewardsForTest } from '../../src/workers/lfa-leaderboard-reward.worker';
import TOHUM from '../../src/seed/leaderboard-rewards.seed.json';
import { iosOku, swiftAlanlari, swiftCozumHatalari } from '../utils/ios-sozlesmesi';
import { resetDatabase } from '../utils/resetDatabase';

const KOK = path.resolve(__dirname, '../..');
const KEY = 'lfa:leaderboard:test-onizleme';
const OYUNCU_SAYISI = 101;
const oyuncu = (sira: number) => `onizleme${String(sira).padStart(3, '0')}`;

type Kademe = { minRank: number; maxRank: number; summary: string; rewards: { amount: number }[] };
type Onizleme = { active: boolean; tiers: Kademe[] };

/** Uygulamanın çağrısı: `GET /leaderboards/rewards/preview?leaderboardId=…&periodType=…`. */
async function onizleme(leaderboardId: string, periodType: string): Promise<Onizleme> {
  let govde: any;
  const res: any = {
    status: () => res,
    json: (g: unknown) => {
      govde = JSON.parse(JSON.stringify(g));
      return res;
    },
  };
  await getRewardPreviewHandler({ query: { leaderboardId, periodType } } as never, res, hata => {
    throw hata;
  });
  return govde.data;
}

beforeAll(async () => {
  await resetDatabase();
  invalidateBotIdentityCache();
  if (!redisClient.isOpen) await redisClient.connect();

  const item = (itemCode: string, name: string, consumable: boolean) => ({
    itemCode,
    name,
    consumable,
    imageUrl: 'https://example.test/i.png',
    description: 'fixture',
    status: 'ACTIVE' as const,
  });
  await prisma.item.createMany({
    data: [item('APS_MASTER', 'APS Master', false), item('GOLD', 'Gold', true)],
  });

  // Canlıdaki konfigürasyonlar (tohum) — LFA satırı DURUR ama kimseye ödenmez.
  for (const { leaderboardId, periodType, tiers } of TOHUM) {
    await prisma.leaderboardRewardConfig.create({
      data: {
        leaderboardId,
        periodType: periodType as LeaderboardPeriodType,
        isActive: true,
        tiers: { createMany: { data: tiers } },
      },
    });
  }

  const siralar = Array.from({ length: OYUNCU_SAYISI }, (_, i) => i + 1);
  await prisma.user.createMany({
    data: siralar.map(sira => ({
      id: oyuncu(sira),
      username: oyuncu(sira),
      email: `${oyuncu(sira)}@cryptohighway.test`,
      provider: 'password' as const,
      platform: 'IOS' as const,
      identities: {},
      status: 'ACTIVE' as const,
    })),
  });
  // İşçi üyeleri sözlük sırasının TERSİNDEN okur: en büyük anahtar 1. sıradır.
  await redisClient.del(KEY);
  await redisClient.zAdd(
    KEY,
    siralar.map(sira => ({
      score: 0,
      value: `${String(OYUNCU_SAYISI - sira).padStart(3, '0')}:${oyuncu(sira)}`,
    })),
  );
}, 120000);

afterAll(async () => {
  if (redisClient.isOpen) await redisClient.del(KEY).catch(() => undefined);
});

describe('LFA ödül önizlemesi — ödeyen tablonun kendisi', () => {
  it('🔴 L1 — her sıranın ALDIĞI, önizlemenin o sıra için SÖYLEDİĞİDİR', async () => {
    const { active, tiers } = await onizleme('lfa', 'DAILY');
    expect(active).toBe(true);

    const sonuc = await __processLeaderboardRewardsForTest(KEY, 'Daily', 'DAILY');
    const odenen = (sendNotificationEvent as jest.Mock).mock.calls.map(([y]) => ({
      sira: Number(y.data.rank),
      kademe: y.data.tierName,
    }));
    expect(sonuc.rewarded).toBe(100); // vakum: tahta gerçekten dağıtıldı
    expect(odenen).toHaveLength(100);

    const vaat = (sira: number) => tiers.filter(t => sira >= t.minRank && sira <= t.maxRank);
    expect(odenen.map(o => ({ sira: o.sira, kademe: vaat(o.sira).map(t => t.summary) }))).toEqual(
      odenen.map(o => ({ sira: o.sira, kademe: [o.kademe] })),
    );
    expect(vaat(101)).toEqual([]);

    const verilen = await prisma.userItem.findMany({ select: { quantity: true } });
    expect(verilen).toHaveLength(100);
    for (const { quantity } of verilen) expect(quantity).toBe(tiers[0].rewards[0].amount);
  }, 60000);

  it('🔴 L2 — yalnız işçinin gerçekten ödediği dönemler vaat edilir', async () => {
    const isci = fs.readFileSync(
      path.join(KOK, 'src/workers/lfa-leaderboard-reward.worker.ts'),
      'utf8',
    );
    const odenenDonemler = [
      ...isci.matchAll(/processLeaderboardRewards\('lfa:leaderboard:\w+', '\w+', '(\w+)'\)/g),
    ].map(m => m[1]);
    expect(odenenDonemler.length).toBeGreaterThanOrEqual(3); // vakum

    for (const donem of Object.values(LeaderboardPeriodType)) {
      const { active, tiers } = await onizleme('lfa', donem);
      const odenir = odenenDonemler.includes(donem);
      expect([donem, active, tiers.length > 0]).toEqual([donem, odenir, odenir]);
    }
  });

  it('🔴 L3 — yanıt, uygulamanın kendi modeliyle çözülür', async () => {
    const swift = iosOku('CryptoHighway/Service/BackendService/LeaderBoardsService.swift');
    const ONIZLEME = swiftAlanlari(swift, 'LeaderboardRewardPreview');
    const KADEME = swiftAlanlari(swift, 'LeaderboardRewardTier');
    expect(ONIZLEME.map(a => a.ad)).toContain('tiers'); // vakum
    expect(KADEME.map(a => a.ad)).toContain('summary'); // vakum

    const lfa = await onizleme('lfa', 'DAILY');
    expect(swiftCozumHatalari(ONIZLEME, lfa)).toEqual([]);
    for (const kademe of lfa.tiers) expect(swiftCozumHatalari(KADEME, kademe)).toEqual([]);
    // Öbür tahtalarla aynı şekil — istemci tahtaya göre dallanmaz.
    const market = await onizleme('market', 'DAILY');
    expect(Object.keys(lfa)).toEqual(Object.keys(market));
    expect(Object.keys(lfa.tiers[0])).toEqual(Object.keys(market.tiers[0]));
  });

  it('🔴 L4 — kademe adları uygulamanın iki dilinde de hazır ve AYNI', async () => {
    const { tiers } = await onizleme('lfa', 'DAILY');
    for (const dil of ['en', 'tr']) {
      const sozluk = iosOku(`CryptoHighway/Localization/${dil}.lproj/Localizable.strings`);
      for (const { summary } of tiers) {
        const anahtar = `"lfa.tut.rates.${summary.toLowerCase()}.t" = "${summary} drop`;
        expect([dil, summary, sozluk.includes(anahtar)]).toEqual([dil, summary, true]);
      }
    }
  });

  it('🔒 L5 — öbür tahtalar değişmedi', async () => {
    const market = await onizleme('market', 'DAILY');
    expect(market.tiers.map(t => [t.minRank, t.maxRank, t.summary])).toEqual([
      [1, 1, 'APS Master'],
      [2, 3, '300 Gold'],
      [4, 10, '100 Gold'],
    ]);
    expect(await onizleme('streak', 'DAILY')).toMatchObject({ active: false, tiers: [] });
  });

  it('🔒 L6 — işçi dosyasını içe aktarmak dağıtım zamanlamaz', () => {
    expect(cron.getTasks().size).toBe(0);
  });
});
