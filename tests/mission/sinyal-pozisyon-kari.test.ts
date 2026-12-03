/**
 * AÇIK SİNYAL POZİSYONUNUN KÂRI LİSTEDE 0 DEĞİL (2026-12-03)
 *
 * `GET /intel/positions` satırı ham `craftedP1x` ile dönüyordu; o kolon kapanışa dek 0'dır. Oyuncu kârdaki sinyal
 * pozisyonunu ilk karede 0 görüyordu, Pro listesi ise doğru sayıyı (`getActiveMissionsWithPnl`).
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ═════════════════════════════════════════════════
 * 1. 🔴 Sinyal satırının `pnlUsd`si Pro listesinin AYNI satır için verdiği metindir; hasat edilmiş kâr düşülür.
 * 2. Canlı fiyat yoksa (FALLBACK) cevap bugünküyle aynıdır: "0".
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
  publisher: { publish: jest.fn().mockResolvedValue(1) },
  subscriber: { subscribe: jest.fn(), unsubscribe: jest.fn() },
}));

jest.mock('../../src/features/leverage/data-provider/grid-feed.service', () => ({
  getCurrentPrice: jest.fn(),
  getQuotedPrice: jest.fn(),
}));

jest.mock('../../src/core/services/permission.service', () => ({ ensurePermission: jest.fn(), hasRole: jest.fn() }));

import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../src/core/config/db';
import { resetDatabase } from '../utils/resetDatabase';
import { getQuotedPrice } from '../../src/features/leverage/data-provider/grid-feed.service';
import { getActiveMissionsWithPnl } from '../../src/features/leverage/activeMission/activeMission.service';
import { sanitizeMission } from '../../src/features/leverage/activeMission/activeMission.sanitize';
import { getSignalPositionsHandler } from '../../src/features/mission/mission.controller';

const kunye = getQuotedPrice as jest.Mock;
const uid = `spk${Date.now()}`;

/** Uç cevabı, telden geçtiği hâliyle (JSON). */
const liste = async () => {
  const json = jest.fn();
  const next = jest.fn();
  await getSignalPositionsHandler({ user: { uid } } as never, { status: () => ({ json }) } as never, next);
  expect(next).not.toHaveBeenCalled();
  return JSON.parse(JSON.stringify(json.mock.calls[0][0])).data;
};

beforeAll(async () => {
  await resetDatabase();
  await prisma.user.create({
    data: {
      id: uid, username: uid, email: `${uid}@cryptohighway.com`, name: uid, identities: {},
      provider: 'password', platform: 'IOS', isVerified: true, status: 'ACTIVE',
    },
  });
  // 40.000'den 1.000 P1X, 1x LONG; 100 P1X'i hasatla önceden ödendi.
  await prisma.activeMission.create({
    data: {
      userId: uid, symbol: 'BTCUSD', side: 'REINFORCE', powerMultiplier: 1, deploymentIndex: new Decimal(40_000),
      baseEnergy: new Decimal(1_000), energyP1x: new Decimal(1_000), source: 'MISSION', missionLocked: true, settledP1x: 100,
    },
  });
}, 120000);

afterAll(async () => {
  await prisma.$disconnect();
});

it('🔴 kâr, Pro listesinin aynı satır için verdiği metindir', async () => {
  kunye.mockResolvedValue({ price: new Decimal('60000.5'), source: 'PROXY' });
  const [satir] = await liste();
  // 1.000 × 20.000,5 / 40.000 = 500,0125 → −100 → 400,01
  expect(satir.pnlUsd).toBe('400.01');

  const ham = await prisma.activeMission.findFirstOrThrow({ where: { userId: uid } });
  const [pro] = await getActiveMissionsWithPnl([ham]);
  expect(satir.pnlUsd).toBe(sanitizeMission(pro as never).pnlUsd);
});

it('fiyat ölçülmediyse cevap bugünküyle aynı: "0"', async () => {
  kunye.mockResolvedValue({ price: new Decimal(50_000), source: 'FALLBACK' });
  expect((await liste())[0].pnlUsd).toBe('0');
});
