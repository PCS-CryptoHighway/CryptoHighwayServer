/**
 * TH-4 (b) · POZİSYON ANINDA AÇILIR — `POST /processing-queue` cevabı,
 * dolan emrin açtığı pozisyonu `/active-intel` satırının AYNISI olarak taşır.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NE PİNLENİYOR (gerçek controller'lar · gerçek DB · tel = JSON gidiş-dönüş)
 *
 *   P1  MARKET dolunca `data.position` ≡ o an `/active-intel`'in döndürdüğü
 *       satır — AYNI temizleyici (`sanitizeMission`) VE aynı canlı PnL
 *       katmanı (`getActiveMissionsWithPnl`). Fiyat dolumdan sonra 100→110
 *       oynatılır: PnL katmanı atlanırsa `pnlUsd` "0" kalır ve kırmızı yanar.
 *   P2  Emrin alanları DEĞİŞMEZ: `data` − `position` ≡ `/processing-queue`
 *       listesindeki aynı emrin `sanitizeDeployment` alanları (liste ayrıca
 *       dört alan taşır — bkz. `YALNIZ_LISTEDE`); tek yeni anahtar `position`.
 *   P3  Dolmamış emir (LIMIT ⇒ PENDING): `position` anahtarı HİÇ yok (null da
 *       değil) ve cevap eskisiyle birebir.
 *   P4  Pozisyon okuması düşerse emir YİNE 201 döner; alan atlanır. Para
 *       hareketi commit edilmiş bir emri cevap süsü yüzünden 500'e çevirmek
 *       "açılmadı" deyip pozisyonu açık bırakmaktır. (P4: okumadan SONRAKİ
 *       katman beklenmedik biçimde fırlatır — fiyat hatası DEĞİL, bkz. P7.)
 *   P4b Aynısı, düşen şey satırın VERİTABANI okumasıyken (`findFirst`
 *       reddedilir). try/catch'in üretimde fiilen koruduğu okuma budur;
 *       okuma try'ın dışına taşınırsa yalnız bu test kırmızı yanar.
 *   P5  `acilanPozisyonSatiri` yalnız listede GÖRÜNECEK satırı döner:
 *       kapanmış · başkasının · sinyal satırı dönmez; dolmamış emirde DB'ye
 *       hiç gidilmez.
 *   P6  Satır BU emrin satırıdır (`orderId`). Aynı oyuncunun iki açık
 *       pozisyonu varken (kademeli giriş meşru) ikinci cevap ikinci emrin
 *       satırını taşır, eskisini değil. P1'in tek satırlı fikstürü bunu
 *       ısıramaz (onarım 2026-12-03: `orderId` süzgeci sökülünce 10/10 yeşil
 *       kalıyordu). Sıradan bağımsız sonda: iki emir ayrı ayrı sorulur.
 *   P7  Fiyat cevap anında okunamazsa (fırlatır ya da FALLBACK yer tutucu)
 *       alan YİNE gelir: PnL katmanı fiyat sorununu kendi içinde yutar,
 *       `pnlUsd` veritabanındaki değerdir ("0") ve liste satırıyla aynıdır.
 *       (Onarım: rapor + yorum "fiyat künyesi düşerse alan yok" diyordu.)
 *
 * Kapsam itirafı: iOS'un satırı gerçekten listeye eklediği BU depoda ölçülmez
 * (istemci işi, TH-4 a); burası yalnız sözleşmeyi çiviler.
 *
 * Mutasyon kanıtı: tools/plan/kanit/mutasyon_pozisyon_acilis.py
 *   (ham çıktı: tools/plan/kanit/pozisyon-acilis-mutasyon-2026-12-03.txt —
 *    16/16 mutasyon beklenen testte kırmızı, yorum kontrolü yeşil; ilk
 *    karne 10/10 idi, onarımda M11–M16 eklendi — eski karne git'te 06e60ec).
 */

// ── Dış dünya: bu suite'in ölçtüğü şey değil (leverage.wallet-flow kalıbı) ──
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
import { publisher } from '../../src/core/config/redis';
import { getQuotedPrice } from '../../src/features/leverage/data-provider/grid-feed.service';
import {
  createOrderHandler,
  getOrdersHandler,
} from '../../src/features/leverage/deployment/deployment.controller';
import { getPositionsHandler } from '../../src/features/leverage/activeMission/activeMission.controller';
import { acilanPozisyonSatiri } from '../../src/features/leverage/deployment/acilan-pozisyon';
import * as activeMissionService from '../../src/features/leverage/activeMission/activeMission.service';

const mockedQuoted = getQuotedPrice as jest.Mock;
const mockedPublish = publisher.publish as unknown as jest.Mock;

const D = (v: number | string) => new Decimal(v);

/** Canlı fiyat — testin kendisi oynatır (zamanlamaya bırakılmaz). */
let fiyat = 100;

let seq = 0;
const uid = (tag: string) => `acp${String(++seq).padStart(3, '0')}${tag}`.slice(0, 40);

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

/** BARBELL + MAIN havuzu (bakiye 10.000 ⇒ tavan 1.000) + crypto yuvasında KEYBOARD (+9 ⇒ 10x). */
async function mkOyuncu(tag: string): Promise<string> {
  const userId = await mkUser(tag);
  const core = await prisma.memoryCore.create({
    data: { userId, p1xBalance: 10_000, strategyMode: 'BARBELL' },
  });
  await prisma.memoryCorePoolBalance.create({
    data: { memoryCoreId: core.id, pool: 'MAIN', p1xBalance: 10_000, p1xReserved: 0 },
  });
  // `itemCode` şemada tekil — katalogda TEK klavye, her oyuncu kendi kopyasını kuşanır.
  const item = await prisma.item.upsert({
    where: { itemCode: 'KEYBOARD' },
    update: {},
    create: {
      name: 'KB acilis-cevabi',
      imageUrl: 'https://example.com/kb.png',
      itemCode: 'KEYBOARD',
      consumable: false,
      description: 'acilis cevabi fixture keyboard',
      status: 'ACTIVE',
    },
  });
  const userItem = await prisma.userItem.create({
    data: { userId, itemId: item.id, level: 9, quantity: 1 },
  });
  await prisma.userItemEquipment.create({
    data: { userId, userItemId: userItem.id, gameSlug: 'crypto', slot: 0 },
  });
  return userId;
}

type Yanit = { statusKodu: number; govde: any; next: jest.Mock };

/** Controller'ı gerçek imzasıyla sürer; gövde TELDEKİ hâliyle (JSON gidiş-dönüş) döner. */
async function sur(
  handler: (req: any, res: any, next: any) => Promise<void>,
  req: Record<string, unknown>,
): Promise<Yanit> {
  const out: Yanit = { statusKodu: 0, govde: undefined, next: jest.fn() };
  const res: any = {
    status(kod: number) {
      out.statusKodu = kod;
      return res;
    },
    json(govde: unknown) {
      out.govde = JSON.parse(JSON.stringify(govde));
      return res;
    },
    send() {
      return res;
    },
  };
  await handler(req, res, out.next);
  return out;
}

const ac = (userId: string, govde: Record<string, unknown>) =>
  sur(createOrderHandler, {
    user: { uid: userId },
    headers: { 'x-side-semantics': '2' },
    body: { symbol: 'BTCUSD', mode: 'MARKET', baseEnergy: '100', ...govde },
  });

const pozisyonListesi = (userId: string) =>
  sur(getPositionsHandler, { user: { uid: userId }, query: {} });

/**
 * Listedeki emir, AÇILIŞ CEVABIYLA ORTAK alanlarıyla. Liste (2026-12-03) uygulamanın
 * `Order` modeli için dört alan daha taşır; açılış cevabı onları TAŞIMAZ — taşırsa
 * aşağıdaki eşitlikler kırmızı yanar. Dört alanın nöbeti: `acik-emir-ios-sozlesmesi`.
 */
const YALNIZ_LISTEDE = ['marginUsd', 'sizeUsd', 'leverage', 'price'];
const emirListesi = async (userId: string) => {
  const y = await sur(getOrdersHandler, { user: { uid: userId }, query: {} });
  y.govde.data = y.govde.data.map((emir: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(emir).filter(([alan]) => !YALNIZ_LISTEDE.includes(alan))),
  );
  return y;
};

beforeEach(() => {
  fiyat = 100;
  mockedQuoted.mockImplementation(async () => ({ price: D(fiyat), source: 'PROXY' }));
  // Pozisyon commit edildikten SONRA, cevap kurulmadan ÖNCE yayınlanır
  // (`deployment.service › createOrder`). Fiyat tam o an 110'a çıkar ⇒ dolum
  // 100'den olur, cevap ve liste 110'u görür. Senkron: zamanlamaya bırakılmaz.
  mockedPublish.mockImplementation((kanal: string) => {
    if (kanal === 'activeMissions:change') fiyat = 110;
    return Promise.resolve(1);
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

// ─────────────────────────────────────────────────────────────────────────────
describe('P1 — MARKET dolunca data.position ≡ /active-intel satırı', () => {
  it('Long (REINFORCE): satır listedekiyle BİREBİR aynı — temizleyici + canlı PnL', async () => {
    const u = await mkOyuncu('long');

    const y = await ac(u, { side: 'REINFORCE', type: 'MARKET' });
    expect(y.next).not.toHaveBeenCalled();
    expect(y.statusKodu).toBe(201);
    expect(y.govde.data.status).toBe('FILLED');

    const liste = await pozisyonListesi(u);
    expect(liste.govde.data).toHaveLength(1);
    expect(y.govde.data.position).toEqual(liste.govde.data[0]);

    // VAKUM — "ikisi de boş/aynı yanlış" olamaz: satır gerçekten bu emrin
    // pozisyonu, tel şekli dolu, canlı PnL katmanı gerçekten koştu.
    const db = await prisma.activeMission.findFirstOrThrow({ where: { userId: u } });
    expect(y.govde.data.position.id).toBe(db.id);
    expect(y.govde.data.position.orderId).toBe(y.govde.data.id);
    expect(y.govde.data.position.entryPrice).toBe('100');
    expect(y.govde.data.position.marginUsd).toBe('100');
    expect(y.govde.data.position.leverage).toBe(10);
    expect(y.govde.data.position.direction).toBe('LONG');
    expect(y.govde.data.position.pnlUsd).toBe('100'); // (110−100)/100 × 1000
    expect(y.govde.data.position.tpSlBand).not.toBeNull();
    // İç kolonlar telde YOK (aynı temizleyici).
    for (const ic of ['powerMultiplier', 'deploymentIndex', 'failureThreshold', 'takeProfit', 'stopLoss']) {
      expect(y.govde.data.position).not.toHaveProperty(ic);
    }
  });

  it('Short (ATTACK): aynı kural — donuk `side` + doğru `direction` listedekiyle aynı', async () => {
    const u = await mkOyuncu('short');

    const y = await ac(u, { side: 'ATTACK', type: 'MARKET' });
    expect(y.statusKodu).toBe(201);

    const liste = await pozisyonListesi(u);
    expect(liste.govde.data).toHaveLength(1);
    expect(y.govde.data.position).toEqual(liste.govde.data[0]);
    expect(y.govde.data.position.side).toBe('LONG'); // DONUK tel kelimesi (ATTACK → "LONG")
    expect(y.govde.data.position.direction).toBe('SHORT');
    expect(y.govde.data.position.pnlUsd).toBe('-100');
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('P2 — emrin alanları DEĞİŞMEZ; tek yeni anahtar `position`', () => {
  it('data − position ≡ /processing-queue listesindeki aynı emir', async () => {
    const u = await mkOyuncu('alan');

    const y = await ac(u, { side: 'REINFORCE', type: 'MARKET' });
    const emirler = await emirListesi(u);
    expect(emirler.govde.data).toHaveLength(1);
    const listedeki = emirler.govde.data[0];

    const { position, ...emir } = y.govde.data;
    expect(position).toBeDefined(); // vakum: gerçekten pozisyonlu cevap
    expect(emir).toEqual(listedeki);
    expect(Object.keys(y.govde.data).filter(k => !(k in listedeki))).toEqual(['position']);
    // Emrin kendi kimliği/durumu pozisyonunkiyle EZİLMEDİ.
    expect(y.govde.data.id).toBe(listedeki.id);
    expect(y.govde.data.id).not.toBe(position.id);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('P3 — dolmamış emir: `position` anahtarı HİÇ yok', () => {
  it('LIMIT (PENDING): alan yok, null da değil; cevap eskisiyle birebir', async () => {
    const u = await mkOyuncu('limit');

    const y = await ac(u, { side: 'REINFORCE', type: 'LIMIT', price: '90' });
    expect(y.next).not.toHaveBeenCalled();
    expect(y.statusKodu).toBe(201);
    expect(y.govde.data.status).toBe('PENDING');
    expect('position' in y.govde.data).toBe(false);

    const emirler = await emirListesi(u);
    expect(y.govde.data).toEqual(emirler.govde.data[0]);
    // Gerçekten pozisyon açılmadı (dolum worker'da, sonra).
    expect(await prisma.activeMission.count({ where: { userId: u } })).toBe(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('P4 — pozisyon okuması düşerse emir YİNE başarılı', () => {
  // DİKKAT (onarım 2026-12-03): fiyat hataları bu katmandan ÇIKMAZ —
  // `measuredPriceMap` onları yutar ve alan yine gelir (P7). Burada taklit
  // edilen, satır okunduktan SONRA gelen beklenmedik bir hatadır (bugün
  // üretimde bilinen bir yolu yok); gelirse emir yine başarılı kalmalı.
  it('canlı PnL katmanı patlar ⇒ 201, `position` yok, emir alanları aynı, pozisyon açık', async () => {
    const u = await mkOyuncu('dusus');
    const patlat = jest
      .spyOn(activeMissionService, 'getActiveMissionsWithPnl')
      .mockRejectedValueOnce(new Error('sim: PnL katmanında beklenmedik hata'));

    const y = await ac(u, { side: 'REINFORCE', type: 'MARKET' });
    const patlamaSayisi = patlat.mock.calls.length;
    patlat.mockRestore();
    // vakum: düşüş GERÇEKTEN açılış cevabının yolunda tetiklendi
    expect(patlamaSayisi).toBe(1);
    expect(y.next).not.toHaveBeenCalled();
    expect(y.statusKodu).toBe(201);
    expect(y.govde.data.status).toBe('FILLED');
    expect('position' in y.govde.data).toBe(false);

    const emirler = await emirListesi(u);
    expect(y.govde.data).toEqual(emirler.govde.data[0]);
    // Para hareketi gerçekleşti: pozisyon AÇIK (cevap süsü onu geri almaz).
    expect(await prisma.activeMission.count({ where: { userId: u, status: 'OPEN' } })).toBe(1);
  });

  // P4b — try/catch'in ÜRETİMDE fiilen koruduğu tek okuma budur: fiyat
  // sorunları PnL katmanının İÇİNDE yutulur (P7), satır okuması yutulmaz.
  // Okuma try'ın dışına taşınırsa commit edilmiş emir 500 döner — P4 bunu
  // GÖRMEZ (o, okumadan SONRAKİ katmanı patlatır).
  it('satırın veritabanı okuması (findFirst) reddedilir ⇒ 201, `position` yok, emir alanları aynı, pozisyon açık', async () => {
    const u = await mkOyuncu('dbdusus');
    const oku = jest
      .spyOn(prisma.activeMission, 'findFirst')
      .mockRejectedValueOnce(new Error('sim: veritabanı okuması düştü'));
    let y: Yanit;
    let cagrilar: unknown[][];
    try {
      y = await ac(u, { side: 'REINFORCE', type: 'MARKET' });
      cagrilar = oku.mock.calls.map(c => [...c]);
    } finally {
      oku.mockRestore();
    }
    expect(y.next).not.toHaveBeenCalled();
    expect(y.statusKodu).toBe(201);
    expect(y.govde.data.status).toBe('FILLED');
    expect('position' in y.govde.data).toBe(false);
    // vakum: reddedilen okuma GERÇEKTEN açılış cevabının okumasıydı (BU emir).
    expect(cagrilar).toHaveLength(1);
    expect((cagrilar[0][0] as { where: { orderId: string } }).where.orderId).toBe(y.govde.data.id);

    const emirler = await emirListesi(u);
    expect(y.govde.data).toEqual(emirler.govde.data[0]);
    // Para hareketi gerçekleşti: pozisyon AÇIK.
    expect(await prisma.activeMission.count({ where: { userId: u, status: 'OPEN' } })).toBe(1);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('P5 — acilanPozisyonSatiri yalnız listede GÖRÜNECEK satırı döner', () => {
  const mkEmir = (userId: string, status: 'FILLED' | 'PENDING' = 'FILLED') =>
    prisma.deployment.create({
      data: {
        userId,
        symbol: 'BTCUSD',
        side: 'REINFORCE',
        type: 'MARKET',
        status,
        baseEnergy: D(100),
        energyP1x: D(1_000),
        powerMultiplier: 10,
        filledPrice: status === 'FILLED' ? D(100) : null,
        mode: 'MARKET',
        source: 'MARKETPLACE',
      },
    });

  const mkSatir = (
    userId: string,
    orderId: string,
    patch: Partial<{ status: 'OPEN' | 'CLOSED'; source: 'MARKETPLACE' | 'MISSION' }> = {},
  ) =>
    prisma.activeMission.create({
      data: {
        orderId,
        userId,
        symbol: 'BTCUSD',
        side: 'REINFORCE',
        powerMultiplier: 10,
        deploymentIndex: D(100),
        energyP1x: D(1_000),
        baseEnergy: D(100),
        status: patch.status ?? 'OPEN',
        mode: 'MARKET',
        source: patch.source ?? 'MARKETPLACE',
      },
    });

  const tel = (v: unknown) => JSON.parse(JSON.stringify(v));

  it('OPEN + kendi + MARKETPLACE ⇒ /active-intel satırının aynısı', async () => {
    const u = await mkUser('gorunur');
    const emir = await mkEmir(u);
    const satir = await mkSatir(u, emir.id);

    const sonuc = await acilanPozisyonSatiri(emir, u);
    const liste = await pozisyonListesi(u);
    expect(liste.govde.data).toHaveLength(1);
    expect(tel(sonuc)).toEqual(liste.govde.data[0]);
    expect(tel(sonuc).id).toBe(satir.id);
  });

  it('kapanmış satır (arada likidasyon/toplu kapanış) ⇒ undefined', async () => {
    const u = await mkUser('kapali');
    const emir = await mkEmir(u);
    await mkSatir(u, emir.id, { status: 'CLOSED' });

    expect(await acilanPozisyonSatiri(emir, u)).toBeUndefined();
  });

  it('başkasının satırı ⇒ undefined', async () => {
    const sahip = await mkUser('sahip');
    const yabanci = await mkUser('yabanci');
    const emir = await mkEmir(sahip);
    await mkSatir(sahip, emir.id);

    expect(await acilanPozisyonSatiri(emir, yabanci)).toBeUndefined();
    // vakum: sahibine dönüyor
    expect(await acilanPozisyonSatiri(emir, sahip)).toBeDefined();
  });

  it('sinyal (MISSION) satırı — /active-intel onu gizler ⇒ undefined', async () => {
    const u = await mkUser('sinyal');
    const emir = await mkEmir(u);
    await mkSatir(u, emir.id, { source: 'MISSION' });

    expect(await acilanPozisyonSatiri(emir, u)).toBeUndefined();
  });

  it("dolmamış emir (PENDING) ⇒ undefined ve DB'ye HİÇ gidilmez", async () => {
    const u = await mkUser('bekleyen');
    const emir = await mkEmir(u, 'PENDING');
    const oku = jest.spyOn(prisma.activeMission, 'findFirst');
    try {
      expect(await acilanPozisyonSatiri(emir, u)).toBeUndefined();
      expect(oku).not.toHaveBeenCalled();
      // vakum: casus gerçekten bağlı — dolan emirde aynı okuma SAYILIR
      await acilanPozisyonSatiri({ id: emir.id, status: 'FILLED' }, u);
      expect(oku).toHaveBeenCalledTimes(1);
    } finally {
      oku.mockRestore();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('P6 — iki açık pozisyonlu oyuncu: satır BU emrin satırıdır', () => {
  it('iki açık pozisyon: ikinci cevap BU emrin pozisyonunu taşır (eskisini değil)', async () => {
    // Elle ticarette kademeli giriş meşrudur (tek-acik-pozisyon nöbeti):
    // aynı oyuncu aynı sembolde ikinci MARKET emrini açar.
    const u = await mkOyuncu('kademe');

    const ilk = await ac(u, { side: 'REINFORCE', type: 'MARKET' });
    expect(ilk.statusKodu).toBe(201);
    expect(ilk.govde.data.position.orderId).toBe(ilk.govde.data.id);

    const ikinci = await ac(u, { side: 'REINFORCE', type: 'MARKET' });
    expect(ikinci.next).not.toHaveBeenCalled();
    expect(ikinci.statusKodu).toBe(201);
    expect(ikinci.govde.data.status).toBe('FILLED');
    // vakum: oyuncunun gerçekten İKİ açık pozisyonu var (tek satırlı fikstür
    // bu kuralı ısıramaz — P1'in `orderId` satırı orada her durumda geçer).
    expect(await prisma.activeMission.count({ where: { userId: u, status: 'OPEN' } })).toBe(2);

    // Ana kural: ikinci cevabın satırı İKİNCİ emrin satırı.
    expect(ikinci.govde.data.position.orderId).toBe(ikinci.govde.data.id);
    expect(ikinci.govde.data.position.id).not.toBe(ilk.govde.data.position.id);
    // …ve o an listenin AYNI kimlikli satırıyla birebir aynı.
    const liste = await pozisyonListesi(u);
    expect(liste.govde.data).toHaveLength(2);
    const listedeki = liste.govde.data.find(
      (p: { id: string }) => p.id === ikinci.govde.data.position.id,
    );
    expect(listedeki).toBeDefined();
    expect(ikinci.govde.data.position).toEqual(listedeki);

    // SIRADAN BAĞIMSIZ SONDA — yukarıdaki iddia, `orderId` süzgeci sökülünce
    // veritabanının satırı HANGİ sırayla verdiğine bağlı kalır (yeni satırı
    // önce verirse mutasyon yeşil kalır; "en yeni açık pozisyon" uygulaması
    // da ikinci cevapta doğru görünür). Her iki emri ayrı ayrı sormak sırayı
    // devreden çıkarır: süzgeçsiz sorgu iki soruya AYNI satırı verir ⇒ biri
    // mutlaka yanlış satırla döner.
    const satirIlk = await acilanPozisyonSatiri({ id: ilk.govde.data.id, status: 'FILLED' }, u);
    const satirIkinci = await acilanPozisyonSatiri(
      { id: ikinci.govde.data.id, status: 'FILLED' },
      u,
    );
    expect(satirIlk?.id).toBe(ilk.govde.data.position.id);
    expect(satirIlk?.orderId).toBe(ilk.govde.data.id);
    expect(satirIkinci?.id).toBe(ikinci.govde.data.position.id);
    expect(satirIkinci?.orderId).toBe(ikinci.govde.data.id);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
describe('P7 — fiyat cevap anında okunamazsa alan YİNE gelir (pnlUsd = DB değeri)', () => {
  // Onarım (2026-12-03): rapor + yardımcının başlık yorumu "fiyat künyesi
  // düşerse alan yok" diyordu — YANLIŞTI. `measuredPriceMap` fiyat hatasını
  // ve FALLBACK yer tutucusunu kendi içinde yutar; satır olduğu gibi döner.
  // Dolum ölçülmüş fiyattan olur (100); fiyat TAM yayın anında — commit'ten
  // sonra, cevap kurulmadan önce — kararır. Senkron: zamanlamaya bırakılmaz.
  const karartmalar: Array<[string, () => void]> = [
    [
      'fiyat okuması fırlatır',
      () => mockedQuoted.mockRejectedValue(new Error('sim: fiyat beslemesi yok')),
    ],
    [
      'fiyat yer tutucu (FALLBACK)',
      // Yer tutucu GERÇEK görünen bir sayıdır (BTC 50.000): PnL katmanı onu
      // kullansaydı açılış cevabında devasa sahte kâr görünürdü.
      () => mockedQuoted.mockResolvedValue({ price: D(50_000), source: 'FALLBACK' }),
    ],
  ];

  it.each(karartmalar)(
    '%s ⇒ 201, position VAR, pnlUsd DB değeri ("0"), liste satırıyla aynı',
    async (_ad, karart) => {
      const u = await mkOyuncu('karanlik');
      let karanlikOncesiOkuma = -1;
      mockedPublish.mockImplementation((kanal: string) => {
        if (kanal === 'activeMissions:change') {
          karart();
          karanlikOncesiOkuma = mockedQuoted.mock.calls.length;
        }
        return Promise.resolve(1);
      });

      const y = await ac(u, { side: 'REINFORCE', type: 'MARKET' });
      expect(y.next).not.toHaveBeenCalled();
      expect(y.statusKodu).toBe(201);
      expect(y.govde.data.status).toBe('FILLED');
      // vakum: dolum ölçülmüş fiyattan oldu VE cevabın PnL katmanı fiyatı
      // gerçekten KARANLIKTA okumaya çalıştı (katman atlanırsa okuma olmaz).
      expect(karanlikOncesiOkuma).toBeGreaterThanOrEqual(1);
      expect(mockedQuoted.mock.calls.length).toBeGreaterThan(karanlikOncesiOkuma);

      // Alan GELİR: düşen şey satır okuması değil, yalnız fiyat.
      expect('position' in y.govde.data).toBe(true);
      const pos = y.govde.data.position;
      expect(pos.orderId).toBe(y.govde.data.id);
      expect(pos.entryPrice).toBe('100');
      expect(pos.pnlUsd).toBe('0'); // veritabanındaki değer (craftedP1x @default(0))
      expect(pos.tpSlBand).not.toBeNull();

      // Liste de aynı anda AYNI satırı basar — davranış tutarlı.
      const liste = await pozisyonListesi(u);
      expect(liste.govde.data).toHaveLength(1);
      expect(pos).toEqual(liste.govde.data[0]);
    },
  );
});
