/**
 * AYNI ANDA ÇOK POZİSYON İŞLEMİ KENDİNİ KİLİTLEMEZ (2026-12-03)
 *
 * ═══ KAPATILAN KUSUR ════════════════════════════════════════════════════
 * Likidasyon, kendi transaction'ının İÇİNDE "ilk düşüş" çapasını ayrı bir bağlantıdan yazıyordu. Fiyat tek tikte
 * havuz boyu kadar pozisyonu eşiğe indirince her kapanış bir bağlantı tutup ikincisini bekliyordu: havuz 5 iken
 * 12 likidasyonun 12'si 5 sn'lik süreyi doldurup düştü, HİÇBİRİ kapanmadı. İzleyici 5 sn sonra aynısını tekrarlar.
 * İkizi emir açılışı: risk tavanını aynı şekilde ayrı bağlantıdan okuyordu (12 emrin 12'si düştü).
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ═════════════════════════════════════════════════
 * 1. 🔴 Havuzdan kat kat fazla eşzamanlı likidasyonun hepsi kapanır.
 * 2. 🔴 Havuzdan kat kat fazla eşzamanlı emrin hepsi açılır.
 * 3. 🔴 Yarışı kaybeden (geri alınan) likidasyon "ilk düşüş"ü yazmaz: oyuncu o an likide olmadı.
 */
// Canlı kutu kadar dar bağlantı havuzu (Prisma varsayılanı: çekirdek × 2 + 1). Tekil istemci adresi ilk sorguda okur.
const adres = new URL(process.env.DATABASE_URL!);
adres.searchParams.set('connection_limit', '5');
process.env.DATABASE_URL = adres.toString();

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

import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../src/core/config/db';
import { resetDatabase } from '../utils/resetDatabase';
import { closeActiveMission } from '../../src/features/leverage/activeMission/activeMission.service';
import { createOrder } from '../../src/features/leverage/deployment/deployment.service';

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
  const core = await prisma.memoryCore.create({ data: { userId, p1xBalance: 1_000, strategyMode: 'BARBELL' } });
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

it('🔴 havuz 5 bağlantıyken 20 oyuncunun aynı anda verdiği emrin hepsi açılır', async () => {
  const hepsi: Kurulum[] = [];
  for (let i = 0; i < 20; i++) hepsi.push(await kur());

  const sonuclar = await Promise.allSettled(
    hepsi.map(k =>
      createOrder({
        userId: k.userId, symbol: 'BTCUSD', side: 'REINFORCE', type: 'LIMIT', mode: 'MARKET', price: '80',
        baseEnergy: '10', powerMultiplier: 1, source: 'MARKETPLACE',
      }),
    ),
  );

  expect(sonuclar.filter(s => s.status === 'rejected')).toEqual([]);
}, 60000);

it('🔴 kapanışı başkası kazanırsa "ilk düşüş" yazılmaz', async () => {
  const k = await kur();
  let kaybeden!: Promise<unknown>;
  await prisma.$transaction(async tx => {
    await tx.activeMission.update({ where: { id: k.id }, data: { status: 'CLOSED', closeReason: 'MANUAL' } });
    kaybeden = expect(likide(k)).rejects.toMatchObject({ code: 'POSITION_STATE_CHANGED' });
    await new Promise(r => setTimeout(r, 150)); // likidasyon satıra ulaştı, bu kapanışın bitmesini bekliyor
  });
  await kaybeden;
  expect(await ilkDusus(k.userId)).toBe(0);
}, 60000);
