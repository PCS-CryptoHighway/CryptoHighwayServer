/**
 * 🔴 KAPANIŞ BİLDİRİMİ DAVRANIŞTA — elle ve toplu kapanış, fiyatı YEREL
 * HARİTASI, sembolü TABAN KODU olarak kuyruğa verir
 * (onarım S-bildirim, 2026-12-03).
 *
 * ═══ NEDEN VAR — şüpheci incelemenin bulgusu ═════════════════════════════
 *   `bildirim-bicimi.test.ts` ⑥ yapısal nöbeti yalnız `price:` satırının
 *   `fiyatYerel(` ile BAŞLADIĞINA bakıyordu. Fiyatı tek dile indiren bir
 *   değişiklik (`fiyatYerel(x)['en-US']`) elle kapanış, toplu kapanış ve emir
 *   dolumu bloklarında YEŞİL kalırdı: bu üç yolun davranış süiti yoktu
 *   (TP/SL'dekini `tpsl.economy` yakalar). Kapanış:
 *     · yapısal nöbet artık çağrının KAPANDIĞI yere çapalı (kuyruk yasak);
 *     · bu dosya iki kapanış yolunu GERÇEK servisten koşturur;
 *     · emir dolumu `tests/leverage/leverage.worker-flow.test.ts`
 *       "dolum bildirimi" testinde yükün şekliyle çivili.
 *
 * ═══ NE ÇİVİLER ═══════════════════════════════════════════════════════════
 *  ① Elle kapanış — oyuncunun düğmesiyle AYNI çağrı (`closePositionHandler`
 *     `closePrice` vermez, fiyat `getQuotedPrice`tan gelir): telefon
 *     karesindeki vaka `ETHUSD` @ `1646.74` → yük `{ symbol: 'ETH', price:
 *     { tr-TR: '1.646,74', en-US: '1,646.74' } }`, başka alan yok.
 *  ② Toplu kapanış (`closeAllActiveMissions`): `sendNotificationEventBulk`
 *     yükünde HER pozisyon aynı şekli taşır (iki sembol, iki fiyat).
 *  ③ Oyuncunun okuyacağı cümle — GERÇEK şablon gövdesi + yük + cihaz dili:
 *     iki dilde de ham `ETHUSD` / `1646.74` yok.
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
  leaderboardQueue: {
    add: jest.fn().mockResolvedValue(undefined),
    addBulk: jest.fn().mockResolvedValue(undefined),
  },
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
import { resetDatabase } from '../utils/resetDatabase';
import {
  closeActiveMission,
  closeAllActiveMissions,
} from '../../src/features/leverage/activeMission/activeMission.service';
import { getQuotedPrice } from '../../src/features/leverage/data-provider/grid-feed.service';
import {
  sendNotificationEvent,
  sendNotificationEventBulk,
} from '../../src/features/notification/notification.queue';
import { renderString, type SablonVerisi } from '../../src/features/notification/render-string';
import { NOTIFICATION_TEMPLATES } from '../../src/seed/notification-templates.data';

const mockedQuoted = getQuotedPrice as jest.Mock;
const tekil = sendNotificationEvent as jest.Mock;
const toplu = sendNotificationEventBulk as jest.Mock;

type Yuk = { userId: string; templateKey: string; data: SablonVerisi };

let seq = 0;
async function mkUser(): Promise<string> {
  const id = `bkd${String(++seq).padStart(3, '0')}${Date.now()}`.slice(0, 30);
  await prisma.user.create({
    data: {
      id,
      username: id.toLowerCase(),
      email: `${id.toLowerCase()}@cryptohighway.test`,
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

/** 10x LONG, teminat 100 — kapanışta para gerçekten hareket eder. */
const mkPosition = (userId: string, symbol: string, giris: string) =>
  prisma.activeMission.create({
    data: {
      userId,
      symbol,
      side: 'REINFORCE',
      powerMultiplier: 10,
      deploymentIndex: new Decimal(giris),
      energyP1x: new Decimal(1_000),
      baseEnergy: new Decimal(100),
      status: 'OPEN',
      mode: 'MARKET',
      source: 'MARKETPLACE',
    },
  });

const sablon = (dil: 'tr-TR' | 'en-US') =>
  NOTIFICATION_TEMPLATES.find(t => t.key === 'trade_position_closed')!.variants.find(
    v => v.locale === dil,
  )!;

beforeAll(async () => {
  await resetDatabase();
}, 90000);
afterAll(async () => {
  await prisma.$disconnect();
});
beforeEach(() => {
  mockedQuoted.mockReset();
});

describe('① elle kapanış — oyuncunun düğmesiyle aynı çağrı', () => {
  it('🔴 ETHUSD @ 1646.74 → yük { symbol: ETH, price: TR 1.646,74 · EN 1,646.74 }', async () => {
    const u = await mkUser();
    const pos = await mkPosition(u, 'ETHUSD', '1600');
    mockedQuoted.mockResolvedValue({ price: new Decimal('1646.74'), source: 'PROXY' });

    // `closePositionHandler` ile aynı: `closePrice` YOK, fiyat künyeli kaynaktan.
    const sonuc = await closeActiveMission({ positionId: pos.id, userId: u, closeReason: 'MANUAL' });
    expect(sonuc).not.toBeNull();

    const yukler = tekil.mock.calls
      .map(c => c[0] as Yuk)
      .filter(y => y.templateKey === 'trade_position_closed');
    expect(yukler).toHaveLength(1);
    expect(yukler[0].userId).toBe(u);
    expect(yukler[0].data).toEqual({
      symbol: 'ETH',
      price: { 'tr-TR': '1.646,74', 'en-US': '1,646.74' },
    });

    // ③ oyuncunun okuyacağı cümle — iki dilde.
    expect(renderString(sablon('tr-TR').body, yukler[0].data, 'tr-TR')).toBe(
      'ETH pozisyonun 1.646,74 fiyattan kapandı.',
    );
    expect(renderString(sablon('en-US').body, yukler[0].data, 'en-US')).toBe(
      'Your ETH position closed at 1,646.74.',
    );
  });
});

describe('② toplu kapanış — her pozisyon aynı şekil', () => {
  it('🔴 ETHUSD @ 1646.74 + BTCUSDT @ 95000.5 → iki yük, ikisi de taban kod + yerel harita', async () => {
    const u = await mkUser();
    await mkPosition(u, 'ETHUSD', '1600');
    await mkPosition(u, 'BTCUSDT', '94000');
    mockedQuoted.mockImplementation(async (symbol: string) => ({
      price: new Decimal(symbol === 'ETHUSD' ? '1646.74' : '95000.5'),
      source: 'PROXY',
    }));

    await closeAllActiveMissions(u);

    // VAKUM: toplu yol gerçekten konuştu — tek çağrı, iki yük.
    expect(toplu).toHaveBeenCalledTimes(1);
    const yukler = (toplu.mock.calls[0][0] as Yuk[]).filter(
      y => y.templateKey === 'trade_position_closed',
    );
    expect(yukler).toHaveLength(2);
    const veri = yukler
      .map(y => ({ userId: y.userId, data: y.data }))
      .sort((a, b) => String(a.data.symbol).localeCompare(String(b.data.symbol)));
    expect(veri).toEqual([
      { userId: u, data: { symbol: 'BTC', price: { 'tr-TR': '95.000,50', 'en-US': '95,000.50' } } },
      { userId: u, data: { symbol: 'ETH', price: { 'tr-TR': '1.646,74', 'en-US': '1,646.74' } } },
    ]);

    // ③ iki dilde de ham çift kodu ve ayraçsız rakam yok.
    for (const y of yukler) {
      for (const dil of ['tr-TR', 'en-US'] as const) {
        const cumle = renderString(sablon(dil).body, y.data, dil);
        expect(cumle).not.toMatch(/USDT?\b|1646\.74|95000/);
      }
    }
  });
});
