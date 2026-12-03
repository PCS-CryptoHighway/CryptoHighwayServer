/**
 * OPERATÖR ARACI "hepsini kapat" — oyuncunun geçtiği aynı kapılardan geçer (2026-12-03)
 *
 * Betik kapanışı kendi hesaplıyordu: hasatla ödenmiş kârı ikinci kez ödüyor, yayın yapmıyor ve iptal ettiği emrin ayırdığı
 * P1X'i geri vermiyordu.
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
  default: { get: jest.fn(), quit: jest.fn().mockResolvedValue('OK') },
  redisOptions: { url: 'redis://localhost:6379' },
  initRedis: jest.fn().mockResolvedValue(undefined),
  publisher: { publish: jest.fn().mockResolvedValue(1) },
  subscriber: { subscribe: jest.fn(), quit: jest.fn().mockResolvedValue('OK') },
}));

jest.mock('../../src/features/leverage/data-provider/grid-feed.service', () => ({
  getCurrentPrice: jest.fn(),
  getQuotedPrice: jest.fn(),
}));

import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../src/core/config/db';
import { resetDatabase } from '../utils/resetDatabase';
import { publisher } from '../../src/core/config/redis';
import { getQuotedPrice } from '../../src/features/leverage/data-provider/grid-feed.service';

const userId = `cap${Date.now()}`;

beforeAll(async () => {
  await resetDatabase();
  await prisma.user.create({
    data: {
      id: userId, username: userId, email: `${userId}@cryptohighway.com`, name: userId, identities: {},
      provider: 'password', platform: 'IOS', isVerified: true, status: 'ACTIVE',
    },
  });
  // 9.300 serbest + bekleyen emrin ayırdığı 700.
  const core = await prisma.memoryCore.create({ data: { userId, p1xBalance: 9_300, p1xReserved: 700 } });
  await prisma.memoryCorePoolBalance.create({ data: { memoryCoreId: core.id, pool: 'MAIN', p1xBalance: 9_300, p1xReserved: 700 } });
  await prisma.deployment.create({
    data: {
      userId, symbol: 'BTCUSD', side: 'REINFORCE', type: 'LIMIT', mode: 'MARKET', status: 'PENDING',
      price: 30_000, baseEnergy: 700, energyP1x: 700, powerMultiplier: 1,
    },
  });
  // Kilitli sinyal pozisyonu: 500 kârda, kârın TAMAMI hasatla önceden ödendi.
  await prisma.activeMission.create({
    data: {
      userId, symbol: 'BTCUSD', side: 'REINFORCE', powerMultiplier: 1, deploymentIndex: new Decimal(40_000),
      baseEnergy: new Decimal(1_000), energyP1x: new Decimal(1_000), source: 'MISSION', missionLocked: true,
      actioned: true, settledP1x: 500,
    },
  });
}, 120000);

afterAll(async () => {
  await prisma.$disconnect();
});

it('🔴 ödenmiş kâr ikinci kez ödenmez, emrin ayırdığı P1X döner, kapanış duyurulur', async () => {
  (getQuotedPrice as jest.Mock).mockResolvedValue({ price: new Decimal(60_000), source: 'PROXY' });
  let bitti = () => undefined as void;
  const cikis = new Promise<void>(r => (bitti = r));
  const casus = jest.spyOn(process, 'exit').mockImplementation((() => bitti()) as never);

  await import('../../src/scripts/close-all-positions');
  await cikis;
  casus.mockRestore();

  expect(process.exitCode ?? 0).toBe(0);
  const core = await prisma.memoryCore.findUniqueOrThrow({ where: { userId } });
  expect([Number(core.p1xBalance), Number(core.p1xReserved)]).toEqual([11_000, 0]); // 9.300 + 700 + 1.000 teminat
  const olaylar = (publisher.publish as jest.Mock).mock.calls.map(c => `${c[0]} ${JSON.parse(c[1]).type}`);
  expect(olaylar).toEqual(['activeMissions:change CLOSED', 'orders:change CANCELED']);
}, 60000);
