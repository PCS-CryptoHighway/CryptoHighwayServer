/**
 * AÇIK EMİRLER GERÇEKTEN AÇILIR — `GET /processing-queue` satırı uygulamanın
 * `Order` modelini doldurur (2026-12-03).
 *
 * ═══ KAPATILAN KUSUR ═══════════════════════════════════════════════════════
 * Uygulama açık emirleri `Model/Order.swift` ile çözer; model `marginUsd` ve
 * `sizeUsd`yi ZORUNLU ister. Sunucu ikisini de yollamıyordu ⇒ tek bekleyen limit
 * emri bile listeyi düşürüyordu ("Deftere şu an ulaşılamıyor"). İptal düğmesi o
 * listede olduğu için ayrılan P1X emir dolana dek kilitliydi.
 *
 * ═══ NE PİNLENİYOR (gerçek controller + gerçek DB + tel = JSON gidiş-dönüş) ══
 *  E1  App Store'daki 1.3'ün KENDİ sorgusuyla dönen satır, Order.swift'in okuduğu
 *      her alanla çözülür (dosya okunur; `leverage` Int, para alanları String).
 *  E2  Sayılar sunucunun hesabı: teminat = cüzdanda kilitli P1X, boyut = teminat ×
 *      kaldıraç, limit fiyatı = oyuncunun yazdığı fiyat.
 *  E3  Emir dolunca açılan pozisyon, listede yazan teminat/boyut/kaldıracın AYNISI.
 *  E4  Listedeki kimlikle iptal: kilit tam `marginUsd` kadar açılır.
 *  E5  `price` YALNIZ kendi bekleyen limit emrinde; dolmuş/iptal/piyasa emrinde yok,
 *      başkasının emri listede yok.
 *  E6  Açılış · düzenleme · iptal yanıtları bu alanları TAŞIMAZ (eskisiyle aynı küme).
 *
 * Mutasyon: tools/plan/kanit/mutasyon_acik_emir_lfa_odul.py
 */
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

jest.mock('../../src/features/leverage/data-provider/grid-feed.service', () => ({
  getCurrentPrice: jest.fn(),
  getQuotedPrice: jest.fn(),
}));

jest.mock('../../src/features/quest/quest.service', () => ({
  tickQuest: jest.fn().mockResolvedValue(undefined),
}));

import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../src/core/config/db';
import { getQuotedPrice } from '../../src/features/leverage/data-provider/grid-feed.service';
import {
  closeOrderHandler,
  createOrderHandler,
  editOrderHandler,
  getOrdersHandler,
} from '../../src/features/leverage/deployment/deployment.controller';
import * as deploymentService from '../../src/features/leverage/deployment/deployment.service';
import { getPositionsHandler } from '../../src/features/leverage/activeMission/activeMission.controller';
import { createPosition } from '../../src/features/leverage/activeMission/activeMission.service';
import { DeploymentWorker } from '../../src/workers/deployment.worker';
import { resetDatabase } from '../utils/resetDatabase';
import { iosOku, swiftAlanlari, swiftCozumHatalari } from '../utils/ios-sozlesmesi';

const ORDER = swiftAlanlari(iosOku('CryptoHighway/Model/Order.swift'), 'Order');

/** `OrderService.getOrders` — App Store 1.3 (build 397) ve 1.3.1 adayı aynı sorguyu yollar. */
const UYGULAMA_SORGUSU = { limit: '6', query: ['status==PENDING', 'mode==MARKET'] };

/** Yalnız LİSTEDE gelen alanlar. */
const LISTE_ALANLARI = ['leverage', 'marginUsd', 'price', 'sizeUsd'];

/** Açılış/düzenleme yanıtının bu işten ÖNCEKİ anahtar kümesi (`main` 8e6f78c'de ölçüldü). */
const EMIR_YANITI = [
  'baseEnergy',
  'canceledAt',
  'createdAt',
  'direction',
  'energyP1x',
  'fee',
  'id',
  'mode',
  'side',
  'source',
  'status',
  'symbol',
  'triggeredAt',
  'type',
  'userId',
];

const fiyat = getQuotedPrice as jest.Mock;
const fiyatYaz = (v: number) => fiyat.mockResolvedValue({ price: new Decimal(v), source: 'PROXY' });

let seq = 0;

/** Bakiye 10.000 P1X + crypto yuvasında KEYBOARD +9 (⇒ 10x). */
async function mkOyuncu(): Promise<string> {
  const id = `acikemir${String(++seq).padStart(3, '0')}`;
  await prisma.user.create({
    data: {
      id,
      username: id,
      email: `${id}@cryptohighway.com`,
      name: id,
      identities: {},
      provider: 'password',
      platform: 'IOS',
      isVerified: true,
      status: 'ACTIVE',
    },
  });
  const core = await prisma.memoryCore.create({
    data: { userId: id, p1xBalance: 10_000, strategyMode: 'BARBELL' },
  });
  await prisma.memoryCorePoolBalance.create({
    data: { memoryCoreId: core.id, pool: 'MAIN', p1xBalance: 10_000, p1xReserved: 0 },
  });
  const item = await prisma.item.upsert({
    where: { itemCode: 'KEYBOARD' },
    update: {},
    create: {
      name: 'Keyboard',
      imageUrl: 'https://example.test/kb.png',
      itemCode: 'KEYBOARD',
      consumable: false,
      description: 'fixture',
      status: 'ACTIVE',
    },
  });
  const userItem = await prisma.userItem.create({
    data: { userId: id, itemId: item.id, level: 9, quantity: 1 },
  });
  await prisma.userItemEquipment.create({
    data: { userId: id, userItemId: userItem.id, gameSlug: 'crypto', slot: 0 },
  });
  return id;
}

const kilitliP1x = async (userId: string) => {
  const core = await prisma.memoryCore.findUniqueOrThrow({
    where: { userId },
    include: { poolBalances: true },
  });
  return core.poolBalances.find(p => p.pool === 'MAIN')!.p1xReserved.toString();
};

/** Controller'ı sürer; gövde TELDEKİ hâliyle (JSON gidiş-dönüş) döner. */
async function sur(
  handler: (req: any, res: any, next: any) => Promise<void>,
  req: Record<string, unknown>,
): Promise<{ kod: number; govde: any }> {
  const out = { kod: 0, govde: undefined as any };
  const res: any = {
    status(kod: number) {
      out.kod = kod;
      return res;
    },
    json(govde: unknown) {
      out.govde = JSON.parse(JSON.stringify(govde));
      return res;
    },
  };
  await handler(req, res, (hata: unknown) => {
    throw hata;
  });
  return out;
}

const emirVer = (userId: string, govde: Record<string, unknown>) =>
  sur(createOrderHandler, {
    user: { uid: userId },
    headers: { 'x-side-semantics': '2' },
    body: { symbol: 'BTCUSDT', side: 'REINFORCE', mode: 'MARKET', baseEnergy: '250', ...govde },
  });
const limitVer = (userId: string) => emirVer(userId, { type: 'LIMIT', price: '59698.02' });
const liste = async (userId: string, query: Record<string, unknown> = UYGULAMA_SORGUSU) =>
  (await sur(getOrdersHandler, { user: { uid: userId }, query })).govde;

beforeAll(async () => {
  await resetDatabase();
}, 120000);

beforeEach(() => fiyatYaz(60_000));

afterAll(async () => {
  delete process.env.GRID_STREAM_ENABLED;
  await prisma.$disconnect();
});

describe('açık emirler listesi — uygulamanın Order modeli', () => {
  it('🔴 VAKUM: Order.swift gerçekten okundu', () => {
    const zorunlu = ORDER.filter(a => !a.istegeBagli).map(a => a.ad);
    expect(zorunlu).toEqual(expect.arrayContaining(['id', 'marginUsd', 'sizeUsd', 'createdAt']));
    expect(ORDER).toContainEqual({ ad: 'leverage', tip: 'Int', istegeBagli: true });
    expect(ORDER).toContainEqual({ ad: 'price', tip: 'String', istegeBagli: true });
  });

  it('🔴 E1 — bekleyen limit emri uygulamanın kendi modeliyle ÇÖZÜLÜR', async () => {
    const u = await mkOyuncu();
    await limitVer(u);

    const yanit = await liste(u);
    expect(yanit.data).toHaveLength(1);
    expect(swiftCozumHatalari(ORDER, yanit.data[0])).toEqual([]);
    // Kartın okuduğu dört sayı İSTEĞE BAĞLI olsa da gelir ("—" değil).
    for (const alan of LISTE_ALANLARI) expect(yanit.data[0]).toHaveProperty(alan);
  });

  it('🔴 E2 — sayılar sunucunun hesabı: kilitli P1X · teminat × kaldıraç · yazılan limit', async () => {
    const u = await mkOyuncu();
    await limitVer(u);

    const [emir] = (await liste(u)).data;
    expect(emir.marginUsd).toBe('250');
    expect(emir.marginUsd).toBe(await kilitliP1x(u));
    expect(emir.leverage).toBe(10);
    expect(emir.sizeUsd).toBe('2500');
    expect(emir.price).toBe('59698.02');
  });

  it('🔴 E3 — emir dolunca açılan pozisyon, listede yazanın AYNISI', async () => {
    const u = await mkOyuncu();
    await limitVer(u);
    const [emir] = (await liste(u)).data;

    fiyatYaz(59_000); // Long limit: fiyat limitin ALTINA inince dolar
    const isci = new DeploymentWorker({
      prisma,
      logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
      publisher: { publish: jest.fn().mockResolvedValue(1) },
      subscriber: { subscribe: jest.fn(), unsubscribe: jest.fn() },
      createPosition,
      publishPositionCreated: jest.fn(),
    } as never);
    await isci.start();
    await (isci as unknown as { pollPrices: () => Promise<void> }).pollPrices();
    await isci.stop();

    const { govde } = await sur(getPositionsHandler, { user: { uid: u }, query: {} });
    expect(govde.data).toHaveLength(1);
    const [pozisyon] = govde.data;
    expect(pozisyon.orderId).toBe(emir.id);
    for (const alan of ['marginUsd', 'sizeUsd', 'leverage', 'direction']) {
      expect([alan, emir[alan]]).toEqual([alan, pozisyon[alan]]);
    }
    expect((await liste(u)).data).toEqual([]); // dolan emir açık emirlerden düştü
  }, 60000);

  it('🔴 E4 — listedeki kimlikle iptal: kilit tam `marginUsd` kadar açılır', async () => {
    const u = await mkOyuncu();
    await limitVer(u);
    const [emir] = (await liste(u)).data;
    expect(await kilitliP1x(u)).toBe(emir.marginUsd);

    const { govde } = await sur(closeOrderHandler, { user: { uid: u }, params: { id: emir.id } });
    expect(govde.data).toEqual({ id: emir.id, status: 'CANCELED' });
    expect(await kilitliP1x(u)).toBe('0');
    expect((await liste(u)).data).toEqual([]);
  });

  it('🔴 E5 — limit fiyatı YALNIZ kendi BEKLEYEN limit emrinde', async () => {
    const u = await mkOyuncu();
    const yabanci = await mkOyuncu();
    await limitVer(yabanci);
    const iptal = (await limitVer(u)).govde.data.id;
    await sur(closeOrderHandler, { user: { uid: u }, params: { id: iptal } });
    const piyasa = (await emirVer(u, { type: 'MARKET' })).govde.data.id;
    const bekleyen = (await limitVer(u)).govde.data.id;

    const { data } = await liste(u, {});
    expect(data.map((e: any) => e.id).sort()).toEqual([iptal, piyasa, bekleyen].sort());
    expect(data.filter((e: any) => 'price' in e).map((e: any) => e.id)).toEqual([bekleyen]);
    // Geçmiş satırları da aynı modelle çözülür — tek bozuk satır listeyi düşürürdü.
    for (const satir of data) expect(swiftCozumHatalari(ORDER, satir)).toEqual([]);
  });

  it('🔒 E6 — açılış · düzenleme · iptal yanıtları eskisiyle aynı', async () => {
    const u = await mkOyuncu();
    const acilis = (await limitVer(u)).govde.data;
    expect(Object.keys(acilis).sort()).toEqual(EMIR_YANITI);

    // Düzenleme kapısı uygulamada kapalı (`FeatureGate.orderTpSlEnabled`) ve servis
    // boş gövdeyle 500 döner — ölçülen yanıtın ŞEKLİDİR, satır DB'den verilir.
    const kimlik = { user: { uid: u }, params: { id: acilis.id } };
    const satir = await prisma.deployment.findUniqueOrThrow({ where: { id: acilis.id } });
    const duzenle = jest.spyOn(deploymentService, 'editOrder').mockResolvedValueOnce(satir);
    const duzenleme = (await sur(editOrderHandler, kimlik)).govde.data;
    duzenle.mockRestore();
    expect(duzenleme).toEqual(acilis);

    const kapanis = (await sur(closeOrderHandler, kimlik)).govde.data;
    expect(kapanis).toEqual({ id: acilis.id, status: 'CANCELED' });
  });
});
