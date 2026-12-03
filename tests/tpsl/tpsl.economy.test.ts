/**
 * TP/SL EKONOMİSİ + HARVEST ÇİFT ÖDEME DELİĞİ — T20, T23, T24, T25, T26.
 *
 * Buradaki tek iddia şudur: **TP/SL yeni bir ekonomi kuralı getirmez.** Aynı
 * fiyatta manuel kapanış ile TP kapanışı bit-birebir aynı parayı üretir; yeni
 * bir kapanış yolu icat edilmemiştir (`closeActiveMission` kullanılır) ve
 * eşzamanlı iki kapanış denemesi tek ödeme üretir.
 *
 * Ayrı iş kalemi olan harvest deliği de burada pinlenir: `settledP1x` olmadan
 * aynı kâr iki kez ödeniyordu.
 */

jest.mock('../../src/core/config/redis', () => {
  const client = {
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue('OK'),
    del: jest.fn().mockResolvedValue(1),
    isOpen: false,
  };
  return {
    __esModule: true,
    default: client,
    redisOptions: { url: 'redis://localhost:6379' },
    publisher: { publish: jest.fn().mockResolvedValue(1), isOpen: false },
    subscriber: { isOpen: false },
  };
});

jest.mock('../../src/features/leaderboard/leaderboard.queue', () => ({
  LEADERBOARD_QUEUE_NAME: 'leaderboard_entry',
  leaderboardQueue: {
    add: jest.fn().mockResolvedValue(undefined),
    addBulk: jest.fn().mockResolvedValue(undefined),
  },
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

import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../src/core/config/db';
import {
  closeActiveMission,
  closeAllActiveMissions,
  harvestOpenProfits,
} from '../../src/features/leverage/activeMission/activeMission.service';
import { getQuotedPrice } from '../../src/features/leverage/data-provider/grid-feed.service';
import { sendNotificationEvent } from '../../src/features/notification/notification.queue';
import { leaderboardQueue } from '../../src/features/leaderboard/leaderboard.queue';
import * as tmeService from '../../src/features/tme/tme.service';
import { publisher } from '../../src/core/config/redis';

const mockedGetQuotedPrice = getQuotedPrice as jest.Mock;
const mockedNotify = sendNotificationEvent as jest.Mock;
const mockedLeaderboardAdd = leaderboardQueue.add as jest.Mock;
const mockedPublish = (publisher as unknown as { publish: jest.Mock }).publish;

const D = (v: number | string) => new Decimal(v);
const START_BALANCE = 10_000;

let seq = 0;
const mkUser = async (tag: string) => {
  seq += 1;
  const id = `tpec${String(seq).padStart(3, '0')}${tag}`.slice(0, 40);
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
  const core = await prisma.memoryCore.create({ data: { userId: id, p1xBalance: START_BALANCE } });
  await prisma.memoryCorePoolBalance.create({
    data: { memoryCoreId: core.id, pool: 'MAIN', p1xBalance: START_BALANCE },
  });
  return id;
};

/** giriş 100 · teminat 100 · kaldıraç 10 ⇒ size 10 ⇒ pnl = (fiyat − 100) × 10 */
const mkPosition = async (
  userId: string,
  patch: Partial<{ takeProfit: Decimal; stopLoss: Decimal; actioned: boolean }> = {},
) =>
  prisma.activeMission.create({
    data: {
      userId,
      symbol: 'BTCUSDT',
      side: 'REINFORCE',
      powerMultiplier: 10,
      deploymentIndex: D(100),
      energyP1x: D(1_000),
      baseEnergy: D(100),
      status: 'OPEN',
      mode: 'MARKET',
      source: 'MARKETPLACE',
      takeProfit: patch.takeProfit ?? null,
      stopLoss: patch.stopLoss ?? null,
      actioned: patch.actioned ?? false,
    },
  });

const balanceOf = async (userId: string) => {
  const core = await prisma.memoryCore.findUnique({
    where: { userId },
    include: { poolBalances: true },
  });
  return core!.poolBalances.reduce((s, pb) => s.plus(pb.p1xBalance), new Decimal(0));
};

/* NOT: bu suite DB'yi TRUNCATE ETMEZ. Her fixture kendi kullanıcısını ve
 * pozisyonunu üretir, her iddia o satırlara kilitlidir. Truncate, aynı test
 * veritabanını paylaşan diğer suite'lerle kilit yarışına girip suite'i
 * kırılgan yapıyordu (ACCESS EXCLUSIVE beklemesi → light reset düşer → full
 * reset denenir). İzolasyon veriyi silmekten değil, veriyi SAHİPLENMEKTEN
 * gelir. */

beforeEach(() => {
  mockedGetQuotedPrice.mockResolvedValue({ price: D(110), source: 'PROXY' });
});

afterAll(async () => {
  await prisma.$disconnect();
});

// ─────────────────────────────────────────────────────────────────────────────
describe('T23 — TP kapanışı, aynı fiyatta MANUEL kapanışla BİT-BİREBİR aynı para', () => {
  it('craftedP1x ve bakiye artışı birebir eşit', async () => {
    const u1 = await mkUser('par1');
    const u2 = await mkUser('par2');
    const p1 = await mkPosition(u1, { takeProfit: D(110) });
    const p2 = await mkPosition(u2);

    const before1 = await balanceOf(u1);
    const before2 = await balanceOf(u2);

    await closeActiveMission({
      positionId: p1.id,
      userId: u1,
      closePrice: '110',
      closeReason: 'TAKE_PROFIT',
    });
    await closeActiveMission({
      positionId: p2.id,
      userId: u2,
      closePrice: '110',
      closeReason: 'MANUAL',
    });

    const r1 = (await prisma.activeMission.findUnique({ where: { id: p1.id } }))!;
    const r2 = (await prisma.activeMission.findUnique({ where: { id: p2.id } }))!;

    expect(r1.craftedP1x.toFixed(6)).toBe(r2.craftedP1x.toFixed(6));
    expect(r1.craftedP1x.toFixed(2)).toBe('100.00'); // (110−100)×10
    expect(r1.closePrice!.toFixed(2)).toBe('110.00');
    expect(r1.closeReason).toBe('TAKE_PROFIT');

    const delta1 = (await balanceOf(u1)).minus(before1);
    const delta2 = (await balanceOf(u2)).minus(before2);
    expect(delta1.toFixed(6)).toBe(delta2.toFixed(6));
    expect(delta1.toFixed(2)).toBe('200.00'); // teminat 100 + kâr 100
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('T24 — TP/SL kapanışının yan etkileri: itibar YOK, liderlik VAR, haber VAR', () => {
  it('tickTme çağrılmaz (rep yalnız oyuncunun O AN verdiği karardan doğar)', async () => {
    const spy = jest.spyOn(tmeService, 'tickTme').mockResolvedValue(undefined as never);
    const u = await mkUser('tme1');
    const p = await mkPosition(u, { takeProfit: D(110) });

    await closeActiveMission({
      positionId: p.id,
      userId: u,
      closePrice: '110',
      closeReason: 'TAKE_PROFIT',
    });
    expect(spy).not.toHaveBeenCalled();

    const p2 = await mkPosition(u);
    await closeActiveMission({
      positionId: p2.id,
      userId: u,
      closePrice: '110',
      closeReason: 'MANUAL',
    });
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
  });

  it('liderlik girdisi üretilir ve CLOSED olayı doğru closeReason ile yayınlanır', async () => {
    mockedLeaderboardAdd.mockClear();
    mockedPublish.mockClear();
    const u = await mkUser('lb1');
    const p = await mkPosition(u, { stopLoss: D(95) });

    await closeActiveMission({
      positionId: p.id,
      userId: u,
      closePrice: '95',
      closeReason: 'STOP_LOSS',
    });

    expect(mockedLeaderboardAdd).toHaveBeenCalledTimes(1);
    expect(mockedLeaderboardAdd.mock.calls[0][1]).toMatchObject({ kind: 'MARKET', userId: u });

    const closedEvent = mockedPublish.mock.calls
      .filter(c => c[0] === 'activeMissions:change')
      .map(c => JSON.parse(c[1]))
      .find(e => e.type === 'CLOSED');
    expect(closedEvent.payload.closeReason).toBe('STOP_LOSS');
  });

  it('stop çalıştığında oyuncuya HABER gider (sessiz kayboluş yok)', async () => {
    mockedNotify.mockClear();
    const u = await mkUser('nt1');
    const p = await mkPosition(u, { stopLoss: D(95) });

    await closeActiveMission({
      positionId: p.id,
      userId: u,
      closePrice: '95',
      closeReason: 'STOP_LOSS',
    });

    expect(mockedNotify).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: u,
        templateKey: 'trade_sl_hit',
        // C-notifications-2 (2026-12-03): eski beklenti ham değerleri çiviliyordu
        // ('BTCUSDT' · '95.00'). Sembol taban kodu, fiyat cihaz dilinde tam rakam
        // (yerel haritası; teslimde `renderString` seçer) — `bildirim-bicimi.ts`.
        data: expect.objectContaining({
          symbol: 'BTC',
          price: { 'tr-TR': '95,00', 'en-US': '95.00' },
          level: { 'tr-TR': '95,00', 'en-US': '95.00' },
        }),
      }),
    );
  });

  it('bildirim şablonları SEED içinde tanımlı (yoksa bildirim ölü doğardı)', () => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { NOTIFICATION_TEMPLATES } = require('../../src/seed/notification-template.seed');
    const keys = NOTIFICATION_TEMPLATES.map((t: { key: string }) => t.key);
    expect(keys).toContain('trade_tp_hit');
    expect(keys).toContain('trade_sl_hit');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('T20 — eşzamanlı iki kapanış: TEK CLOSED satır, TEK ödeme', () => {
  it('kaybeden 409 alır ve transaction\'ı geri alınır (bakiye BİR kez artar)', async () => {
    const u = await mkUser('race');
    const p = await mkPosition(u, { takeProfit: D(110) });
    const before = await balanceOf(u);

    const results = await Promise.allSettled([
      closeActiveMission({
        positionId: p.id,
        userId: u,
        closePrice: '110',
        closeReason: 'TAKE_PROFIT',
      }),
      closeActiveMission({
        positionId: p.id,
        userId: u,
        closePrice: '110',
        closeReason: 'LIQUIDATION',
      }),
    ]);

    const rejected = results.filter(r => r.status === 'rejected');
    const fulfilledWithRow = results.filter(
      r => r.status === 'fulfilled' && (r as PromiseFulfilledResult<unknown>).value,
    );
    // Ya biri 409 ile düşer, ya da ikincisi satırı OPEN bulamayıp null döner —
    // her iki hâlde de kapanış BİR kezdir.
    expect(rejected.length + fulfilledWithRow.length).toBeGreaterThanOrEqual(1);
    expect(fulfilledWithRow.length).toBeLessThanOrEqual(1);
    for (const r of rejected) {
      expect((r as PromiseRejectedResult).reason).toMatchObject({
        statusCode: 409,
        code: 'POSITION_STATE_CHANGED',
      });
    }

    const after = await prisma.activeMission.findUnique({ where: { id: p.id } });
    expect(after!.status).toBe('CLOSED');
    const closedCount = await prisma.activeMission.count({
      where: { id: p.id, status: 'CLOSED' },
    });
    expect(closedCount).toBe(1);

    // ÇİFT ÖDEME YOK: bakiye tam olarak bir kapanış kadar arttı.
    const delta = (await balanceOf(u)).minus(before);
    expect(delta.toFixed(2)).toBe('200.00');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('T25 / T26 — HARVEST ÇİFT ÖDEME DELİĞİ (ayrı iş kalemi)', () => {
  it('T25: harvest → sabit fiyat → kapanış ⇒ toplam kredi teminat + GERÇEK pnl (iki katı DEĞİL)', async () => {
    const u = await mkUser('hv1');
    const p = await mkPosition(u);
    const before = await balanceOf(u);

    // Fiyat 110 ⇒ pnl 100. Harvest bunu ÖDER ve satıra yazar.
    await harvestOpenProfits(u);
    const afterHarvest = await prisma.activeMission.findUnique({ where: { id: p.id } });
    expect(afterHarvest!.actioned).toBe(true);
    expect(afterHarvest!.settledP1x.toFixed(2)).toBe('100.00');
    expect((await balanceOf(u)).minus(before).toFixed(2)).toBe('100.00');

    // Aynı fiyattan kapanış: kâr TEKRAR ödenmez, yalnız teminat iade edilir.
    await closeActiveMission({
      positionId: p.id,
      userId: u,
      closePrice: '110',
      closeReason: 'TAKE_PROFIT',
    });

    const total = (await balanceOf(u)).minus(before);
    expect(total.toFixed(2)).toBe('200.00'); // 100 teminat + 100 gerçek kâr
    const closed = await prisma.activeMission.findUnique({ where: { id: p.id } });
    expect(closed!.craftedP1x.toFixed(2)).toBe('0.00'); // kalan hak sıfır
  });

  it('T25b: close-all yolu AYNI deliği taşıyordu — orada da düşülür', async () => {
    const u = await mkUser('hv2');
    await mkPosition(u);
    const before = await balanceOf(u);

    await harvestOpenProfits(u);
    await closeAllActiveMissions(u);

    expect((await balanceOf(u)).minus(before).toFixed(2)).toBe('200.00');
  });

  it('T26: harvest edilmiş pozisyon LİKİDE olursa craftedP1x ≥ −teminat (çıkarma tavandan ÖNCE)', async () => {
    const u = await mkUser('hv3');
    const p = await mkPosition(u);

    await harvestOpenProfits(u); // fiyat 110 ⇒ +100 ödendi

    // Fiyat 90'a düşer ⇒ brüt pnl −100; settled 100 düşülünce −200 olurdu.
    await closeActiveMission({
      positionId: p.id,
      userId: u,
      closePrice: '90',
      closeReason: 'LIQUIDATION',
    });

    const closed = await prisma.activeMission.findUnique({ where: { id: p.id } });
    expect(closed!.craftedP1x.toFixed(2)).toBe('-100.00');
    expect(closed!.craftedP1x.gte(D(-100))).toBe(true);
  });

  it('harvest UYDURMA fiyatla ödeme YAPMAZ (yer tutucu künyesi)', async () => {
    const u = await mkUser('hv4');
    await mkPosition(u);
    const before = await balanceOf(u);

    mockedGetQuotedPrice.mockResolvedValue({ price: D(50_000), source: 'FALLBACK' });
    const out = await harvestOpenProfits(u);

    expect(out.harvested).toBe(0);
    expect((await balanceOf(u)).minus(before).toFixed(2)).toBe('0.00');
  });

  it('kapanış UYDURMA fiyattan yapılmaz — pozisyon AÇIK kalır', async () => {
    const u = await mkUser('hv5');
    const p = await mkPosition(u);
    mockedGetQuotedPrice.mockResolvedValue({ price: D(50_000), source: 'FALLBACK' });

    await expect(
      closeActiveMission({ positionId: p.id, userId: u, closeReason: 'MANUAL' }),
    ).rejects.toMatchObject({ statusCode: 503, code: 'PRICE_FEED_UNAVAILABLE' });

    const after = await prisma.activeMission.findUnique({ where: { id: p.id } });
    expect(after!.status).toBe('OPEN');
  });
});
