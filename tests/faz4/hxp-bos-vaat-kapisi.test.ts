/**
 * BOŞ VAAT KAPISI — "2X HIGHWAY PASS XP" yalnız HXP İŞLEYEN pencerede duyurulur
 * (2026-12-03 · kol S-sezon · `season.service › hxpEtkinligiDuyurulur`).
 *
 * ═══ NEDEN ═══════════════════════════════════════════════════════════════
 * Canlı ölçüm (salt-okur, `tools/prod-yaz/sezon-4-durum-oku.js`): Sezon 3
 * 2026-10-18'de bitti, ardılı yok; etkinlik devri "2X HIGHWAY PASS XP"yi
 * 6 hafta sonu sezonsuz döndürdü ve 7.'sini (2026-12-04T18:00Z) takvimde
 * "STARTING SOON" diye duyuruyor. Etkinliğin tek etkisi `tickSeasonXp`teki
 * 2× çarpandır; aktif sezon yokken `tickSeasonXp` çarpana hiç ulaşmaz.
 *
 * ═══ YASALAR ═════════════════════════════════════════════════════════════
 *  Y1 SEZON YOK        → HXP etkinliği takvimde YOK; diğer tipler DURUR.
 *  Y2 AÇIK SEZON       → penceresi kesişiyorsa HXP etkinliği GÖRÜNÜR.
 *  Y3 KARANLIK SEZON   → `active:false` sezon (seed'lendi, açılmadı) SAYILMAZ.
 *  Y4 PENCERE          → açık sezon var ama pencere KESİŞMİYORSA gizli.
 *  Y5 BAYRAK           → oyuncu için `SEASON_ENABLED` kapalıysa gizli.
 *  Y6 GEÇMİŞ           → bitmiş etkinlik yalnız gerçekten bir sezonla
 *                        kesiştiyse RECENT'te kalır.
 *
 * ═══ ONARIM (şüpheci inceleme, 2026-12-03) — ŞİMDİ RAFI KESİŞİMLE ÖLÇÜLMEZ ═══
 * İlk kapı her rafa "pencere bir yerde kesişiyor mu" sordu. Sezon "2X"in
 * ORTASINDA biterse etkinlik sezon bittikten sonra da LIVE NOW kalıyordu ve
 * `tickSeasonXp` 0 yazıyordu (Sezon 4 "--uygula anı + 30 gün" → 2-3 Ocak 2027'de
 * biter; 1-3 Ocak bir "2X" hafta sonu). Yeni yasalar:
 *  Y4c SINIR           → sezon TAM etkinlik başlarken biterse gizli (yarı-açık).
 *  Y7  ŞİMDİ = ÖDEME   → ŞİMDİ rafı (ve iOS PulseLedger'ın CANLI noktası) yalnız
 *                        `tickSeasonXp` ŞU AN 2× yazıyorsa "2X" taşır.
 *  Y8  ORTADA BAŞLAYAN → sezon etkinliğin ortasında başlıyorsa başlayana kadar yok.
 *  Y9  GECİKMİŞ DEVİR  → hâlâ SCHEDULED görünen "2X"te KALAN pencere ölçülür.
 *  Y10 SÜRESİ DOLMUŞ   → uzlaştırıcı çevirmeden (≤5 dk) ACTIVE kalan "2X" ŞİMDİ
 *                        rafında yok — o dakikalarda ödeme 1×.
 *  E1–E3 DETAY/KATILIM → takvimde gizli "2X" kodla da açılmaz, katılım yazılmaz.
 *
 * Mutasyon kanıtı: tools/nobet/sezon-4-mutasyon.sh (K1–K4 · N1–N3 · N5–N7 · B1–B2 · E1–E3 bu dosyayı kırar).
 * Koşum: npm run test:izole -- tests/faz4/hxp-bos-vaat-kapisi.test.ts
 */
import prisma from '../../src/core/config/db';
import redisClient from '../../src/core/config/redis';
import {
  EventCalendar,
  enrollEvent,
  getEventCalendar,
  getEventDetail,
} from '../../src/features/events/events.service';
import {
  __resetDoubleYieldCache,
  HXP_CARPAN_ETKINLIK_TIPI,
  tickSeasonXp,
  XP_CONFIG,
} from '../../src/features/season/season.service';
import { processSeasonRollover } from '../../src/jobs/season-rollover.job';
import { resetDatabase } from '../utils/resetDatabase';

const USER = 'hxpBosVaatUser000001';
// Canlıdaki gerçek takvimin şekli: 2026-12-03 ölçümü, etkinlik 4 Aralık 18:00Z.
const NOW = new Date('2026-12-03T04:17:00Z');
const DY_BASLA = new Date('2026-12-04T18:00:00Z');
const DY_BIT = new Date('2026-12-06T22:00:00Z');

async function bayrak(key: string, enabled: boolean) {
  await prisma.featureFlag.upsert({
    where: { key },
    update: { enabled, rolloutPercent: 100 },
    create: { key, enabled, rolloutPercent: 100 },
  });
  await redisClient.del('feature-flags:all').catch(() => undefined);
}

async function etkinlik(code: string, type: string, extra: Record<string, unknown> = {}) {
  return prisma.liveEvent.create({
    data: {
      code,
      title: code.toUpperCase(),
      type,
      scoreMetric: type === HXP_CARPAN_ETKINLIK_TIPI ? null : 'OMEGATSU_COMPLETE',
      status: 'SCHEDULED',
      active: true,
      startsAt: DY_BASLA,
      endsAt: DY_BIT,
      rewardConfigJson: [],
      ...extra,
    },
  });
}

async function sezon(code: string, extra: Record<string, unknown> = {}) {
  return prisma.seasonDefinition.create({
    data: {
      code,
      title: `HIGHWAY PASS — ${code}`,
      status: 'ACTIVE',
      active: true,
      startsAt: new Date('2026-12-03T00:00:00Z'),
      endsAt: new Date('2027-01-02T00:00:00Z'),
      xpPerTier: 400,
      maxTier: 50,
      ...extra,
    },
  });
}

/** Takvimin üç rafındaki kodlar — raf adıyla. */
async function raflar(an: Date = NOW) {
  const cal = await getEventCalendar(USER, an);
  expect(cal.available).toBe(true);
  return {
    now: (cal.now ?? []).map(e => e.code),
    soon: (cal.soon ?? []).map(e => e.code),
    past: (cal.past ?? []).map(e => e.code),
  };
}

/**
 * iOS PulseLedger'ın "CANLI ETKİNLİK" noktası (`PulseLedger.swift` › `.liveEventJoin`):
 * `cal.now.filter { status == "ACTIVE" && !enrolled && !seen }`. Noktanın TEK kaynağı
 * takvimin ŞİMDİ rafıdır — raf doğruysa nokta doğrudur; ikinci bir kaynak yoktur.
 * (`seen` istemcinin yerel belleğidir; burada hiç bakılmamış oyuncu ölçülür.)
 */
function pulseKatilinabilir(cal: EventCalendar): string[] {
  return (cal.now ?? []).filter(e => e.status === 'ACTIVE' && !e.enrolled).map(e => e.code);
}

async function yazilanHxp(): Promise<number> {
  const r = await prisma.seasonXpEvent.aggregate({ where: { userId: USER }, _sum: { xp: true } });
  return r._sum.xp ?? 0;
}

/** `an` anında bir oyun eylemi — ödeme yolunun o an GERÇEKTEN yazdığı HXP. */
async function tik(an: Date, metric: 'LOGIN' | 'OMEGATSU_COMPLETE'): Promise<number> {
  const once = await yazilanHxp();
  __resetDoubleYieldCache(); // çarpan önbelleği duvar saatine bağlı — her an taze sorulur
  await tickSeasonXp(USER, metric, 1, an);
  return (await yazilanHxp()) - once;
}

const girisTiki = (an: Date) => tik(an, 'LOGIN');

// Sezon 4 "--uygula anı + 30 gün": 3 Aralık'ta açılırsa 2 Ocak'ta biter — ve
// 1-3 Ocak bir "2X" hafta sonudur (etkinlik devrinin Cuma 18:00Z → Pazar 22:00Z kalıbı).
const S4_BASLA = new Date('2026-12-03T12:00:00Z');
const S4_BIT = new Date('2027-01-02T12:00:00Z');
const OCAK_DY = 'double_yield_weekend--2027-01-01';
const OCAK_BASLA = new Date('2027-01-01T18:00:00Z');
const OCAK_BIT = new Date('2027-01-03T22:00:00Z');
const DY = 'double_yield_weekend--2026-12-04';

beforeAll(async () => {
  await resetDatabase();
  await prisma.user.create({
    data: {
      id: USER,
      username: USER.toLowerCase(),
      email: `${USER.toLowerCase()}@cryptohighway.com`,
      name: USER,
      identities: { email: [`${USER.toLowerCase()}@cryptohighway.com`] },
      provider: 'password',
      platform: 'IOS',
      isVerified: true,
      status: 'ACTIVE',
    },
  });
}, 60000);

afterAll(async () => {
  await prisma.$disconnect();
  await redisClient.quit().catch(() => undefined);
});

beforeEach(async () => {
  await prisma.liveEvent.deleteMany({}); // katılım satırları cascade
  await prisma.seasonXpEvent.deleteMany({});
  await prisma.userSeasonProgress.deleteMany({});
  await prisma.seasonDefinition.deleteMany({});
  await bayrak('EVENTS_ENABLED', true);
  await bayrak('SEASON_ENABLED', true);
  await bayrak('ORDERS_ENABLED', false); // Convergence girişi rafı kirletmesin
  // Canlıdaki üçlü: aynı hafta sonu, üç tip.
  await etkinlik('double_yield_weekend--2026-12-04', HXP_CARPAN_ETKINLIK_TIPI);
  await etkinlik('lfa_tournament_launch--2026-12-04', 'LFA_TOURNAMENT');
  await etkinlik('trading_cup_launch--2026-12-04', 'TRADING_COMPETITION');
});

describe('boş vaat kapısı — HXP çarpan etkinliği', () => {
  it('🔴 VAKUM: tip sabiti ödeme tarafının okuduğu tiple aynı ve boş değil', () => {
    expect(HXP_CARPAN_ETKINLIK_TIPI).toBe('DOUBLE_YIELD');
  });

  it('Y1 · sezon YOKKEN "2X" duyurulmaz; turnuva ve kupa DURUR', async () => {
    const r = await raflar();
    expect(r.soon).not.toContain('double_yield_weekend--2026-12-04');
    expect(r.soon).toEqual(
      expect.arrayContaining(['lfa_tournament_launch--2026-12-04', 'trading_cup_launch--2026-12-04']),
    );
    expect(r.soon).toHaveLength(2);
  });

  it('Y2 · penceresi kesişen AÇIK sezon varken "2X" görünür (kontrol)', async () => {
    await sezon('season_4');
    const r = await raflar();
    expect(r.soon).toContain('double_yield_weekend--2026-12-04');
    expect(r.soon).toHaveLength(3);
  });

  it('Y2b · SCHEDULED ama açılmış (active:true) sezon da sayılır — devirde ACTIVE olur', async () => {
    await sezon('season_4', { status: 'SCHEDULED', startsAt: new Date('2026-12-04T12:00:00Z') });
    const r = await raflar();
    expect(r.soon).toContain('double_yield_weekend--2026-12-04');
  });

  it('Y3 · karanlık doğmuş (active:false) sezon SAYILMAZ — açılış kararı verilmeden vaat yok', async () => {
    await sezon('season_4', { status: 'SCHEDULED', active: false });
    const r = await raflar();
    expect(r.soon).not.toContain('double_yield_weekend--2026-12-04');
    expect(r.soon).toHaveLength(2);
  });

  it('Y4 · açık sezon var ama pencere etkinlikten ÖNCE bitiyor → gizli', async () => {
    await sezon('season_4', { endsAt: new Date('2026-12-04T17:59:59Z') });
    const r = await raflar();
    expect(r.soon).not.toContain('double_yield_weekend--2026-12-04');
  });

  it('Y4c · SINIR: sezon TAM etkinliğin başladığı anda biterse → gizli (pencereler yarı-açık)', async () => {
    // `getActiveSeason` `endsAt > now` der: bitiş anında sezon YOKTUR, o an 2× ödenmez.
    await sezon('season_4', { endsAt: DY_BASLA });
    const r = await raflar();
    expect(r.soon).not.toContain('double_yield_weekend--2026-12-04');
    expect(r.soon).toHaveLength(2);
  });

  it('Y4b · açık sezon var ama etkinlik bittikten SONRA başlıyor → gizli', async () => {
    // SINIR (Y4c'nin karşı ucu): sezon TAM etkinliğin bittiği anda başlıyor.
    await sezon('season_4', {
      status: 'SCHEDULED',
      startsAt: new Date('2026-12-06T22:00:00Z'),
      endsAt: new Date('2027-01-05T22:00:00Z'),
    });
    const r = await raflar();
    expect(r.soon).not.toContain('double_yield_weekend--2026-12-04');
  });

  it('Y5 · oyuncu için SEASON_ENABLED kapalıysa sezon olsa da gizli (HXP ona hiç yazılmaz)', async () => {
    await sezon('season_4');
    await bayrak('SEASON_ENABLED', false);
    const r = await raflar();
    expect(r.soon).not.toContain('double_yield_weekend--2026-12-04');
    expect(r.soon).toHaveLength(2);
  });

  it('Y6 · RECENT: sezonla kesişmiş geçmiş "2X" kalır, sezonsuz dönen gizlenir', async () => {
    // Canlıdaki gerçek iki tur: 16-18 Ekim (Sezon 3 içinde) ve 27-29 Kasım (sezonsuz).
    await etkinlik('double_yield_weekend--2026-10-16', HXP_CARPAN_ETKINLIK_TIPI, {
      status: 'ENDED',
      startsAt: new Date('2026-10-16T18:00:00Z'),
      endsAt: new Date('2026-10-18T22:00:00Z'),
    });
    await etkinlik('double_yield_weekend--2026-11-27', HXP_CARPAN_ETKINLIK_TIPI, {
      status: 'ENDED',
      startsAt: new Date('2026-11-27T18:00:00Z'),
      endsAt: new Date('2026-11-29T22:00:00Z'),
    });
    await sezon('season_3', {
      status: 'ENDED',
      startsAt: new Date('2026-09-18T21:13:02Z'),
      endsAt: new Date('2026-10-18T21:13:02Z'),
    });
    // RECENT rafı son 14 günü taşır; iki tur aynı anda o pencereye girmediği
    // için her biri kendi anında ölçülür.
    const cal = await getEventCalendar(USER, new Date('2026-11-30T12:00:00Z'));
    const gecmis = (cal.past ?? []).map(e => e.code);
    expect(gecmis).not.toContain('double_yield_weekend--2026-11-27');
    const eski = await getEventCalendar(USER, new Date('2026-10-20T12:00:00Z'));
    const eskiGecmis = (eski.past ?? []).map(e => e.code);
    expect(eskiGecmis).toContain('double_yield_weekend--2026-10-16');
  });

  it('KONTROL · HXP etkinliği yokken (sezon da yokken) liste aynen döner', async () => {
    await prisma.liveEvent.deleteMany({ where: { type: HXP_CARPAN_ETKINLIK_TIPI } });
    const r = await raflar();
    expect(r.soon).toHaveLength(2);
  });
});

describe('ŞİMDİ rafı — duyuru ⇔ ödeme (onarım: kesişim değil "ŞU AN HXP işliyor mu")', () => {
  it('Y7 · sezon "2X"in ORTASINDA biterse: biter bitmez ŞİMDİ rafından ve PulseLedger noktasından düşer', async () => {
    // İncelemenin kanıt senaryosu, birebir: S4 2027-01-02T12:00Z biter; "2X" 01-01 18:00Z → 01-03 22:00Z.
    await prisma.liveEvent.deleteMany({});
    await sezon('season_4', { startsAt: S4_BASLA, endsAt: S4_BIT });
    await etkinlik(OCAK_DY, HXP_CARPAN_ETKINLIK_TIPI, { startsAt: OCAK_BASLA, endsAt: OCAK_BIT });

    // (a) YAKINDA — kalan penceresi açık sezonla kesişiyor (1 Ocak 18:00 → 2 Ocak 12:00 gerçekten 2×)
    expect((await raflar(new Date('2026-12-31T12:00:00Z'))).soon).toContain(OCAK_DY);

    // (b) ŞİMDİ, sezon içinde — görünür VE ödeme yolu gerçekten 2× yazar
    await prisma.liveEvent.update({ where: { code: OCAK_DY }, data: { status: 'ACTIVE' } });
    const sezonIcinde = new Date('2027-01-02T06:00:00Z');
    await processSeasonRollover(sezonIcinde);
    expect(pulseKatilinabilir(await getEventCalendar(USER, sezonIcinde))).toContain(OCAK_DY);
    expect(await girisTiki(sezonIcinde)).toBe(XP_CONFIG.LOGIN.xp * 2);

    // (c) ŞİMDİ, sezon BİTTİKTEN sonra (etkinlik hâlâ ACTIVE) — rafta yok, nokta yok, HXP 0
    const sezonSonrasi = new Date('2027-01-03T06:00:00Z');
    await processSeasonRollover(sezonSonrasi);
    expect((await prisma.seasonDefinition.findUnique({ where: { code: 'season_4' } }))!.status).toBe('ENDED');
    const cal = await getEventCalendar(USER, sezonSonrasi);
    expect((cal.now ?? []).map(e => e.code)).not.toContain(OCAK_DY);
    expect(pulseKatilinabilir(cal)).not.toContain(OCAK_DY);
    expect(await girisTiki(sezonSonrasi)).toBe(0);

    // (d) GEÇMİŞ — bittiğinde RECENT'te kalır: penceresinin bir kısmında GERÇEKTEN ödedi
    await prisma.liveEvent.update({ where: { code: OCAK_DY }, data: { status: 'ENDED' } });
    expect((await raflar(new Date('2027-01-04T06:00:00Z'))).past).toContain(OCAK_DY);
  });

  it('Y8 · sezon "2X"in ORTASINDA başlarsa: başlayana kadar ŞİMDİ rafında yok (HXP 0), başlayınca var (2×)', async () => {
    await prisma.liveEvent.deleteMany({});
    await etkinlik(OCAK_DY, HXP_CARPAN_ETKINLIK_TIPI, { status: 'ACTIVE', startsAt: OCAK_BASLA, endsAt: OCAK_BIT });
    await sezon('season_5', {
      status: 'SCHEDULED',
      startsAt: new Date('2027-01-02T12:00:00Z'),
      endsAt: new Date('2027-02-01T12:00:00Z'),
    });

    const basliyorOnce = new Date('2027-01-02T06:00:00Z');
    await processSeasonRollover(basliyorOnce);
    expect(pulseKatilinabilir(await getEventCalendar(USER, basliyorOnce))).not.toContain(OCAK_DY);
    expect(await girisTiki(basliyorOnce)).toBe(0);

    const basladiktanSonra = new Date('2027-01-03T06:00:00Z');
    await processSeasonRollover(basladiktanSonra);
    expect(pulseKatilinabilir(await getEventCalendar(USER, basladiktanSonra))).toContain(OCAK_DY);
    expect(await girisTiki(basladiktanSonra)).toBe(XP_CONFIG.LOGIN.xp * 2);
  });

  it('Y9 · devri gecikmiş (hâlâ SCHEDULED) "2X": KALAN penceresi sezonla kesişmiyorsa YAKINDA rafında da yok', async () => {
    // Etkinlik uzlaştırıcısı gecikirse (süreç yeniden başlarken) "2X" başlangıcı geçtiği hâlde
    // SCHEDULED görünür; o anda ölçülen şey KALAN penceredir, geçmişte kalan kısmı değil.
    await prisma.liveEvent.deleteMany({});
    await sezon('season_4', { status: 'ENDED', startsAt: S4_BASLA, endsAt: S4_BIT });
    await etkinlik(OCAK_DY, HXP_CARPAN_ETKINLIK_TIPI, { startsAt: OCAK_BASLA, endsAt: OCAK_BIT });
    const r = await raflar(new Date('2027-01-03T06:00:00Z'));
    expect(r.soon).not.toContain(OCAK_DY);
    expect(r.now).not.toContain(OCAK_DY);
  });

  it('Y10 · süresi dolmuş ama uzlaştırıcı henüz çevirmemiş (hâlâ ACTIVE) "2X": ŞİMDİ rafında yok — ödeme o an 1×', async () => {
    // `reconcileEvents` 5 dakikada bir koşar; bitişten sonraki dakikalarda satır ACTIVE kalır.
    // `isDoubleYieldActive` `endsAt > now` der → o dakikalarda 2× YOK; vaat de olmamalı.
    await prisma.liveEvent.deleteMany({});
    await sezon('season_4', { startsAt: new Date('2026-12-20T00:00:00Z'), endsAt: new Date('2027-01-19T00:00:00Z') });
    await etkinlik(OCAK_DY, HXP_CARPAN_ETKINLIK_TIPI, { status: 'ACTIVE', startsAt: OCAK_BASLA, endsAt: OCAK_BIT });
    const OMEGATSU = XP_CONFIG.OMEGATSU_COMPLETE.xp; // günde 50 kez sayılır — aynı gün üç ölçüm sığar

    const icinde = new Date(OCAK_BIT.getTime() - 60 * 60_000); // bitişten 1 sa önce: rafta ve 2×
    expect(pulseKatilinabilir(await getEventCalendar(USER, icinde))).toContain(OCAK_DY);
    expect(await tik(icinde, 'OMEGATSU_COMPLETE')).toBe(OMEGATSU * 2);

    // tam bitiş anı (yarı-açık pencere) ve 2 dk sonrası — satır hâlâ ACTIVE
    for (const an of [OCAK_BIT, new Date(OCAK_BIT.getTime() + 2 * 60_000)]) {
      expect(pulseKatilinabilir(await getEventCalendar(USER, an))).not.toContain(OCAK_DY);
      expect(await tik(an, 'OMEGATSU_COMPLETE')).toBe(OMEGATSU); // 1× — vaat yokken ödeme de yok
    }
  });
});

describe('detay + katılım — takvimde gizli "2X" kodla da verilmez (eski bir listeden basılsa bile)', () => {
  const AN = new Date('2026-12-05T12:00:00Z'); // "2X" hafta sonunun ortası

  it('E1 · sezon yokken: detay 404, katılım 404 ve katılım satırı YAZILMAZ', async () => {
    await prisma.liveEvent.update({ where: { code: DY }, data: { status: 'ACTIVE' } });
    await expect(getEventDetail(USER, DY, AN)).rejects.toMatchObject({ statusCode: 404 });
    await expect(enrollEvent(USER, DY, AN)).rejects.toMatchObject({ statusCode: 404 });
    expect(await prisma.userLiveEventEntry.count({ where: { userId: USER } })).toBe(0);
  });

  it('E2 · KONTROL: sezon şu an açıkken detay açılır ve katılım yazılır', async () => {
    await sezon('season_4');
    await prisma.liveEvent.update({ where: { code: DY }, data: { status: 'ACTIVE' } });
    await expect(getEventDetail(USER, DY, AN)).resolves.toMatchObject({ code: DY, status: 'ACTIVE' });
    await expect(enrollEvent(USER, DY, AN)).resolves.toEqual({ enrolled: true });
    expect(await prisma.userLiveEventEntry.count({ where: { userId: USER } })).toBe(1);
  });

  it('E3 · KONTROL: diğer tipler kapıdan geçmez — sezon yokken turnuvanın detayı açılır, katılım yazılır', async () => {
    const TURNUVA = 'lfa_tournament_launch--2026-12-04';
    await prisma.liveEvent.update({ where: { code: TURNUVA }, data: { status: 'ACTIVE' } });
    await expect(getEventDetail(USER, TURNUVA, AN)).resolves.toMatchObject({ code: TURNUVA });
    await expect(enrollEvent(USER, TURNUVA, AN)).resolves.toEqual({ enrolled: true });
  });
});
