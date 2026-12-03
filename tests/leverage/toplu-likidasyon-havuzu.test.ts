/**
 * AYNI ANDA ÇOK LİKİDASYON KENDİNİ KİLİTLEMEZ (2026-12-03)
 *
 * ═══ KAPATILAN KUSUR ════════════════════════════════════════════════════
 * Likidasyon, kendi transaction'ının İÇİNDE "ilk düşüş" çapasını ayrı bir bağlantıdan yazıyordu. Fiyat tek tikte
 * havuz boyu kadar pozisyonu eşiğe indirince her kapanış bir bağlantı tutup ikincisini bekliyordu: havuz 5 iken
 * 12 likidasyonun 12'si 5 sn'lik süreyi doldurup düştü, HİÇBİRİ kapanmadı. İzleyici 5 sn sonra aynısını tekrarlar.
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ═════════════════════════════════════════════════
 * 1. 🔴 Havuzdan kat kat fazla eşzamanlı likidasyonun hepsi kapanır.
 * 2. 🔴 Yarışı kaybeden (geri alınan) likidasyon "ilk düşüş"ü yazmaz: oyuncu o an likide olmadı.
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

// Canlı kutu kadar dar bağlantı havuzu (Prisma varsayılanı: çekirdek × 2 + 1).
jest.mock('../../src/core/config/db', () => {
  const { PrismaClient } = jest.requireActual('@prisma/client');
  const url = new URL(process.env.DATABASE_URL!);
  url.searchParams.set('connection_limit', '5');
  return { __esModule: true, default: new PrismaClient({ datasources: { db: { url: url.toString() } } }) };
});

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

import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../src/core/config/db';
import { resetDatabase } from '../utils/resetDatabase';
import { closeActiveMission } from '../../src/features/leverage/activeMission/activeMission.service';

let sira = 0;
/** 10x LONG, giriş 100, teminat 100 ⇒ 90'da likide. */
async function kur() {
  const userId = `tlh${String(++sira).padStart(3, '0')}${Date.now()}`;
  await prisma.user.create({
    data: {
      id: userId, username: userId, email: `${userId}@cryptohighway.com`, name: userId, identities: {},
      provider: 'password', platform: 'IOS', isVerified: true, status: 'ACTIVE',
    },
  });
  const core = await prisma.memoryCore.create({ data: { userId, p1xBalance: 1_000 } });
  await prisma.memoryCorePoolBalance.create({ data: { memoryCoreId: core.id, pool: 'MAIN', p1xBalance: 1_000 } });
  const { id } = await prisma.activeMission.create({
    data: {
      userId, symbol: 'BTCUSD', side: 'REINFORCE', powerMultiplier: 10, deploymentIndex: new Decimal(100),
      baseEnergy: new Decimal(100), energyP1x: new Decimal(1_000), source: 'MARKETPLACE',
    },
  });
  return { userId, id };
}
type Kurulum = Awaited<ReturnType<typeof kur>>;

const likide = (k: Kurulum) =>
  closeActiveMission({ positionId: k.id, userId: k.userId, closePrice: '85', closeReason: 'LIQUIDATION' });
const ilkDusus = (userId: string) => prisma.userRecord.count({ where: { userId, key: 'ceremony.firstFall' } });

beforeAll(async () => {
  await resetDatabase();
}, 120000);
afterAll(async () => {
  await prisma.$disconnect();
});

it('🔴 havuz 5 bağlantıyken 20 eşzamanlı likidasyonun hepsi kapanır', async () => {
  const hepsi: Kurulum[] = [];
  for (let i = 0; i < 20; i++) hepsi.push(await kur());

  const sonuclar = await Promise.allSettled(hepsi.map(likide));

  expect(sonuclar.filter(s => s.status === 'rejected')).toEqual([]);
  expect(await prisma.activeMission.count({ where: { status: 'OPEN' } })).toBe(0);
  expect(await ilkDusus(hepsi[0].userId)).toBe(1); // VAKUM: çapa hâlâ yazılıyor
}, 60000);

it('🔴 kapanışı başkası kazanırsa "ilk düşüş" yazılmaz', async () => {
  const k = await kur();
  let birak = () => undefined as void;
  const bariyer = new Promise<void>(r => (birak = r));
  let tutuldu = () => undefined as void;
  const satirTutuldu = new Promise<void>(r => (tutuldu = r));

  const oncekiKapanis = prisma.$transaction(async tx => {
    await tx.activeMission.update({ where: { id: k.id }, data: { status: 'CLOSED', closeReason: 'MANUAL' } });
    tutuldu();
    await bariyer;
  });
  await satirTutuldu;
  const kaybeden = likide(k);
  await new Promise(r => setTimeout(r, 150));
  birak();
  await oncekiKapanis;

  await expect(kaybeden).rejects.toMatchObject({ code: 'POSITION_STATE_CHANGED' });
  expect(await ilkDusus(k.userId)).toBe(0);
}, 60000);
