/**
 * KAPANAN POZİSYON İZLEYİCİDE GERİ DİRİLMEZ (2026-12-03)
 *
 * ═══ KAPATILAN KUSUR ════════════════════════════════════════════════════
 * İki izleyici (`liquidation.watcher` API'de, `activeMission.worker` işçide) açık pozisyonları bellekte tutar. Hasadın ya
 * da TP/SL kaydının UPDATED'ı CLOSED'dan SONRA gelince kapanmış pozisyon belleğe geri giriyor, süreç yeniden başlayana
 * dek kalıyordu: oyuncuya hayalet kâr (13.175, gerçek 11.525) ve ~5 sn'de bir boş kapatma denemesi.
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ═════════════════════════════════════════════════
 * 1. 🔴 Hasat ile kapanış gerçekten çakışsın, yayınlar rastgele sırayla gelsin: kapanan pozisyon iki bellekte de yoktur.
 * 2. 🔴 Geç gelen yayından sonra fiyat tiki o pozisyon için kâr yayınlamaz.
 * 3. 🔴 Yayını hiç gelmeyen kapanış ilk boş kapatma denemesinde bellekten düşer.
 * 4. 🔴 Açılış yüklemesi sürerken kapanan düşer, açılan izlenir.
 * 5. 🔴 Hesabı silinen oyuncunun açık pozisyonu iki bellekten de düşer (satır Cascade ile gider, kapanış olayı doğmaz).
 * 6. Defter sınırlıdır: en eski kimlik düşer.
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

jest.mock('../../src/core/config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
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

import { ActiveMission } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../src/core/config/db';
import { resetDatabase } from '../utils/resetDatabase';
import { publisher, subscriber } from '../../src/core/config/redis';
import { getQuotedPrice } from '../../src/features/leverage/data-provider/grid-feed.service';
import { liquidationWatcher, startLiquidationWatcher } from '../../src/features/leverage/activeMission/liquidation.watcher';
import { __resetObserveWindowForTests } from '../../src/features/leverage/activeMission/liquidation.safety';
import {
  closeActiveMission,
  harvestOpenProfits,
  publishPositionCreated,
  publishPositionUpdated,
} from '../../src/features/leverage/activeMission/activeMission.service';
import { deleteUser } from '../../src/features/user/user.service';
import { pruneGuestUser } from '../../src/features/user/guest-prune.service';
import { setSecureContext } from '../../src/core/config/context';
import { KapananMezar } from '../../src/features/leverage/activeMission/kapanan-mezar';
import { ActiveMissionWorker } from '../../src/workers/activeMission.worker';

const N = Number(process.env.YARIS_N || 40);
const yayin = publisher.publish as unknown as jest.Mock;
const abone = subscriber.subscribe as unknown as jest.Mock;
const isciAbone = jest.fn().mockResolvedValue(undefined);
const isciYayin = { publish: jest.fn().mockResolvedValue(1), setEx: jest.fn().mockResolvedValue('OK') };
const sessiz = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
const isci = new ActiveMissionWorker({
  prisma,
  logger: sessiz,
  publisher: isciYayin,
  subscriber: { subscribe: isciAbone, unsubscribe: jest.fn().mockResolvedValue(undefined) },
});

const KANAL = 'activeMissions:change';
let izleyiciyeVer: (raw: string) => unknown;
let isciyeVer: (raw: string) => unknown;
let fiyatVer: (raw: string) => unknown;
const ikisineVer = (raw: string) => {
  izleyiciyeVer(raw);
  isciyeVer(raw);
};
const tik = (BTC: number) => fiyatVer(JSON.stringify({ version: 'v1', type: 'PRICE_UPDATE', payload: { prices: { BTC } }, meta: {} }));
const bekle = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Pozisyonun bellekte olduğu izleyiciler. */
const izleyenler = (id: string) => {
  const w = (liquidationWatcher as unknown as { byBase: Map<string, ActiveMission[]> }).byBase;
  const i = (isci as unknown as { openMissions: Map<string, ActiveMission[]> }).openMissions;
  const var_ = (m: Map<string, ActiveMission[]>) => Array.from(m.values()).flat().some(p => p.id === id);
  return [var_(w) && 'izleyici', var_(i) && 'isci'].filter(Boolean);
};
const yayinlar = (id: string) =>
  yayin.mock.calls.filter(c => c[0] === KANAL && JSON.parse(c[1]).payload.id === id).map(c => c[1] as string);

let sira = 0;
async function kur(ek: Partial<ActiveMission> = {}) {
  const userId = `kph${String(++sira).padStart(4, '0')}${Date.now()}`;
  await prisma.user.create({
    data: {
      id: userId, username: userId, email: `${userId}@cryptohighway.com`, name: userId, identities: {},
      provider: 'password', platform: 'IOS', isVerified: true, status: 'ACTIVE',
    },
  });
  const core = await prisma.memoryCore.create({ data: { userId, p1xBalance: 10_000 } });
  await prisma.memoryCorePoolBalance.create({ data: { memoryCoreId: core.id, pool: 'MAIN', p1xBalance: 10_000 } });
  return prisma.activeMission.create({
    data: {
      userId, symbol: 'BTCUSD', side: 'REINFORCE', powerMultiplier: 1, deploymentIndex: new Decimal(40_000),
      baseEnergy: new Decimal(1_000), energyP1x: new Decimal(1_000), source: 'MARKETPLACE', ...ek,
    },
  });
}
const kapat = (p: ActiveMission) =>
  closeActiveMission({ positionId: p.id, userId: p.userId, closePrice: '60000', closeReason: 'TAKE_PROFIT' });

/** Açılış: satırlar okunmuş, yükleme bitmemişken bir pozisyon açılır, biri kapanır; yayınları o an gelir. */
const acilisYarisi = async (baslat: () => Promise<unknown>, abonelik: jest.Mock) => {
  const kapanan = await kur();
  let acilan!: ActiveMission;
  const gercek = prisma.activeMission.findMany.bind(prisma.activeMission);
  const casus = jest.spyOn(prisma.activeMission, 'findMany').mockImplementationOnce((async (a: never) => {
    const satirlar = await gercek(a);
    acilan = await kur();
    publishPositionCreated(acilan);
    await kapat(kapanan);
    const ver = abonelik.mock.calls.find(c => c[0] === KANAL)?.[1] ?? (() => undefined);
    [...yayinlar(acilan.id), ...yayinlar(kapanan.id)].forEach(ver);
    return satirlar;
  }) as never);
  await baslat();
  casus.mockRestore();
  return { kapanan, acilan };
};

let acilis: Record<'izleyici' | 'isci', { kapanan: ActiveMission; acilan: ActiveMission }>;
beforeAll(async () => {
  await resetDatabase();
  __resetObserveWindowForTests();
  (getQuotedPrice as jest.Mock).mockResolvedValue({ price: new Decimal(60_000), source: 'PROXY' });
  acilis = {
    izleyici: await acilisYarisi(startLiquidationWatcher, abone),
    isci: await acilisYarisi(() => isci.start(), isciAbone),
  };
  izleyiciyeVer = abone.mock.calls.find(c => c[0] === KANAL)![1];
  fiyatVer = abone.mock.calls.find(c => c[0] === 'market:price_update')![1];
  isciyeVer = isciAbone.mock.calls[0][1];
}, 120000);

beforeEach(() => {
  yayin.mockClear();
  (getQuotedPrice as jest.Mock).mockResolvedValue({ price: new Decimal(60_000), source: 'PROXY' });
});

afterAll(async () => {
  await isci.stop();
  await prisma.$disconnect();
});

it('🔴 açılış yüklemesi sürerken kapanan düşer, açılan izlenir', async () => {
  expect(izleyenler(acilis.izleyici.kapanan.id)).toEqual([]);
  expect(izleyenler(acilis.izleyici.acilan.id)).toContain('izleyici');
  expect(izleyenler(acilis.isci.kapanan.id)).toEqual([]);
  expect(izleyenler(acilis.isci.acilan.id)).toEqual(['isci']); // yayın yalnız işçiye verildi
});

it('🔴 hasat × kapanış çakışır, yayınlar rastgele sırayla gelir — kapanan pozisyon hiçbir bellekte kalmaz', async () => {
  const sayim = { deneme: 0, hayalet: 0, gecUpdated: 0 };
  for (let i = 0; i < N; i++) {
    const p = await kur();
    ikisineVer(JSON.stringify({ type: 'CREATED', payload: p }));
    await Promise.allSettled([
      bekle(Math.random() * 6).then(() => harvestOpenProfits(p.userId)),
      bekle(Math.random() * 6).then(() => kapat(p)),
    ]);
    const gelen = yayinlar(p.id).sort(() => Math.random() - 0.5);
    gelen.forEach(ikisineVer);
    sayim.deneme++;
    if (JSON.parse(gelen[gelen.length - 1]).type === 'UPDATED') sayim.gecUpdated++;
    if (izleyenler(p.id).length) sayim.hayalet++;
  }
  expect(sayim.gecUpdated).toBeGreaterThan(0); // VAKUM: ters sıra gerçekten yaşandı
  expect(sayim).toMatchObject({ deneme: N, hayalet: 0 });
}, 600_000);

it('🔴 geç gelen yayından sonra kapanmış pozisyon için kâr yayınlanmaz', async () => {
  const p = await kur();
  publishPositionUpdated(p); // gövde pozisyon AÇIKKEN oluştu
  const [gec] = yayinlar(p.id);
  await kapat(p);
  ikisineVer(yayinlar(p.id).find(o => JSON.parse(o).type === 'CLOSED')!);
  ikisineVer(gec);

  yayin.mockClear();
  await tik(66_000);
  const kar = yayin.mock.calls.filter(c => c[0] === 'pcs:update').map(c => JSON.parse(c[1]).payload.positionId);
  expect(kar).toContain(acilis.izleyici.acilan.id); // VAKUM: tik gerçekten kâr yayınlıyor
  expect(kar).not.toContain(p.id);
}, 60000);

it('🔴 kapanışı hiç duyurulmayan pozisyon ilk boş kapatma denemesinde düşer', async () => {
  const p = await kur({ takeProfit: new Decimal(60_000) });
  ikisineVer(JSON.stringify({ type: 'CREATED', payload: p }));
  expect(izleyenler(p.id)).toEqual(['izleyici', 'isci']);
  await prisma.activeMission.delete({ where: { id: p.id } }); // hesap silme: satır gider, yayın gitmez

  await tik(61_000);
  await (isci as unknown as { handlePriceUpdate: (s: string, f: Decimal) => Promise<void> }).handlePriceUpdate('BTCUSD', new Decimal(61_000));
  await bekle(200);
  expect(izleyenler(p.id)).toEqual([]);
}, 60000);

it.each([
  ['hesap silme', (userId: string) =>
    setSecureContext({ userId, roles: ['USER'], permissions: [] } as never, () => deleteUser(userId))],
  ['misafir budama', pruneGuestUser],
])('🔴 %s — açık pozisyon iki bellekten de düşer', async (_ad, sil) => {
  const p = await kur();
  await prisma.user.update({ where: { id: p.userId }, data: { isGuest: true } });
  ikisineVer(JSON.stringify({ type: 'CREATED', payload: p }));
  expect(izleyenler(p.id)).toEqual(['izleyici', 'isci']);

  await sil(p.userId);

  expect(await prisma.activeMission.count({ where: { id: p.id } })).toBe(0); // VAKUM: hesap gerçekten silindi
  yayinlar(p.id).forEach(ikisineVer);
  expect(izleyenler(p.id)).toEqual([]);
}, 60000);

it('defter sınırlıdır — en eski kimlik düşer', () => {
  const mezar = new KapananMezar(2);
  ['a', 'b', 'b', 'c'].forEach(id => mezar.gom(id));
  expect(['a', 'b', 'c'].map(id => mezar.gomuluMu(id))).toEqual([false, true, true]);
});
