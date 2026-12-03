/**
 * BOŞ VAAT KAPISI — "2X HIGHWAY PASS XP" yalnız HXP İŞLEYEN pencerede duyurulur
 * (2026-12-03 · kol S-sezon · `season.service › hxpPenceresiyleKesisir`).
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
 * Mutasyon kanıtı: tools/nobet/sezon-4-mutasyon.sh (K1–K4 bu dosyayı kırar).
 * Koşum: npm run test:izole -- tests/faz4/hxp-bos-vaat-kapisi.test.ts
 */
import prisma from '../../src/core/config/db';
import redisClient from '../../src/core/config/redis';
import { getEventCalendar } from '../../src/features/events/events.service';
import { HXP_CARPAN_ETKINLIK_TIPI } from '../../src/features/season/season.service';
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
async function raflar() {
  const cal = await getEventCalendar(USER, NOW);
  expect(cal.available).toBe(true);
  return {
    now: (cal.now ?? []).map(e => e.code),
    soon: (cal.soon ?? []).map(e => e.code),
    past: (cal.past ?? []).map(e => e.code),
  };
}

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
  await prisma.liveEvent.deleteMany({});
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

  it('Y4b · açık sezon var ama etkinlik bittikten SONRA başlıyor → gizli', async () => {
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
