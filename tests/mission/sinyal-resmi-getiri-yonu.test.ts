/**
 * SİNYAL GEÇMİŞİ "RESMÎ GETİRİ" — YÖNLÜ (2026-12-03, ISLEM-CANLI-VERI-DENETIMI V10)
 *
 * ═══ KAPATILAN KUSUR ═════════════════════════════════════════════════════
 * `closeCycle` (turun `totalReturnPercent`i) ve `finalizeSession` (oyuncu
 * kartının `officialPnlPercent`i — iOS `SignalHistorySection` ›
 * `officialPnlDouble`) getiriyi `(çıkış − giriş) / giriş` ile hesaplıyordu:
 * YÖNSÜZ. SHORT sinyalde fiyat düşünce sinyal kazanmıştır ama kart EKSİ
 * basıyordu — oyuncunun kendi getirisiyle ters işaret.
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ══════════════════════════════════════════════════
 * 1. 🔴 LONG: fiyat ↑ = kâr; SHORT: fiyat ↓ = kâr (iki yön de ölçülür).
 * 2. Yön turun KİMLİĞİNDEN (signalHash) okunur — sinyal satırı yerinde
 *    güncellense bile eski turun yönü kaymaz. Eski biçimli hash → başlangıç
 *    sinyalinin etiketi. Yön bilinmiyorsa `null` (uydurma işaret yok).
 * 3. Çıkış fiyatı bilinmeyen (0) varlık ATLANIR — −%100 diye sayılmaz
 *    (`getPriceSafe` künyeli kaynakta "bilinmiyor"u 0 döndürür).
 */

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

import crypto from 'crypto';
import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../src/core/config/db';
import { resetDatabase } from '../utils/resetDatabase';
import {
  buildSignalHash,
  closeCycle,
  donguYonuHashten,
  finalizeSession,
  resmiGetiriYuzdesi,
} from '../../src/features/mission/mission.cycle.service';
import { getQuotedPrice } from '../../src/features/leverage/data-provider/grid-feed.service';

const mockedQuoted = getQuotedPrice as jest.Mock;
const D = (n: number) => new Decimal(n);
const VARLIK = [{ symbol: 'BTCUSD', percentage: 100 }];

describe('resmiGetiriYuzdesi (saf) — iki yön', () => {
  const giris = [{ percentage: 100, officialEntryPrice: D(100) }];

  it('🔴 LONG: 100 → 110 = +10 · 100 → 90 = −10', () => {
    expect(resmiGetiriYuzdesi(giris, () => D(110), 'LONG')!.toNumber()).toBeCloseTo(10);
    expect(resmiGetiriYuzdesi(giris, () => D(90), 'LONG')!.toNumber()).toBeCloseTo(-10);
  });

  it('🔴 SHORT: 100 → 90 = +10 (düşüş KÂR) · 100 → 110 = −10', () => {
    expect(resmiGetiriYuzdesi(giris, () => D(90), 'SHORT')!.toNumber()).toBeCloseTo(10);
    expect(resmiGetiriYuzdesi(giris, () => D(110), 'SHORT')!.toNumber()).toBeCloseTo(-10);
  });

  it('yön bilinmiyorsa null — işaret uydurulmaz', () => {
    expect(resmiGetiriYuzdesi(giris, () => D(110), null)).toBeNull();
  });

  it('🔴 çıkış fiyatı bilinmiyorsa (0) varlık ATLANIR, −%100 sayılmaz', () => {
    const iki = [
      { percentage: 50, officialEntryPrice: D(100) },
      { percentage: 50, officialEntryPrice: D(100) },
    ];
    const r = resmiGetiriYuzdesi(iki, i => (i === 0 ? D(0) : D(110)), 'LONG');
    expect(r!.toNumber()).toBeCloseTo(5); // yalnız ikinci varlık: %50 × +10
  });
});

describe('donguYonuHashten — yön turun kimliğinden', () => {
  it('🔴 SHORT/LONG hash birebir geri okunur', () => {
    expect(donguYonuHashten({ signalHash: buildSignalHash(VARLIK, 'SHORT'), assets: VARLIK })).toBe('SHORT');
    expect(donguYonuHashten({ signalHash: buildSignalHash(VARLIK, 'LONG'), assets: VARLIK })).toBe('LONG');
  });

  it('eski biçimli hash (yön yokken) → undefined (yedeğe düşer)', () => {
    const eski = crypto.createHash('sha256').update('BTCUSD:100.000000').digest('hex');
    expect(donguYonuHashten({ signalHash: eski, assets: VARLIK })).toBeUndefined();
  });
});

describe('DB — closeCycle ve finalizeSession yönü uygular', () => {
  let seq = 0;
  const mkCycle = async (signalHash: string, label: string | null, extra: object = {}) => {
    const mission = await prisma.mission.create({
      data: {
        truePositionLabel: label,
        currentMarket: 'x',
        marketTrend: 'x',
        trendValue: 0,
        mediumTermProbability: 'x',
        mtpiValue: 0,
        longTermProbability: 'x',
        ltpiValue: 0,
        description: 'x',
      },
    });
    return prisma.missionCycle.create({
      data: {
        signalHash,
        missionId: mission.id,
        startSignalId: mission.id,
        startedAt: new Date(Date.now() - 3_600_000),
        assets: { create: [{ symbol: 'BTCUSD', percentage: 100, officialEntryPrice: D(100), ...extra }] },
        ...(Object.keys(extra).length ? { status: 'CLOSED', endedAt: new Date() } : {}),
      },
      include: { assets: true },
    });
  };

  beforeAll(async () => {
    await resetDatabase();
  }, 90000);
  afterAll(async () => {
    await prisma.$disconnect();
  });
  beforeEach(() => mockedQuoted.mockReset());

  it('🔴 closeCycle SHORT: 100 → 90 = +10', async () => {
    mockedQuoted.mockResolvedValue({ price: D(90), source: 'PROXY' });
    const c = await mkCycle(buildSignalHash(VARLIK, 'SHORT'), 'SHORT');
    const kapali = await closeCycle(c.id);
    expect(Number(kapali!.totalReturnPercent)).toBeCloseTo(10);
  });

  it('KONTROL closeCycle LONG: 100 → 90 = −10', async () => {
    mockedQuoted.mockResolvedValue({ price: D(90), source: 'PROXY' });
    const c = await mkCycle(buildSignalHash(VARLIK, 'LONG'), 'LONG');
    const kapali = await closeCycle(c.id);
    expect(Number(kapali!.totalReturnPercent)).toBeCloseTo(-10);
  });

  it('🔴 sinyal satırı SONRADAN LONG olsa da SHORT turun yönü kaymaz (hash otoritesi)', async () => {
    mockedQuoted.mockResolvedValue({ price: D(90), source: 'PROXY' });
    // Tur SHORT açıldı; `updateCurrentSignal` aynı satırı LONG'a çevirdi.
    const c = await mkCycle(buildSignalHash(VARLIK, 'SHORT'), 'LONG');
    const kapali = await closeCycle(c.id);
    expect(Number(kapali!.totalReturnPercent)).toBeCloseTo(10);
  });

  it('eski biçimli hash → başlangıç sinyalinin etiketi (ham ATTACK = SHORT)', async () => {
    mockedQuoted.mockResolvedValue({ price: D(90), source: 'PROXY' });
    const eski = crypto.createHash('sha256').update(`eski-${++seq}`).digest('hex');
    const c = await mkCycle(eski, 'ATTACK');
    const kapali = await closeCycle(c.id);
    expect(Number(kapali!.totalReturnPercent)).toBeCloseTo(10);
  });

  it('🔴 finalizeSession SHORT: oyuncu kartı resmî getirisi +10 (iOS officialPnlPercent)', async () => {
    const c = await mkCycle(buildSignalHash(VARLIK, 'SHORT'), 'SHORT', { officialExitPrice: D(90) });
    const userId = `srg${Date.now()}`.slice(0, 20);
    await prisma.user.create({
      data: {
        id: userId,
        username: userId,
        email: `${userId}@cryptohighway.com`,
        name: userId,
        identities: {},
        provider: 'password',
        platform: 'IOS',
        isVerified: true,
        status: 'ACTIVE',
      },
    });
    const session = await prisma.userMissionSession.create({
      data: {
        userId,
        cycleId: c.id,
        playerEntryAt: new Date(),
        officialEntryAt: c.startedAt,
        lastSeenSignalId: c.startSignalId,
      },
      include: { cycle: { include: { assets: true } } },
    });
    const kapali = await finalizeSession(session);
    expect(Number(kapali.officialPnlPercent)).toBeCloseTo(10);
  });
});
