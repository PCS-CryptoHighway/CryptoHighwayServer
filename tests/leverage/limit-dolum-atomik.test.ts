/**
 * LIMIT DOLUMU TEK TRANSACTION — "FILLED ama pozisyon yok, P1X kilitli" imkânsız
 * (2026-12-03, ISLEM-CANLI-VERI-DENETIMI V3)
 *
 * ═══ KAPATILAN KUSUR ═════════════════════════════════════════════════════
 * `DeploymentWorker.fillOrderAndOpenPosition` emri FILLED yapan transaction'ı
 * commit EDİYOR, pozisyonu `createActiveMissionWithEvent` ile AYRI bir
 * transaction'da açıyordu. İkinci adım düşerse (DB hıçkırığı, süreç ölümü,
 * doğrulama hatası) emir FILLED kalıyor, pozisyon yok, emir anında rezerve
 * edilen P1X `p1xReserved`'da SONSUZA DEK kilitli kalıyordu — FILLED emir
 * iptal edilemez (yalnız PENDING iptal edilir).
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ══════════════════════════════════════════════════
 * 1. 🔴 Pozisyon açılışı düşerse emir PENDING kalır, rezerv yerinde durur,
 *    pozisyon satırı YOK, CREATED yayını YOK.
 * 2. 🔴 Pozisyon açılışı dolum transaction'ının İÇİNDE koşar: pozisyon
 *    yazıldıktan SONRA düşen bir adım pozisyonu da geri alır.
 * 3. KONTROL: mutlu yolda emir FILLED, pozisyon açık, rezerv çekildi, yayın
 *    TAM BİR KEZ ve commit edilmiş pozisyonla.
 */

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
  subscriber: { subscribe: jest.fn(), unsubscribe: jest.fn(), isOpen: false },
}));

jest.mock('../../src/features/notification/notification.queue', () => ({
  NOTIFICATION_QUEUE_NAME: 'notification-event-queue',
  notificationQueue: { add: jest.fn().mockResolvedValue(undefined) },
  sendNotificationEvent: jest.fn().mockResolvedValue(undefined),
  sendNotificationEventBulk: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../src/features/leverage/data-provider/grid-feed.service', () => ({
  getCurrentPrice: jest.fn(),
  getQuotedPrice: jest.fn(),
}));

jest.mock('../../src/features/quest/quest.service', () => ({
  tickQuest: jest.fn().mockResolvedValue(undefined),
}));

import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../src/core/config/db';
import { resetDatabase } from '../utils/resetDatabase';
import { DeploymentWorker } from '../../src/workers/deployment.worker';
import { createPosition } from '../../src/features/leverage/activeMission/activeMission.service';
import { createOrder } from '../../src/features/leverage/deployment/deployment.service';
import { getQuotedPrice } from '../../src/features/leverage/data-provider/grid-feed.service';

const mockedQuoted = getQuotedPrice as jest.Mock;
const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
const pub = { publish: jest.fn().mockResolvedValue(1) };
const sub = {
  subscribe: jest.fn().mockResolvedValue(undefined),
  unsubscribe: jest.fn().mockResolvedValue(undefined),
};

let seq = 0;
const uid = (tag: string) => `lda${String(++seq).padStart(3, '0')}${tag}`.slice(0, 40);

async function mkUser(tag: string): Promise<string> {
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
    data: { userId: id, p1xBalance: 10_000, strategyMode: 'BARBELL' },
  });
  await prisma.memoryCorePoolBalance.create({
    data: { memoryCoreId: core.id, pool: 'MAIN', p1xBalance: 10_000, p1xReserved: 0 },
  });
  return id;
}

async function pool(userId: string) {
  const core = await prisma.memoryCore.findUniqueOrThrow({
    where: { userId },
    include: { poolBalances: true },
  });
  const main = core.poolBalances.find(p => p.pool === 'MAIN')!;
  return { balance: Number(main.p1xBalance), reserved: Number(main.p1xReserved) };
}

const mkLimitOrder = (userId: string) =>
  createOrder({
    userId,
    symbol: 'BTCUSDT',
    side: 'REINFORCE',
    type: 'LIMIT',
    mode: 'MARKET',
    price: '100',
    baseEnergy: '100',
    powerMultiplier: 10,
    source: 'MARKETPLACE',
  } as never);

const acik: DeploymentWorker[] = [];
async function boot(deps: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  createPosition: (data: unknown, tx: any) => Promise<unknown>;
  publishPositionCreated: jest.Mock;
}) {
  const worker = new DeploymentWorker({ prisma, logger, publisher: pub, subscriber: sub, ...deps });
  await worker.start(); // GRID_STREAM_ENABLED=false ⇒ polling kurulmaz, emirler yüklenir
  acik.push(worker);
  return worker;
}
const poll = (w: unknown) => (w as { pollPrices: () => Promise<void> }).pollPrices();

beforeAll(async () => {
  await resetDatabase();
}, 120000);

beforeEach(() => {
  jest.clearAllMocks();
  // V1 REINFORCE limit 100 ⇒ mid 105 lehte, emir dolmalı.
  mockedQuoted.mockResolvedValue({ price: new Decimal(105), source: 'PROXY' });
});

afterAll(async () => {
  delete process.env.GRID_STREAM_ENABLED;
  await Promise.all(acik.map(w => w.stop().catch(() => undefined)));
  await prisma.$disconnect();
});

describe('LIMIT dolumu — emir + pozisyon tek transaction', () => {
  it('KONTROL: mutlu yolda FILLED + pozisyon + rezerv çekildi + yayın bir kez', async () => {
    const u = await mkUser('ok');
    const order = await mkLimitOrder(u);
    expect(await pool(u)).toEqual({ balance: 9900, reserved: 100 });

    const publishPositionCreated = jest.fn();
    const w = await boot({ createPosition, publishPositionCreated });
    await poll(w);

    const o = await prisma.deployment.findUniqueOrThrow({ where: { id: order.id } });
    expect(o.status).toBe('FILLED');
    const pos = await prisma.activeMission.findFirstOrThrow({ where: { orderId: order.id } });
    expect(Number(pos.deploymentIndex)).toBe(105);
    expect(await pool(u)).toEqual({ balance: 9900, reserved: 0 });
    expect(publishPositionCreated).toHaveBeenCalledTimes(1);
    expect(publishPositionCreated.mock.calls[0][0]).toMatchObject({ id: pos.id, orderId: order.id });
  }, 60000);

  it('🔴 pozisyon açılışı DÜŞERSE emir PENDING kalır, rezerv durur, yayın yok', async () => {
    const u = await mkUser('fail');
    const order = await mkLimitOrder(u);

    const publishPositionCreated = jest.fn();
    const w = await boot({
      createPosition: async () => {
        throw new Error('db hıçkırığı (simülasyon)');
      },
      publishPositionCreated,
    });
    await poll(w);

    const o = await prisma.deployment.findUniqueOrThrow({ where: { id: order.id } });
    // ESKİ HÂL: burada 'FILLED' olurdu ve rezerv 100 sonsuza dek kilitli kalırdı.
    expect(o.status).toBe('PENDING');
    expect(o.filledPrice).toBeNull();
    expect(await prisma.activeMission.count({ where: { orderId: order.id } })).toBe(0);
    expect(await pool(u)).toEqual({ balance: 9900, reserved: 100 });
    expect(publishPositionCreated).not.toHaveBeenCalled();
  }, 60000);

  it('🔴 pozisyon YAZILDIKTAN SONRA düşen adım pozisyonu da geri alır (aynı tx)', async () => {
    const u = await mkUser('late');
    const order = await mkLimitOrder(u);

    const publishPositionCreated = jest.fn();
    const w = await boot({
      // Gerçek açılış (rezervden çek + satır yaz) ÇALIŞIR, sonra düşer.
      createPosition: async (data, tx) => {
        await createPosition(data, tx);
        throw new Error('açılış sonrası hata (simülasyon)');
      },
      publishPositionCreated,
    });
    await poll(w);

    expect((await prisma.deployment.findUniqueOrThrow({ where: { id: order.id } })).status).toBe('PENDING');
    expect(await prisma.activeMission.count({ where: { orderId: order.id } })).toBe(0);
    expect(await pool(u)).toEqual({ balance: 9900, reserved: 100 });
    expect(publishPositionCreated).not.toHaveBeenCalled();
  }, 60000);
});
