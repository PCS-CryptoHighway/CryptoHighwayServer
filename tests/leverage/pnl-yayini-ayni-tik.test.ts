/**
 * POZİSYON PnL YAYINI — istemcinin beklediği alan + istemcinin fiyat tiki
 * (2026-12-03, ISLEM-CANLI-VERI-DENETIMI V5 / görev #8)
 *
 * ═══ KAPATILAN KUSUR ═════════════════════════════════════════════════════
 * Sunucu `pnlUpdate` yükünü `{positionId, userId, pcs}` diye yolluyordu; iOS
 * (`RealTimeService.swift` › `PnlUpdatePayload.pnl: String`, zorunlu) ve RN
 * (`PnLFeedHandler` › `p.pnl`) `pnl` bekliyor → iOS `try?` çözümü SESSİZCE
 * düşüyordu. Yayın `activeMission.worker`'ın 5 sn'lik yoklamasından geliyordu:
 * anahtarı düzeltip öyle bırakmak, 5 sn eski fiyatlı sayının istemcinin canlı
 * sayısını ezmesi (titreme) demekti.
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ══════════════════════════════════════════════════
 * 1. 🔴 Yük `pnl` taşır (string, 2 hane) — `pcs` de aynı değerle KORUNUR (add-only).
 * 2. 🔴 Yayın, istemciye giden AYNI `market:price_update` mesajından üretilir
 *    (`liquidation.watcher`); değer o tikin fiyatıyla hesaplanır, `price` alanı
 *    o tikin fiyatını taşır.
 * 3. Değişmeyen değer tekrar yayınlanmaz (tik başına gürültü yok).
 * 4. Değer = ÖDENECEK tutar (brüt − settledP1x) — worker'ın gösterim kuralı.
 * 5. 🔴 Worker artık `pcs:update` YAYINLAMAZ (5 sn eski sayı yolu kapalı).
 */

process.env.LIQUIDATION_OBSERVE_ONLY_MS = '0';
process.env.GRID_STREAM_ENABLED = 'false';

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

import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../src/core/config/db';
import { resetDatabase } from '../utils/resetDatabase';
import { publisher, subscriber } from '../../src/core/config/redis';
import {
  liquidationWatcher,
  startLiquidationWatcher,
} from '../../src/features/leverage/activeMission/liquidation.watcher';
import { ActiveMissionWorker } from '../../src/workers/activeMission.worker';
import { __resetObserveWindowForTests } from '../../src/features/leverage/activeMission/liquidation.safety';

const mockedPublish = publisher.publish as unknown as jest.Mock;
const mockedSubscribe = subscriber.subscribe as unknown as jest.Mock;

let priceHandler: (raw: string) => unknown = () => undefined;

const tick = async (prices: Record<string, number>) => {
  await priceHandler(
    JSON.stringify({ version: 'v1', type: 'PRICE_UPDATE', payload: { prices }, meta: {} }),
  );
};

/** `pcs:update` kanalına giden yükler (bu pozisyon için). */
const pnlYayinlari = (positionId: string) =>
  mockedPublish.mock.calls
    .filter(c => c[0] === 'pcs:update')
    .map(c => JSON.parse(c[1] as string).payload)
    .filter((p: { positionId: string }) => p.positionId === positionId);

let seq = 0;
async function mkUser() {
  const id = `pyt${String(++seq).padStart(3, '0')}${Date.now()}`.slice(0, 30);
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

/** 10x LONG, giriş 100, teminat 100 ⇒ fiyat 101'de brüt PnL = 10. */
const mkPosition = (userId: string, symbol: string, settledP1x = 0) =>
  prisma.activeMission.create({
    data: {
      userId,
      symbol,
      side: 'REINFORCE',
      powerMultiplier: 10,
      deploymentIndex: new Decimal(100),
      energyP1x: new Decimal(1_000),
      baseEnergy: new Decimal(100),
      settledP1x: new Decimal(settledP1x),
      status: 'OPEN',
      mode: 'MARKET',
      source: 'MARKETPLACE',
    },
  });

const reload = () =>
  (liquidationWatcher as unknown as { loadOpenMissions: () => Promise<void> }).loadOpenMissions();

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
  delete process.env.GRID_STREAM_ENABLED;
  await prisma.$disconnect();
});

describe('liquidation.watcher — istemcinin tikinden PnL yayını', () => {
  it('🔴 yük iOS/RN alanı `pnl` taşır, `pcs` korunur, değer O TİKİN fiyatıyla', async () => {
    const u = await mkUser();
    const pos = await mkPosition(u, 'BTCUSDT');
    await reload();

    await tick({ BTC: 101 });

    const yuk = pnlYayinlari(pos.id);
    expect(yuk).toHaveLength(1);
    expect(yuk[0]).toEqual({
      positionId: pos.id,
      userId: u,
      pcs: '10.00',
      pnl: '10.00',
      price: '101',
    });
    // iOS `PnlUpdatePayload.pnl: String` — sayı DEĞİL, dizgi olmalı.
    expect(typeof yuk[0].pnl).toBe('string');
  });

  it('değişmeyen değer tekrar yayınlanmaz; yeni tik yeni değeri yollar', async () => {
    const u = await mkUser();
    const pos = await mkPosition(u, 'ETHUSDT');
    await reload();

    await tick({ ETH: 101 });
    await tick({ ETH: 101 });
    await tick({ ETH: 102 });

    expect(pnlYayinlari(pos.id).map((p: { pnl: string }) => p.pnl)).toEqual(['10.00', '20.00']);
  });

  it('değer ÖDENECEK tutardır: brüt − settledP1x (hasat edilmiş kâr düşülür)', async () => {
    const u = await mkUser();
    const pos = await mkPosition(u, 'SOLUSDT', 4);
    await reload();

    await tick({ SOL: 101 });

    expect(pnlYayinlari(pos.id).map((p: { pnl: string }) => p.pnl)).toEqual(['6.00']);
  });
});

describe('activeMission.worker — 5 sn eski fiyatlı yayın KAPALI', () => {
  it('🔴 worker fiyat tikinde `pcs:update` YAYINLAMAZ', async () => {
    const u = await mkUser();
    const pos = await mkPosition(u, 'BTCUSD');
    const pub = { publish: jest.fn().mockResolvedValue(1), setEx: jest.fn().mockResolvedValue('OK') };
    const worker = new ActiveMissionWorker({
      prisma,
      logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
      publisher: pub,
      subscriber: { subscribe: jest.fn(), unsubscribe: jest.fn() },
    } as never);
    const w = worker as unknown as {
      loadOpenMissions: () => Promise<void>;
      handlePriceUpdate: (s: string, p: Decimal) => Promise<void>;
    };
    await w.loadOpenMissions();
    await w.handlePriceUpdate('BTCUSD', new Decimal(101));
    // Equity projeksiyonu hâlâ koşar (KONTROL: tik gerçekten işlendi).
    await new Promise(r => setTimeout(r, 200));
    const kanallar = pub.publish.mock.calls.map(c => c[0]);
    expect(kanallar).toContain('equity:update');
    expect(kanallar).not.toContain('pcs:update');
    void pos;
  });
});
