/**
 * NAKİT PAKETİ İÇERİĞİ = `PURCHASE` — paket yolu tekil ITEM yolunun İKİZİYDİ (2026-12-02)
 *
 * ═══ KUSUR ═══════════════════════════════════════════════════════════════
 * `applyMutationTx` (economy.service.ts) item grant'larını SABİT `'EARNED'`
 * kökenle yazıyordu. Aynı commit'te (d72d57d, 2026-08-25) bir
 * `kokenden(source)` yardımcısı yazıldı ama HİÇ ÇAĞRILMADI — ölü doğdu.
 * Sonuç: IAP PACK (Starter: ITM_001 Chaos Blade + Boost/Copy scroll) içeriği
 * `EARNED` doğuyordu; satış/ilan/takas/hediye kapılarının HEPSİ
 * `origin === 'PURCHASE'` soruyor ⇒ nakitle alınan nesne Gold/P1X'e
 * bozdurulabiliyordu. Tekil ITEM yolu 2026-09-07'de kapatılmıştı.
 *
 * İkinci ikiz: Quantum Reforge'un BİRLEŞME dalı (hedef seviyede stack zaten
 * varsa) kökeni taşımıyordu — nakit parça, `EARNED` bir stack'e eriyordu.
 *
 * ═══ ÇİVİLENEN YASALAR ═══════════════════════════════════════════════════
 *  K1  IAP paket item'ları `PURCHASE` + `PURCHASED_CASH` doğar.
 *  K2  Aynı içerik oyun-içi (GAMEPLAY) gelirse `EARNED` — yasak kökene.
 *  K3  Paket item'ı ÜÇ geçitte de reddedilir: pazar ilanı (deployment),
 *      transfer (hediye/takas/satış teslimi), v3 takas ilanı.
 *  K4  KARIŞIK yığın: kazanılmış kopya + paket kopyası → satır `PURCHASE`
 *      (mevcut model: kullanıcı+item+level başına TEK satır, EN KISITLAYICI
 *      köken kazanır — `addUserItemByCode` yorumunda bedeli yazılı).
 *  K5  Reforge birleşmesi kökeni taşır.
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
jest.mock('../../src/features/marketplace/deployment/market.deployment.queue', () => ({
  MARKET_ORDER_QUEUE_NAME: 'market-order-queue',
  marketOrderQueue: { add: jest.fn().mockResolvedValue(undefined) },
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

import prisma from '../../src/core/config/db';
import { resetDatabase } from '../utils/resetDatabase';
import { applyMutationTx } from '../../src/features/memoryCore/economy.service';
import { createMarketDeployment } from '../../src/features/marketplace/deployment/market.deployment.service';
import { transferUserItem } from '../../src/features/user/item/user.item.service';
import { listObject } from '../../src/features/v3-exchange/exchange.service';
import { refineItem } from '../../src/features/refinement/refinement.service';

let seq = 0;
const uid = (tag: string) => `pk${String(++seq).padStart(3, '0')}${tag}`.slice(0, 40);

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
  const core = await prisma.memoryCore.create({
    data: { userId: id, p1xBalance: '100000000000' },
  });
  for (const pool of ['MAIN', 'ACTIVITY'] as const) {
    await prisma.memoryCorePoolBalance.create({
      data: { memoryCoreId: core.id, pool, p1xBalance: '50000000000', p1xReserved: 0 },
    });
  }
  return id;
}

async function mkItem(itemCode: string) {
  return prisma.item.upsert({
    where: { itemCode },
    update: {},
    create: {
      name: itemCode,
      imageUrl: 'https://example.com/i.png',
      itemCode,
      consumable: false,
      description: 'paket köken fixture',
      status: 'ACTIVE',
    },
  });
}

/** Starter paketinin ŞEKLİ: bir teçhizat + iki parşömen + Gold. */
const paketVer = (userId: string, items: Array<{ itemCode: string; quantity: number }>, gold = 0) =>
  prisma.$transaction(tx =>
    applyMutationTx(tx, {
      userId,
      kind: 'IAP_GRANT',
      source: 'IAP',
      deltaGold: gold,
      items: items.map(i => ({ ...i, level: 0 })),
      acquisition: 'PURCHASED_CASH',
      idempotencyKey: `iap:APPLE:${userId}:${++seq}`,
    }),
  );

const oyundanVer = (userId: string, items: Array<{ itemCode: string; quantity: number }>) =>
  prisma.$transaction(tx =>
    applyMutationTx(tx, {
      userId,
      kind: 'QUEST_REWARD',
      source: 'GAMEPLAY',
      items: items.map(i => ({ ...i, level: 0 })),
      idempotencyKey: `quest:${userId}:${++seq}`,
    }),
  );

const satir = (userId: string, itemCode: string, level = 0) =>
  prisma.userItem.findFirst({ where: { userId, item: { itemCode }, level } });

beforeAll(async () => {
  await resetDatabase();
  for (const c of ['GOLD', 'ITM_PK_BLADE', 'ITM_PK_BOOST', 'ITM_PK_COPY', 'REFINE_MASTER']) {
    await mkItem(c);
  }
}, 120000);

afterAll(async () => {
  await prisma.$disconnect();
});

describe('nakit paketi içeriği PURCHASE doğar', () => {
  it('K1 · IAP paket item’ları PURCHASE + PURCHASED_CASH; Gold bilerek EARNED', async () => {
    const u = await mkUser('k1');
    await paketVer(
      u,
      [
        { itemCode: 'ITM_PK_BLADE', quantity: 1 },
        { itemCode: 'ITM_PK_BOOST', quantity: 3 },
        { itemCode: 'ITM_PK_COPY', quantity: 2 },
      ],
      500,
    );

    for (const [code, q] of [['ITM_PK_BLADE', 1], ['ITM_PK_BOOST', 3], ['ITM_PK_COPY', 2]] as const) {
      const s = await satir(u, code);
      expect(s).toMatchObject({ quantity: q, origin: 'PURCHASE', acquisition: 'PURCHASED_CASH' });
    }
    // GOLD kararı (subscription-grant.service.ts gerekçesi) bu kalemde DEĞİŞMEDİ.
    expect(await satir(u, 'GOLD')).toMatchObject({ quantity: 500, origin: 'EARNED' });
  });

  it('K2 · aynı içerik oyun-içi gelirse EARNED (yasak sınıfa değil kökene)', async () => {
    const u = await mkUser('k2');
    await oyundanVer(u, [{ itemCode: 'ITM_PK_BLADE', quantity: 1 }]);
    expect(await satir(u, 'ITM_PK_BLADE')).toMatchObject({ quantity: 1, origin: 'EARNED' });
  });
});

describe('paket item’ı hiçbir satış/aktarım geçidinden geçemez', () => {
  it('K3a · pazar ilanı (createMarketDeployment SELL) reddedilir, iz bırakmaz', async () => {
    const u = await mkUser('k3a');
    await paketVer(u, [{ itemCode: 'ITM_PK_BLADE', quantity: 1 }]);
    const blade = await mkItem('ITM_PK_BLADE');
    const pair = await prisma.techNetwork.create({
      data: { baseItemId: blade.id, quoteAsset: 'P1X', status: 'ACTIVE', minQuantity: 1 },
    });

    await expect(
      createMarketDeployment({
        userId: u, techNetworkId: pair.id, side: 'SELL', type: 'LIMIT', price: '5', quantity: 1,
      } as never),
    ).rejects.toMatchObject({ code: 'PURCHASED_ITEM_NOT_TRADABLE' });
    expect(await prisma.marketDeployment.count({ where: { userId: u } })).toBe(0);
  });

  it('K3b · transfer (hediye/takas/satış teslimi) reddedilir, mal yerinde kalır', async () => {
    const u = await mkUser('k3b');
    const alici = await mkUser('k3bal');
    await paketVer(u, [{ itemCode: 'ITM_PK_BOOST', quantity: 3 }]);
    const s = await satir(u, 'ITM_PK_BOOST');

    await expect(
      prisma.$transaction(tx =>
        transferUserItem(tx, { fromUserItemId: s!.id, toUserId: alici, itemId: s!.itemId, quantity: 1 }),
      ),
    ).rejects.toMatchObject({ code: 'PURCHASED_ITEM_NOT_TRANSFERABLE' });
    expect((await satir(u, 'ITM_PK_BOOST'))!.quantity).toBe(3);
    expect(await satir(alici, 'ITM_PK_BOOST')).toBeNull();
  });

  it('K3c · v3 takas ilanı (listObject) reddedilir', async () => {
    const u = await mkUser('k3c');
    await paketVer(u, [{ itemCode: 'ITM_PK_COPY', quantity: 2 }]);
    const s = await satir(u, 'ITM_PK_COPY');
    await expect(listObject(u, s!.id, 10)).rejects.toMatchObject({
      code: 'PURCHASED_ITEM_NOT_TRANSFERABLE',
    });
  });

  it('K3d · KONTROL: oyun-içi kazanılmış aynı item transfer EDİLEBİLİR (kapı körlemesine değil)', async () => {
    const u = await mkUser('k3d');
    const alici = await mkUser('k3dal');
    await oyundanVer(u, [{ itemCode: 'ITM_PK_BOOST', quantity: 2 }]);
    const s = await satir(u, 'ITM_PK_BOOST');
    await prisma.$transaction(tx =>
      transferUserItem(tx, { fromUserItemId: s!.id, toUserId: alici, itemId: s!.itemId, quantity: 1 }),
    );
    expect((await satir(alici, 'ITM_PK_BOOST'))!.quantity).toBe(1);
  });
});

describe('karışık yığın + reforge birleşmesi', () => {
  it('K4 · kazanılmış kopya + paket kopyası → tek satır, PURCHASE (en kısıtlayıcı)', async () => {
    const u = await mkUser('k4');
    await oyundanVer(u, [{ itemCode: 'ITM_PK_BLADE', quantity: 1 }]);
    await paketVer(u, [{ itemCode: 'ITM_PK_BLADE', quantity: 1 }]);
    const s = await satir(u, 'ITM_PK_BLADE');
    expect(s).toMatchObject({ quantity: 2, origin: 'PURCHASE' });
    expect(await prisma.userItem.count({ where: { userId: u, itemId: s!.itemId } })).toBe(1);
  });

  it('K5 · nakit parça reforge ile EARNED bir stack’e eridiğinde stack PURCHASE olur', async () => {
    const u = await mkUser('k5');
    // Reforge bedeli: hedef seviye 1 → 1 GOLD (+ P1X havuzdan).
    await oyundanVer(u, [{ itemCode: 'GOLD', quantity: 10 }]);
    // +1'de dürüst kazanılmış bir kopya ZATEN var.
    const rm = await mkItem('REFINE_MASTER');
    await prisma.userItem.create({
      data: { userId: u, itemId: rm.id, level: 1, quantity: 1, origin: 'EARNED', acquisition: 'UNKNOWN' },
    });
    // +0'da paketten gelmiş iki kopya (biri hedef, biri feda).
    await paketVer(u, [{ itemCode: 'REFINE_MASTER', quantity: 2 }]);
    const hedef = await satir(u, 'REFINE_MASTER', 0);
    expect(hedef).toMatchObject({ origin: 'PURCHASE', quantity: 2 });

    // Standard +0 → %100 taban şans; zar sonucu deterministik.
    const sonuc = await refineItem(u, { userItemId: hedef!.id, sacrificeUserItemId: hedef!.id } as never);
    expect(sonuc.success).toBe(true);

    const birlesik = await satir(u, 'REFINE_MASTER', 1);
    expect(birlesik).toMatchObject({ quantity: 2, origin: 'PURCHASE' });
  });
});
