/**
 * PUT /active-intel/:id — GÖVDE SEMANTİĞİ + KABUL KURALLARI (T8..T12).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * KAPATILAN CANLI HATA
 *
 * Controller `addOrder(positionId, userId, {})` çağırıyordu: gövde HİÇ
 * okunmuyordu. Oyuncu zarar durdur koyuyor, `200 OK` alıyor, hiçbir alan
 * yazılmıyordu. Bu dosya, gövdenin artık okunduğunu ve doğrulandığını GERÇEK
 * satırlar üzerinde kanıtlar.
 *
 * Ayrıca üç kapı pinlenir:
 *   • `...data` yayılımının KALDIRILDIĞI (kolon enjeksiyonu imkânsız),
 *   • hata KODLARININ gerçekten çıktığı (generic `validator` yolu
 *     `UNKNOWN_ERROR` üretirdi),
 *   • sözleşme başlığı olmayan istemcinin yazma YAPAMADIĞI (eski binary
 *     round-trip yapamadığı bir değeri sessizce NULL'a çeviriyordu).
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
import { addOrder } from '../../src/features/leverage/activeMission/activeMission.service';
import { addOrderHandler } from '../../src/features/leverage/activeMission/activeMission.controller';
import { parseUpdateTpSlBody } from '../../src/features/leverage/activeMission/activeMission.schema';
import { getQuotedPrice } from '../../src/features/leverage/data-provider/grid-feed.service';
import { HttpError } from '../../src/core/types/error';

const mockedGetQuotedPrice = getQuotedPrice as jest.Mock;

const D = (v: number | string) => new Decimal(v);

let seq = 0;
const mkUser = async (tag: string) => {
  seq += 1;
  const id = `tpsl${String(seq).padStart(3, '0')}${tag}`.slice(0, 40);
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
};

const mkPosition = async (
  userId: string,
  patch: Partial<{
    side: 'REINFORCE' | 'ATTACK';
    entry: number;
    leverage: number;
    missionLocked: boolean;
    takeProfit: Decimal | null;
    stopLoss: Decimal | null;
  }> = {},
) =>
  prisma.activeMission.create({
    data: {
      userId,
      symbol: 'BTCUSDT',
      side: patch.side ?? 'REINFORCE',
      powerMultiplier: patch.leverage ?? 10,
      deploymentIndex: D(patch.entry ?? 100_000),
      energyP1x: D(1_000),
      baseEnergy: D(100),
      status: 'OPEN',
      mode: 'MARKET',
      source: 'MARKETPLACE',
      missionLocked: patch.missionLocked ?? false,
      takeProfit: patch.takeProfit ?? null,
      stopLoss: patch.stopLoss ?? null,
    },
  });

const row = (id: string) => prisma.activeMission.findUnique({ where: { id } });

const expectHttp = async (p: Promise<unknown>, status: number, code: string) => {
  await expect(p).rejects.toMatchObject({ statusCode: status, code });
};

/* NOT: bu suite DB'yi TRUNCATE ETMEZ. Her fixture kendi kullanıcısını ve
 * pozisyonunu üretir, her iddia o satırlara kilitlidir. Truncate, aynı test
 * veritabanını paylaşan diğer suite'lerle kilit yarışına girip suite'i
 * kırılgan yapıyordu (ACCESS EXCLUSIVE beklemesi → light reset düşer → full
 * reset denenir). İzolasyon veriyi silmekten değil, veriyi SAHİPLENMEKTEN
 * gelir. */

beforeEach(() => {
  mockedGetQuotedPrice.mockResolvedValue({ price: D(100_000), source: 'PROXY' });
});

afterAll(async () => {
  await prisma.$disconnect();
});

// ─────────────────────────────────────────────────────────────────────────────

describe('T8 — TAM DEĞİŞTİRME: gövdede olmayan alan TEMİZLENİR', () => {
  it('yalnız takeProfitPrice gelirse stopLoss NULL\'a çekilir', async () => {
    const u = await mkUser('t8');
    const pos = await mkPosition(u, { takeProfit: D(102_000), stopLoss: D(95_000) });

    const out = await addOrder(pos.id, u, parseUpdateTpSlBody({ takeProfitPrice: '101000' }));

    const after = await row(pos.id);
    expect(after!.takeProfit!.toFixed(6)).toBe('101000.000000');
    expect(after!.stopLoss).toBeNull();
    expect(out.takeProfitPrice).toBe('101000.000000');
    expect(out.stopLossPrice).toBeNull();
  });
});

describe('T9 — boş gövde `{}` MEŞRU bir işlemdir: ikisini de kaldırır', () => {
  it('her ikisi null olur', async () => {
    const u = await mkUser('t9');
    const pos = await mkPosition(u, { takeProfit: D(102_000), stopLoss: D(95_000) });

    await addOrder(pos.id, u, parseUpdateTpSlBody({}));

    const after = await row(pos.id);
    expect(after!.takeProfit).toBeNull();
    expect(after!.stopLoss).toBeNull();
  });
});

describe('T10 — geçersiz girdi matrisi: 400 TP_SL_INVALID_LEVEL, DB\'ye HİÇBİR ŞEY yazılmaz', () => {
  const invalid = ['0', '-5', '1e5', '1,000', ' ', 'abc', '101000.1234567', '', 'NaN', '+1'];

  it.each(invalid)('%p reddedilir ve kod taşır', raw => {
    let thrown: unknown;
    try {
      parseUpdateTpSlBody({ takeProfitPrice: raw });
    } catch (e) {
      thrown = e;
    }
    expect(thrown).toBeInstanceOf(HttpError);
    expect(thrown).toMatchObject({ statusCode: 400, code: 'TP_SL_INVALID_LEVEL' });
  });

  it('reddedilen istek satırı DEĞİŞTİRMEZ', async () => {
    const u = await mkUser('t10');
    const pos = await mkPosition(u, { takeProfit: D(102_000) });
    expect(() => parseUpdateTpSlBody({ takeProfitPrice: '1e5' })).toThrow();
    const after = await row(pos.id);
    expect(after!.takeProfit!.toFixed(6)).toBe('102000.000000');
  });

  it('6 ondalık KABUL, 7 ondalık RET (sessiz yuvarlama yok)', () => {
    expect(parseUpdateTpSlBody({ takeProfitPrice: '101000.123456' }).takeProfitPrice!.toFixed(6))
      .toBe('101000.123456');
    expect(() => parseUpdateTpSlBody({ takeProfitPrice: '101000.1234561' })).toThrow();
  });
});

describe('T11 — bilinmeyen gövde anahtarı: 200, hiçbir kolona yazılmaz (kolon enjeksiyonu kapanı)', () => {
  it('`status` / `actioned` / `craftedP1x` gövdeden YAZILAMAZ', async () => {
    const u = await mkUser('t11');
    const pos = await mkPosition(u);

    const body = parseUpdateTpSlBody({
      foo: 1,
      status: 'CLOSED',
      actioned: true,
      craftedP1x: '999999',
      baseEnergy: '999999',
      takeProfitPrice: '101000',
    });
    // Şema yalnız iki anahtar üretir — gerisi daha parse'ta düşer.
    expect(Object.keys(body).sort()).toEqual(['stopLossPrice', 'takeProfitPrice']);

    await addOrder(pos.id, u, body);

    const after = await row(pos.id);
    expect(after!.status).toBe('OPEN');
    expect(after!.actioned).toBe(false);
    expect(after!.craftedP1x.toFixed(2)).toBe('0.00');
    expect(after!.baseEnergy.toFixed(2)).toBe('100.00');
    expect(after!.takeProfit!.toFixed(6)).toBe('101000.000000');
  });
});

describe('T12 — sinyal pozisyonu kilidi: manuel-kapanış kilidinin ARKA KAPISI kapalı', () => {
  it('missionLocked ⇒ 403 SIGNAL_POSITION_LOCKED, DB değişmez', async () => {
    const u = await mkUser('t12');
    const pos = await mkPosition(u, { missionLocked: true });

    await expectHttp(
      addOrder(pos.id, u, parseUpdateTpSlBody({ takeProfitPrice: '101000' })),
      403,
      'SIGNAL_POSITION_LOCKED',
    );

    const after = await row(pos.id);
    expect(after!.takeProfit).toBeNull();
    expect(after!.status).toBe('OPEN');
  });
});

describe('bant kabul kuralları — sunucu son otorite, mesaj RAKAMLI', () => {
  it('LONG: likidasyonun DIŞINDAKİ stop reddedilir ve mesaj iki sınırı taşır', async () => {
    const u = await mkUser('band1');
    const pos = await mkPosition(u); // LONG, E=100.000, L=10 ⇒ liq 90.000

    let thrown: HttpError | undefined;
    try {
      await addOrder(pos.id, u, parseUpdateTpSlBody({ stopLossPrice: '89999' }));
    } catch (e) {
      thrown = e as HttpError;
    }
    expect(thrown).toMatchObject({ statusCode: 400, code: 'STOP_LOSS_OUT_OF_BAND' });
    expect(thrown!.message).toContain('90,000.000001');
    expect(thrown!.message).toContain('99,999.999999');
    // 2026-12-03 Reader hükmü (HUKUM DOKUNULMAZ 7, a4f27c0): oyun yüzeyinde
    // simülasyon damgası yok — eskiden 'in this simulation' künyesi çivileniyordu.
    expect(thrown!.message).not.toMatch(/simulation/i);
    expect(thrown!.message).toContain('liquidation happens first');
    expect((await row(pos.id))!.stopLoss).toBeNull();
  });

  it('LONG: girişin ALTINDAKİ take profit reddedilir', async () => {
    const u = await mkUser('band2');
    const pos = await mkPosition(u);
    await expectHttp(
      addOrder(pos.id, u, parseUpdateTpSlBody({ takeProfitPrice: '99999' })),
      400,
      'TAKE_PROFIT_OUT_OF_BAND',
    );
  });

  it('SHORT: yön AYNALANIR (TP girişin altı, SL üstü)', async () => {
    const u = await mkUser('band3');
    const pos = await mkPosition(u, { side: 'ATTACK' }); // liq 110.000

    await addOrder(
      pos.id,
      u,
      parseUpdateTpSlBody({ takeProfitPrice: '95000', stopLossPrice: '105000' }),
    );
    const after = await row(pos.id);
    expect(after!.takeProfit!.toFixed(2)).toBe('95000.00');
    expect(after!.stopLoss!.toFixed(2)).toBe('105000.00');

    // LONG için geçerli olan değerler SHORT'ta reddedilir.
    await expectHttp(
      addOrder(pos.id, u, parseUpdateTpSlBody({ takeProfitPrice: '101000' })),
      400,
      'TAKE_PROFIT_OUT_OF_BAND',
    );
  });

  it('bandın TAM UÇLARI kabul edilir (kapsayıcı sınır)', async () => {
    const u = await mkUser('band4');
    const pos = await mkPosition(u);
    await addOrder(
      pos.id,
      u,
      parseUpdateTpSlBody({ stopLossPrice: '90000.000001', takeProfitPrice: '100000.000001' }),
    );
    const after = await row(pos.id);
    expect(after!.stopLoss!.toFixed(6)).toBe('90000.000001');
    expect(after!.takeProfit!.toFixed(6)).toBe('100000.000001');
  });

  it('başkasının / kapalı pozisyonu ⇒ 404 POSITION_NOT_FOUND', async () => {
    const u = await mkUser('nf1');
    const other = await mkUser('nf2');
    const pos = await mkPosition(u);
    await expectHttp(
      addOrder(pos.id, other, parseUpdateTpSlBody({ takeProfitPrice: '101000' })),
      404,
      'POSITION_NOT_FOUND',
    );
  });
});

describe('yanıt gövdesi — bant + zaten geçilmiş seviye uyarısı', () => {
  it('band her yanıtta iner; `willTriggerImmediately` yalnız ÖLÇÜLMÜŞ fiyatta', async () => {
    const u = await mkUser('resp1');
    const pos = await mkPosition(u);
    mockedGetQuotedPrice.mockResolvedValue({ price: D(101_500), source: 'PROXY' });

    const out = await addOrder(pos.id, u, parseUpdateTpSlBody({ takeProfitPrice: '101000' }));
    expect(out.band.direction).toBe('LONG');
    expect(out.band.liquidationPrice).toBe('90000.000000');
    expect(out.band.stopLossAvailable).toBe(true);
    expect(out.band.fillIsTickPrice).toBe(true);
    expect((out as { willTriggerImmediately?: boolean }).willTriggerImmediately).toBe(true);
  });

  it('fiyat YER TUTUCU ise alan HİÇ gönderilmez (bilinmiyor ≠ false)', async () => {
    const u = await mkUser('resp2');
    const pos = await mkPosition(u);
    mockedGetQuotedPrice.mockResolvedValue({ price: D(50_000), source: 'FALLBACK' });

    const out = await addOrder(pos.id, u, parseUpdateTpSlBody({ takeProfitPrice: '101000' }));
    expect('willTriggerImmediately' in out).toBe(false);
  });
});

describe('sözleşme başlığı kapısı — eski binary SESSİZCE stop SİLEMEZ', () => {
  const runHandler = async (headers: Record<string, string>, body: unknown, positionId: string, uid: string) => {
    const req = { user: { uid }, params: { id: positionId }, headers, body } as never;
    const json = jest.fn();
    const res = { status: jest.fn().mockReturnValue({ json }) } as never;
    let forwarded: unknown;
    const next = (e?: unknown) => {
      forwarded = e;
    };
    await addOrderHandler(req, res, next as never);
    return { forwarded, json };
  };

  it('başlık YOKSA 400 TP_SL_CLIENT_OUTDATED ve satır DEĞİŞMEZ', async () => {
    const u = await mkUser('hdr1');
    const pos = await mkPosition(u, { takeProfit: D(102_000) });

    const { forwarded } = await runHandler({}, {}, pos.id, u);
    expect(forwarded).toMatchObject({ statusCode: 400, code: 'TP_SL_CLIENT_OUTDATED' });
    expect((await row(pos.id))!.takeProfit!.toFixed(2)).toBe('102000.00');
  });

  it('başlık VARSA yazma çalışır', async () => {
    const u = await mkUser('hdr2');
    const pos = await mkPosition(u);

    const { forwarded, json } = await runHandler(
      { 'x-tpsl-semantics': '2' },
      { takeProfitPrice: '101000' },
      pos.id,
      u,
    );
    expect(forwarded).toBeUndefined();
    expect(json).toHaveBeenCalled();
    expect((await row(pos.id))!.takeProfit!.toFixed(2)).toBe('101000.00');
  });

  it('geçersiz seviye handler üzerinden de KODUYLA döner (UNKNOWN_ERROR değil)', async () => {
    const u = await mkUser('hdr3');
    const pos = await mkPosition(u);
    const { forwarded } = await runHandler(
      { 'x-tpsl-semantics': '2' },
      { takeProfitPrice: '1,000' },
      pos.id,
      u,
    );
    expect(forwarded).toMatchObject({ statusCode: 400, code: 'TP_SL_INVALID_LEVEL' });
  });
});
