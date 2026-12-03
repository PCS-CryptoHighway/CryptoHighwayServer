/**
 * WORKER OTOMASYONU — LIMIT dolumu + otomatik kapanış (TP / SL / LIKİDASYON).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * BU DOSYA NEDEN YENİDEN YAZILDI (silinmedi)
 *
 * Önceki hâli 114 gündür ölüydü: `a30a24c` `src/workers/order.worker` →
 * `deployment.worker`, `src/workers/position.worker` → `activeMission.worker`,
 * `leverage/position/position.service` → `activeMission/activeMission.service`
 * yeniden adlandırmasını yaptı ama test import'larını güncellemedi. 4 test HİÇ
 * çalışmadı ⇒ TP/SL/LİKİDASYON otomasyonunun TEK davranışsal testi yoktu.
 * Özellik duruyor, yalnız adı ve iç akışı değişti ⇒ karar: (c) YENİDEN YAZ.
 *
 * ESKİ TESTİN VARSAYIMI ARTIK GEÇERSİZ: worker'lar Binance ws mesajı
 * (`handlePriceMessage({s,b,a})`) tüketmiyor; Grid Feed'i POLL ediyorlar
 * (`getCurrentPrice` / `getQuotedPrice`). Bu yüzden sürüş noktası değişti,
 * ölçülen davranış değişmedi.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * KAPATILAN SOMUT DELİK — LIMIT DOLUM YÖNÜ
 *
 * `deployment.worker.ts:206-209` `shouldFillLimitOrder`'a `dictionary:
 * orderDictionary(ord)` geçer ve `:156` select'inde `sideSemantics: true`
 * vardır. Bugüne kadar bu ÇAĞRI YERİNİ hiçbir test kapsamıyordu:
 * `tests/side/side.limit-fill.test.ts` SAF fonksiyonu ölçüyor, worker'ı hiç
 * kurmuyor. Yani `dictionary` argümanı `'V1'` diye sabitlense ya da select'ten
 * `sideSemantics` silinse HİÇBİR test kırmızıya dönmezdi — V2 istemcisinin
 * limitleri ters yönde dolardı ve ağ sessiz kalırdı. Aşağıdaki V1/V2 çifti
 * tam olarak bu iki mutasyonu yakalar.
 */

// `start()` polling kurmadan erken dönsün (timer sızıntısı yok, davranış aynı).
process.env.GRID_STREAM_ENABLED = 'false';
// Gözlem penceresi KAPALI ⇒ likidasyon dalı doğrudan değerlendirilir.
// (Pencerenin kendisi `tests/side/side.liquidation-two-paths.test.ts`'te pinli.)
process.env.LIQUIDATION_OBSERVE_ONLY_MS = '0';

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
  leaderboardQueue: { add: jest.fn().mockResolvedValue(undefined), addBulk: jest.fn() },
}));

jest.mock('../../src/features/leverage/data-provider/grid-feed.service', () => ({
  getCurrentPrice: jest.fn(),
  getQuotedPrice: jest.fn(),
}));

jest.mock('../../src/features/quest/quest.service', () => ({
  tickQuest: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../src/features/season/season.service', () => ({
  tickSeasonXp: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../src/features/events/events.service', () => ({
  tickEventScore: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../src/features/orders/orders.service', () => ({
  tickOrderContribution: jest.fn().mockResolvedValue(undefined),
  recordOrderFeedEvent: jest.fn().mockResolvedValue(undefined),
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
import { DeploymentWorker } from '../../src/workers/deployment.worker';
import { ActiveMissionWorker } from '../../src/workers/activeMission.worker';
import {
  createPosition,
  publishPositionCreated,
} from '../../src/features/leverage/activeMission/activeMission.service';
import { createOrder } from '../../src/features/leverage/deployment/deployment.service';
import {
  getCurrentPrice,
  getQuotedPrice,
} from '../../src/features/leverage/data-provider/grid-feed.service';
import { __resetObserveWindowForTests } from '../../src/features/leverage/activeMission/liquidation.safety';
import { sendNotificationEvent } from '../../src/features/notification/notification.queue';

const mockedPrice = getCurrentPrice as jest.Mock;
const mockedQuoted = getQuotedPrice as jest.Mock;
const mockedNotify = sendNotificationEvent as jest.Mock;

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
const pub = { publish: jest.fn().mockResolvedValue(1), setEx: jest.fn().mockResolvedValue('OK') };
const sub = {
  subscribe: jest.fn().mockResolvedValue(undefined),
  unsubscribe: jest.fn().mockResolvedValue(undefined),
};

let seq = 0;
const uid = (tag: string) => `lvwk${String(++seq).padStart(3, '0')}${tag}`.slice(0, 40);

/**
 * HER TESTE AYRI SEMBOL.
 *
 * Worker'lar `loadOpenMissions` / `loadPendingLimitOrders` ile TÜM tabloyu
 * yükler — ortak sembolde önceki testlerden kalan açık satırlar sonraki testin
 * tick'inde de değerlendirilir ve fire-and-forget kapanışları test sınırını
 * aşar (gözlenen: sızıntı). Satır SİLMEK yerine sembol ayrıştırılır: hem
 * izolasyon sağlanır hem de gerçek üretim yolu (sembol bazlı cache) sürülür.
 */
let SYMBOL = 'BTCUSDT';
const nextSymbol = () => `T${String(++seq).padStart(4, '0')}USDT`;

async function mkUser(tag: string): Promise<string> {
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
  return id;
}

async function mkCore(userId: string, balance = 10_000) {
  const core = await prisma.memoryCore.create({
    data: { userId, p1xBalance: balance, strategyMode: 'BARBELL' },
  });
  await prisma.memoryCorePoolBalance.create({
    data: { memoryCoreId: core.id, pool: 'MAIN', p1xBalance: balance, p1xReserved: 0 },
  });
  return core;
}

async function pool(userId: string) {
  const core = await prisma.memoryCore.findUniqueOrThrow({
    where: { userId },
    include: { poolBalances: true },
  });
  const main = core.poolBalances.find(p => p.pool === 'MAIN')!;
  return { balance: Number(main.p1xBalance), reserved: Number(main.p1xReserved) };
}

/** LIMIT emri — `sideSemantics` işareti opsiyonel (NULL ⇒ V1). */
async function mkLimitOrder(
  userId: string,
  patch: {
    side?: 'ATTACK' | 'REINFORCE';
    price?: string;
    sideSemantics?: 'V1' | 'V2';
    baseEnergy?: string;
    powerMultiplier?: number;
  } = {},
) {
  return createOrder({
    userId,
    symbol: SYMBOL,
    side: patch.side ?? 'REINFORCE',
    type: 'LIMIT',
    mode: 'MARKET',
    price: patch.price ?? '100',
    baseEnergy: patch.baseEnergy ?? '100',
    powerMultiplier: patch.powerMultiplier ?? 10,
    source: 'MARKETPLACE',
    ...(patch.sideSemantics ? { sideSemantics: patch.sideSemantics } : {}),
  });
}

/** Açık pozisyon — TP/SL alanları doğrudan yazılabilir. */
async function mkPosition(
  userId: string,
  patch: {
    side?: 'ATTACK' | 'REINFORCE';
    entry?: number;
    margin?: number;
    leverage?: number;
    takeProfit?: string | null;
    stopLoss?: string | null;
  } = {},
) {
  const margin = patch.margin ?? 100;
  const leverage = patch.leverage ?? 10;
  return prisma.activeMission.create({
    data: {
      userId,
      symbol: SYMBOL,
      side: patch.side ?? 'REINFORCE',
      powerMultiplier: leverage,
      deploymentIndex: new Decimal(patch.entry ?? 100),
      energyP1x: new Decimal(margin * leverage),
      baseEnergy: new Decimal(margin),
      status: 'OPEN',
      mode: 'MARKET',
      source: 'MARKETPLACE',
      takeProfit: patch.takeProfit ? new Decimal(patch.takeProfit) : null,
      stopLoss: patch.stopLoss ? new Decimal(patch.stopLoss) : null,
    },
  });
}

/**
 * BAŞLATILAN WORKER'LAR — hepsi `afterAll`da DURDURULUR.
 *
 * 🔴 DURDURULMUYORLARDI ve bu süiti KARARSIZ yapıyordu (ölçüldü 2026-08-27):
 * bu dosya 12 worker başlatıp HİÇBİRİNİ durdurmuyordu, `afterAll` ise
 * `prisma.$disconnect()` çağırıyordu. Canlı bir worker'ın sonraki tick'i
 * kapanmış motora düşünce süit `Test suite failed to run —
 * "Engine is not yet connected"` ile çöküyordu.
 *
 * ⚠ VE BU BİR TEST HİJYENİ AYRINTISI DEĞİL, ÜRETİM DESENİNİN AYNASI:
 * durdurulmayan worker testte motoru aşıyorsa, prod'da kapanışı aşar
 * ([[feedback_flaky_test_is_signal]] — kararsızlık bir sinyaldir).
 *
 * ⚠ Ayrıca `start()` her çağrıda `process.once('SIGINT'…)` kaydediyor;
 * 12 boot = 12 dinleyici. Node 11'de uyarır.
 */
const acikWorkerlar: Array<{ stop: () => Promise<unknown> | unknown }> = [];

/** Emir worker'ı — GERÇEK prisma + GERÇEK pozisyon açma servisi. */
async function bootDeploymentWorker() {
  const worker = new DeploymentWorker({
    prisma,
    logger,
    publisher: pub,
    subscriber: sub,
    createPosition,
    publishPositionCreated,
  });
  await worker.start(); // GRID_STREAM_ENABLED=false ⇒ polling kurulmaz
  acikWorkerlar.push(worker);
  return worker;
}

/** Pozisyon worker'ı — `closeActiveMission` MOCK'LANMAZ, para gerçekten hareket eder. */
async function bootMissionWorker() {
  __resetObserveWindowForTests();
  const worker = new ActiveMissionWorker({ prisma, logger, publisher: pub, subscriber: sub });
  await worker.start();
  acikWorkerlar.push(worker);
  await call(worker, 'loadOpenMissions');
  return worker;
}

/**
 * `safeClose` fire-and-forget (`void`) ve GERÇEK DB yazıyor — mikro-görev
 * kuyruğunu boşaltmak YETMEZ, satırın durulmasını beklemek gerekir.
 */
/**
 * Pozisyon CLOSED olana kadar bekler; olmazsa son hâli döner (test assert eder).
 *
 * 🔴 TAVAN NEDEN 240 (2026-08-29) — ölçülmüş bir kararsızlığın kapanışı.
 * Tavan `60` idi: 60 × 25 ms = **1,5 sn**. Worker'ın kendi poll aralığı ise
 * `GRID_POLL_INTERVAL_MS || 5000` = **5 sn** ve `.env.test` bu değeri
 * ezmiyor — yani bekleme tavanı, beklediği sistemin tick aralığının
 * ÜÇTE BİRİYDİ. Testler `handlePriceUpdate`i elle sürdüğü için karar anında
 * veriliyor; ama `safeClose` fire-and-forget (`void`) GERÇEK DB yazımıdır ve
 * tam süit yükü altında (276 süit, havuz dolu) 1,5 sn yetmiyordu.
 *
 * DAĞILIM ÖLÇÜLDÜ, tahmin edilmedi ([[feedback_flaky_test_is_signal]]):
 * 3 izole koşum ✅ · tam süit tur 1 ✅ · tur 2 ✅ · deploy kapısı ❌ → 5/6.
 * Düşük frekanslı, yük-bağımlı. Deploy kapısını bir kez kilitledi ve kapı
 * DOĞRU davrandı (kırmızı sayısı 11'de kalsa bile TABANDA OLMAYAN SÜİT).
 *
 * ⚠ Bu bir GEVŞETME DEĞİLDİR ([[feedback_nobet_sadakati]]): testin iddiası
 * *"pozisyon KAPANIR"*dır, *"1,5 saniyede kapanır"* değil — worker'ın hız
 * SLA'sı burada hiç ölçülmüyor. Döngü erken çıkışlı olduğu için sağlıklı
 * koşumda tek milisaniye bile eklemez; yalnız yük altındaki YANLIŞ SUÇLAMAYI
 * keser. Tavan artık tick aralığının ÜSTÜNDE: 240 × 25 ms = 6 sn > 5 sn.
 */
const waitClosed = async (id: string, tries = 240) => {
  for (let i = 0; i < tries; i++) {
    const row = await prisma.activeMission.findUniqueOrThrow({ where: { id } });
    if (row.status === 'CLOSED') return row;
    await new Promise(r => setTimeout(r, 25));
  }
  return prisma.activeMission.findUniqueOrThrow({ where: { id } });
};

/** Pozisyonun AÇIK KALDIĞINI kanıtla — sessiz bir pencere boyunca bekle. */
const waitStillOpen = async (id: string, windowMs = 400) => {
  await new Promise(r => setTimeout(r, windowMs));
  return prisma.activeMission.findUniqueOrThrow({ where: { id } });
};

/** Private metodu `this` bağını KORUYARAK çağırır (detach edilirse `this` kaybolur). */
const call = (o: unknown, k: string, ...args: unknown[]): Promise<unknown> =>
  (o as Record<string, (...a: unknown[]) => Promise<unknown>>)[k](...args);

beforeAll(async () => {
  await resetDatabase();
}, 120000);

beforeEach(() => {
  jest.clearAllMocks();
  mockedPrice.mockResolvedValue(new Decimal(100));
  mockedQuoted.mockResolvedValue({ price: new Decimal(100), source: 'PROXY' });
  __resetObserveWindowForTests();
  SYMBOL = nextSymbol();
});

afterAll(async () => {
  delete process.env.GRID_STREAM_ENABLED;
  delete process.env.LIQUIDATION_OBSERVE_ONLY_MS;
  // 🔴 SIRA ZORUNLUDUR: worker'lar `$disconnect()`TEN ÖNCE durdurulur.
  // Ters sırada canlı bir worker'ın sonraki tick'i kapanmış motora düşer ve
  // süit `"Engine is not yet connected"` ile ÇÖKER — kararsızlığın kaynağı
  // tam olarak buydu. Emsal: `tests/workers/notification-event.worker.test.ts`.
  await Promise.all(acikWorkerlar.map(w => Promise.resolve(w.stop()).catch(() => undefined)));
  acikWorkerlar.length = 0;
  await prisma.$disconnect();
});

// ═════════════════════════════════════════════════════════════════════════════
// A. DeploymentWorker — LIMIT dolumu
// ═════════════════════════════════════════════════════════════════════════════
describe('DeploymentWorker — LIMIT emri otomatik dolumu', () => {
  it('lehte fiyatta emir DOLAR: rezerv → pozisyon, emir FILLED', async () => {
    const u = await mkUser('fill');
    await mkCore(u);
    const order = await mkLimitOrder(u); // V1 REINFORCE, limit 100
    expect(await pool(u)).toEqual({ balance: 9900, reserved: 100 });

    const worker = await bootDeploymentWorker();
    mockedPrice.mockResolvedValue(new Decimal(105)); // V1 REINFORCE ⇒ mid ≥ limit
    // Para yolu artık KÜNYELİ kaynağı okuyor (deployment.worker.ts →
    // getQuotedPrice, 2026-08-12): fiyatı süren mock da o olmalı.
    mockedQuoted.mockResolvedValue({ price: new Decimal(105), source: 'PROXY' });
    await call(worker, 'pollPrices');

    const after = await prisma.deployment.findUniqueOrThrow({ where: { id: order.id } });
    expect(after.status).toBe('FILLED');
    expect(Number(after.filledPrice)).toBe(105);
    expect(after.triggeredAt).not.toBeNull();

    const pos = await prisma.activeMission.findFirstOrThrow({ where: { orderId: order.id } });
    expect(pos.status).toBe('OPEN');
    expect(Number(pos.deploymentIndex)).toBe(105); // dolum TICK fiyatından
    // Teminat rezervden ÇEKİLDİ.
    expect(await pool(u)).toEqual({ balance: 9900, reserved: 0 });
  });

  it('aleyhte fiyatta emir DOLMAZ: PENDING kalır, rezerv durur', async () => {
    const u = await mkUser('nofill');
    await mkCore(u);
    const order = await mkLimitOrder(u); // V1 REINFORCE, limit 100

    const worker = await bootDeploymentWorker();
    mockedPrice.mockResolvedValue(new Decimal(95)); // mid < limit ⇒ dolmaz
    // Para yolu artık KÜNYELİ kaynağı okuyor (deployment.worker.ts →
    // getQuotedPrice, 2026-08-12): fiyatı süren mock da o olmalı.
    mockedQuoted.mockResolvedValue({ price: new Decimal(95), source: 'PROXY' });
    await call(worker, 'pollPrices');

    expect((await prisma.deployment.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
      'PENDING',
    );
    expect(await prisma.activeMission.count({ where: { orderId: order.id } })).toBe(0);
    expect(await pool(u)).toEqual({ balance: 9900, reserved: 100 });
  });

  it('dolum bildirimi gider (trade_order_filled)', async () => {
    const u = await mkUser('notif');
    await mkCore(u);
    await mkLimitOrder(u);
    const worker = await bootDeploymentWorker();
    mockedPrice.mockResolvedValue(new Decimal(105));
    // Para yolu artık KÜNYELİ kaynağı okuyor (deployment.worker.ts →
    // getQuotedPrice, 2026-08-12): fiyatı süren mock da o olmalı.
    mockedQuoted.mockResolvedValue({ price: new Decimal(105), source: 'PROXY' });
    await call(worker, 'pollPrices');

    expect(mockedNotify).toHaveBeenCalledWith(
      expect.objectContaining({ templateKey: 'trade_order_filled', userId: u }),
    );
    // C-notifications-2 (onarım S-bildirim, 2026-12-03): yükün ŞEKLİ de
    // çivili — sembol taban kodu (`T0003USDT` → `T0003`), fiyat cihaz diline
    // göre çözülen YEREL HARİTASI. Bu yolun başka davranış testi yoktu;
    // `fiyatYerel(filled)['en-US']` gibi tek dile indiren kuyruk burada da
    // KIRMIZI (yapısal ikizi: tests/notification/bildirim-bicimi.test.ts ⑥).
    // Süzgeç `userId`le: worker TÜM bekleyen emirleri yükler ve fiyat taklidi
    // sembole bakmaz — önceki testin PENDING emri de bu tick'te dolar (ölçüldü).
    const dolum = mockedNotify.mock.calls
      .map(c => c[0] as { userId: string; templateKey: string; data: Record<string, unknown> })
      .filter(y => y.templateKey === 'trade_order_filled' && y.userId === u);
    expect(dolum).toHaveLength(1);
    expect(dolum[0].data).toMatchObject({
      symbol: SYMBOL.replace(/USDT$/, ''),
      price: { 'tr-TR': '105,00', 'en-US': '105.00' },
    });
  });

  /* ── SÖZLÜK KAPISI — `orderDictionary(ord)` çağrı yerinin TEK testi ────── */
  describe('dolum YÖNÜ emrin KALICI sözlük işaretinden okunur', () => {
    it('mid > limit: V1 REINFORCE DOLAR, V2 REINFORCE DOLMAZ', async () => {
      const u = await mkUser('dictup');
      await mkCore(u, 100_000);
      const v1 = await mkLimitOrder(u, { sideSemantics: 'V1' });
      const v2 = await mkLimitOrder(u, { sideSemantics: 'V2' });

      const worker = await bootDeploymentWorker();
      mockedPrice.mockResolvedValue(new Decimal(105));
      // Para yolu artık KÜNYELİ kaynağı okuyor (deployment.worker.ts →
      // getQuotedPrice, 2026-08-12): fiyatı süren mock da o olmalı.
      mockedQuoted.mockResolvedValue({ price: new Decimal(105), source: 'PROXY' });
      await call(worker, 'pollPrices');

      expect((await prisma.deployment.findUniqueOrThrow({ where: { id: v1.id } })).status).toBe(
        'FILLED',
      );
      expect((await prisma.deployment.findUniqueOrThrow({ where: { id: v2.id } })).status).toBe(
        'PENDING',
      );
    });

    it('mid < limit: V2 REINFORCE DOLAR, V1 REINFORCE DOLMAZ (ayna)', async () => {
      const u = await mkUser('dictdn');
      await mkCore(u, 100_000);
      const v1 = await mkLimitOrder(u, { sideSemantics: 'V1' });
      const v2 = await mkLimitOrder(u, { sideSemantics: 'V2' });

      const worker = await bootDeploymentWorker();
      mockedPrice.mockResolvedValue(new Decimal(95));
      // Para yolu artık KÜNYELİ kaynağı okuyor (deployment.worker.ts →
      // getQuotedPrice, 2026-08-12): fiyatı süren mock da o olmalı.
      mockedQuoted.mockResolvedValue({ price: new Decimal(95), source: 'PROXY' });
      await call(worker, 'pollPrices');

      expect((await prisma.deployment.findUniqueOrThrow({ where: { id: v1.id } })).status).toBe(
        'PENDING',
      );
      expect((await prisma.deployment.findUniqueOrThrow({ where: { id: v2.id } })).status).toBe(
        'FILLED',
      );
    });

    it('ATTACK aynı sözlükte TERS taraftadır (V1: mid ≤ limit)', async () => {
      const u = await mkUser('dictatk');
      await mkCore(u, 100_000);
      const atk = await mkLimitOrder(u, { side: 'ATTACK', sideSemantics: 'V1' });
      const rein = await mkLimitOrder(u, { side: 'REINFORCE', sideSemantics: 'V1' });

      const worker = await bootDeploymentWorker();
      mockedPrice.mockResolvedValue(new Decimal(95));
      // Para yolu artık KÜNYELİ kaynağı okuyor (deployment.worker.ts →
      // getQuotedPrice, 2026-08-12): fiyatı süren mock da o olmalı.
      mockedQuoted.mockResolvedValue({ price: new Decimal(95), source: 'PROXY' });
      await call(worker, 'pollPrices');

      expect((await prisma.deployment.findUniqueOrThrow({ where: { id: atk.id } })).status).toBe(
        'FILLED',
      );
      expect((await prisma.deployment.findUniqueOrThrow({ where: { id: rein.id } })).status).toBe(
        'PENDING',
      );
    });

    it('işaretsiz (NULL) emir V1 sayılır — bugünkü davranış birebir korunur', async () => {
      const u = await mkUser('dictnull');
      await mkCore(u);
      const order = await mkLimitOrder(u); // sideSemantics gönderilmedi
      const row = await prisma.deployment.findUniqueOrThrow({ where: { id: order.id } });
      expect(row.sideSemantics).toBeNull();

      const worker = await bootDeploymentWorker();
      mockedPrice.mockResolvedValue(new Decimal(105));
      // Para yolu artık KÜNYELİ kaynağı okuyor (deployment.worker.ts →
      // getQuotedPrice, 2026-08-12): fiyatı süren mock da o olmalı.
      mockedQuoted.mockResolvedValue({ price: new Decimal(105), source: 'PROXY' });
      await call(worker, 'pollPrices');

      expect((await prisma.deployment.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
        'FILLED',
      );
    });
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// B. ActiveMissionWorker — otomatik kapanış
// ═════════════════════════════════════════════════════════════════════════════
describe('ActiveMissionWorker — TAKE_PROFIT / STOP_LOSS otomatik kapanışı', () => {
  it('TAKE_PROFIT tetiklenir; pozisyon kapanır ve memoryCore ARTAR', async () => {
    const u = await mkUser('tp');
    await mkCore(u, 9_900); // teminat zaten pozisyonda
    const pos = await mkPosition(u, { takeProfit: '110' });

    const worker = await bootMissionWorker();
    await call(worker, 'handlePriceUpdate', SYMBOL, new Decimal(110));

    const closed = await waitClosed(pos.id);
    expect(closed.status).toBe('CLOSED');
    expect(closed.closeReason).toBe('TAKE_PROFIT');
    // pnl = (110-100)*10 = +100 ⇒ iade = 200
    expect(await pool(u)).toEqual({ balance: 10_100, reserved: 0 });
  });

  it('STOP_LOSS tetiklenir; zarar memoryCore\'a yansır', async () => {
    const u = await mkUser('sl');
    await mkCore(u, 9_900);
    const pos = await mkPosition(u, { stopLoss: '95' });

    const worker = await bootMissionWorker();
    await call(worker, 'handlePriceUpdate', SYMBOL, new Decimal(95));

    const closed = await waitClosed(pos.id);
    expect(closed.status).toBe('CLOSED');
    expect(closed.closeReason).toBe('STOP_LOSS');
    // pnl = (95-100)*10 = -50 ⇒ iade = 50
    expect(await pool(u)).toEqual({ balance: 9_950, reserved: 0 });
  });

  it('TP/SL seviyeye ULAŞILMADIKÇA tetiklenmez', async () => {
    const u = await mkUser('notrig');
    await mkCore(u, 9_900);
    const pos = await mkPosition(u, { takeProfit: '110', stopLoss: '95' });

    const worker = await bootMissionWorker();
    await call(worker, 'handlePriceUpdate', SYMBOL, new Decimal(104));

    expect((await waitStillOpen(pos.id)).status).toBe('OPEN');
    expect(await pool(u)).toEqual({ balance: 9_900, reserved: 0 });
  });

  it('ATTACK pozisyonunda TP/SL yönü TERSTİR (TP fiyatın ALTINDA)', async () => {
    const u = await mkUser('tpatk');
    await mkCore(u, 9_900);
    const pos = await mkPosition(u, { side: 'ATTACK', takeProfit: '90', stopLoss: '105' });

    const worker = await bootMissionWorker();
    // 105 ⇒ ATTACK için STOP_LOSS (fiyat yükseldi = zarar)
    await call(worker, 'handlePriceUpdate', SYMBOL, new Decimal(105));

    const closed = await waitClosed(pos.id);
    expect(closed.status).toBe('CLOSED');
    expect(closed.closeReason).toBe('STOP_LOSS');
    // ATTACK pnl = (100-105)*10 = -50
    expect(await pool(u)).toEqual({ balance: 9_950, reserved: 0 });
  });

  it('TP/SL seviyesi YOKSA hiçbir şey tetiklenmez', async () => {
    const u = await mkUser('nolevel');
    await mkCore(u, 9_900);
    const pos = await mkPosition(u);

    const worker = await bootMissionWorker();
    await call(worker, 'handlePriceUpdate', SYMBOL, new Decimal(109));

    expect((await waitStillOpen(pos.id)).status).toBe('OPEN');
  });
});

describe('ActiveMissionWorker — LİKİDASYON', () => {
  it('teminat tamamen yandığında pozisyon LIQUIDATION ile kapanır', async () => {
    const u = await mkUser('wliq');
    await mkCore(u, 9_900);
    const pos = await mkPosition(u); // 10x, giriş 100 ⇒ likidasyon 90

    const worker = await bootMissionWorker();
    await call(worker, 'handlePriceUpdate', SYMBOL, new Decimal(90));

    const closed = await waitClosed(pos.id);
    expect(closed.status).toBe('CLOSED');
    expect(closed.closeReason).toBe('LIQUIDATION');
    expect(Number(closed.craftedP1x)).toBe(-100); // teminatla tavanlı
    expect(await pool(u)).toEqual({ balance: 9_900, reserved: 0 }); // iade 0
    expect(mockedNotify).toHaveBeenCalledWith(
      expect.objectContaining({ templateKey: 'mission_failed', userId: u }),
    );
  });

  it('likidasyon eşiği STOP_LOSS\'tan ÖNCE gelir (tavansız negatif kayıt yazılmaz)', async () => {
    const u = await mkUser('liqfirst');
    await mkCore(u, 9_900);
    // SL 80'de: likidasyon (90) çoktan geçilmiş olur.
    const pos = await mkPosition(u, { stopLoss: '80' });

    const worker = await bootMissionWorker();
    await call(worker, 'handlePriceUpdate', SYMBOL, new Decimal(80));

    const closed = await waitClosed(pos.id);
    expect(closed.closeReason).toBe('LIQUIDATION');
    expect(Number(closed.craftedP1x)).toBe(-100); // -200 DEĞİL
  });

  it('eşiğin BERİSİNDE likidasyon YOK', async () => {
    const u = await mkUser('healthy');
    await mkCore(u, 9_900);
    const pos = await mkPosition(u);

    const worker = await bootMissionWorker();
    await call(worker, 'handlePriceUpdate', SYMBOL, new Decimal('90.01'));

    expect((await waitStillOpen(pos.id)).status).toBe('OPEN');
  });
});

// ═════════════════════════════════════════════════════════════════════════════
// C. Fiyat künyesi kapısı — UYDURMA FİYATLA KARAR YOK
// ═════════════════════════════════════════════════════════════════════════════
describe('ActiveMissionWorker.pollPrices — FALLBACK künyeli fiyatla karar verilmez', () => {
  it('künye FALLBACK ise tick ATLANIR: likidasyon yok, TP/SL yok', async () => {
    const u = await mkUser('fbskip');
    await mkCore(u, 9_900);
    const pos = await mkPosition(u, { takeProfit: '110' });

    const worker = await bootMissionWorker();
    mockedQuoted.mockResolvedValue({ price: new Decimal(50_000), source: 'FALLBACK' });
    await call(worker, 'pollPrices');

    expect((await waitStillOpen(pos.id)).status).toBe('OPEN');
  });

  it('künye PROXY ise aynı fiyat kararı ÇALIŞTIRIR (kapı gerçekten künyeye bakıyor)', async () => {
    const u = await mkUser('fbok');
    await mkCore(u, 9_900);
    const pos = await mkPosition(u, { takeProfit: '110' });

    const worker = await bootMissionWorker();
    mockedQuoted.mockResolvedValue({ price: new Decimal(50_000), source: 'PROXY' });
    await call(worker, 'pollPrices');

    expect((await waitClosed(pos.id)).status).toBe('CLOSED');
  });
});
