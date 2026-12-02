/**
 * PnL YÜZDESİ = İŞLEM PERFORMANSI, SERVET DEĞİŞİMİ DEĞİL (2026-12-03)
 *
 * ═══ KAPATILAN KUSUR (oyuncunun telefonu: "24sa +%6.385.858,5") ═════════
 * `p1xelScore.service#getPnlStats` (calcPnL) ve `#getUnifiedPnlStats`
 * yüzdeyi `(şimdiki servet − eski servet anlık görüntüsü) / eski servet`
 * ile hesaplıyordu. Servete giriş akışları (satın alma · hibe · ödül · LFA
 * kazancı) da girdiği için bakiye eklenince yüzde milyonlara patlıyordu.
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ══════════════════════════════════════════════════
 * (a) 🔴 Hibe / satın alma sonrası PnL değeri ve yüzdesi DEĞİŞMEZ
 *     (servet değişir — `currentNetWorth` bunu gösterir, vakum koruması).
 * (b) 🔴 Dönemde kapanan pozisyon yüzdeyi İŞARETİYLE doğru verir; hasatla
 *     önceden ödenmiş kâr (`settledP1x`) sonuca dahildir; dönem dışındaki
 *     kapanış sayılmaz.
 * (c) 🔴 Açık pozisyonun şimdiki uPnL'i (ve hasat edilmiş kısmı) pay'a,
 *     teminatı payda'ya girer.
 * Yanıtın ŞEKLİ (iOS `GetPnlStatsResponse` / `GetPnlAnalysisResponse`)
 * aynı kalır — her senaryoda alan kümesi sorulur.
 *
 * ═══ MUTASYON KANITI (2026-12-03, izole DB, hepsi DERLENDİ — 4 test koştu) ═
 *   M1 eski servet formülü (main'deki dosya)   → 4/4 kırmızı
 *   M2 kapanışta settledP1x düşer             → (b)
 *   M3 24s dönem süzgeci yok                  → (b)
 *   M4 açık uPnL pay dışı                     → (c)
 *   M5 açık teminat payda dışı                → (c)
 *   M6 açık pozisyonun hasadı kaybolur        → (c)
 *   M7 işaret kaybı (Math.abs)                → (b)
 *   M8 24s payda = servet                     → (a-hibe) (b) (c)
 *   M9 işlemsiz yüzde 100'e döner             → (a-işlemsiz)
 * Her iddia ≥2 mutasyonla kırmızıya döner. Koşturucu betik rapor commit'inde.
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
  publisher: { publish: jest.fn().mockResolvedValue(1), setEx: jest.fn().mockResolvedValue('OK') },
  subscriber: { subscribe: jest.fn(), unsubscribe: jest.fn(), isOpen: false },
}));

jest.mock('../../src/features/notification/notification.queue', () => ({
  NOTIFICATION_QUEUE_NAME: 'notification-event-queue',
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

jest.mock('../../src/features/leverage/data-provider/grid-feed.service', () => ({
  getCurrentPrice: jest.fn(),
  getQuotedPrice: jest.fn(),
}));

jest.mock('../../src/features/tme/tme.service', () => ({
  tickTme: jest.fn().mockResolvedValue(undefined),
  openStandAttempt: jest.fn().mockResolvedValue(undefined),
  rollTmeDays: jest.fn().mockResolvedValue({ processed: 0, skipped: false }),
  isMovementCloseReason: (r: unknown) => r === 'MANUAL',
}));

import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../src/core/config/db';
import { getPnlStats, getUnifiedPnlStats } from '../../src/features/p1xelScore/p1xelScore.service';
import { depositFunds } from '../../src/features/memoryCore/memoryCore.service';
import { getQuotedPrice } from '../../src/features/leverage/data-provider/grid-feed.service';

const mockedQuoted = getQuotedPrice as jest.Mock;
const SAAT = 60 * 60 * 1000;
const GUN = 24 * SAAT;

let seq = 0;
const uid = () => `ipy${String(++seq).padStart(3, '0')}${Date.now() % 100000}`.slice(0, 30);

/** Kullanıcı + 1.000 P1X bakiye + eski servet anlık görüntüleri (2 ve 8 gün önce, 1.000). */
async function kur() {
  const id = uid();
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
    data: { userId: id, p1xBalance: 1_000, strategyMode: 'BARBELL' },
  });
  await prisma.memoryCorePoolBalance.create({
    data: { memoryCoreId: core.id, pool: 'MAIN', p1xBalance: 1_000, p1xReserved: 0 },
  });
  const simdi = Date.now();
  for (const onceGun of [2, 8]) {
    await prisma.memoryCoreSnapshot.create({
      data: {
        memoryCoreId: core.id,
        p1xBalance: 1_000,
        totalNetWorthP1x: 1_000,
        snapshotDate: new Date(simdi - onceGun * GUN),
      },
    });
  }
  return id;
}

type Poz = {
  status: 'OPEN' | 'CLOSED';
  baseEnergy: number;
  craftedP1x?: number;
  settledP1x?: number;
  closedAgoMs?: number;
  deploymentIndex?: number;
};
async function pozisyon(userId: string, p: Poz) {
  await prisma.activeMission.create({
    data: {
      userId,
      symbol: 'BTCUSDT',
      side: 'REINFORCE',
      mode: 'MARKET',
      source: 'MARKETPLACE',
      status: p.status,
      powerMultiplier: 10,
      deploymentIndex: new Decimal(p.deploymentIndex ?? 100),
      energyP1x: new Decimal(p.baseEnergy * 10),
      baseEnergy: new Decimal(p.baseEnergy),
      craftedP1x: new Decimal(p.craftedP1x ?? 0),
      settledP1x: new Decimal(p.settledP1x ?? 0),
      ...(p.status === 'CLOSED'
        ? { closedAt: new Date(Date.now() - (p.closedAgoMs ?? SAAT)), closePrice: new Decimal(100) }
        : {}),
    },
  });
}

/** iOS'un çözdüğü şekil — alan kümesi değişirse decode komple düşer. */
function sekilAyni(r: Awaited<ReturnType<typeof getPnlStats>>) {
  expect(Object.keys(r).sort()).toEqual(['currentNetWorth', 'pnl24h', 'pnl7d']);
  for (const k of ['pnl24h', 'pnl7d'] as const) {
    expect(Object.keys(r[k]).sort()).toEqual(['percentage', 'value']);
    expect(Number.isFinite(r[k].value)).toBe(true);
    expect(Number.isFinite(r[k].percentage)).toBe(true);
  }
}

beforeEach(() => {
  // Açık pozisyon: giriş 100, teminat 100, kaldıraç 10, fiyat 110 ⇒ uPnL +100.
  mockedQuoted.mockResolvedValue({ price: new Decimal(110), source: 'MEASURED' });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe('(a) giriş akışları PnL sayılmaz', () => {
  it('🔴 hibe + satın alma sonrası 24s/7g değer ve yüzde DEĞİŞMEZ (servet değişir)', async () => {
    const u = await kur();
    await pozisyon(u, { status: 'CLOSED', baseEnergy: 100, craftedP1x: 20, closedAgoMs: SAAT });

    const once = await getPnlStats(u);
    sekilAyni(once);
    expect(once.pnl24h.value).toBeCloseTo(20, 6);
    expect(once.pnl24h.percentage).toBeCloseTo(20, 6);

    // HİBE: bakiye doğrudan büyür (yönetici hibesi / ödül şekli).
    await prisma.memoryCorePoolBalance.updateMany({
      where: { memoryCore: { userId: u }, pool: 'MAIN' },
      data: { p1xBalance: { increment: 1_000_000 } },
    });
    // SATIN ALMA: mağaza P1X'i gerçek yatırma yolundan gelir.
    await prisma.$transaction(tx =>
      depositFunds(
        tx,
        { userId: u, amount: new Decimal(5_000), source: 'BALANCE' },
        { type: 'DEPOSIT', referenceType: 'IAP_PURCHASE', description: 'test purchase credit' },
      ),
    );

    const sonra = await getPnlStats(u);
    sekilAyni(sonra);
    // VAKUM KORUMASI: giriş gerçekten servete yazıldı.
    expect(sonra.currentNetWorth - once.currentNetWorth).toBeCloseTo(1_005_000, 0);
    // Eski formül burada (1.006.000 − 1.000) / 1.000 ≈ +%100.500 basardı.
    expect(sonra.pnl24h).toEqual(once.pnl24h);
    expect(sonra.pnl7d).toEqual(once.pnl7d);
    expect(sonra.pnl24h.percentage).toBeCloseTo(20, 6);

    const birlesik = await getUnifiedPnlStats(u, '24h');
    expect(birlesik.totalPnl.value).toBeCloseTo(20, 6);
    expect(birlesik.totalPnl.percentage).toBeCloseTo(20, 6);
  }, 30000);

  it('🔴 hiç işlem yoksa hibe +%100 ya da +%N DEĞİL, 0 gösterir', async () => {
    const u = await kur();
    await prisma.memoryCorePoolBalance.updateMany({
      where: { memoryCore: { userId: u }, pool: 'MAIN' },
      data: { p1xBalance: { increment: 63_857 } },
    });
    const r = await getPnlStats(u);
    sekilAyni(r);
    expect(r.currentNetWorth).toBeCloseTo(64_857, 0);
    expect(r.pnl24h).toEqual({ value: 0, percentage: 0 });
    expect(r.pnl7d).toEqual({ value: 0, percentage: 0 });
    const birlesik = await getUnifiedPnlStats(u, '7d');
    expect(birlesik.totalPnl).toEqual({ value: 0, percentage: 0, trend: 'neutral' });
  }, 30000);
});

describe('(b) kapanan pozisyonlar — işaret, hasat, dönem', () => {
  it('🔴 24s kârı ve 7g net zararı işaretiyle doğru; hasat dahil; dönem dışı sayılmaz', async () => {
    const u = await kur();
    // 1 saat önce: teminat 100, ödenen +25, önceden hasat +5 ⇒ işlem sonucu +30
    await pozisyon(u, { status: 'CLOSED', baseEnergy: 100, craftedP1x: 25, settledP1x: 5, closedAgoMs: SAAT });
    // 3 gün önce: teminat 200, −50
    await pozisyon(u, { status: 'CLOSED', baseEnergy: 200, craftedP1x: -50, closedAgoMs: 3 * GUN });
    // 10 gün önce: 7g penceresinin DIŞI (+1000 — sızarsa yüzde uçar)
    await pozisyon(u, { status: 'CLOSED', baseEnergy: 100, craftedP1x: 1_000, closedAgoMs: 10 * GUN });

    const r = await getPnlStats(u);
    sekilAyni(r);
    expect(r.pnl24h.value).toBeCloseTo(30, 6);
    expect(r.pnl24h.percentage).toBeCloseTo(30, 6);
    expect(r.pnl7d.value).toBeCloseTo(-20, 6);
    expect(r.pnl7d.percentage).toBeCloseTo((-20 / 300) * 100, 6);
    expect(r.pnl7d.percentage).toBeLessThan(0);

    const g7 = await getUnifiedPnlStats(u, '7d');
    expect(g7.totalPnl.value).toBeCloseTo(-20, 6);
    expect(g7.totalPnl.percentage).toBeCloseTo((-20 / 300) * 100, 6);
    expect(g7.totalPnl.trend).toBe('negative');
    expect(g7.realizedPnl.value).toBeCloseTo(-20, 6);

    const g30 = await getUnifiedPnlStats(u, '30d');
    expect(g30.totalPnl.value).toBeCloseTo(980, 6);
    expect(g30.totalPnl.percentage).toBeCloseTo((980 / 400) * 100, 6);
  }, 30000);
});

describe('(c) açık pozisyonun uPnL\'i dahil', () => {
  it('🔴 açık uPnL pay\'a, teminatı payda\'ya; hasat edilmiş kısım kaybolmaz', async () => {
    const u = await kur();
    // Açık: giriş 100 · fiyat 110 · teminat 100 · kaldıraç 10 ⇒ brüt +100,
    // 40'ı önceden hasat edilmiş ⇒ kartın ödenecek uPnL'i +60, işlem sonucu +100.
    await pozisyon(u, { status: 'OPEN', baseEnergy: 100, settledP1x: 40 });
    // 1 saat önce kapanan: teminat 100, −50
    await pozisyon(u, { status: 'CLOSED', baseEnergy: 100, craftedP1x: -50, closedAgoMs: SAAT });

    const r = await getPnlStats(u);
    sekilAyni(r);
    // (100 − 50) / (100 + 100) = %25
    expect(r.pnl24h.value).toBeCloseTo(50, 6);
    expect(r.pnl24h.percentage).toBeCloseTo(25, 6);
    expect(r.pnl7d.value).toBeCloseTo(50, 6);
    expect(r.pnl7d.percentage).toBeCloseTo(25, 6);

    const b = await getUnifiedPnlStats(u, '24h');
    expect(b.totalPnl.value).toBeCloseTo(50, 6);
    expect(b.totalPnl.percentage).toBeCloseTo(25, 6);
    expect(b.unrealizedPnl.value).toBeCloseTo(60, 6); // kartın bastığı sayıyla aynı
    expect(b.unrealizedPnl.percentage).toBeCloseTo(60, 6);
  }, 30000);
});
