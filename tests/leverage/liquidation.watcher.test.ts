/**
 * LIQUIDATION WATCHER — DAVRANIŞSAL kapsama (yeni).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NEDEN YENİ DOSYA
 *
 * `src/features/leverage/activeMission/liquidation.watcher.ts` (250 satır) bu
 * oturumda DEĞİŞEN dosyalardan biri ve davranışsal kapsaması %0'dı: hiçbir test
 * modülü import etmiyordu. Var olan tek koruma `side.liquidation-two-paths`
 * içindeki REGEX PİNİ — dosyayı `fs.readFileSync` ile okuyup "ham eşik yok",
 * "`decideLiquidation` geçiyor" diyor. Bu METİN kontrolüdür, davranış değil:
 * fonksiyon doğru çağrılıp sonucu YOK SAYILSA regex yine yeşil kalırdı.
 *
 * Burada watcher GERÇEKTEN kurulur, GERÇEK pub/sub yükü verilir ve GERÇEK
 * DB satırı üzerinden kapanış ölçülür.
 *
 * KAPSANAN (öncesi: hiçbiri)
 *   • `onPriceUpdate` — payload parse, `prices` haritası, geçersiz fiyat filtresi
 *   • sembol→taban eşlemesi (`BTCUSDT` → `BTC`), tanınmayan sembol düşürme
 *   • likidasyon kararı ve GERÇEK kapanış (`safeClose` → `closeActiveMission`)
 *   • TP/SL dalı
 *   • `onMissionChange` — pub/sub payload'ının hidrasyonu (canlı hata düzeltmesi)
 *   • heartbeat anahtarı
 *   • `closing` set'i — aynı pozisyon iki kez kapatılmaz
 */

process.env.LIQUIDATION_OBSERVE_ONLY_MS = '0';

jest.mock('bullmq', () => ({
  Queue: class {
    add = jest.fn().mockResolvedValue(undefined);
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
  publisher: {
    publish: jest.fn().mockResolvedValue(1),
    setEx: jest.fn().mockResolvedValue('OK'),
  },
  subscriber: {
    subscribe: jest.fn().mockResolvedValue(undefined),
    unsubscribe: jest.fn().mockResolvedValue(undefined),
  },
}));

jest.mock('../../src/features/notification/notification.queue', () => ({
  NOTIFICATION_QUEUE_NAME: 'notification-event-queue',
  notificationQueue: { add: jest.fn().mockResolvedValue(undefined) },
  sendNotificationEvent: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../src/features/leaderboard/leaderboard.queue', () => ({
  LEADERBOARD_QUEUE_NAME: 'leaderboard_entry',
  leaderboardQueue: { add: jest.fn().mockResolvedValue(undefined), addBulk: jest.fn() },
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
import { resetDatabase } from '../utils/resetDatabase';
import { publisher, subscriber } from '../../src/core/config/redis';
import {
  liquidationWatcher,
  startLiquidationWatcher,
  LIQUIDATION_WATCHER_HEARTBEAT_KEY,
} from '../../src/features/leverage/activeMission/liquidation.watcher';
import { __resetObserveWindowForTests } from '../../src/features/leverage/activeMission/liquidation.safety';
import { remapSideForClient } from '../../src/features/leverage/sanitize-side';
import * as activeMissionService from '../../src/features/leverage/activeMission/activeMission.service';

const mockedSetEx = publisher.setEx as unknown as jest.Mock;
const mockedSubscribe = subscriber.subscribe as unknown as jest.Mock;

const PRICE_CHANNEL = 'market:price_update';
const POS_CHANNEL = 'activeMissions:change';

/**
 * Abone olunan kanallar + handler'lar `beforeAll`'da BİR KEZ yakalanır.
 * jest config'te `clearMocks: true` var: her testten önce mock çağrı geçmişi
 * temizlenir, dolayısıyla `mock.calls` test içinde okunamaz.
 */
const subscribedChannels: string[] = [];
const handlers = new Map<string, (raw: string) => unknown>();

const captureSubscriptions = () => {
  for (const call of mockedSubscribe.mock.calls) {
    subscribedChannels.push(call[0] as string);
    handlers.set(call[0] as string, call[1] as (raw: string) => unknown);
  }
};

const handlerFor = (channel: string): ((raw: string) => unknown) => {
  const h = handlers.get(channel);
  if (!h) throw new Error(`watcher '${channel}' kanalına abone OLMADI`);
  return h;
};

const priceEvent = (prices: Record<string, unknown>) =>
  JSON.stringify({
    version: 'v1',
    type: 'PRICE_UPDATE',
    payload: { prices },
    meta: { ts: new Date().toISOString(), source: 'test' },
  });

const missionEvent = (type: string, payload: unknown) =>
  JSON.stringify({
    version: 'v1',
    type,
    payload,
    meta: { ts: new Date().toISOString(), source: 'test' },
  });

let seq = 0;
const uid = (t: string) => `lw${String(++seq).padStart(3, '0')}${t}`.slice(0, 40);

async function mkUser(tag: string) {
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
  const core = await prisma.memoryCore.create({ data: { userId: id, p1xBalance: 1_000 } });
  await prisma.memoryCorePoolBalance.create({
    data: { memoryCoreId: core.id, pool: 'MAIN', p1xBalance: 1_000 },
  });
  return id;
}

async function pool(userId: string) {
  const core = await prisma.memoryCore.findUniqueOrThrow({
    where: { userId },
    include: { poolBalances: true },
  });
  const main = core.poolBalances.find(p => p.pool === 'MAIN')!;
  return { balance: Number(main.p1xBalance), reserved: Number(main.p1xReserved) };
}

/** 10x, giriş 100, teminat 100 ⇒ likidasyon fiyatı 90. */
async function mkPosition(
  userId: string,
  symbol: string,
  patch: {
    side?: 'ATTACK' | 'REINFORCE';
    takeProfit?: string;
    stopLoss?: string;
  } = {},
) {
  return prisma.activeMission.create({
    data: {
      userId,
      symbol,
      side: patch.side ?? 'REINFORCE',
      powerMultiplier: 10,
      deploymentIndex: new Decimal(100),
      energyP1x: new Decimal(1_000),
      baseEnergy: new Decimal(100),
      status: 'OPEN',
      mode: 'MARKET',
      source: 'MARKETPLACE',
      takeProfit: patch.takeProfit ? new Decimal(patch.takeProfit) : null,
      stopLoss: patch.stopLoss ? new Decimal(patch.stopLoss) : null,
    },
  });
}

const waitClosed = async (id: string, tries = 60) => {
  for (let i = 0; i < tries; i++) {
    const row = await prisma.activeMission.findUniqueOrThrow({ where: { id } });
    if (row.status === 'CLOSED') return row;
    await new Promise(r => setTimeout(r, 25));
  }
  return prisma.activeMission.findUniqueOrThrow({ where: { id } });
};

const waitStillOpen = async (id: string, windowMs = 350) => {
  await new Promise(r => setTimeout(r, windowMs));
  return prisma.activeMission.findUniqueOrThrow({ where: { id } });
};

/** Watcher'ın izlediği pozisyonları DB'den TAZELER (private, `this` korunur). */
const reload = () =>
  (liquidationWatcher as unknown as { loadOpenMissions: () => Promise<void> }).loadOpenMissions();

/**
 * `closeActiveMission` ÇAĞRI SAYACI — `closing` set'ini PİNLEMENİN tek yolu.
 *
 * Neden bakiye/craftedP1x yetmiyor: `closeActiveMission` içinde koşullu
 * `updateMany` var; ikinci kapanış denemesi DB katmanında zaten reddedilir ve
 * `safeClose` bunu `POSITION_STATE_CHANGED` diye yutar. Yani `closing` kilidi
 * TAMAMEN kaldırılsa bile ekonomik sonuç (tek ödeme) DEĞİŞMEZ — ölçüm
 * DB katmanının savunmasını görür, watcher'ınkini değil.
 *
 * Bu sayaç, ikinci/üçüncü tick'in kapanış servisine HİÇ ULAŞMADIĞINI ölçer;
 * `if (this.closing.has(pos.id)) continue;` satırı bozulduğunda kırmızıya döner.
 * Spy orijinal uygulamayı SARAR (kapanış gerçekten olur), yerine geçmez.
 */
const spyOnClose = () =>
  jest.spyOn(activeMissionService, 'closeActiveMission');

/** Spy'a giden çağrılardan yalnız verilen pozisyona ait olanları sayar. */
const closeCallsFor = (spy: jest.SpyInstance, positionId: string) =>
  spy.mock.calls.filter(
    call => (call[0] as { positionId?: string } | undefined)?.positionId === positionId,
  ).length;

beforeAll(async () => {
  await resetDatabase();
  __resetObserveWindowForTests();
  await startLiquidationWatcher();
  captureSubscriptions();
}, 120000);

afterAll(async () => {
  delete process.env.LIQUIDATION_OBSERVE_ONLY_MS;
  await prisma.$disconnect();
});

// ─────────────────────────────────────────────────────────────────────────────
describe('abonelikler', () => {
  it('watcher HEM pozisyon değişimine HEM fiyat akışına abone olur', () => {
    expect(subscribedChannels).toContain(POS_CHANNEL);
    expect(subscribedChannels).toContain(PRICE_CHANNEL);
  });
});

describe('onPriceUpdate — likidasyon', () => {
  it('eşiği aşan pozisyonu GERÇEKTEN kapatır ve teminat tavanı uygulanır', async () => {
    const u = await mkUser('liq');
    const pos = await mkPosition(u, 'BTCUSDT');
    await reload();

    await handlerFor(PRICE_CHANNEL)(priceEvent({ BTC: 85 }));

    const closed = await waitClosed(pos.id);
    expect(closed.status).toBe('CLOSED');
    expect(closed.closeReason).toBe('LIQUIDATION');
    expect(Number(closed.craftedP1x)).toBe(-100); // max(pnl, -baseEnergy)
    expect(await pool(u)).toEqual({ balance: 1_000, reserved: 0 }); // iade 0
  });

  it('eşiğin BERİSİNDEKİ pozisyona dokunmaz', async () => {
    const u = await mkUser('safe');
    const pos = await mkPosition(u, 'ETHUSDT');
    await reload();

    await handlerFor(PRICE_CHANNEL)(priceEvent({ ETH: 95 }));

    expect((await waitStillOpen(pos.id)).status).toBe('OPEN');
  });

  it('ATTACK pozisyonu TERS yönde likide olur (fiyat YÜKSELİNCE)', async () => {
    const u = await mkUser('atk');
    const pos = await mkPosition(u, 'SOLUSDT', { side: 'ATTACK' });
    await reload();

    // ATTACK için likidasyon 110 (giriş + giriş/kaldıraç).
    await handlerFor(PRICE_CHANNEL)(priceEvent({ SOL: 115 }));

    const closed = await waitClosed(pos.id);
    expect(closed.closeReason).toBe('LIQUIDATION');
  });

  it('geçersiz fiyatlar (0, negatif, NaN) HİÇBİR kapanış üretmez', async () => {
    const u = await mkUser('bad');
    const pos = await mkPosition(u, 'BNBUSDT');
    await reload();

    const h = handlerFor(PRICE_CHANNEL);
    await h(priceEvent({ BNB: 0 }));
    await h(priceEvent({ BNB: -5 }));
    await h(priceEvent({ BNB: 'abc' }));
    await h('bu json değil');
    await h(JSON.stringify({ version: 'v1', type: 'X', payload: {} }));

    expect((await waitStillOpen(pos.id)).status).toBe('OPEN');
  });

  it('haritada olmayan taban sembol pozisyonu etkilemez', async () => {
    const u = await mkUser('other');
    const pos = await mkPosition(u, 'ADAUSDT');
    await reload();

    await handlerFor(PRICE_CHANNEL)(priceEvent({ BTC: 1 }));

    expect((await waitStillOpen(pos.id)).status).toBe('OPEN');
  });

  it('sembolden taban çıkarılamıyorsa pozisyon HİÇ izlenmez (uydurma kapanış yok)', async () => {
    const u = await mkUser('nobase');
    const pos = await mkPosition(u, 'WEIRDPAIR');
    await reload();

    await handlerFor(PRICE_CHANNEL)(priceEvent({ WEIRDPAIR: 1, WEIRD: 1 }));

    expect((await waitStillOpen(pos.id)).status).toBe('OPEN');
  });
});

describe('onPriceUpdate — TP/SL', () => {
  it('TAKE_PROFIT seviyesi geçilince kapanır ve kâr ödenir', async () => {
    const u = await mkUser('tp');
    const pos = await mkPosition(u, 'BTCUSDT', { takeProfit: '105' });
    await reload();

    await handlerFor(PRICE_CHANNEL)(priceEvent({ BTC: 105 }));

    const closed = await waitClosed(pos.id);
    expect(closed.closeReason).toBe('TAKE_PROFIT');
    // pnl = (105-100)*10 = +50 ⇒ iade 150
    expect(await pool(u)).toEqual({ balance: 1_150, reserved: 0 });
  });

  it('STOP_LOSS seviyesi geçilince kapanır', async () => {
    const u = await mkUser('sl');
    const pos = await mkPosition(u, 'ETHUSDT', { stopLoss: '95' });
    await reload();

    await handlerFor(PRICE_CHANNEL)(priceEvent({ ETH: 95 }));

    const closed = await waitClosed(pos.id);
    expect(closed.closeReason).toBe('STOP_LOSS');
    expect(await pool(u)).toEqual({ balance: 1_050, reserved: 0 });
  });

  it('LİKİDASYON, STOP_LOSS\'tan ÖNCE gelir (tavansız negatif kayıt yazılmaz)', async () => {
    const u = await mkUser('order');
    const pos = await mkPosition(u, 'SOLUSDT', { stopLoss: '80' });
    await reload();

    await handlerFor(PRICE_CHANNEL)(priceEvent({ SOL: 80 }));

    const closed = await waitClosed(pos.id);
    expect(closed.closeReason).toBe('LIQUIDATION');
    expect(Number(closed.craftedP1x)).toBe(-100);
  });
});

describe('onMissionChange — pub/sub yolundan gelen pozisyon', () => {
  it('YAYIN sınırından geçmiş payload (string Decimal + istemci `side`) hidrate edilir ve DOĞRU yönde likide olur', async () => {
    const u = await mkUser('hydr');
    await reload();
    // DB'de var ama watcher'ın önbelleğinde YOK (yüklemeden sonra açıldı): yalnız pub/sub yolundan girer.
    const pos = await mkPosition(u, 'BNBUSDT', { side: 'ATTACK' });

    // `remapSideForClient` gerçek yayın sınırıdır: `side` istemci kelimesine
    // döner ve Decimal alanlar JSON'da STRING olur.
    const wire = JSON.parse(JSON.stringify(remapSideForClient(pos)));
    await handlerFor(POS_CHANNEL)(missionEvent('CREATED', wire));

    // ATTACK ⇒ fiyat yükselince likide (ham `side` yorumlansaydı ters olurdu).
    await handlerFor(PRICE_CHANNEL)(priceEvent({ BNB: 115 }));

    const closed = await waitClosed(pos.id);
    expect(closed.closeReason).toBe('LIQUIDATION');
  });

  it('CLOSED olayı pozisyonu izlemeden düşürür (kapanmış satıra tekrar dokunulmaz)', async () => {
    const u = await mkUser('drop');
    const pos = await mkPosition(u, 'ADAUSDT');
    await reload();

    await handlerFor(POS_CHANNEL)(
      missionEvent('CLOSED', { id: pos.id, symbol: 'ADAUSDT', status: 'CLOSED' }),
    );
    await handlerFor(PRICE_CHANNEL)(priceEvent({ ADA: 10 }));

    expect((await waitStillOpen(pos.id)).status).toBe('OPEN');
  });

  it('bozuk/eksik olay sessizce yok sayılır', async () => {
    // `onMissionChange` senkron döner (void) — atmadığı ölçülür.
    const h = handlerFor(POS_CHANNEL);
    expect(() => h('{')).not.toThrow(); // geçersiz JSON
    expect(() => h(JSON.stringify({ type: 'CREATED' }))).not.toThrow(); // payload yok
    expect(() => h(JSON.stringify({ payload: { id: 'x' } }))).not.toThrow(); // type yok
  });

  it('`symbol` alanı olmayan olay da sessizce yok sayılır (redis geri çağrısı patlamaz)', () => {
    const h = handlerFor(POS_CHANNEL);
    expect(() => h(JSON.stringify({ type: 'CREATED', payload: { id: 'y' } }))).not.toThrow();
  });
});

describe('canlılık ve idempotency', () => {
  it('her fiyat tick\'inde heartbeat yazılır', async () => {
    mockedSetEx.mockClear();
    await handlerFor(PRICE_CHANNEL)(priceEvent({ BTC: 100 }));

    expect(mockedSetEx).toHaveBeenCalledWith(
      LIQUIDATION_WATCHER_HEARTBEAT_KEY,
      expect.any(Number),
      expect.any(String),
    );
  });

  /**
   * `closing` KİLİDİ — watcher katmanının tek-kapanış invaryantı.
   *
   * ESKİ HÂLİ TOTOLOJİKTİ: yalnız bakiye/craftedP1x ölçüyordu ve
   * `if (this.closing.has(pos.id)) continue;` satırı `if (false)` yapıldığında
   * DAHİ yeşil kalıyordu — çünkü ikinci kapanışı DB'deki koşullu `updateMany`
   * reddediyor, `safeClose` de bunu sessizce yutuyordu. Yani watcher'ın kendi
   * savunması ölçülmüyordu, altındaki katmanınki ölçülüyordu.
   *
   * Artık İKİ katman AYRI AYRI pinlenir: (1) servise giden çağrı sayısı,
   * (2) ekonomik sonuç.
   */
  it('aynı pozisyon ARDIŞIK tick\'lerde kapanış servisine YALNIZ BİR KEZ gider', async () => {
    const u = await mkUser('once');
    const pos = await mkPosition(u, 'BTCUSDT');
    await reload();

    const spy = spyOnClose();
    try {
      const h = handlerFor(PRICE_CHANNEL);
      await h(priceEvent({ BTC: 85 })); // likide eder → `closing`'e girer
      await h(priceEvent({ BTC: 84 })); // kilit tutarsa hiç denemez
      await h(priceEvent({ BTC: 83 })); // kilit tutarsa hiç denemez

      await waitClosed(pos.id);
      await new Promise(r => setTimeout(r, 200));

      // KİLİT: üç tick, TEK çağrı. `closing` bozulursa burası 3 olur.
      expect(closeCallsFor(spy, pos.id)).toBe(1);

      const call = spy.mock.calls.find(
        c => (c[0] as { positionId?: string } | undefined)?.positionId === pos.id,
      );
      expect(call?.[0]).toMatchObject({
        positionId: pos.id,
        userId: u,
        closeReason: 'LIQUIDATION',
        closePrice: '85', // İLK tick'in fiyatı — sonraki tick'ler yeniden fiyatlamaz.
      });
    } finally {
      spy.mockRestore();
    }
  });

  it('üç tick sonunda teminat TEK KEZ yanar (tek ödeme)', async () => {
    const u = await mkUser('pay1');
    const pos = await mkPosition(u, 'BTCUSDT');
    await reload();

    const h = handlerFor(PRICE_CHANNEL);
    await h(priceEvent({ BTC: 85 }));
    await h(priceEvent({ BTC: 84 }));
    await h(priceEvent({ BTC: 83 }));

    await waitClosed(pos.id);
    await new Promise(r => setTimeout(r, 200));

    // Teminat bir kez yandı: bakiye başlangıç değerinde kalır (iade 0).
    expect(await pool(u)).toEqual({ balance: 1_000, reserved: 0 });
    const closed = await prisma.activeMission.findUniqueOrThrow({ where: { id: pos.id } });
    expect(Number(closed.craftedP1x)).toBe(-100);
  });

  /**
   * Kilit POZİSYON BAZLI olmalı. Genel (`this.closing.size > 0`) bir kilit de
   * "iki kez kapatma" testini geçerdi ama AYNI TICK'teki İKİNCİ pozisyonu
   * sonsuza kadar açık bırakırdı — sessiz likidasyon kaybı.
   */
  it('`closing` kilidi pozisyon BAZINDADIR — aynı tick\'teki diğer pozisyon da kapanır', async () => {
    const u1 = await mkUser('mul1');
    const u2 = await mkUser('mul2');
    const p1 = await mkPosition(u1, 'XRPUSDT');
    const p2 = await mkPosition(u2, 'XRPUSDT');
    await reload();

    const spy = spyOnClose();
    try {
      await handlerFor(PRICE_CHANNEL)(priceEvent({ XRP: 85 }));

      await waitClosed(p1.id);
      await waitClosed(p2.id);

      expect(closeCallsFor(spy, p1.id)).toBe(1);
      expect(closeCallsFor(spy, p2.id)).toBe(1);
    } finally {
      spy.mockRestore();
    }

    const [r1, r2] = await Promise.all([
      prisma.activeMission.findUniqueOrThrow({ where: { id: p1.id } }),
      prisma.activeMission.findUniqueOrThrow({ where: { id: p2.id } }),
    ]);
    expect([r1.status, r2.status]).toEqual(['CLOSED', 'CLOSED']);
    expect([r1.closeReason, r2.closeReason]).toEqual(['LIQUIDATION', 'LIQUIDATION']);
  });
});
