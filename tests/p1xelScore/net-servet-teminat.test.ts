/**
 * NET SERVET AÇIK POZİSYONU SAYAR (2026-12-03, canlı veri kolu V2)
 *
 * ═══ KAPATILAN KUSUR ═════════════════════════════════════════════════════
 * `calculateCurrentNetWorth` = bakiye + rezerv + envanter idi; açık pozisyonun
 * teminatı YOKTU. Teminat pozisyon açılınca rezervden de düşer (`createPosition`),
 * büyütmede doğrudan bakiyeden çekilir (`increaseMissionEnergy`) ⇒ yalnız
 * `ActiveMission.baseEnergy`de yaşar. Canlı (salt-okur, 2026-12-02 23:54:34Z):
 * 4,83 trilyon teminat net servette ve saatlik anlık görüntüde YOKTU.
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ══════════════════════════════════════════════════
 *  N1 açık teminat servete girer (bakiye/rezerv/envanter parçaları DEĞİŞMEZ).
 *  N2 ödenecek uPnL dahil (hasat düşülü — çift sayım yok); teminat `baseEnergy`,
 *     `energyP1x` (teminat × kaldıraç) DEĞİL.
 *  N3 taban 0: teminatın ötesindeki kayıp servete eksi yazılmaz (iade 0'ın altına inmez).
 *  N4 besleme karanlıkken (FALLBACK) uydurma kâr/zarar yok — servet teminatı sayar.
 *  N5 yalnız AÇIK pozisyon; kaynak fark etmez (sinyal + elle ticaret).
 *  N6 saatlik anlık görüntünün toplamı pozisyonu taşır; `p1xBalance` sütunu likit kalır.
 *  N7 `/pnl/stats`: aynı fiyat hareketi servete ve PnL'e AYNI tutarda yansır; şekil aynı.
 *  N8 sinyal büyütmesi (gerçek `increaseMissionEnergy`) serveti DEĞİŞTİRMEZ.
 *  N9 pozisyon açılışı (gerçek `createOrder`: rezerv → pozisyon) serveti DEĞİŞTİRMEZ.
 *
 * ═══ MUTASYON KANITI — tools/nobet/v2_bildirim_servet_mutasyon.py ═══════
 * Karne: tools/nobet/v2-bildirim-servet-mutasyon-karnesi.txt (S1–S11).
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

jest.mock('../../src/features/tme/tme.service', () => ({
  tickTme: jest.fn().mockResolvedValue(undefined),
  openStandAttempt: jest.fn().mockResolvedValue(undefined),
  rollTmeDays: jest.fn().mockResolvedValue({ processed: 0, skipped: false }),
  isMovementCloseReason: (r: unknown) => r === 'MANUAL',
}));

import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../src/core/config/db';
import { resetDatabase } from '../utils/resetDatabase';
import { calculateCurrentNetWorth, getPnlStats } from '../../src/features/p1xelScore/p1xelScore.service';
import { processDailyMemoryCoreSnapshots } from '../../src/jobs/memoryCore.job';
import { increaseMissionEnergy } from '../../src/features/mission/mission.service';
import { createOrder } from '../../src/features/leverage/deployment/deployment.service';
import { getQuotedPrice } from '../../src/features/leverage/data-provider/grid-feed.service';

const mockedQuoted = getQuotedPrice as jest.Mock;
const fiyat = (p: number, source = 'PROXY') => mockedQuoted.mockResolvedValue({ price: new Decimal(p), source });

let seq = 0;
const uid = (tag: string) => `nst${String(++seq).padStart(3, '0')}${tag}${Date.now() % 100000}`.slice(0, 30);

/** Kullanıcı + BARBELL çekirdek + MAIN havuz (bakiye sütunu = havuz toplamı). */
async function kur(tag: string, bakiye: number) {
  const id = uid(tag);
  await prisma.user.create({
    data: {
      id,
      username: id.toLowerCase(),
      email: `${id.toLowerCase()}@cryptohighway.com`,
      name: id,
      identities: { email: [`${id.toLowerCase()}@cryptohighway.com`] },
      provider: 'password',
      platform: 'IOS',
      isVerified: true,
      status: 'ACTIVE',
    },
  });
  const core = await prisma.memoryCore.create({
    data: { userId: id, p1xBalance: bakiye, strategyMode: 'BARBELL' },
  });
  await prisma.memoryCorePoolBalance.create({
    data: { memoryCoreId: core.id, pool: 'MAIN', p1xBalance: bakiye, p1xReserved: 0 },
  });
  return { userId: id, coreId: core.id };
}

type Poz = {
  status?: 'OPEN' | 'CLOSED';
  source?: 'MISSION' | 'MARKETPLACE';
  side?: 'REINFORCE' | 'ATTACK';
  baseEnergy: number;
  kaldirac?: number;
  giris?: number;
  settledP1x?: number;
  craftedP1x?: number;
  missionSessionId?: string;
};
/** Şema OKUNDU: `energyP1x` = teminat × kaldıraç (kodun yazdığı gibi). */
async function pozisyon(userId: string, p: Poz) {
  const kaldirac = p.kaldirac ?? 1;
  return prisma.activeMission.create({
    data: {
      userId,
      symbol: 'BTCUSD',
      side: p.side ?? 'REINFORCE',
      mode: 'MARKET',
      source: p.source ?? 'MISSION',
      status: p.status ?? 'OPEN',
      powerMultiplier: kaldirac,
      deploymentIndex: new Decimal(p.giris ?? 100),
      baseEnergy: new Decimal(p.baseEnergy),
      energyP1x: new Decimal(p.baseEnergy * kaldirac),
      craftedP1x: new Decimal(p.craftedP1x ?? 0),
      settledP1x: new Decimal(p.settledP1x ?? 0),
      ...(p.missionSessionId ? { missionSessionId: p.missionSessionId } : {}),
      ...(p.status === 'CLOSED' ? { closedAt: new Date(), closePrice: new Decimal(100) } : {}),
    },
  });
}

/** iOS `GetPnlStatsResponse`ın çözdüğü şekil — alan kümesi değişirse decode komple düşer. */
function sekilAyni(r: Awaited<ReturnType<typeof getPnlStats>>) {
  expect(Object.keys(r).sort()).toEqual(['currentNetWorth', 'pnl24h', 'pnl7d']);
  for (const k of ['pnl24h', 'pnl7d'] as const) {
    expect(Object.keys(r[k]).sort()).toEqual(['percentage', 'value']);
  }
  expect(Number.isFinite(r.currentNetWorth)).toBe(true);
}

beforeAll(async () => {
  await resetDatabase();
}, 90000);

beforeEach(() => {
  mockedQuoted.mockReset();
  fiyat(100);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('net servet — açık pozisyon sayılır', () => {
  it('🔴 N1 · açık teminat servete girer; bakiye/rezerv/envanter parçaları aynı kalır', async () => {
    const { userId } = await kur('n1', 1_000);
    await pozisyon(userId, { baseEnergy: 9_000 }); // 1x, giriş = fiyat ⇒ uPnL 0
    const s = await calculateCurrentNetWorth(userId);
    expect(s.p1xBalance).toBe(1_000);
    expect(s.p1xReserved).toBe(0);
    expect(s.inventoryValue).toBe(0);
    expect(s.positionValue).toBe(9_000);
    expect(s.total).toBe(10_000); // eski formül: 1.000
  }, 30000);

  it('🔴 N2 · ödenecek uPnL dahil (hasat düşülü); teminat baseEnergy, energyP1x DEĞİL', async () => {
    const { userId } = await kur('n2', 1_000);
    // Elle ticaret: giriş 100 · fiyat 110 · teminat 100 · kaldıraç 10 (energyP1x 1.000)
    // ⇒ brüt +100; 40'ı önceden hasat edilip bakiyeye yatmış ⇒ ödenecek +60.
    await pozisyon(userId, { source: 'MARKETPLACE', baseEnergy: 100, kaldirac: 10, settledP1x: 40 });
    fiyat(110);
    const s = await calculateCurrentNetWorth(userId);
    expect(s.positionValue).toBeCloseTo(160, 6);
    expect(s.total).toBeCloseTo(1_160, 6);
  }, 30000);

  it('🔴 N3 · taban 0: teminatın ötesindeki kayıp servete eksi yazılmaz', async () => {
    const { userId } = await kur('n3', 1_000);
    // 1x SHORT: giriş 100, fiyat 250 ⇒ PnL −150 (teminat 100) ⇒ iade 0, −50 değil.
    await pozisyon(userId, { side: 'ATTACK', baseEnergy: 100 });
    fiyat(250);
    const s = await calculateCurrentNetWorth(userId);
    expect(s.positionValue).toBe(0);
    expect(s.total).toBe(1_000);
  }, 30000);

  it('🔴 N4 · besleme karanlık (FALLBACK) → uydurma kâr yok; servet teminatı sayar', async () => {
    const { userId } = await kur('n4', 1_000);
    await pozisyon(userId, { baseEnergy: 100, kaldirac: 10 });
    // Yer tutucu 50.000 — ölçülmüş fiyat sansaydık uPnL ≈ +499.000 olurdu.
    fiyat(50_000, 'FALLBACK');
    const s = await calculateCurrentNetWorth(userId);
    expect(s.positionValue).toBe(100);
    expect(s.total).toBe(1_100);
  }, 30000);

  it('🔴 N5 · yalnız AÇIK pozisyon; sinyal + elle ticaret ikisi de sayılır', async () => {
    const { userId } = await kur('n5', 1_000);
    await pozisyon(userId, { source: 'MISSION', baseEnergy: 300 });
    await pozisyon(userId, { source: 'MARKETPLACE', baseEnergy: 200 });
    await pozisyon(userId, { source: 'MARKETPLACE', status: 'CLOSED', baseEnergy: 5_000 });
    const s = await calculateCurrentNetWorth(userId);
    expect(s.positionValue).toBe(500);
    expect(s.total).toBe(1_500);
  }, 30000);
});

describe('net servetin taşıyıcıları — anlık görüntü ve /pnl/stats', () => {
  it('🔴 N6 · saatlik anlık görüntü toplamı pozisyonu taşır; p1xBalance likit kalır', async () => {
    const { userId, coreId } = await kur('n6', 1_000);
    await pozisyon(userId, { baseEnergy: 9_000 });
    await processDailyMemoryCoreSnapshots();
    const g = await prisma.memoryCoreSnapshot.findFirstOrThrow({
      where: { memoryCoreId: coreId },
      orderBy: { snapshotDate: 'desc' },
    });
    expect(Number(g.p1xBalance)).toBe(1_000);
    expect(Number(g.totalNetWorthP1x)).toBe(10_000); // eski: 1.000
  }, 60000);

  it('🔴 N7 · /pnl/stats: aynı fiyat hareketi servete ve PnL\'e AYNI tutarda yansır; şekil aynı', async () => {
    const { userId } = await kur('n7', 1_000);
    await pozisyon(userId, { source: 'MARKETPLACE', baseEnergy: 100, kaldirac: 10 });
    fiyat(100);
    const a = await getPnlStats(userId);
    fiyat(110);
    const b = await getPnlStats(userId);
    sekilAyni(a);
    sekilAyni(b);
    expect(a.currentNetWorth).toBeCloseTo(1_100, 6);
    expect(b.currentNetWorth).toBeCloseTo(1_200, 6);
    expect(b.pnl24h.value - a.pnl24h.value).toBeCloseTo(100, 6);
    expect(b.currentNetWorth - a.currentNetWorth).toBeCloseTo(b.pnl24h.value - a.pnl24h.value, 6);
  }, 30000);
});

describe('para cepten cebe geçer — servet sabit (gerçek para yolları)', () => {
  it('🔴 N8 · sinyal büyütmesi (increaseMissionEnergy, bakiyeden) serveti DEĞİŞTİRMEZ', async () => {
    const { userId } = await kur('n8', 10_000);
    const cycle = await prisma.missionCycle.create({
      data: { signalHash: `h-${userId}`, startSignalId: `s-${userId}`, startedAt: new Date() },
    });
    const session = await prisma.userMissionSession.create({
      data: {
        userId,
        cycleId: cycle.id,
        playerEntryAt: new Date(),
        officialEntryAt: new Date(),
        lastSeenSignalId: `s-${userId}`,
      },
    });
    const position = await pozisyon(userId, { baseEnergy: 1_000, giris: 40_000, missionSessionId: session.id });
    // Fiyat girişten oynamış: uPnL büyütmeden önce de sonra da +500 (ağırlıklı ortalama giriş korur).
    fiyat(60_000);
    const once = await calculateCurrentNetWorth(userId);
    expect(once.total).toBeCloseTo(11_500, 1); // 10.000 + 1.000 + 500

    await increaseMissionEnergy({ userId, position, addEnergy: new Decimal(1_000), sessionId: session.id });

    const sonra = await calculateCurrentNetWorth(userId);
    expect(sonra.p1xBalance).toBe(9_000); // VAKUM: para gerçekten bakiyeden çıktı
    expect(sonra.total).toBeCloseTo(once.total, 1); // eski formül: 9.000 — 2.000 + 500 kaybolurdu
  }, 60000);

  it('🔴 N9 · pozisyon açılışı (createOrder: rezerv → pozisyon) serveti DEĞİŞTİRMEZ', async () => {
    const { userId } = await kur('n9', 10_000);
    const once = await calculateCurrentNetWorth(userId);
    expect(once.total).toBe(10_000);

    await createOrder({
      userId,
      symbol: 'BTCUSD',
      side: 'REINFORCE',
      type: 'MARKET',
      mode: 'MARKET',
      baseEnergy: '9000',
      powerMultiplier: 1,
      source: 'MISSION',
    });

    const sonra = await calculateCurrentNetWorth(userId);
    // VAKUM: teminat bakiyeden çıktı ve rezervde de KALMADI (pozisyon açıldığı an düştü).
    expect(sonra.p1xBalance).toBe(1_000);
    expect(sonra.p1xReserved).toBe(0);
    expect(sonra.positionValue).toBe(9_000);
    expect(sonra.total).toBe(once.total); // eski formül: 1.000
  }, 60000);
});
