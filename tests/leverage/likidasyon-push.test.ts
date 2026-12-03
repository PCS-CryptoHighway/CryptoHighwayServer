/**
 * LİKİDASYON PUSH'U — hangi yol kapatırsa kapatsın TAM BİR KEZ
 * (2026-12-03, ISLEM-CANLI-VERI-DENETIMI V12)
 *
 * ═══ KAPATILAN KUSUR ═════════════════════════════════════════════════════
 * `mission_failed` push'u yalnız `activeMission.worker.safeClose` içindeydi.
 * İki likidasyon yolu yarışıyor: worker 5 sn'de bir yoklar, `liquidation.watcher`
 * her fiyat tikinde (≈500 ms) karar verir — yarışı çoğunlukla watcher kazanır
 * ve watcher push atmıyordu. Uygulama kapalıyken likide olan oyuncu çoğu zaman
 * HİÇBİR haber almıyordu.
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ══════════════════════════════════════════════════
 * 1. 🔴 Watcher yolu likide ederse push GİDER.
 * 2. 🔴 Aynı pozisyon için ikinci kapanış denemesi (yarışı kaybeden) push ATMAZ.
 * 3. KONTROL: likidasyon olmayan kapanış (MANUAL) `mission_failed` atmaz.
 */

process.env.LIQUIDATION_OBSERVE_ONLY_MS = '0';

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
  publisher: {
    publish: jest.fn().mockResolvedValue(1),
    setEx: jest.fn().mockResolvedValue('OK'),
  },
  subscriber: {
    subscribe: jest.fn().mockResolvedValue(undefined),
    unsubscribe: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('../../src/features/notification/notification.queue', () => ({
  NOTIFICATION_QUEUE_NAME: 'notification-event-queue',
  notificationQueue: { add: jest.fn().mockResolvedValue(undefined) },
  sendNotificationEvent: jest.fn().mockResolvedValue(undefined),
  sendNotificationEventBulk: jest.fn().mockResolvedValue(undefined),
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

// MANUAL kapanış seri kaydını fire-and-forget başlatır; test sınırını aşıp
// kapanmış motora düşmesin diye susturulur (burada ölçülen şey push).
jest.mock('../../src/features/mission/mission.progress.service', () => ({
  recordActivity: jest.fn().mockResolvedValue(undefined),
}));

import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../src/core/config/db';
import { resetDatabase } from '../utils/resetDatabase';
import { subscriber } from '../../src/core/config/redis';
import {
  liquidationWatcher,
  startLiquidationWatcher,
} from '../../src/features/leverage/activeMission/liquidation.watcher';
import { __resetObserveWindowForTests } from '../../src/features/leverage/activeMission/liquidation.safety';
import { closeActiveMission } from '../../src/features/leverage/activeMission/activeMission.service';
import { sendNotificationEvent } from '../../src/features/notification/notification.queue';

const mockedNotify = sendNotificationEvent as jest.Mock;
const mockedSubscribe = subscriber.subscribe as unknown as jest.Mock;
let priceHandler: (raw: string) => unknown = () => undefined;

const failedPushesFor = (userId: string) =>
  mockedNotify.mock.calls.filter(
    c => c[0]?.templateKey === 'mission_failed' && c[0]?.userId === userId,
  );

let seq = 0;
async function mkUser() {
  const id = `lqp${String(++seq).padStart(3, '0')}${Date.now()}`.slice(0, 30);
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
  const core = await prisma.memoryCore.create({ data: { userId: id, p1xBalance: 1_000 } });
  await prisma.memoryCorePoolBalance.create({
    data: { memoryCoreId: core.id, pool: 'MAIN', p1xBalance: 1_000 },
  });
  return id;
}

/** 10x LONG, giriş 100, teminat 100 ⇒ 90'da teminat tükenir. */
const mkPosition = (userId: string, symbol: string) =>
  prisma.activeMission.create({
    data: {
      userId,
      symbol,
      side: 'REINFORCE',
      powerMultiplier: 10,
      deploymentIndex: new Decimal(100),
      energyP1x: new Decimal(1_000),
      baseEnergy: new Decimal(100),
      status: 'OPEN',
      mode: 'MARKET',
      source: 'MARKETPLACE',
    },
  });

const waitClosed = async (id: string, tries = 120) => {
  for (let i = 0; i < tries; i++) {
    const row = await prisma.activeMission.findUniqueOrThrow({ where: { id } });
    if (row.status === 'CLOSED') return row;
    await new Promise(r => setTimeout(r, 25));
  }
  return prisma.activeMission.findUniqueOrThrow({ where: { id } });
};

beforeAll(async () => {
  await resetDatabase();
  __resetObserveWindowForTests();
  await startLiquidationWatcher();
  const call = mockedSubscribe.mock.calls.find(c => c[0] === 'market:price_update');
  if (!call) throw new Error('watcher market:price_update kanalına abone OLMADI');
  priceHandler = call[1];
}, 120000);

afterAll(async () => {
  delete process.env.LIQUIDATION_OBSERVE_ONLY_MS;
  await prisma.$disconnect();
});

describe('likidasyon push — kazanan yol fark etmez', () => {
  it('🔴 WATCHER likide ederse mission_failed push GİDER (eskiden sessizdi)', async () => {
    const u = await mkUser();
    const pos = await mkPosition(u, 'BTCUSDT');
    await (liquidationWatcher as unknown as { loadOpenMissions: () => Promise<void> }).loadOpenMissions();

    await priceHandler(
      JSON.stringify({ version: 'v1', type: 'PRICE_UPDATE', payload: { prices: { BTC: 85 } }, meta: {} }),
    );
    const kapali = await waitClosed(pos.id);
    expect(kapali.closeReason).toBe('LIQUIDATION');
    await new Promise(r => setTimeout(r, 50));

    expect(failedPushesFor(u)).toHaveLength(1);
    expect(failedPushesFor(u)[0][0]).toMatchObject({
      topic: 'TRADE',
      // C-notifications-2 (2026-12-03): gövdeye ham çift kodu ('BTCUSDT') değil
      // taban sembol gider ("BTC ağındaki operasyon başarısız oldu").
      data: { symbol: 'BTC', path: 'market' },
    });
  });

  it('🔴 yarışı KAYBEDEN ikinci kapanış push ATMAZ (tam bir kez)', async () => {
    const u = await mkUser();
    const pos = await mkPosition(u, 'ETHUSDT');
    const cmd = { positionId: pos.id, userId: u, closePrice: '85', closeReason: 'LIQUIDATION' as const };

    await closeActiveMission(cmd);
    await closeActiveMission(cmd).catch(() => undefined); // kaybeden: null ya da 409

    expect(failedPushesFor(u)).toHaveLength(1);
  });

  it('KONTROL: MANUAL kapanış mission_failed ATMAZ', async () => {
    const u = await mkUser();
    const pos = await mkPosition(u, 'SOLUSDT');
    await closeActiveMission({ positionId: pos.id, userId: u, closePrice: '101', closeReason: 'MANUAL' });
    expect(failedPushesFor(u)).toHaveLength(0);
  });
});
