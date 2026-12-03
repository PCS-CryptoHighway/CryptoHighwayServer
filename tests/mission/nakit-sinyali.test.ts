/**
 * NAKİT SİNYALİ — "Hepsini sat" günü ve karma sepet (2026-12-03)
 *
 * ═══ KAPATILAN KUSUR ═════════════════════════════════════════════════════
 * Panel nakdi `USDT` yazar (App Store 1.3 yalnız bunu "CASH" çizer). Sunucu
 * sembolü ÖNCE ticaret biçimine çeviriyor (`USDTUSD`), SONRA {P1X, CASH} ile
 * süzüyordu → nakit ticaret sayılıyordu. Ölçüm (düzeltmeden önce, bu süitin
 * kırmızı hâli): "Hepsini sat"ta eski pozisyon tur devriyle kapanıyor, oyuncuya
 * "zaten uyguladın" deniyor, arkada `USDTUSD` emri deneniyordu (FAILED).
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ══════════════════════════════════════════════════
 *  H  BTC'li sinyalin tur kimliği DEĞİŞMEDİ (özetler bağımsız hesaplandı) —
 *     canlıdaki açık tur kopmaz.
 *  S  Satış günü: pozisyon kapanır · gün mühürlenir · seri sayılır · 1.3'ün
 *     gördüğü mesaj aynı · ikinci basış "zaten uyguladın" · besleme karanlıkken
 *     ve kapanan pozisyon yokken "kapatıldı" DENMEZ · basış başına boş tur AÇILMAZ ·
 *     aynı anda iki basış bir satıştır.
 *  B  Satış günü basan oyuncu "yeni sinyal" bildirim listesinde KALIR (nakitten
 *     çıkış gününü en çok o bekler).
 *  K  Karma sepet (BTC 50 + USDT 50): nakde emir yok; BTC hedefi düzeltmeden
 *     öncekiyle AYNI (4.500 / 7.200) — kalan coin 100'e büyütülmez.
 *  P  Panelin yazdığı sembol = sunucunun tanıdığı sembol; satış günü boş yönle
 *     de yayınlanır, yönsüz ALIM okunur bir sebeple reddedilir.
 *
 * GERÇEK yol: panel rotası → DB → `executeSignal` → gerçek emir/kapanış/fiyat
 * okuyucu. Sahte olan yalnız dış dünya: redis ve kuyruklar.
 * Mutasyon: tools/nobet/nakit_sinyali_mutasyon.py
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

/** Canlı fiyat anahtarı (`proxy:price:*`); `null` = besleme karanlık. */
let mockFiyat: string | null = '100';
jest.mock('../../src/core/config/redis', () => ({
  __esModule: true,
  default: {
    get: jest.fn(async (k: string) => (String(k).startsWith('proxy:price:') ? mockFiyat : null)),
    set: jest.fn(),
    del: jest.fn(),
    isOpen: false,
  },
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

jest.mock('../../src/features/reward/reward.queue', () => ({
  REWARD_QUEUE_NAME: 'reward-event-queue',
  rewardQueue: { add: jest.fn().mockResolvedValue(undefined) },
  sendRewardEvent: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../src/features/leaderboard/leaderboard.queue', () => ({
  LEADERBOARD_QUEUE_NAME: 'leaderboard_entry',
  leaderboardQueue: {
    add: jest.fn().mockResolvedValue(undefined),
    addBulk: jest.fn().mockResolvedValue(undefined),
  },
}));

// Seri yazımı ateşle-unut: söz toplanır ve her basıştan sonra açıkça beklenir.
const mockSeriSozleri: Promise<unknown>[] = [];
jest.mock('../../src/features/mission/mission.progress.service', () => {
  const gercek = jest.requireActual('../../src/features/mission/mission.progress.service');
  return {
    ...gercek,
    recordActivity: (...a: unknown[]) => {
      const soz = gercek.recordActivity(...a);
      mockSeriSozleri.push(soz.catch(() => undefined));
      return soz;
    },
  };
});

import type { Server } from 'http';
import express, { type NextFunction, type Request, type Response } from 'express';
import request from 'supertest';
import prisma from '../../src/core/config/db';
import { setSecureContext } from '../../src/core/config/context';
import { HttpError } from '../../src/core/types/error';
import { gununSinyaliKarti } from '../../src/features/app/gunun-sinyali';
import { panelHtml } from '../../src/features/mission/intel-panel.html';
import intelPanelRouter from '../../src/features/mission/intel-panel.route';
import { ensureSignalCycleForSignal, signalHashOf } from '../../src/features/mission/mission.cycle.service';
import { canExecute, executeSignal } from '../../src/features/mission/mission.service';
import { setStrategyMode } from '../../src/features/memoryCore/memoryCore.service';
import { aciklamaCeliskileri } from '../../src/features/mission/sinyal-aciklama-tutarlilik';
import { sendNotificationEventBulk } from '../../src/features/notification/notification.queue';
import { resetDatabase } from '../utils/resetDatabase';

type Varlik = { symbol: string; percentage: number };
type Cevap = {
  applied: boolean;
  action: string;
  message: string;
  signalStatus?: string;
  results: { symbol: string; status: string; amountP1x?: string }[];
};

const ANAHTAR = 'nakit-test-anahtari';
const GUN = 86_400_000;
/** 1.3 bu metni OLDUĞU GİBİ basar (`showExecuteToast`) — uygulamanın kendi yedek cümlesiyle aynı. */
const SATIS_MESAJI = 'All signal positions have been closed.';
const ZATEN_MESAJI = "You already applied today's signal. Come back tomorrow.";

/** "Hepsini sat" düğmesinin yazdığı sembol — elle kopyalanmaz, sayfanın KENDİSİNDEN okunur. */
const SATIS_SEMBOLU =
  panelHtml().match(/el\('hepsiniSat'\)\.addEventListener[\s\S]{0,200}?varlikSatiri\('([^']+)', 100\)/)?.[1] ?? '';
const HEPSINI_SAT: Varlik[] = [{ symbol: SATIS_SEMBOLU, percentage: 100 }];
const BTC: Varlik[] = [{ symbol: 'BTC', percentage: 100 }];
const ETH: Varlik[] = [{ symbol: 'ETH', percentage: 100 }];
const KARMA: Varlik[] = [
  { symbol: 'BTC', percentage: 50 },
  { symbol: SATIS_SEMBOLU, percentage: 50 },
];

const uygulama = express();
uygulama.use(express.json());
uygulama.use('/admin', intelPanelRouter);
uygulama.use((err: HttpError, _q: Request, res: Response, _n: NextFunction) => {
  res.status(err.statusCode ?? 500).json({ message: err.message, code: err.code });
});

/**
 * Kapı 127.0.0.1'e AÇIKÇA bağlanır. `request(uygulama)` her istekte `::` üstünde rastgele kapı açıp 127.0.0.1'e
 * gider; o kapıyı 127.0.0.1'de tutan BAŞKA bir yerel süreç varsa istek ona düşer (ölçüldü: ~300 koşuda 4 sahte 401).
 */
let sunucu: Server;

/** Panelin `govde()`si ile aynı şekil (boş alan = `null`). */
const panelden = (assets: Varlik[], fazla: Record<string, unknown> = {}) =>
  request(sunucu)
    .post('/admin/intel')
    .set('X-Admin-Secret', ANAHTAR)
    .send({
      truePositionLabel: 'LONG',
      warningLabel: 'NOTE',
      reasoning: 'Note.',
      currentMarket: 'NEUTRAL',
      marketTrend: 'SIDEWAYS',
      trendValue: 0.1,
      mediumTermProbability: 'MEDIUM',
      mtpiValue: 0.1,
      longTermProbability: 'MEDIUM',
      ltpiValue: 0.1,
      description: 'Daily note.',
      executeAllowed: true,
      executeRules: [],
      assets,
      tr: { description: null, reasoning: null },
      ...fazla,
    });

const yayinla = async (assets: Varlik[], fazla: Record<string, unknown> = {}) => {
  const r = await panelden(assets, fazla);
  expect({ durum: r.status, mesaj: r.body.message }).toEqual({ durum: 201, mesaj: undefined });
};

/** Panelin ikinci düğmesi: "Mevcut sinyali güncelle". */
const guncelle = (govde: Record<string, unknown>) =>
  request(sunucu).patch('/admin/intel/current').set('X-Admin-Secret', ANAHTAR).send(govde);

/** Bir yayında kuyruğa konan bildirimler — dönen okuyucu tek oyuncunun duyduğunu verir. */
const yayinHaberi = async (yayin: () => PromiseLike<unknown>) => {
  const kuyruk = sendNotificationEventBulk as jest.Mock;
  kuyruk.mockClear();
  await yayin();
  const giden = kuyruk.mock.calls.flatMap(([yuk]) => yuk as { userId: string; templateKey: string }[]);
  return (u: string) => giden.filter(b => b.userId === u).map(b => b.templateKey);
};

let sira = 0;
async function oyuncu(): Promise<string> {
  sira += 1;
  const id = `nks${sira}${Date.now()}`.slice(0, 20);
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
  return id;
}

const olarak = <T>(u: string, fn: () => Promise<T>): Promise<T> =>
  setSecureContext({ userId: u, roles: ['USER'], permissions: [] }, fn) as Promise<T>;

/** Bir basış. 1.3 istemcisi HER ZAMAN dağılım yollar: ekrandaki satırların hepsi, nakit dahil. */
async function bas(u: string, dagitim?: Varlik[]): Promise<Cevap> {
  try {
    return (await olarak(u, () => executeSignal(u, dagitim))) as Cevap;
  } finally {
    await Promise.all(mockSeriSozleri.splice(0));
  }
}

/** Basış HATAYLA bitmeli — kodu döner. */
const basKodu = async (u: string, dagitim?: Varlik[]): Promise<string | undefined> => {
  try {
    const c = await bas(u, dagitim);
    return `HATA YOK: ${c.action}`;
  } catch (e) {
    return (e as HttpError).code;
  }
};

const acik = (u: string) => prisma.activeMission.findMany({ where: { userId: u, status: 'OPEN' } });
const ilerleme = (u: string) => prisma.userMissionProgress.findUniqueOrThrow({ where: { userId: u } });
const bakiye = async (u: string) =>
  Number((await prisma.memoryCorePoolBalance.findFirstOrThrow({ where: { pool: 'MAIN', memoryCore: { userId: u } } })).p1xBalance);
const bugun = () => {
  const n = new Date();
  return Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate());
};
/** "Ertesi gün": oyuncunun günlük damgaları düne çekilir. */
const ertesiGun = (u: string) =>
  prisma.userMissionProgress.update({
    where: { userId: u },
    data: { lastSignalSealDate: new Date(bugun() - GUN), lastActiveDate: new Date(bugun() - GUN) },
  });

beforeAll(async () => {
  process.env.ADMIN_API_SECRET = ANAHTAR;
  sunucu = await new Promise<Server>(hazir => {
    const s = uygulama.listen(0, '127.0.0.1', () => hazir(s));
  });
  await resetDatabase();
}, 90000);
beforeEach(() => {
  mockFiyat = '100';
});
afterAll(async () => {
  await Promise.all(mockSeriSozleri.splice(0));
  await new Promise(bitti => sunucu.close(bitti));
  await prisma.$disconnect();
});

describe('H — tur kimliği: BTC\'li bugünkü sinyal DEĞİŞMEDİ', () => {
  // Özetler kodla değil `printf '<yön>#<sepet>' | shasum -a 256` ile hesaplandı.
  it.each([
    ['LONG', [{ symbol: 'BTC', percentage: 100 }], '797c060b4766612e32ce881b195471260ee1055b3d32d8e302e21560d771ab72'],
    ['SHORT', [{ symbol: 'BTCUSD', percentage: 100 }], '74294ee7a1e0dbdfbdf4673ccf0819ef50630eb7ca5fe3125b8bce0f883f4439'],
    [
      'SHORT',
      [{ symbol: 'BTC', percentage: 50 }, { symbol: 'ETH', percentage: 30 }, { symbol: 'SOL', percentage: 20 }],
      'a7479405af174fd6c0ce48b1631b3c7163b159eb8a1b0d1ee9b0fe1a594ce2ca',
    ],
  ])('🔴 %s · sepet %j → kimlik sabit', (truePositionLabel, assets, ozet) => {
    expect(signalHashOf({ truePositionLabel, assets })).toBe(ozet);
  });

  it('🔴 canlıdaki gibi AÇIK duran tur kopmaz: aynı sinyal aynı turu bulur, yeni tur açılmaz', async () => {
    const m = await prisma.mission.create({
      data: {
        truePositionLabel: 'LONG', currentMarket: 'x', marketTrend: 'x', trendValue: 0, mediumTermProbability: 'x',
        mtpiValue: 0, longTermProbability: 'x', ltpiValue: 0, description: 'x',
        assets: { create: [{ symbol: 'BTC', percentage: 100 }] },
      },
      include: { assets: true },
    });
    const tur = await prisma.missionCycle.create({
      data: {
        signalHash: '797c060b4766612e32ce881b195471260ee1055b3d32d8e302e21560d771ab72',
        missionId: m.id, startSignalId: m.id, startedAt: m.createdAt,
        assets: { create: [{ symbol: 'BTCUSD', percentage: 100, officialEntryPrice: 100 }] },
      },
    });
    expect((await ensureSignalCycleForSignal(m)).id).toBe(tur.id);
    expect(await prisma.missionCycle.count()).toBe(1);
  }, 30000);
});

describe('S — "Hepsini sat" günü (panel → oyuncu basışı)', () => {
  let takipci = '';
  let ayniGun = '';
  let turSayisi = 0;

  it('VAKUM: dün BTC sinyali uygulandı, 9.000 teminatlı pozisyon AÇIK', async () => {
    await yayinla(BTC);
    takipci = await oyuncu();
    ayniGun = await oyuncu();
    for (const u of [takipci, ayniGun]) {
      expect((await bas(u, BTC)).action).toBe('APPLIED_FIRST_TIME');
      expect((await acik(u)).map(p => `${p.symbol}:${p.baseEnergy}`)).toEqual(['BTCUSD:9000']);
    }
    await ertesiGun(takipci); // `ayniGun` bugün zaten mühürlü kalır
    expect(SATIS_SEMBOLU).toBe('USDT');
  }, 60000);

  it('🔴 ilk basış: pozisyon kapanır · para döner · gün mühürlenir · seri sayılır · 1.3 mesajı aynı', async () => {
    await yayinla(HEPSINI_SAT);
    turSayisi = await prisma.missionCycle.count();
    expect(await olarak(takipci, () => canExecute(takipci))).toEqual({ canExecute: true, message: undefined });

    const c = await bas(takipci, HEPSINI_SAT);
    expect({ applied: c.applied, action: c.action, message: c.message, results: c.results }).toEqual({
      applied: true, action: 'SOLD_ALL', message: SATIS_MESAJI, results: [],
    });
    expect(await acik(takipci)).toEqual([]);
    expect(await bakiye(takipci)).toBe(10_000);
    const p = await ilerleme(takipci);
    expect(p.lastSignalSealDate?.getTime()).toBe(bugun());
    expect(p.currentStreak).toBe(2);
  }, 60000);

  it('🔴 nakde EMİR/TUR açılmadı: `USDTUSD` hiçbir tabloda yok', async () => {
    expect(await prisma.deployment.count({ where: { symbol: { contains: 'USDT' } } })).toBe(0);
    expect(await prisma.missionCycleAsset.count({ where: { symbol: { contains: 'USDT' } } })).toBe(0);
    expect(await prisma.userMissionSession.count({ where: { userId: takipci, status: 'OPEN' } })).toBe(0);
  }, 60000);

  it('🔴 ikinci basış: "zaten uyguladın" — seri/XP artmaz', async () => {
    const once = await ilerleme(takipci);
    const c = await bas(takipci, HEPSINI_SAT);
    expect({ applied: c.applied, action: c.action, message: c.message }).toEqual({
      applied: false, action: 'ALREADY_SEALED_TODAY', message: ZATEN_MESAJI,
    });
    const sonra = await ilerleme(takipci);
    expect([sonra.currentStreak, sonra.signalXp]).toEqual([once.currentStreak, once.signalXp]);
  }, 60000);

  it('🔴 bugün BTC uygulamış oyuncu (gün zaten mühürlü) SATINCA "zaten uyguladın" duymaz', async () => {
    const c = await bas(ayniGun, HEPSINI_SAT);
    expect([c.action, c.message]).toEqual(['SOLD_ALL', SATIS_MESAJI]);
    expect(await acik(ayniGun)).toEqual([]);
    expect((await bas(ayniGun, HEPSINI_SAT)).action).toBe('ALREADY_SEALED_TODAY');
  }, 60000);

  it('🔴 kapanacak pozisyon yoksa "kapatıldı" DENMEZ, gün mühürlenir (yeni oyuncu · ertesi gün aynı sinyal)', async () => {
    const yeni = await oyuncu();
    expect((await bas(yeni)).action).toBe('DAILY_SEALED'); // gövdesiz eski istek
    expect((await ilerleme(yeni)).lastSignalSealDate?.getTime()).toBe(bugun());
    expect((await bas(yeni)).action).toBe('ALREADY_SEALED_TODAY');

    await ertesiGun(takipci);
    expect((await bas(takipci, HEPSINI_SAT)).action).toBe('DAILY_SEALED');
    expect((await ilerleme(takipci)).currentStreak).toBe(3);
  }, 60000);

  it('🔴 basış başına boş tur AÇILMAZ: yayından beri tur sayısı aynı, tek açık tur', async () => {
    expect(await prisma.missionCycle.count()).toBe(turSayisi);
    expect(await prisma.missionCycle.count({ where: { status: 'OPEN' } })).toBe(1);
  }, 60000);

  it('🔴 besleme karanlık: pozisyon kapanamaz → "kapatıldı" DENMEZ, gün mühürlenmez; dönünce satar', async () => {
    await yayinla(ETH);
    const u = await oyuncu();
    await bas(u, ETH);
    await ertesiGun(u);
    await yayinla(HEPSINI_SAT);

    mockFiyat = null;
    expect(await basKodu(u, HEPSINI_SAT)).toBe('PRICE_FEED_UNAVAILABLE');
    expect((await acik(u)).map(p => p.symbol)).toEqual(['ETHUSD']);
    expect((await ilerleme(u)).lastSignalSealDate?.getTime()).toBe(bugun() - GUN);

    mockFiyat = '100';
    expect((await bas(u, HEPSINI_SAT)).action).toBe('SOLD_ALL');
    expect(await acik(u)).toEqual([]);
  }, 60000);

  it('🔴 pozisyonu ÖNCEDEN kapanmış oyuncuya (Barbell kapat-aç, oturumu açık) "kapatıldı" DENMEZ', async () => {
    await yayinla(BTC);
    const u = await oyuncu();
    await bas(u, BTC);
    for (const mod of ['MISSION_FOLLOW', 'BARBELL'] as const) await olarak(u, () => setStrategyMode(u, mod));
    expect(await acik(u)).toEqual([]);
    await ertesiGun(u);
    await yayinla(HEPSINI_SAT);
    expect((await bas(u, HEPSINI_SAT)).action).toBe('DAILY_SEALED');
  }, 60000);

  it('🔴 aynı anda iki basış: "kapatıldı" bir kez denir · para bir kez döner · XP bir kez yazılır', async () => {
    await yayinla(BTC);
    const u = await oyuncu();
    await bas(u, BTC);
    const basisXp = (await ilerleme(u)).signalXp;
    await ertesiGun(u);
    await yayinla(HEPSINI_SAT);

    // Yarış zamanlamaya bırakılmaz: ikinci basış, birincisi pozisyonu kapatır kapatmaz araya girer.
    const asilSayim = prisma.activeMission.count.bind(prisma.activeMission);
    let ikinci: Cevap | undefined;
    const casus = jest.spyOn(prisma.activeMission, 'count').mockImplementationOnce((async (sorgu: never) => {
      ikinci = await bas(u, HEPSINI_SAT);
      return asilSayim(sorgu);
    }) as never);
    const birinci = await bas(u, HEPSINI_SAT);
    casus.mockRestore();

    expect([birinci.action, ikinci?.action]).toEqual(['SOLD_ALL', 'DAILY_SEALED']);
    expect(await bakiye(u)).toBe(10_000);
    expect((await ilerleme(u)).signalXp).toBe(basisXp * 2);
  }, 60000);
});

describe('B — satış günü basan oyuncu "yeni sinyal" bildirim listesinden düşmez', () => {
  it('🔴 her gün basan oyuncu (BTC · sat · sat · sat · ETH · BTC) ilk günden sonraki 5 yayının 5\'ini duyar', async () => {
    await yayinla(BTC);
    const u = await oyuncu();
    await bas(u, BTC);
    const gunler: string[][] = [];
    for (const sepet of [HEPSINI_SAT, HEPSINI_SAT, HEPSINI_SAT, ETH, BTC]) {
      await ertesiGun(u);
      gunler.push((await yayinHaberi(() => yayinla(sepet)))(u));
      await bas(u, sepet);
    }
    expect(gunler).toEqual(Array(5).fill(['signal_created']));
  }, 60000);

  it('🔴 iki düğmenin kitlesi aynı: 40 gündür nakitte bekleyen ✓ · mühürden önceki açık oturum ✓ · hiç basmamış ✗', async () => {
    const [nakitte, eskiOturum, hicBasmamis] = [await oyuncu(), await oyuncu(), await oyuncu()];
    await prisma.userMissionProgress.create({ data: { userId: hicBasmamis } }); // LFA oynar, sinyale basmaz
    await yayinla(BTC);
    await bas(eskiOturum, BTC);
    await yayinla(HEPSINI_SAT);
    await bas(nakitte, HEPSINI_SAT);
    const muhur = (userId: string, lastSignalSealDate: Date | null) =>
      prisma.userMissionProgress.update({ where: { userId }, data: { lastSignalSealDate } });
    await muhur(nakitte, new Date(bugun() - 40 * GUN));
    await muhur(eskiOturum, null); // mühür alanı doğmadan (2026-12-02) basmış, pozisyonu duran oyuncu

    for (const [yayin, haber] of [
      [() => yayinla(ETH), 'signal_created'],
      [() => guncelle({ assets: BTC }), 'signal_updated'],
    ] as const) {
      const duyan = await yayinHaberi(yayin);
      expect([nakitte, eskiOturum, hicBasmamis].map(duyan)).toEqual([[haber], [haber], []]);
    }
  }, 60000);
});

describe('K — karma sepet BTC 50 + nakit 50', () => {
  let u = '';
  beforeAll(async () => {
    await yayinla(KARMA);
    u = await oyuncu();
  }, 60000);

  it('🔴 1.3 gövdesi: yalnız BTC açılır, hedef ÖNCEKİYLE AYNI (4.500) — nakit satırına emir yok', async () => {
    const c = await bas(u, KARMA);
    expect(c.action).toBe('APPLIED_FIRST_TIME');
    expect(c.results.map(r => [r.symbol, r.status, r.amountP1x])).toEqual([['BTCUSD', 'OPENED', '4500']]);
    expect(await bakiye(u)).toBe(5_500);
  }, 60000);

  it('🔴 ikinci basış oyuncuyu "sapmış" saymaz', async () => {
    const c = await bas(u, KARMA);
    expect([c.action, c.signalStatus, c.results]).toEqual(['ALREADY_SEALED_TODAY', 'APPLIED', []]);
  }, 60000);

  it('🔴 gövdesiz istek ve oyuncunun kendi dağılımı (80/20) de öncekiyle aynı', async () => {
    expect((await bas(await oyuncu())).results.map(r => [r.symbol, r.amountP1x])).toEqual([['BTCUSD', '4500']]);
    const c = await bas(await oyuncu(), [
      { symbol: 'BTC', percentage: 80 },
      { symbol: SATIS_SEMBOLU, percentage: 20 },
    ]);
    expect(c.results.map(r => [r.symbol, r.amountP1x])).toEqual([['BTCUSD', '7200']]);
  }, 60000);

  it('oyuncu her şeyi nakde çekerse "yetersiz bakiye" DENMEZ; emir açılmaz, gün mühürlenir', async () => {
    const v = await oyuncu();
    const c = await bas(v, [
      { symbol: 'BTC', percentage: 0 },
      { symbol: SATIS_SEMBOLU, percentage: 100 },
    ]);
    expect([c.action, c.results]).toEqual(['DAILY_SEALED', []]);
    expect(await acik(v)).toEqual([]);
  }, 60000);

  it.each(['CASH', 'P1X'])('🔴 nakdin öbür yazılışı (%s, panel dışı yazım) aynı kuraldır', async symbol => {
    const sepet = [{ symbol: 'BTC', percentage: 50 }, { symbol, percentage: 50 }];
    await prisma.mission.create({
      data: {
        truePositionLabel: 'LONG', currentMarket: 'x', marketTrend: 'x', trendValue: 0, mediumTermProbability: 'x',
        mtpiValue: 0, longTermProbability: 'x', ltpiValue: 0, description: 'x', assets: { create: sepet },
      },
    });
    expect((await bas(await oyuncu(), sepet)).results.map(r => [r.symbol, r.amountP1x])).toEqual([['BTCUSD', '4500']]);
  }, 60000);

  it('KONTROL: sinyalde nakit yoksa dağılımdaki nakit satırı hâlâ reddedilir', async () => {
    await yayinla(BTC);
    expect(await basKodu(await oyuncu(), KARMA)).toBe('ALLOCATION_SYMBOL_UNKNOWN');
  }, 60000);
});

describe('P — panel, site kartı ve açıklama denetimi aynı nakdi okur', () => {
  it('🔴 satış günü boş yön/uyarı/gerekçe ile yayınlanır (panel boş alanı null yollar)', async () => {
    const bos = { truePositionLabel: null, warningLabel: null, reasoning: null };
    const r = await panelden(HEPSINI_SAT, bos);
    expect([r.status, r.body.message]).toEqual([201, undefined]);
    // İkinci düğme ("Mevcut sinyali güncelle") dünkü yönü gerçekten SİLER.
    await yayinla(BTC);
    const g = await guncelle({ ...bos, assets: HEPSINI_SAT });
    expect([g.status, g.body.data?.truePositionLabel, g.body.message]).toEqual([200, '', undefined]);
  }, 60000);

  it('🔴 satış günü formda kalan DÜNKÜ yön kayda geçmez: doğru açıklama yayınlanır, "Direction: SHORT" reddedilir', async () => {
    const dunku = { truePositionLabel: 'SHORT' }; // "Bağlan" formu dünkü sinyalden doldurur, "Hepsini sat" yalnız tabloyu değiştirir
    await yayinla(HEPSINI_SAT, { ...dunku, description: 'Cash day. Direction: none.', tr: { description: 'Nakit günü. Yön: yok.', reasoning: null } });
    const m = await prisma.mission.findFirstOrThrow({ orderBy: { createdAt: 'desc' } });
    expect(m.truePositionLabel).toBe('');
    const yanlis = await panelden(HEPSINI_SAT, { ...dunku, description: 'Direction: SHORT.' });
    expect(yanlis.status).toBe(400);
  }, 60000);

  it('🔴 satıştan sonraki gün yön seçilmeden ALIM: iki düğme de sebebi Türkçe söyler, hiçbir şey yazılmaz', async () => {
    await yayinla(HEPSINI_SAT, { truePositionLabel: null }); // "Bağlan" formu artık yönsüz doldurur
    const once = await prisma.mission.findMany({ include: { assets: true } });
    for (const r of [await panelden(BTC, { truePositionLabel: null }), await guncelle({ truePositionLabel: null, assets: BTC })]) {
      expect({ durum: r.status, kod: r.body.code, hatalar: r.body.hatalar }).toEqual({
        durum: 400,
        kod: 'PANEL_VALIDATION',
        hatalar: [expect.stringContaining('LONG ya da SHORT seç')],
      });
    }
    expect(await prisma.mission.findMany({ include: { assets: true } })).toEqual(once);
  }, 60000);

  it('panele "CASH" yazılırsa 1.3\'ün "CASH" çizdiği sembolle saklanır', async () => {
    await yayinla([{ symbol: 'BTC', percentage: 60 }, { symbol: 'cash', percentage: 40 }]);
    const m = await prisma.mission.findFirstOrThrow({ orderBy: { createdAt: 'desc' }, include: { assets: true } });
    expect(m.assets.map(a => `${a.symbol}:${a.percentage}`).sort()).toEqual(['BTC:60', 'USDT:40']);
  }, 60000);

  it('🔴 site kartı: satış günü "100% CASH", formda kalan eski yön basılmaz; karma sepet "50% BTC · 50% CASH"', () => {
    const kart = (varliklar: Varlik[]) =>
      gununSinyaliKarti('en', { yon: 'LONG', varliklar, aciklamaEN: 'x', aciklamaTR: null, yayin: new Date() });
    expect(kart(HEPSINI_SAT)).toContain('100% CASH');
    expect(kart(HEPSINI_SAT)).toMatch(/class="position">NO DIRECTION</);
    expect(kart(KARMA)).toContain('50% BTC · 50% CASH');
    expect(kart(KARMA)).toMatch(/class="position">LONG</);
  });

  it('🔴 açıklama denetimi: ekranın "CASH"i ile panelin sembolü aynı satırdır', () => {
    const c = (description: string) => aciklamaCeliskileri({ description, truePositionLabel: 'LONG', assets: KARMA });
    expect(c('Basket BTC/CASH 50/50 today.')).toEqual([]);
    expect(c('Basket BTC/CASH 70/30 today.')).toHaveLength(1); // denetim hâlâ ısırıyor
  });
});
