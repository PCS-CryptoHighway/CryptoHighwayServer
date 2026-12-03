/**
 * POZİSYON PARASI YARIŞTA DA KORUNUR (2026-12-03)
 *
 * ═══ KAPATILAN KUSUR ════════════════════════════════════════════════════
 * Kapanış, satırı KİLİTSİZ okuyordu. O arada commit'lenen hasadı (`settledP1x`) görmüyor, aynı kârı ikinci kez
 * ödüyordu. Üstelik hasat "pozisyon → cüzdan", kapanış "cüzdan → pozisyon" sırasıyla kilitliyordu: iki işlem
 * birbirini bekliyor, veritabanı birini düşürüyor, oyuncu 500 görüyordu. 250'şer denemede ölçülen taban:
 *   hasat × TP 36 yanlış bakiye + 87 adet 500 · × elle 38 + 96 · × likidasyon 107 + 38 · × hepsini-kapat 73 + 0.
 * Sinyal pozisyonunu büyütme de satırı kilitsiz okuyup yalnız `id` ile yazıyordu: kapanmış pozisyona eklenen ya da
 * ikinci basışın ezdiği 1.000 P1X yanıyordu (× toplu kapanış 67 + 97 · × TP 145 · büyütme × büyütme 124).
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ═════════════════════════════════════════════════
 * Her senaryoda oyuncu 10.000 P1X + 1.000 teminatla başlar, pozisyonda 500 kâr vardır. Hangi işlem önce gelirse
 * gelsin, sonunda her şey kapanınca bakiye TAM 11.500'dür ve yarışı kaybeden 500 (INTERNAL_ERROR) almaz.
 *
 * Yarış gerçekten koşar (iki eşzamanlı işlem, çok tekrar): `YARIS_N=250` ile ölçüm, varsayılan 40 ile nöbet.
 * Rastlantıya bırakılmayan iki kurulum ayrıca vardır: hasat, kapanışın tam ortasında biter.
 *
 * KİLİT SIRASI hesap silmeyi, emir açılışını ve UYGULA'yı da bağlar (aynı gün, ikinci inceleme): silme kapanışla
 * çakışınca hesap SİLİNMİYORDU (× hasat 250 denemede 98), iki eşzamanlı emir %10 risk tavanını 80/80 aşıyordu, ikinci
 * UYGULA sermayenin %90'ı yerine %99,7'ye kadarını bağlıyordu.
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

// Yüzlerce koşu, binlerce günlük satırı: çıktı okunur kalsın.
jest.mock('../../src/core/config/logger', () => ({
  __esModule: true,
  default: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
}));

jest.mock('../../src/core/config/redis', () => ({
  __esModule: true,
  default: { get: jest.fn(), set: jest.fn(), del: jest.fn(), isOpen: false },
  redisOptions: { url: 'redis://localhost:6379' },
  publisher: { publish: jest.fn().mockResolvedValue(1), setEx: jest.fn().mockResolvedValue('OK') },
  subscriber: { subscribe: jest.fn().mockResolvedValue(undefined), unsubscribe: jest.fn().mockResolvedValue(undefined) },
}));

jest.mock('../../src/features/notification/notification.queue', () => ({
  NOTIFICATION_QUEUE_NAME: 'notification-event-queue',
  notificationQueue: { add: jest.fn().mockResolvedValue(undefined) },
  sendNotificationEvent: jest.fn().mockResolvedValue(undefined),
  sendNotificationEventBulk: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../src/features/leaderboard/leaderboard.queue', () => ({
  LEADERBOARD_QUEUE_NAME: 'leaderboard_entry',
  leaderboardQueue: { add: jest.fn().mockResolvedValue(undefined), addBulk: jest.fn().mockResolvedValue(undefined) },
}));

jest.mock('../../src/features/leverage/data-provider/grid-feed.service', () => ({
  getCurrentPrice: jest.fn(),
  getQuotedPrice: jest.fn(),
}));

jest.mock('../../src/features/mission/mission.progress.service', () => ({
  recordActivity: jest.fn().mockResolvedValue(undefined),
  getProgress: jest.fn(),
}));

jest.mock('../../src/features/tme/tme.service', () => ({
  tickTme: jest.fn().mockResolvedValue(undefined),
  openStandAttempt: jest.fn().mockResolvedValue(undefined),
  rollTmeDays: jest.fn().mockResolvedValue({ processed: 0, skipped: false }),
  isMovementCloseReason: (r: unknown) => r === 'MANUAL',
}));

import { DeploymentSource } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../src/core/config/db';
import { resetDatabase } from '../utils/resetDatabase';
import { getQuotedPrice } from '../../src/features/leverage/data-provider/grid-feed.service';
import { setSecureContext } from '../../src/core/config/context';
import { depositFunds } from '../../src/features/memoryCore/memoryCore.service';
import { computeTargetForUser } from '../../src/features/mission/mission.cycle.service';
import { increaseMissionEnergy } from '../../src/features/mission/mission.service';
import {
  closeActiveMission,
  closeAllActiveMissions,
  harvestOpenProfits,
} from '../../src/features/leverage/activeMission/activeMission.service';
import { createOrder } from '../../src/features/leverage/deployment/deployment.service';
import { pruneGuestUser } from '../../src/features/user/guest-prune.service';
import { deleteUser } from '../../src/features/user/user.service';

const N = Number(process.env.YARIS_N || 40);
const kunye = getQuotedPrice as unknown as jest.Mock;
const bekle = (ms: number) => new Promise(r => setTimeout(r, ms));

let sira = 0;
/** 10.000 P1X bakiye + 40.000'den açılmış 1.000 P1X teminatlı 1x LONG. 60.000'de kâr tam 500. */
async function kur(source: DeploymentSource) {
  const id = `ppy${String(++sira).padStart(5, '0')}${Date.now()}`;
  await prisma.user.create({
    data: {
      id, username: id, email: `${id}@cryptohighway.com`, name: id, identities: {},
      provider: 'password', platform: 'IOS', isVerified: true, status: 'ACTIVE',
    },
  });
  const core = await prisma.memoryCore.create({ data: { userId: id, p1xBalance: 10_000, strategyMode: 'BARBELL' } });
  await prisma.memoryCorePoolBalance.create({ data: { memoryCoreId: core.id, pool: 'MAIN', p1xBalance: 10_000, p1xReserved: 0 } });
  const cycle = await prisma.missionCycle.create({ data: { signalHash: `h-${id}`, startSignalId: `s-${id}`, startedAt: new Date() } });
  const session = await prisma.userMissionSession.create({
    data: { userId: id, cycleId: cycle.id, playerEntryAt: new Date(), officialEntryAt: new Date(), lastSeenSignalId: `s-${id}` },
  });
  const position = await prisma.activeMission.create({
    data: {
      userId: id, symbol: 'BTCUSD', side: 'REINFORCE', powerMultiplier: 1, deploymentIndex: new Decimal(40_000),
      baseEnergy: new Decimal(1_000), energyP1x: new Decimal(1_000), source,
    },
  });
  return { userId: id, position, sessionId: session.id };
}
type Kurulum = Awaited<ReturnType<typeof kur>>;

const kapat = (closeReason: 'TAKE_PROFIT' | 'LIQUIDATION') => (k: Kurulum) =>
  closeActiveMission({ positionId: k.position.id, userId: k.userId, closePrice: '60000', closeReason });
const elleKapat = (k: Kurulum) =>
  closeActiveMission({ positionId: k.position.id, userId: k.userId, closeReason: 'MANUAL' });
const hepsiniKapat = (k: Kurulum) => closeAllActiveMissions(k.userId, undefined, k.position.source);
const hasat = (k: Kurulum) => harvestOpenProfits(k.userId);
const buyut = (k: Kurulum) => increaseMissionEnergy({ ...k, addEnergy: new Decimal(1_000) });
const emirVer = (baseEnergy: string, source: DeploymentSource = 'MARKETPLACE') => (k: Kurulum) =>
  createOrder({
    userId: k.userId, symbol: 'BTCUSD', side: 'REINFORCE', type: 'MARKET', mode: 'MARKET', powerMultiplier: 1, baseEnergy, source,
  });
const hesapSil = (k: Kurulum) =>
  setSecureContext({ userId: k.userId, roles: ['USER'], permissions: [] }, () => deleteUser(k.userId)) as Promise<unknown>;
const buda = async (k: Kurulum) => {
  await prisma.user.update({ where: { id: k.userId }, data: { isGuest: true } });
  return pruneGuestUser(k.userId);
};
const hesapDuruyor = (k: Kurulum) => prisma.user.count({ where: { id: k.userId } });

/** Cüzdanı başka bir işlem tutarken rakipler bu sırayla gelir: kim neyi tutup neyi bekliyor, rastlantıya kalmaz. */
async function cuzdanDoluyken(k: Kurulum, ...rakipler: ((k: Kurulum) => Promise<unknown>)[]) {
  const giden: Promise<unknown>[] = [];
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT 1 FROM "MemoryCore" WHERE "userId" = ${k.userId} FOR UPDATE`;
    for (const rakip of rakipler) {
      const is = rakip(k);
      is.catch(() => undefined); // sonucu aşağıda okunur
      giden.push(is);
      await bekle(150);
    }
  });
  return Promise.allSettled(giden);
}

/** Toplam ve havuz ayrı satırlardır; ikisi de aynı sayıyı söylemelidir. */
async function bakiye(userId: string) {
  const core = await prisma.memoryCore.findUniqueOrThrow({ where: { userId }, include: { poolBalances: true } });
  return [Number(core.p1xBalance), Number(core.poolBalances[0].p1xBalance)];
}

beforeAll(async () => {
  await resetDatabase();
}, 120000);

beforeEach(() => {
  kunye.mockReset();
  kunye.mockImplementation(async () => ({ price: new Decimal(60_000), source: 'PROXY' }));
});

afterAll(async () => {
  await prisma.$disconnect();
});

const YARISLAR: [string, DeploymentSource, (k: Kurulum) => Promise<unknown>, (k: Kurulum) => Promise<unknown>][] = [
  ['hasat × TP kapanışı', 'MARKETPLACE', hasat, kapat('TAKE_PROFIT')],
  ['hasat × elle kapatma', 'MARKETPLACE', hasat, elleKapat],
  ['hasat × likidasyon', 'MARKETPLACE', hasat, kapat('LIQUIDATION')],
  ['hasat × hepsini kapat', 'MARKETPLACE', hasat, hepsiniKapat],
  ['TP kapanışı × hepsini kapat', 'MARKETPLACE', kapat('TAKE_PROFIT'), hepsiniKapat],
  ['büyütme × sinyalin toplu kapanışı', 'MISSION', buyut, hepsiniKapat],
  ['büyütme × TP kapanışı', 'MISSION', buyut, kapat('TAKE_PROFIT')],
  ['büyütme × büyütme (çift basış)', 'MISSION', buyut, buyut],
  ['büyütme × hasat', 'MISSION', buyut, hasat],
];

describe('iki işlem aynı anda', () => {
  it.each(YARISLAR)(
    '🔴 %s — para korunur, kaybeden 500 almaz',
    async (_ad, source, a, b) => {
      const sayim = { deneme: 0, yanlisBakiye: 0, sunucuHatasi: 0 };
      for (let i = 0; i < N; i++) {
        const k = await kur(source);
        const gec = async (is: (x: Kurulum) => Promise<unknown>) => {
          await bekle(Math.random() * 14);
          return is(k);
        };
        const sonuclar = await Promise.allSettled([gec(a), gec(b)]);
        // Açık kalan varsa kapat: para ancak her şey kapanınca sayılır.
        await kapat('TAKE_PROFIT')(k);
        sayim.deneme++;
        if ((await bakiye(k.userId)).some(x => x !== 11_500)) sayim.yanlisBakiye++;
        if (sonuclar.some(s => s.status === 'rejected' && s.reason?.statusCode !== 409)) sayim.sunucuHatasi++;
      }
      expect(sayim).toEqual({ deneme: N, yanlisBakiye: 0, sunucuHatasi: 0 });
    },
    600_000,
  );
});

/**
 * Birden çok pozisyonda kilit sırası da sınanır: hasat satırları tek tek kilitleseydi ilkinin ödemesinde cüzdanı tutup
 * ikincisini beklerdi; o an ikinciyi kapatan işlem cüzdanı bekler — ikisi birbirini kilitler.
 */
it('🔴 üç pozisyonun hasadı × her birinin kapanışı — para korunur, kimse 500 almaz', async () => {
  const sayim = { deneme: 0, yanlisBakiye: 0, sunucuHatasi: 0 };
  for (let i = 0; i < N; i++) {
    const k = await kur('MARKETPLACE');
    const { id: _id, ...satir } = k.position;
    const ek = await prisma.activeMission.createManyAndReturn({ data: [satir, satir] });
    const hepsi = [k.position, ...ek].map(position => ({ ...k, position }));
    const sonuclar = await Promise.allSettled([
      hasat(k),
      ...hepsi.map(async x => {
        await bekle(Math.random() * 10);
        return kapat('TAKE_PROFIT')(x);
      }),
    ]);
    sayim.deneme++;
    if ((await bakiye(k.userId)).some(x => x !== 14_500)) sayim.yanlisBakiye++; // 10.000 + 3 × 1.500
    if (sonuclar.some(s => s.status === 'rejected')) sayim.sunucuHatasi++;
  }
  expect(sayim).toEqual({ deneme: N, yanlisBakiye: 0, sunucuHatasi: 0 });
}, 600_000);

describe('sinyal pozisyonunu büyütme (rastlantısız)', () => {
  it('🔴 kapanışı bekler; pozisyon kapandıysa 409 ve para yerinde', async () => {
    const k = await kur('MISSION');
    let reddedilir!: Promise<unknown>;
    await prisma.$transaction(async tx => {
      await tx.activeMission.update({ where: { id: k.position.id }, data: { status: 'CLOSED' } });
      reddedilir = expect(buyut(k)).rejects.toMatchObject({ statusCode: 409, code: 'MISSION_STATE_CHANGED' });
      await bekle(150); // büyütme satıra ulaştı, bu kapanışın bitmesini bekliyor
    });
    await reddedilir;

    expect(await bakiye(k.userId)).toEqual([10_000, 10_000]);
    const satir = await prisma.activeMission.findUniqueOrThrow({ where: { id: k.position.id } });
    expect(Number(satir.baseEnergy)).toBe(1_000); // kapanan pozisyona para eklenmez
  }, 60000);

  it('🔴 hedefe ilk basış ulaştırdıysa ikincisi para çekmez', async () => {
    const k = await kur('MISSION');
    expect(Number(await buyut(k))).toBe(1_000);
    expect(Number(await buyut(k))).toBe(0); // ikisi de 1.000 → 2.000 istemişti
    expect(await bakiye(k.userId)).toEqual([9_000, 9_000]);
    const satir = await prisma.activeMission.findUniqueOrThrow({ where: { id: k.position.id } });
    expect(Number(satir.baseEnergy)).toBe(2_000);
  }, 60000);
});

describe('hasat, kapanışın tam ortasında biter (rastlantısız)', () => {
  it.each([
    ['elle kapatma', elleKapat],
    ['hepsini kapat', hepsiniKapat],
  ])('🔴 %s — fiyat okunurken biten hasat ikinci kez ödenmez', async (_ad, kapanis) => {
    const k = await kur('MARKETPLACE');
    // Kapanışın ilk fiyat okuması sırasında hasat baştan sona koşar.
    kunye.mockImplementationOnce(async () => {
      expect((await hasat(k)).harvested).toBe(1);
      return { price: new Decimal(60_000), source: 'PROXY' };
    });
    await kapanis(k);
    expect(await bakiye(k.userId)).toEqual([11_500, 11_500]);
  }, 60000);

  it.each([
    ['TP kapanışı', kapat('TAKE_PROFIT')],
    ['hepsini kapat', hepsiniKapat],
  ])('🔴 %s — satırı tutan hasadı bekler, GÜNCEL ödenmiş kârla hesaplar', async (_ad, kapanis) => {
    const k = await kur('MARKETPLACE');
    let kapanisIslemi!: Promise<unknown>;
    await prisma.$transaction(async tx => {
      await tx.activeMission.update({ where: { id: k.position.id }, data: { actioned: true, settledP1x: 500 } });
      await depositFunds(tx, { userId: k.userId, amount: new Decimal(500), source: 'BALANCE' }, { type: 'DEPOSIT' });
      kapanisIslemi = kapanis(k);
      await bekle(150); // kapanış satıra ulaştı: kilitliyse bekliyor, kilitsizse eski hâlini okudu
    });
    await kapanisIslemi;

    expect(await bakiye(k.userId)).toEqual([11_500, 11_500]);
  }, 60000);
});

describe('hesap silme × para işlemi', () => {
  type Adli = [string, (k: Kurulum) => Promise<unknown>][];
  const ISLEMLER: Adli = [
    ['TP kapanışı', kapat('TAKE_PROFIT')],
    ['elle kapatma', elleKapat],
    ['hasat', hasat],
    ['hepsini kapat', hepsiniKapat],
  ];
  const SILMELER: Adli = [['hesap silme', hesapSil], ['misafir budama', buda]];

  it.each(ISLEMLER)('🔴 × %s — hesap her denemede silinir, kimse 500 almaz', async (_ad, islem) => {
    const sayim = { deneme: 0, silinmeyenHesap: 0, sunucuHatasi: 0 };
    for (let i = 0; i < N; i++) {
      const k = await kur('MARKETPLACE');
      const sonuclar = await Promise.allSettled([
        bekle(Math.random() * 14).then(() => hesapSil(k)),
        bekle(Math.random() * 28).then(() => islem(k)),
      ]);
      sayim.deneme++;
      sayim.silinmeyenHesap += await hesapDuruyor(k);
      if (sonuclar.some(s => s.status === 'rejected' && s.reason?.statusCode !== 409)) sayim.sunucuHatasi++;
    }
    expect(sayim).toEqual({ deneme: N, silinmeyenHesap: 0, sunucuHatasi: 0 });
  }, 600_000);

  it.each(SILMELER)('🔴 %s pozisyonu baştan tutar — o an gelen kapanış bekler, 409 alır (rastlantısız)', async (_ad, sil) => {
    const k = await kur('MARKETPLACE');
    expect(await cuzdanDoluyken(k, sil, kapat('TAKE_PROFIT'))).toMatchObject([
      { status: 'fulfilled' },
      { reason: { code: 'POSITION_STATE_CHANGED' } },
    ]);
    expect(await hesapDuruyor(k)).toBe(0);
  }, 60000);

  it.each(SILMELER)('🔴 %s kilitlenmede düşerse baştan dener (rastlantısız)', async (_ad, sil) => {
    const k = await kur('MARKETPLACE');
    let silme!: Promise<PromiseSettledResult<unknown>[]>;
    // Emir cüzdanı tutuyor. Silme oyuncu satırını alıp cüzdanı bekler; emir de kendi satırını yazmak için oyuncuyu.
    kunye.mockImplementationOnce(async () => {
      silme = Promise.allSettled([sil(k)]);
      await bekle(200);
      return { price: new Decimal(60_000), source: 'PROXY' };
    });
    await Promise.allSettled([emirVer('100')(k)]);
    expect(await silme).toMatchObject([{ status: 'fulfilled' }]);
    expect(await hesapDuruyor(k)).toBe(0);
  }, 60000);
});

describe('emir açılışı (rastlantısız)', () => {
  it('🔴 sinyal açılışı × sinyalin toplu kapanışı — kilitlenmez, kapanış parasını öder', async () => {
    const k = await kur('MISSION');
    // Pozisyon hâlâ açıkken aynı sinyal ikinci kez açılamaz: açılış 409.
    expect(await cuzdanDoluyken(k, emirVer('100', 'MISSION'), hepsiniKapat)).toMatchObject([
      { reason: { statusCode: 409 } },
      { status: 'fulfilled' },
    ]);
    expect(await bakiye(k.userId)).toEqual([11_500, 11_500]);
  }, 60000);

  // Sinyal pozisyonu tavanı doldurmaz: 11.000 sermayede elle işleme 1.100 boş.
  const barbelliKapat = (k: Kurulum) =>
    prisma.memoryCore.update({ where: { userId: k.userId }, data: { strategyMode: 'MISSION_FOLLOW' } });
  it.each([
    ['ikinci emir', emirVer('1000'), emirVer('1000')],
    ['Barbell o an kapatılırken verilen emir', barbelliKapat, emirVer('5000')],
  ] as [string, (k: Kurulum) => Promise<unknown>, (k: Kurulum) => Promise<unknown>][])(
    '🔴 %s %10 risk tavanını aşamaz',
    async (_ad, once, sonra) => {
      expect(await cuzdanDoluyken(await kur('MISSION'), once, sonra)).toMatchObject([
        { status: 'fulfilled' },
        { reason: { code: 'BARBELL_RISK_EXCEEDED' } },
      ]);
    },
    60000,
  );
});

it.each(['ActiveMission', 'MemoryCorePoolBalance'])(
  '🔴 UYGULA hedefi: %s okunurken cüzdandan pozisyona geçen para ne iki kez sayılır ne eksik',
  async tablo => {
    const k = await kur('MISSION');
    let hedef!: ReturnType<typeof computeTargetForUser>;
    await prisma.$transaction(async tx => {
      await tx.$executeRawUnsafe(`LOCK TABLE "${tablo}" IN ACCESS EXCLUSIVE MODE`);
      hedef = computeTargetForUser(k.userId, { assets: [{ symbol: 'BTCUSD', percentage: 100 }] } as never);
      await bekle(150); // okuma başladı, kilitli tabloyu bekliyor
      await tx.activeMission.update({ where: { id: k.position.id }, data: { baseEnergy: 2_000 } });
      await tx.memoryCorePoolBalance.updateMany({ where: { memoryCore: { userId: k.userId } }, data: { p1xBalance: 9_000 } });
    });
    expect((await hedef).usableBalance).toBe(9_900); // sermaye hep 11.000, sinyale %90'ı
  },
  60000,
);
