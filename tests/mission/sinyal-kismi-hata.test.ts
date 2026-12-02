/**
 * SİNYAL KISMİ HATA — başarısız sembolün SEBEBİ METİN olarak oyuncuya gider (2026-12-03)
 *
 * ═══ KAPATILAN KUSUR (4f9dc9a) ══════════════════════════════════════════
 * `reconcileSignalPositions` bir sembolün açılışı düşünce sonuca HAM hata
 * nesnesini koyuyordu (`error`). Düz `Error` JSON'da `{}` olur: sebep kaybolur
 * ve iOS 1.3 o nesneyi string sanıp yanıtın TAMAMINI çözemiyordu.
 * Düzeltme: `HttpError` → `code ?? message`; başka her şey → 'SIGNAL_ASSET_FAILED'.
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ══════════════════════════════════════════════════
 * Gerçek `executeSignal` yolundan (gerçek DB: sinyal · tur · oturum · bakiye),
 * yalnız emir açıcı `createOrder` sembol başına yönlendirilir:
 *   BTC → HttpError(code 'X_CODE')  ⇒ sonuç error === 'X_CODE' (string)
 *   ETH → düz Error                 ⇒ sonuç error === 'SIGNAL_ASSET_FAILED'
 *   SOL → başarı                    ⇒ OPENED (kısmi başarısızlık, tam değil)
 * ve JSON.stringify(sonuç) iki sebebi de TAŞIR (oyuncuya giden şekil budur).
 *
 * Mutasyon kanıtı: commit mesajında (M1 ham `error` → kırmızı · M2 yedek metin → kırmızı).
 */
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

jest.mock('../../src/features/reward/reward.queue', () => ({
  REWARD_QUEUE_NAME: 'reward-event-queue',
  rewardQueue: { add: jest.fn().mockResolvedValue(undefined) },
  sendRewardEvent: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../src/features/leverage/data-provider/grid-feed.service', () => ({
  getCurrentPrice: jest.fn(async () => {
    const { Decimal } = jest.requireActual('@prisma/client/runtime/library');
    return new Decimal(100);
  }),
  getQuotedPrice: jest.fn(async () => {
    const { Decimal } = jest.requireActual('@prisma/client/runtime/library');
    return { price: new Decimal(100), source: 'PROXY' };
  }),
}));

// Seri yazımı (`sinyaliSeriyeSay`) ateşle-unut: beklenmezse ortak teardown'ın
// `$disconnect`i süren transaction'ın üstüne düşer ("Engine is not yet connected").
// Söz burada TOPLANIR ve test onu açıkça bekler — zamanlamaya bırakılmaz.
const mockSeriSozleri: Promise<unknown>[] = [];
jest.mock('../../src/features/mission/mission.progress.service', () => {
  const gercek = jest.requireActual('../../src/features/mission/mission.progress.service');
  return {
    ...gercek,
    recordActivity: (...a: unknown[]) => {
      const soz = gercek.recordActivity(...a);
      mockSeriSozleri.push(soz.catch(() => undefined));
      return soz;
    },
  };
});

jest.mock('../../src/features/leverage/deployment/deployment.service', () => {
  const gercek = jest.requireActual('../../src/features/leverage/deployment/deployment.service');
  const { HttpError: HE } = jest.requireActual('../../src/core/types/error');
  return {
    ...gercek,
    createOrder: jest.fn(async (p: { symbol: string }) => {
      const s = p.symbol.toUpperCase();
      if (s.startsWith('BTC')) throw new HE(409, 'btc açılamadı', undefined, 'X_CODE');
      if (s.startsWith('ETH')) throw new Error('eth düz hata');
      return { id: `ord-${s}-${Date.now()}` };
    }),
  };
});

import prisma from '../../src/core/config/db';
import { setSecureContext } from '../../src/core/config/context';
import { executeSignal } from '../../src/features/mission/mission.service';
import { createOrder } from '../../src/features/leverage/deployment/deployment.service';

const USER = `skh${Date.now()}`.slice(0, 20);
let sinyalId = '';
let oncedenAcikTurlar: string[] = [];

type Sonuc = { symbol: string; status: string; error?: unknown };

const oyuncuOlarak = <T>(fn: () => Promise<T>): Promise<T> =>
  setSecureContext({ userId: USER, roles: ['USER'], permissions: [] }, fn) as Promise<T>;

beforeAll(async () => {
  // Tur GLOBALDİR: testin dışındaki açık turlar geçici kapatılır, sonra geri açılır.
  const acik = await prisma.missionCycle.findMany({ where: { status: 'OPEN' }, select: { id: true } });
  oncedenAcikTurlar = acik.map(c => c.id);
  if (oncedenAcikTurlar.length) {
    await prisma.missionCycle.updateMany({ where: { id: { in: oncedenAcikTurlar } }, data: { status: 'CLOSED' } });
  }

  await prisma.user.create({
    data: {
      id: USER, username: USER.toLowerCase(), email: `${USER.toLowerCase()}@cryptohighway.com`,
      name: USER, identities: {}, provider: 'password', platform: 'IOS',
      isVerified: true, status: 'ACTIVE',
    },
  });
  const core = await prisma.memoryCore.create({ data: { userId: USER, p1xBalance: 0, strategyMode: 'BARBELL' } });
  await prisma.memoryCorePoolBalance.createMany({
    data: [
      { memoryCoreId: core.id, pool: 'MAIN', p1xBalance: 9000, p1xReserved: 0 },
      { memoryCoreId: core.id, pool: 'MARKET', p1xBalance: 1000, p1xReserved: 0 },
    ],
  });

  // En yeni sinyal olsun diye gelecek tarihli (getCurrentSignal createdAt desc okur).
  const m = await prisma.mission.create({
    data: {
      truePositionLabel: 'LONG',
      currentMarket: 'NEUTRAL',
      marketTrend: 'SIDEWAYS',
      trendValue: 0,
      mediumTermProbability: 'LOW',
      mtpiValue: 0,
      longTermProbability: 'LOW',
      ltpiValue: 0,
      description: 'test',
      createdAt: new Date(Date.now() + 365 * 86_400_000),
      assets: {
        create: [
          { symbol: 'BTCUSD', percentage: 40 },
          { symbol: 'ETHUSD', percentage: 30 },
          { symbol: 'SOLUSD', percentage: 30 },
        ],
      },
    },
  });
  sinyalId = m.id;
}, 60000);

afterAll(async () => {
  const turlar = await prisma.missionCycle.findMany({ where: { missionId: sinyalId }, select: { id: true } });
  await prisma.userMissionSession.deleteMany({ where: { userId: USER } });
  await prisma.missionCycle.deleteMany({ where: { id: { in: turlar.map(t => t.id) } } });
  await prisma.mission.deleteMany({ where: { id: sinyalId } });
  if (oncedenAcikTurlar.length) {
    await prisma.missionCycle.updateMany({ where: { id: { in: oncedenAcikTurlar } }, data: { status: 'OPEN' } });
  }
  await prisma.userMissionProgress.deleteMany({ where: { userId: USER } });
  await prisma.memoryCore.deleteMany({ where: { userId: USER } });
  await prisma.user.deleteMany({ where: { id: USER } });
  await prisma.$disconnect();
});

describe('executeSignal · kısmi başarısızlıkta sebep METİN gider', () => {
  let sonuc: Awaited<ReturnType<typeof executeSignal>>;
  let satirlar: Sonuc[] = [];
  // jest.config `clearMocks: true` her testten ÖNCE çağrı sayacını siler ⇒ sayı burada alınır.
  let emirCagrisi = 0;
  const satir = (onek: string) => satirlar.find(r => r.symbol.toUpperCase().startsWith(onek));

  beforeAll(async () => {
    sonuc = await oyuncuOlarak(() => executeSignal(USER));
    satirlar = sonuc.results as Sonuc[];
    emirCagrisi = (createOrder as jest.Mock).mock.calls.length;
    await Promise.all(mockSeriSozleri);
  }, 60000);

  it('🔴 VAKUM KORUMASI: üç sembol de emir açıcıya ULAŞTI, SOL açıldı (kısmi, tam değil)', () => {
    expect(emirCagrisi).toBe(3);
    expect(satirlar).toHaveLength(3);
    expect(satir('SOL')?.status).toBe('OPENED');
    expect(satir('BTC')?.status).toBe('FAILED');
    expect(satir('ETH')?.status).toBe('FAILED');
  });

  it('🔴 HttpError(code X_CODE) → error === "X_CODE" (string, nesne değil)', () => {
    expect(typeof satir('BTC')?.error).toBe('string');
    expect(satir('BTC')?.error).toBe('X_CODE');
  });

  it('🔴 düz Error → error === "SIGNAL_ASSET_FAILED"', () => {
    expect(typeof satir('ETH')?.error).toBe('string');
    expect(satir('ETH')?.error).toBe('SIGNAL_ASSET_FAILED');
  });

  it('🔴 JSON şekli sebebi TAŞIR — `{}` yok (oyuncuya giden gövde budur)', () => {
    const json = JSON.stringify(sonuc);
    const geri = JSON.parse(json) as { results: Sonuc[] };
    const g = (onek: string) => geri.results.find(r => r.symbol.toUpperCase().startsWith(onek));
    expect(g('BTC')?.error).toBe('X_CODE');
    expect(g('ETH')?.error).toBe('SIGNAL_ASSET_FAILED');
    expect(json).not.toMatch(/"error":\{\}/);
  });
});
