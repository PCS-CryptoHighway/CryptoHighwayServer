/**
 * "SİNYAL ÇALIŞTI" BİLDİRİMİ YALNIZ GERÇEK EYLEMDE (2026-12-03, canlı veri kolu V2)
 *
 * ═══ KAPATILAN KUSUR ═════════════════════════════════════════════════════
 * `executeSignal` `signal_executed` bildirimini eylem kontrolünden ÖNCE ve
 * KOŞULSUZ gönderiyordu. Canlı kanıt (salt-okur, 2026-12-02): 18:37:25Z ilk
 * basış pozisyonu açtı → bildirim; 18:37:31Z aynı gün ikinci basışta hiçbir şey
 * olmadı (ALREADY_SEALED_TODAY) → "Sinyal çalıştı · Sinyal hedefine ulaştı"
 * YİNE gitti.
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ══════════════════════════════════════════════════
 * Gerçek `executeSignal` yolu: gerçek DB (sinyal · tur · oturum · mühür), GERÇEK
 * `createOrder` (rezerv → pozisyon) ve GERÇEK `increaseMissionEnergy` (bakiyeden
 * büyütme). Sahte olan yalnız dış dünya: kuyruklar, redis, fiyat beslemesi.
 * Oyuncu: BARBELL, MAIN 10.000 P1X; sinyal LONG BTCUSD %100; fiyat 100.
 *   E1 ilk basış → pozisyon AÇILDI (9.000)                         → 1 bildirim
 *   E2 aynı gün ikinci basış → ALREADY_SEALED_TODAY                  → 0 bildirim (18:37:31Z)
 *   E3 ertesi gün ilk basış, değişiklik yok → DAILY_SEALED           → 1 bildirim
 *   E4 araya gelir girdi → SCALED_WITH_NEW_BALANCE                   → 1 bildirim (23:54:34Z)
 *      ve aynı basışta NET SERVET DEĞİŞMEZ (para bakiyeden teminata geçti)
 *   E5 ertesi gün + gelir, ama besleme karanlık → büyütme FAILED     → 0 bildirim
 *      (cevap bugünkü kodla DAILY_SEALED — ayrı iddia kusuru, raporda)
 *
 * ═══ MUTASYON KANITI — tools/nobet/v2_bildirim_servet_mutasyon.py ═══════
 * Karne: tools/nobet/v2-bildirim-servet-mutasyon-karnesi.txt (B1–B8).
 */
jest.mock('bullmq', () => ({
  Queue: class {
    add = jest.fn().mockResolvedValue(undefined);
    addBulk = jest.fn().mockResolvedValue(undefined);
    close = jest.fn().mockResolvedValue(undefined);
  },
  Worker: class {
    on() {
      return this;
    }
    close = jest.fn().mockResolvedValue(undefined);
  },
}));

jest.mock('../../src/core/config/redis', () => ({
  __esModule: true,
  default: { get: jest.fn(), set: jest.fn(), del: jest.fn(), isOpen: false },
  redisOptions: { url: 'redis://localhost:6379' },
  publisher: { publish: jest.fn().mockResolvedValue(1), setEx: jest.fn().mockResolvedValue('OK') },
  subscriber: { subscribe: jest.fn(), unsubscribe: jest.fn(), isOpen: false },
}));

jest.mock('../../src/features/notification/notification.queue', () => ({
  NOTIFICATION_QUEUE_NAME: 'notification-event-queue',
  notificationQueue: { add: jest.fn().mockResolvedValue(undefined) },
  sendNotificationEvent: jest.fn().mockResolvedValue(undefined),
  sendNotificationEventBulk: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../src/features/reward/reward.queue', () => ({
  REWARD_QUEUE_NAME: 'reward-event-queue',
  rewardQueue: { add: jest.fn().mockResolvedValue(undefined) },
  sendRewardEvent: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../src/features/leaderboard/leaderboard.queue', () => ({
  LEADERBOARD_QUEUE_NAME: 'leaderboard_entry',
  leaderboardQueue: { add: jest.fn().mockResolvedValue(undefined), addBulk: jest.fn() },
}));

jest.mock('../../src/features/leverage/data-provider/grid-feed.service', () => ({
  getCurrentPrice: jest.fn(),
  getQuotedPrice: jest.fn(),
}));

// Seri yazımı (`sinyaliSeriyeSay`) ateşle-unut: söz burada TOPLANIR ve her basıştan
// sonra açıkça beklenir — sonraki basışın mühür satırıyla yarışmasın, teardown'ın
// `$disconnect`i süren transaction'ın üstüne düşmesin.
const mockSeriSozleri: Promise<unknown>[] = [];
jest.mock('../../src/features/mission/mission.progress.service', () => {
  const gercek = jest.requireActual('../../src/features/mission/mission.progress.service');
  return {
    ...gercek,
    recordActivity: (...a: unknown[]) => {
      const soz = gercek.recordActivity(...a);
      mockSeriSozleri.push(soz.catch(() => undefined));
      return soz;
    },
  };
});

import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../src/core/config/db';
import { setSecureContext } from '../../src/core/config/context';
import { executeSignal } from '../../src/features/mission/mission.service';
import { calculateCurrentNetWorth } from '../../src/features/p1xelScore/p1xelScore.service';
import { depositFunds } from '../../src/features/memoryCore/memoryCore.service';
import { sendNotificationEventBulk } from '../../src/features/notification/notification.queue';
import { getQuotedPrice } from '../../src/features/leverage/data-provider/grid-feed.service';
import { resetDatabase } from '../utils/resetDatabase';

const mockedQuoted = getQuotedPrice as jest.Mock;
const USER = `sbg${Date.now()}`.slice(0, 20);
const GUN = 86_400_000;
let sinyalId = '';

type Sonuc = { symbol: string; status: string; amountP1x?: string; error?: unknown };

const oyuncuOlarak = <T>(fn: () => Promise<T>): Promise<T> =>
  setSecureContext({ userId: USER, roles: ['USER'], permissions: [] }, fn) as Promise<T>;

/** Bir basış: gerçek `executeSignal`, sonra ateşle-unut seri yazımı beklenir. */
async function bas() {
  const sonuc = await oyuncuOlarak(() => executeSignal(USER));
  await Promise.all(mockSeriSozleri.splice(0));
  return sonuc as typeof sonuc & { action: string; results: Sonuc[] };
}

/** Bu testte gönderilen `signal_executed` bildirimi sayısı (jest `clearMocks` her testten önce sıfırlar). */
const sinyalBildirimi = () =>
  (sendNotificationEventBulk as jest.Mock).mock.calls.filter(
    ([yuk]) =>
      Array.isArray(yuk) &&
      yuk.some((p: { templateKey?: string; userId?: string }) => p.templateKey === 'signal_executed' && p.userId === USER),
  ).length;

/** "Ertesi gün": günün mührünü düne çeker (UTC) — mühür koşulunun kendisi sınanır. */
async function mubruDuneCek() {
  const n = new Date();
  const dun = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()) - GUN);
  await prisma.userMissionProgress.update({ where: { userId: USER }, data: { lastSignalSealDate: dun } });
}

/** Araya giren gelir — gerçek yatırma yolu (canlıda LFA Ultimate ödülüydü). */
async function gelir(miktar: number) {
  await prisma.$transaction(tx =>
    depositFunds(
      tx,
      { userId: USER, amount: new Decimal(miktar), source: 'BALANCE' },
      { type: 'REWARD', referenceType: 'LFA_ULTIMATE', description: 'test income' },
    ),
  );
}

const pozisyon = () =>
  prisma.activeMission.findFirstOrThrow({ where: { userId: USER, status: 'OPEN', source: 'MISSION' } });

beforeAll(async () => {
  await resetDatabase();
  await prisma.user.create({
    data: {
      id: USER,
      username: USER.toLowerCase(),
      email: `${USER.toLowerCase()}@cryptohighway.com`,
      name: USER,
      identities: {},
      provider: 'password',
      platform: 'IOS',
      isVerified: true,
      status: 'ACTIVE',
    },
  });
  const core = await prisma.memoryCore.create({
    data: { userId: USER, p1xBalance: 10_000, strategyMode: 'BARBELL' },
  });
  await prisma.memoryCorePoolBalance.create({
    data: { memoryCoreId: core.id, pool: 'MAIN', p1xBalance: 10_000, p1xReserved: 0 },
  });
  const m = await prisma.mission.create({
    data: {
      truePositionLabel: 'LONG',
      currentMarket: 'NEUTRAL',
      marketTrend: 'DOWNTREND',
      trendValue: 0,
      mediumTermProbability: 'LOW',
      mtpiValue: 0,
      longTermProbability: 'LOW',
      ltpiValue: 0,
      description: 'test',
      executeAllowed: true,
      createdAt: new Date(Date.now() + 365 * GUN),
      assets: { create: [{ symbol: 'BTCUSD', percentage: 100 }] },
    },
  });
  sinyalId = m.id;
}, 90000);

beforeEach(() => {
  mockedQuoted.mockReset();
  mockedQuoted.mockResolvedValue({ price: new Decimal(100), source: 'PROXY' });
});

afterAll(async () => {
  await Promise.all(mockSeriSozleri.splice(0));
  const turlar = await prisma.missionCycle.findMany({ where: { missionId: sinyalId }, select: { id: true } });
  await prisma.activeMission.deleteMany({ where: { userId: USER } });
  await prisma.deployment.deleteMany({ where: { userId: USER } });
  await prisma.userMissionSession.deleteMany({ where: { userId: USER } });
  await prisma.missionCycle.deleteMany({ where: { id: { in: turlar.map(t => t.id) } } });
  await prisma.mission.deleteMany({ where: { id: sinyalId } });
  await prisma.userMissionProgress.deleteMany({ where: { userId: USER } });
  await prisma.memoryCore.deleteMany({ where: { userId: USER } });
  await prisma.user.deleteMany({ where: { id: USER } });
  await prisma.$disconnect();
});

describe('executeSignal · "Sinyal çalıştı" bildirimi yalnız gerçek eylemde', () => {
  it('E1 · ilk basış pozisyonu AÇAR → tam 1 bildirim', async () => {
    const s = await bas();
    expect(s.action).toBe('APPLIED_FIRST_TIME');
    expect(s.results).toEqual([expect.objectContaining({ symbol: 'BTCUSD', status: 'OPENED', amountP1x: '9000' })]);
    // VAKUM KORUMASI: pozisyon GERÇEKTEN açıldı (gerçek createOrder → rezerv → pozisyon).
    expect((await pozisyon()).baseEnergy.toString()).toBe('9000');
    expect(sinyalBildirimi()).toBe(1);
  }, 60000);

  it('🔴 E2 · aynı gün ikinci basış (ALREADY_SEALED_TODAY) → 0 bildirim (canlı 18:37:31Z)', async () => {
    const s = await bas();
    expect(s.action).toBe('ALREADY_SEALED_TODAY');
    expect(s.results).toEqual([]);
    expect(sinyalBildirimi()).toBe(0);
  }, 60000);

  it('🔴 E3 · ertesi günün ilk basışı (değişiklik yok) → DAILY_SEALED → tam 1 bildirim', async () => {
    await mubruDuneCek();
    const s = await bas();
    expect(s.action).toBe('DAILY_SEALED');
    expect(s.results).toEqual([]);
    expect(sinyalBildirimi()).toBe(1);
  }, 60000);

  it('🔴 E4 · araya gelir girdi → büyütme (SCALED) → tam 1 bildirim; net servet DEĞİŞMEZ (canlı 23:54:34Z)', async () => {
    await gelir(10_000);
    const once = await calculateCurrentNetWorth(USER);
    // VAKUM: bakiye 11.000 + teminat 9.000 (fiyat = giriş ⇒ uPnL 0)
    expect(once.p1xBalance).toBe(11_000);
    expect(once.total).toBe(20_000);

    const s = await bas();
    expect(s.action).toBe('SCALED_WITH_NEW_BALANCE');
    expect(s.results).toEqual([expect.objectContaining({ symbol: 'BTCUSD', status: 'SCALED', amountP1x: '9000' })]);
    expect(sinyalBildirimi()).toBe(1);

    // Yeni gelirin %90'ı (BARBELL) pozisyona geçti: bakiye 2.000, teminat 18.000.
    const sonra = await calculateCurrentNetWorth(USER);
    expect((await pozisyon()).baseEnergy.toString()).toBe('18000');
    expect(sonra.p1xBalance).toBe(2_000);
    expect(sonra.positionValue).toBe(18_000);
    // Eski formül burada 2.000 derdi: 9.000 P1X servetten "kaybolurdu".
    expect(sonra.total).toBe(once.total);
  }, 60000);

  it('🔴 E5 · ertesi gün + gelir, besleme karanlık → büyütme FAILED → 0 bildirim; para yerinde', async () => {
    await mubruDuneCek();
    await gelir(10_000);
    mockedQuoted.mockResolvedValue({ price: new Decimal(50_000), source: 'FALLBACK' });

    const s = await bas();
    // VAKUM KORUMASI: büyütme denendi ve DÜŞTÜ (sebep metin olarak geldi).
    expect(s.results).toEqual([
      expect.objectContaining({ symbol: 'BTCUSD', status: 'FAILED', error: 'PRICE_FEED_UNAVAILABLE' }),
    ]);
    // Bugünkü kodun cevabı (ayrı iddia kusuru — rapora yazıldı, burada değişmedi).
    expect(s.action).toBe('DAILY_SEALED');
    expect(sinyalBildirimi()).toBe(0);
    // Para hareket etmedi: teminat 18.000, bakiye 12.000.
    expect((await pozisyon()).baseEnergy.toString()).toBe('18000');
    expect((await calculateCurrentNetWorth(USER)).p1xBalance).toBe(12_000);
  }, 60000);
});
