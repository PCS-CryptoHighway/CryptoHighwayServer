/**
 * SİNYAL BÜYÜTME — yer tutucu fiyatla para hareketi YOK (2026-12-03)
 *
 * ═══ KAPATILAN KUSUR (ISLEM-CANLI-VERI-DENETIMI V1) ═════════════════════
 * Oyuncu açık sinyal pozisyonuna teminat eklediğinde (`SCALED`) yeni ortalama
 * giriş fiyatı `getPriceSafe` → `getCurrentPrice` ile okunan fiyattan
 * hesaplanıyordu. Redis'te canlı fiyat yokken o yol SESSİZCE yer tutucu döner
 * (BTC 50.000 / ETH 3.000 / SOL 140) ve `marketPrice.lte(0)` kapısı onu
 * yakalamaz. Teminat düşülüyor, pozisyonun girişi uydurma fiyatla yazılıyordu.
 * Aynı yer tutucu sinyal turunun RESMÎ giriş/çıkış fiyatına da yazılıyordu.
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ══════════════════════════════════════════════════
 * 1. 🔴 FALLBACK künyesinde büyütme 503 `PRICE_FEED_UNAVAILABLE` ile düşer;
 *    bakiye, teminat, giriş fiyatı DEĞİŞMEZ (transaction'a hiç girilmez).
 * 2. KONTROL: canlı fiyatta büyütme çalışır ve giriş ağırlıklı ortalamadır
 *    (kalkan mutlu yolu öldürmedi).
 * 3. 🔴 Resmî fiyat (getPriceSafe) FALLBACK'te 0 = "bilinmiyor" döner, yer
 *    tutucu DEĞİL.
 * 4. Yapısal: sinyal dosyaları korumasız `getCurrentPrice`i çağırmaz.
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
  publisher: { publish: jest.fn().mockResolvedValue(1) },
  subscriber: { subscribe: jest.fn(), unsubscribe: jest.fn() },
  redisOptions: { url: 'redis://localhost:6379' },
}));

jest.mock('../../src/features/leverage/data-provider/grid-feed.service', () => ({
  getCurrentPrice: jest.fn(),
  getQuotedPrice: jest.fn(),
}));

jest.mock('../../src/features/notification/notification.queue', () => ({
  notificationQueue: { add: jest.fn().mockResolvedValue(undefined) },
  sendNotificationEventBulk: jest.fn().mockResolvedValue(undefined),
}));

import fs from 'fs';
import path from 'path';
import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../src/core/config/db';
import { resetDatabase } from '../utils/resetDatabase';
import { increaseMissionEnergy } from '../../src/features/mission/mission.service';
import { getPriceSafe } from '../../src/features/mission/mission.cycle.service';
import { getQuotedPrice } from '../../src/features/leverage/data-provider/grid-feed.service';

const mockedQuoted = getQuotedPrice as jest.Mock;

let seq = 0;
const uid = (tag: string) => `sbf${String(++seq).padStart(3, '0')}${tag}`.slice(0, 40);

async function kur(tag: string) {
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
  const cycle = await prisma.missionCycle.create({
    data: { signalHash: `h-${id}`, startSignalId: `s-${id}`, startedAt: new Date() },
  });
  const session = await prisma.userMissionSession.create({
    data: {
      userId: id,
      cycleId: cycle.id,
      playerEntryAt: new Date(),
      officialEntryAt: new Date(),
      lastSeenSignalId: `s-${id}`,
    },
  });
  // BTC 40.000'den açılmış 1.000 P1X teminatlı, 1x sinyal pozisyonu.
  const position = await prisma.activeMission.create({
    data: {
      userId: id,
      symbol: 'BTCUSD',
      side: 'REINFORCE',
      powerMultiplier: 1,
      deploymentIndex: new Decimal(40_000),
      baseEnergy: new Decimal(1_000),
      energyP1x: new Decimal(1_000),
      source: 'MISSION',
      missionSessionId: session.id,
    },
  });
  return { userId: id, session, position };
}

async function anaHavuz(userId: string) {
  const core = await prisma.memoryCore.findUniqueOrThrow({
    where: { userId },
    include: { poolBalances: true },
  });
  return Number(core.poolBalances.find(p => p.pool === 'MAIN')!.p1xBalance);
}

beforeAll(async () => {
  await resetDatabase();
}, 90000);

afterAll(async () => {
  await prisma.$disconnect();
});

beforeEach(() => {
  mockedQuoted.mockReset();
});

describe('increaseMissionEnergy — besleme karanlıkken para hareketi YOK', () => {
  it('🔴 FALLBACK künyesi → 503 PRICE_FEED_UNAVAILABLE; bakiye/teminat/giriş DEĞİŞMEZ', async () => {
    const { userId, session, position } = await kur('dark');
    // Karanlık besleme: değer yer tutucu 50.000 — sıfırdan BÜYÜK, eski
    // `lte(0)` kapısı bunu geçiriyordu.
    mockedQuoted.mockResolvedValue({ price: new Decimal(50_000), source: 'FALLBACK' });

    await expect(
      increaseMissionEnergy({ userId, position, addEnergy: new Decimal(500), sessionId: session.id }),
    ).rejects.toMatchObject({ statusCode: 503, code: 'PRICE_FEED_UNAVAILABLE' });

    const sonra = await prisma.activeMission.findUniqueOrThrow({ where: { id: position.id } });
    expect(sonra.deploymentIndex.toString()).toBe('40000');
    expect(sonra.baseEnergy.toString()).toBe('1000');
    expect(await anaHavuz(userId)).toBe(10_000);
    expect(
      await prisma.memoryCoreTransaction.count({ where: { referenceType: 'MISSION_SCALE' } }),
    ).toBe(0);
  }, 60000);

  it('KONTROL: canlı fiyatta büyütür — giriş ağırlıklı ortalama, teminat düşer', async () => {
    const { userId, session, position } = await kur('live');
    mockedQuoted.mockResolvedValue({ price: new Decimal(60_000), source: 'PROXY' });

    await increaseMissionEnergy({ userId, position, addEnergy: new Decimal(1_000), sessionId: session.id });

    const sonra = await prisma.activeMission.findUniqueOrThrow({ where: { id: position.id } });
    // eski miktar 1000/40000 = 0.025, ek 1000/60000 = 0.016666…
    // ortalama = 2000 / 0.041666… = 48.000
    expect(Number(sonra.deploymentIndex)).toBeCloseTo(48_000, 0);
    expect(sonra.baseEnergy.toString()).toBe('2000');
    expect(await anaHavuz(userId)).toBe(9_000);
  }, 60000);
});

describe('getPriceSafe — resmî fiyata yer tutucu YAZILMAZ', () => {
  it('🔴 FALLBACK → 0 ("bilinmiyor"), yer tutucu değil', async () => {
    mockedQuoted.mockResolvedValue({ price: new Decimal(3_000), source: 'FALLBACK' });
    expect((await getPriceSafe('ETHUSD')).toString()).toBe('0');
  });

  it('KONTROL: PROXY → gerçek fiyat', async () => {
    mockedQuoted.mockResolvedValue({ price: new Decimal(3_456.78), source: 'PROXY' });
    expect((await getPriceSafe('ETHUSD')).toString()).toBe('3456.78');
  });
});

describe('yapısal kapı — korumasız okuyucu sinyal yoluna geri dönmesin', () => {
  const ROOT = path.resolve(__dirname, '../..');
  it.each([
    'src/features/mission/mission.service.ts',
    'src/features/mission/mission.cycle.service.ts',
    'src/scripts/close-all-positions.ts',
  ])('%s içinde getCurrentPrice ÇAĞRISI yok', file => {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const calls = src
      .split('\n')
      .filter(l => l.includes('getCurrentPrice(') && !l.trim().startsWith('//') && !l.trim().startsWith('*'));
    // VAKUM KORUMASI: dosya gerçekten okundu
    expect(src.length).toBeGreaterThan(500);
    expect(calls).toEqual([]);
  });
});
