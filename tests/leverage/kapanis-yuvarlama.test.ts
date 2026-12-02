/**
 * KAPANIŞ / HASAT YUVARLAMASI — GÖSTERİLEN = YATIRILAN
 * (2026-12-03, ISLEM-CANLI-VERI-DENETIMI V13)
 *
 * ═══ KAPATILAN KUSUR ═════════════════════════════════════════════════════
 * P1X bakiyesi tam sayıdır, PnL 6 hanelidir. Kapanışta `baseEnergy + PnL`
 * kesirli hâliyle `depositFunds`a gidiyor, orada `p1xIadeTutari` HALF_UP
 * yuvarlayıp neredeyse HER kapanışta `memoryCore.legacy_fractional` ERROR
 * basıyordu. `craftedP1x` (kutlama · tarihçe · WS `positionClosedDetail`)
 * yuvarlanmamış kalıyordu → oyuncu "+0.30" görüyor, bakiyesine 0 giriyordu
 * (±0,5). Toplu kapanış kesirleri TOPLAYIP bir kez yuvarlıyordu (pozisyon
 * başına gösterilenle yine ayrışır). Hasatta `settledP1x` ham, ödeme
 * yuvarlanmış.
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ══════════════════════════════════════════════════
 * 1. 🔴 Tek kapanış: bakiye farkı = baseEnergy + craftedP1x (birebir).
 * 2. 🔴 Toplu kapanış: aynı eşitlik, pozisyon başına.
 * 3. 🔴 Hasat: bakiye farkı = settledP1x artışı = yanıttaki tutar.
 * 4. Kural değişmedi: ROUND_HALF_UP (0,7 → 1 · 0,3 → 0).
 * 5. Uzlaşma yolu artık `legacy_fractional` ERROR'u basmaz (kapı öncesi
 *    kayıtlara ayrılmış alarm, her kapanışta çalan alarm DEĞİL).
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
  sendNotificationEvent: jest.fn().mockResolvedValue(undefined),
  sendNotificationEventBulk: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../src/features/leaderboard/leaderboard.queue', () => ({
  LEADERBOARD_QUEUE_NAME: 'leaderboard_entry',
  leaderboardQueue: { add: jest.fn().mockResolvedValue(undefined), addBulk: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('../../src/features/mission/mission.progress.service', () => ({
  recordActivity: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../src/features/tme/tme.service', () => ({
  tickTme: jest.fn().mockResolvedValue(undefined),
  openStandAttempt: jest.fn().mockResolvedValue(undefined),
  rollTmeDays: jest.fn().mockResolvedValue({ processed: 0, skipped: false }),
  isMovementCloseReason: (r: unknown) => r === 'MANUAL',
}));

import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../src/core/config/db';
import logger from '../../src/core/config/logger';
import { resetDatabase } from '../utils/resetDatabase';
import {
  closeActiveMission,
  closeAllActiveMissions,
  harvestOpenProfits,
} from '../../src/features/leverage/activeMission/activeMission.service';
import { getQuotedPrice } from '../../src/features/leverage/data-provider/grid-feed.service';

const mockedQuoted = getQuotedPrice as jest.Mock;

let seq = 0;
async function mkUser() {
  const id = `kyv${String(++seq).padStart(3, '0')}${Date.now()}`.slice(0, 30);
  await prisma.user.create({
    data: {
      id,
      username: id.toLowerCase(),
      email: `${id.toLowerCase()}@cryptohighway.com`,
      name: id,
      identities: {},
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

async function bakiye(userId: string) {
  const core = await prisma.memoryCore.findUniqueOrThrow({
    where: { userId },
    include: { poolBalances: true },
  });
  return core.poolBalances.find(p => p.pool === 'MAIN')!.p1xBalance;
}

/** 10x LONG, giriş 100, teminat 100 ⇒ fiyat 100.03'te PnL 0,3 · 100.07'de 0,7. */
const mkPosition = (userId: string) =>
  prisma.activeMission.create({
    data: {
      userId,
      symbol: 'BTCUSDT',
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

let errorSpy: jest.SpyInstance;
const kesirliAlarmi = () =>
  errorSpy.mock.calls.filter(c => String(c[0]).includes('legacy_fractional')).length;

beforeAll(async () => {
  await resetDatabase();
}, 90000);
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(() => {
  mockedQuoted.mockReset();
  errorSpy = jest.spyOn(logger, 'error');
});
afterEach(() => errorSpy.mockRestore());

describe('tek kapanış — gösterilen = yatırılan', () => {
  it.each([
    ['100.03', 0], // PnL 0,3 → iade 100,3 → 100 · gösterilen 0
    ['100.07', 1], // PnL 0,7 → iade 100,7 → 101 · gösterilen +1
    ['99.95', 0], // PnL −0,5 → iade 99,5 → 100 (HALF_UP: 99,5 → 100) · gösterilen 0
  ])('🔴 fiyat %s → craftedP1x %d ve bakiye farkı = teminat + craftedP1x', async (fiyat, beklenen) => {
    const u = await mkUser();
    const pos = await mkPosition(u);
    const once = await bakiye(u);

    await closeActiveMission({ positionId: pos.id, userId: u, closePrice: fiyat, closeReason: 'MANUAL' });

    const kapali = await prisma.activeMission.findUniqueOrThrow({ where: { id: pos.id } });
    const fark = (await bakiye(u)).minus(once);
    expect(fark.toString()).toBe(kapali.baseEnergy.plus(kapali.craftedP1x).toString());
    expect(kapali.craftedP1x.isInteger()).toBe(true);
    expect(Number(kapali.craftedP1x)).toBe(beklenen);
    expect(kesirliAlarmi()).toBe(0);
  });
});

describe('toplu kapanış — pozisyon başına aynı eşitlik', () => {
  it('🔴 iki pozisyon × PnL 0,3 → her biri 0 gösterir, bakiye +200 (eskiden 200,6 → 201)', async () => {
    const u = await mkUser();
    const a = await mkPosition(u);
    const b = await mkPosition(u);
    mockedQuoted.mockResolvedValue({ price: new Decimal('100.03'), source: 'PROXY' });
    const once = await bakiye(u);

    await closeAllActiveMissions(u);

    const satirlar = await prisma.activeMission.findMany({ where: { id: { in: [a.id, b.id] } } });
    const beklenen = satirlar.reduce((t, r) => t.plus(r.baseEnergy).plus(r.craftedP1x), new Decimal(0));
    expect((await bakiye(u)).minus(once).toString()).toBe(beklenen.toString());
    expect(satirlar.every(r => r.craftedP1x.isInteger())).toBe(true);
    expect(kesirliAlarmi()).toBe(0);
  });
});

describe('hasat — ödenen = settledP1x = yanıt', () => {
  it('🔴 PnL 0,7 → 1 ödenir, settledP1x 1, yanıt "1"', async () => {
    const u = await mkUser();
    const pos = await mkPosition(u);
    mockedQuoted.mockResolvedValue({ price: new Decimal('100.07'), source: 'PROXY' });
    const once = await bakiye(u);

    const r = await harvestOpenProfits(u);

    const sonra = await prisma.activeMission.findUniqueOrThrow({ where: { id: pos.id } });
    expect((await bakiye(u)).minus(once).toString()).toBe('1');
    expect(sonra.settledP1x.toString()).toBe('1');
    expect(String(r.totalUsd)).toBe('1');
    expect(kesirliAlarmi()).toBe(0);
  });
});
