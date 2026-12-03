/**
 * AÇIK POZİSYON DEĞİŞİNCE İZLEYİCİ HABERDAR OLUR (2026-12-03)
 *
 * ═══ KAPATILAN KUSUR — telefonda görüldü (18:17) ════════════════════════
 * Pro'da aynı pozisyon iki farklı kâr yazıyordu: +443.586.422.851,91 ve +482.201.037.850,10. Fiyat ikisinde de
 * aynıydı. İkincisi SUNUCUNUN yolladığı canlı kârdı (`pnlUpdate`); sunucu onu oyuncu pozisyona para eklemeden
 * ÖNCEKİ giriş ve teminatla hesaplıyordu. `liquidation.watcher` açık pozisyonları bellekte tutar; sinyal büyütmesi
 * (`increaseMissionEnergy`) ve hasat satırı DB'de değiştiriyor ama `activeMissions:change` yayınlamıyordu.
 * Aynı bayat satır LİKİDASYON eşiğini de besliyor.
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ═════════════════════════════════════════════════
 * 1. 🔴 Büyütme commit'lenince UPDATED yayını gider ve izleyicinin SONRAKİ tik kârı yeni giriş + yeni teminatla hesaplanır.
 * 2. Büyütme düşerse (besleme karanlık) yayın YOK.
 * 3. 🔴 Hasattan sonra izleyici "ödenecek kâr"ı hasat düşülmüş yayınlar.
 * 4. 🔴 Her pozisyon yayını COMMIT'TEN SONRA gider: geri alınan işlem izleyiciye hiç duyurulmaz.
 * 5. 🔴 Para ödendikten sonra düşen yan iş (gösterim okuması, sıralama kuyruğu) oyuncuya 500 göstermez.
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
  publisher: { publish: jest.fn().mockResolvedValue(1), setEx: jest.fn().mockResolvedValue('OK') },
  subscriber: { subscribe: jest.fn().mockResolvedValue(undefined), unsubscribe: jest.fn().mockResolvedValue(undefined) },
}));

jest.mock('../../src/features/notification/notification.queue', () => ({
  NOTIFICATION_QUEUE_NAME: 'notification-event-queue',
  notificationQueue: { add: jest.fn().mockResolvedValue(undefined) },
  sendNotificationEvent: jest.fn().mockResolvedValue(undefined),
  sendNotificationEventBulk: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../src/features/leaderboard/leaderboard.queue', () => ({
  LEADERBOARD_QUEUE_NAME: 'leaderboard_entry',
  leaderboardQueue: { add: jest.fn().mockResolvedValue(undefined), addBulk: jest.fn().mockResolvedValue(undefined) },
}));

jest.mock('../../src/features/leverage/data-provider/grid-feed.service', () => ({
  getCurrentPrice: jest.fn(),
  getQuotedPrice: jest.fn(),
}));

import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../src/core/config/db';
import { resetDatabase } from '../utils/resetDatabase';
import { publisher, subscriber } from '../../src/core/config/redis';
import { getCurrentPrice, getQuotedPrice } from '../../src/features/leverage/data-provider/grid-feed.service';
import { liquidationWatcher, startLiquidationWatcher } from '../../src/features/leverage/activeMission/liquidation.watcher';
import { __resetObserveWindowForTests } from '../../src/features/leverage/activeMission/liquidation.safety';
import { increaseMissionEnergy } from '../../src/features/mission/mission.service';
import {
  addOrder,
  closeActiveMission,
  closeAllActiveMissions,
  harvestOpenProfits,
} from '../../src/features/leverage/activeMission/activeMission.service';
import { ActiveMissionWorker } from '../../src/workers/activeMission.worker';
import { leaderboardQueue } from '../../src/features/leaderboard/leaderboard.queue';

const yayin = publisher.publish as unknown as jest.Mock;
const abone = subscriber.subscribe as unknown as jest.Mock;
const kunye = getQuotedPrice as unknown as jest.Mock;

let fiyatKanali: (raw: string) => unknown = () => undefined;
let pozisyonKanali: (raw: string) => unknown = () => undefined;

const tik = async (BTC: number) =>
  fiyatKanali(JSON.stringify({ version: 'v1', type: 'PRICE_UPDATE', payload: { prices: { BTC } }, meta: {} }));

/** Redis'in yaptığı iş: yayınlanan `activeMissions:change` olaylarını izleyiciye teslim et. */
const teslimEt = () => {
  const olaylar = yayin.mock.calls.filter(c => c[0] === 'activeMissions:change').map(c => c[1] as string);
  olaylar.forEach(o => pozisyonKanali(o));
  return olaylar.map(o => JSON.parse(o));
};

const sonKar = (id: string) =>
  yayin.mock.calls
    .filter(c => c[0] === 'pcs:update')
    .map(c => JSON.parse(c[1] as string).payload)
    .filter((p: { positionId: string }) => p.positionId === id)
    .map((p: { pnl: string }) => p.pnl)
    .pop();

let sira = 0;
async function kur() {
  const id = `pdy${String(++sira).padStart(3, '0')}${Date.now()}`.slice(0, 30);
  await prisma.user.create({
    data: {
      id, username: id.toLowerCase(), email: `${id.toLowerCase()}@cryptohighway.com`, name: id,
      identities: { email: [`${id.toLowerCase()}@cryptohighway.com`] },
      provider: 'password', platform: 'IOS', isVerified: true, status: 'ACTIVE',
    },
  });
  const core = await prisma.memoryCore.create({ data: { userId: id, p1xBalance: 10_000, strategyMode: 'BARBELL' } });
  await prisma.memoryCorePoolBalance.create({ data: { memoryCoreId: core.id, pool: 'MAIN', p1xBalance: 10_000, p1xReserved: 0 } });
  const cycle = await prisma.missionCycle.create({ data: { signalHash: `h-${id}`, startSignalId: `s-${id}`, startedAt: new Date() } });
  const session = await prisma.userMissionSession.create({
    data: { userId: id, cycleId: cycle.id, playerEntryAt: new Date(), officialEntryAt: new Date(), lastSeenSignalId: `s-${id}` },
  });
  // 40.000'den açılmış 1.000 P1X, 1x LONG.
  const position = await prisma.activeMission.create({
    data: {
      userId: id, symbol: 'BTCUSD', side: 'REINFORCE', powerMultiplier: 1, deploymentIndex: new Decimal(40_000),
      baseEnergy: new Decimal(1_000), energyP1x: new Decimal(1_000), source: 'MISSION', missionSessionId: session.id,
    },
  });
  return { userId: id, session, position };
}

beforeAll(async () => {
  await resetDatabase();
  __resetObserveWindowForTests();
  await startLiquidationWatcher();
  fiyatKanali = abone.mock.calls.find(c => c[0] === 'market:price_update')?.[1];
  pozisyonKanali = abone.mock.calls.find(c => c[0] === 'activeMissions:change')?.[1];
  if (!fiyatKanali || !pozisyonKanali) throw new Error('VAKUM: izleyici iki kanala da abone olmadı');
}, 120000);

beforeEach(async () => {
  yayin.mockClear();
  kunye.mockReset();
  await prisma.activeMission.deleteMany({});
});

afterAll(async () => {
  delete process.env.LIQUIDATION_OBSERVE_ONLY_MS;
  await prisma.$disconnect();
});

const yukle = () => (liquidationWatcher as unknown as { loadOpenMissions: () => Promise<void> }).loadOpenMissions();

describe('sinyal pozisyonuna para eklenince', () => {
  it('🔴 izleyicinin sonraki kârı YENİ giriş ve YENİ teminatla hesaplanır', async () => {
    const { userId, session, position } = await kur();
    await yukle();
    await tik(60_000);
    expect(sonKar(position.id)).toBe('500.00'); // 1.000 × (60.000 − 40.000) / 40.000

    kunye.mockResolvedValue({ price: new Decimal(60_000), source: 'PROXY' });
    await increaseMissionEnergy({ userId, position, addEnergy: new Decimal(1_000), sessionId: session.id });

    const olaylar = teslimEt();
    expect(olaylar).toHaveLength(1);
    expect(olaylar[0].type).toBe('UPDATED');
    expect(Number(olaylar[0].payload.baseEnergy)).toBe(2_000);

    await tik(66_000);
    // giriş 48.000, teminat 2.000 → 2.000 × 18.000 / 48.000 = 750. Bayat satır 650 derdi.
    expect(Number(sonKar(position.id))).toBeCloseTo(750, 0);
  }, 60000);

  it('besleme karanlıksa para hareket etmez ve yayın YOK', async () => {
    const { userId, session, position } = await kur();
    kunye.mockResolvedValue({ price: new Decimal(50_000), source: 'FALLBACK' });
    await expect(
      increaseMissionEnergy({ userId, position, addEnergy: new Decimal(500), sessionId: session.id }),
    ).rejects.toMatchObject({ code: 'PRICE_FEED_UNAVAILABLE' });
    expect(teslimEt()).toHaveLength(0);
  }, 60000);
});

describe('işçi süreç (activeMission.worker) aynı yayını dinler', () => {
  it('🔴 büyütmeden sonra oyuncunun toplam kârı YENİ giriş ve YENİ teminatla hesaplanır', async () => {
    const { userId, session, position } = await kur();
    const kanal = jest.fn().mockResolvedValue(undefined);
    const isciYayin = { publish: jest.fn().mockResolvedValue(1), setEx: jest.fn().mockResolvedValue('OK') };
    const sessiz = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
    const isci = new ActiveMissionWorker({
      prisma, logger: sessiz, publisher: isciYayin, subscriber: { subscribe: kanal, unsubscribe: jest.fn() },
    });
    await isci.start(); // eski satır belleğe alındı
    kunye.mockResolvedValue({ price: new Decimal(60_000), source: 'PROXY' });
    await increaseMissionEnergy({ userId, position, addEnergy: new Decimal(1_000), sessionId: session.id });
    teslimEt().forEach(o => kanal.mock.calls[0][1](JSON.stringify(o)));

    await (isci as unknown as { handlePriceUpdate: (s: string, f: Decimal) => Promise<void> }).handlePriceUpdate('BTCUSD', new Decimal(66_000));
    await new Promise(r => setTimeout(r, 100));
    await isci.stop();
    const toplam = JSON.parse(isciYayin.publish.mock.calls.filter(c => c[0] === 'equity:update').pop()![1]).payload;
    expect([toplam.baseEnergy, toplam.pendingCraftP1x]).toEqual(['2000.00', '750.00']);
  }, 60000);
});

describe('yayın commit\'ten sonra gider', () => {
  type Kurulum = Awaited<ReturnType<typeof kur>>;
  const yollar: [string, (k: Kurulum) => Promise<unknown>][] = [
    ['büyütme', k => increaseMissionEnergy({ ...k, addEnergy: new Decimal(1_000), sessionId: k.session.id })],
    ['hasat', k => harvestOpenProfits(k.userId)],
    ['TP/SL kaydı', k => addOrder(k.position.id, k.userId, { takeProfitPrice: new Decimal(70_000), stopLossPrice: null })],
    ['tek kapanış', k => closeActiveMission({ positionId: k.position.id, userId: k.userId, closePrice: '60000', closeReason: 'TAKE_PROFIT' })],
    ['toplu kapanış', k => closeAllActiveMissions(k.userId, undefined, 'MISSION')],
  ];

  it.each(yollar)('🔴 %s', async (_ad, is) => {
    const k = await kur();
    kunye.mockResolvedValue({ price: new Decimal(60_000), source: 'PROXY' });
    const sira: string[] = [];
    const gercek = prisma.$transaction.bind(prisma) as (...a: unknown[]) => Promise<unknown>;
    const casus = jest.spyOn(prisma, '$transaction').mockImplementation(((...a: unknown[]) =>
      gercek(...a).then(r => {
        sira.push('commit');
        return r;
      })) as never);
    yayin.mockImplementation((kanal: string) => {
      if (kanal === 'activeMissions:change') sira.push('yayin');
      return Promise.resolve(1);
    });
    try {
      await is(k);
    } finally {
      casus.mockRestore();
      yayin.mockResolvedValue(1);
    }
    expect(sira).toEqual(['commit', 'yayin']);
  }, 60000);
});

describe('kâr toplanınca (hasat)', () => {
  it('🔴 izleyici toplanan kârı bir daha "ödenecek" diye yayınlamaz', async () => {
    const { userId, position } = await kur();
    await prisma.activeMission.update({ where: { id: position.id }, data: { source: 'MARKETPLACE', missionSessionId: null } });
    await yukle();
    kunye.mockResolvedValue({ price: new Decimal(60_000), source: 'PROXY' });
    (getCurrentPrice as unknown as jest.Mock).mockResolvedValue(new Decimal(60_000));
    const r = await harvestOpenProfits(userId);
    expect(r.harvested).toBe(1);
    expect(teslimEt().some(o => o.type === 'UPDATED' && o.payload.id === position.id)).toBe(true);

    await tik(66_000);
    // brüt 1.000 × 26.000 / 40.000 = 650 − toplanan 500 = 150
    expect(sonKar(position.id)).toBe('150.00');
  }, 60000);
});

describe('para ödendikten sonra düşen yan iş', () => {
  const bakiye = async (userId: string) =>
    Number((await prisma.memoryCore.findUniqueOrThrow({ where: { userId } })).p1xBalance);

  it('🔴 hasat: ödemeden sonra veritabanı düşse de oyuncu başarı görür', async () => {
    const { userId, position } = await kur();
    kunye.mockResolvedValue({ price: new Decimal(60_000), source: 'PROXY' });
    // İlk okuma (adaylar) gerçek; sonraki her okuma düşer.
    const gercek = prisma.activeMission.findMany.bind(prisma.activeMission);
    let sira = 0;
    const casus = jest
      .spyOn(prisma.activeMission, 'findMany')
      .mockImplementation(((a: never) =>
        ++sira === 1 ? gercek(a) : Promise.reject(new Error('bağlantı havuzu zaman aşımı'))) as never);
    try {
      expect(await harvestOpenProfits(userId)).toEqual({ harvested: 1, totalUsd: '500' });
    } finally {
      casus.mockRestore();
    }
    expect(await bakiye(userId)).toBe(10_500);
    expect(teslimEt().map(o => [o.type, o.payload.id, Number(o.payload.settledP1x)])).toEqual([
      ['UPDATED', position.id, 500],
    ]);
  }, 60000);

  it('🔴 kapanış: sıralama kuyruğu düşse de kapanan pozisyon döner', async () => {
    const { userId, position } = await kur();
    (leaderboardQueue.add as unknown as jest.Mock).mockRejectedValueOnce(new Error('kuyruk yok'));
    const kapanan = await closeActiveMission({
      positionId: position.id, userId, closePrice: '60000', closeReason: 'TAKE_PROFIT',
    });
    expect(kapanan).toMatchObject({ id: position.id, status: 'CLOSED' });
    expect(await bakiye(userId)).toBe(11_500);
  }, 60000);
});
