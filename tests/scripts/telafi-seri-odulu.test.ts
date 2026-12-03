/**
 * SERİ ÖDÜLÜ TELAFİSİ — kuru koşu varsayılan, uygula idempotent (2026-12-03 · kol S-seri)
 *
 * `scripts/telafi-seri-odulu.ts` canlı veriye para yazan bir yoldur; bu süit onun
 * kapılarını gerçek (izole) DB'de çiviler:
 *  T1 KURU KOŞU varsayılan: `--uygula` yoksa TEK satır yazılmaz, bakiye oynamaz.
 *  T2 Aday ölçütü: o gün zincir var + asıl ödül yok + telafi yok + o gün uygun +
 *     MemoryCore var + tutar belirli. Her atlama SEBEBİYLE sayılır.
 *     Misafirlik o günün İLK ZİNCİR ANINA göre (onarım 2026-12-03 — eski kural
 *     gün sınırıydı): aynı gün önce oynayıp sonra bağlanan (M) · kuyruk
 *     gecikmesi aralığında bağlanan (Q) · zincirle aynı anda bağlanan (E) o gün
 *     misafirdi → ödenmez; aynı gün önce bağlanıp sonra oynayan (S) ödenir.
 *  T3 Tutar = O GÜNKÜ seri × 1000 (bugünkü seri değil); belirsizse ödenmez.
 *  T4 `--uygula`: aday başına BİR ödeme, `streak-daily-telafi:<user>:<gün>`,
 *     kind STREAK_DAILY_REWARD · source SYSTEM · havuz MAIN.
 *  T5 İkinci koşu para oynatmaz: plan "telafi-edilmis" der; bayat plan bile
 *     anahtarda replay olur.
 *  T6 Pencerenin ALT SINIRI 2026-08-22: `streak-daily:` anahtarı 2026-08-21'de
 *     doğdu; daha eski gün "ödenmemiş" görünür ama ödenmişti → reddedilir
 *     (onarım 2026-12-03).
 *  T7 Çifte ödeme, önce canlı sonra telafi: plan okunduktan sonra canlı hat
 *     o günü öderse yazım işlemi `streak-daily:` anahtarını yeniden sorar ve
 *     ödemez (`canliOdendi`).
 *  T8 Çifte ödeme, önce telafi sonra canlı: canlı hat yalnız bugünü öder →
 *     bugün telafi edilmez; varsayılan pencere dünde biter.
 *
 * SAAT: "bugün" `simdi` ile verilir (SIMDI) — 2031 günleri geçmiş sayılsın,
 * gerçek veriyle çakışmasın. Gerçek saat yalnız T6'da (2026 günleri zaten geçmiş).
 */
import { Prisma } from '@prisma/client';
import prisma from '../../src/core/config/db';
import { createMemoryCore } from '../../src/features/memoryCore/memoryCore.service';
import { calistir, telafiUygula, telafiPlaniCikar } from '../../scripts/telafi-seri-odulu';

const D1 = new Date('2031-03-01T00:00:00.000Z');
const D2 = new Date('2031-03-02T00:00:00.000Z');
const D3 = new Date('2031-03-03T00:00:00.000Z');
const D5 = new Date('2031-03-05T00:00:00.000Z');
const D6 = new Date('2031-03-06T00:00:00.000Z');
const D9 = new Date('2031-03-09T00:00:00.000Z');
const D10 = new Date('2031-03-10T00:00:00.000Z');
const D11 = new Date('2031-03-11T00:00:00.000Z');
const SIMDI = new Date('2031-03-10T12:00:00.000Z'); // "bugün" = D10
const PENCERE = ['--bas', '2031-03-01', '--bit', '2031-03-03'];

const KOSU = Date.now().toString(36);
const kimlik = (etiket: string) => `tlf${KOSU}${etiket}`.slice(0, 40);
const A = kimlik('a'); // D1 kayıp (seri 1), D2 ödenmiş
const C = kimlik('c'); // D1 + D2 kayıp (seri 1, 2)
const G = kimlik('g'); // misafir
const B = kimlik('b'); // bot
const L = kimlik('l'); // D1'de misafirdi, D2'de bağlandı
const M = kimlik('m'); // D1 10:00 misafirken zincir, D1 14:00 bağlandı → o gün misafirdi
const S = kimlik('s'); // D1 08:00 bağlandı, D1 15:00 zincir → uygun (gün sınırı hakkı kesmez)
const Q = kimlik('q'); // zincir 10:00:00, bağlanma 10:00:30, sıralama satırı 10:01 → o gün misafirdi
const E = kimlik('e'); // bağlanma anı = zincir anı → belirsiz → ödenmez
const R = kimlik('r'); // D5 aday; plan okunduktan SONRA canlı hat o günü öder (T7)
const V = kimlik('v'); // D9 + D10 (= bugün) zincir (T8)
const N = kimlik('n'); // MemoryCore yok
const K = kimlik('k'); // seri D1'den sonra kırıldı → tutar belirsiz
const T = kimlik('t'); // D1 zaten telafi edilmiş

async function oyuncu(
  id: string,
  o: { isGuest?: boolean; isBot?: boolean; linkedAt?: Date | null; isVerified?: boolean; cekirdek?: boolean } = {},
) {
  await prisma.user.create({
    data: {
      id,
      username: id.toLowerCase(),
      email: `${id.toLowerCase()}@cryptohighway.test`,
      name: id,
      identities: {},
      provider: 'password',
      platform: 'IOS',
      status: 'ACTIVE',
      isGuest: o.isGuest ?? false,
      isBot: o.isBot ?? false,
      linkedAt: o.linkedAt ?? null,
      isVerified: o.isVerified ?? true,
    },
  });
  if (o.cekirdek !== false) await createMemoryCore(id);
}

const ilerleme = (userId: string, currentStreak: number, lastActiveDate: Date) =>
  prisma.userMissionProgress.create({ data: { userId, currentStreak, longestStreak: currentStreak, lastActiveDate } });

const saat = (gun: Date, hhmmss: string) => new Date(`${gun.toISOString().slice(0, 10)}T${hhmmss}Z`);

/**
 * O günün sıralama satırı — canlıdaki gibi iki izle: `bestScoredAt` (zincirin
 * soketteki anı) ve `createdAt` (sıralama işinin satırı doğurduğu an, birkaç ms
 * sonra). Varsayılan: öğlen zinciri.
 */
const zincirGunu = (userId: string, gun: Date, iz: { zincir?: string; satir?: string } = {}) =>
  prisma.lfaLeaderboard.create({
    data: {
      userId,
      periodType: 'DAILY',
      periodStart: gun,
      bestScore: 10,
      mr: 1,
      playCount: 1,
      bestScoredAt: saat(gun, iz.zincir ?? '12:00:00.000'),
      createdAt: saat(gun, iz.satir ?? '12:00:00.050'),
    },
  });

const odulSatiri = (userId: string, anahtar: string, tutar: number) =>
  prisma.economyMutation.create({
    data: { idempotencyKey: anahtar, userId, kind: 'STREAK_DAILY_REWARD', source: 'GAMEPLAY', deltaP1x: new Prisma.Decimal(tutar) },
  });

const TUM = [A, C, G, B, L, N, K, T, M, S, Q, E, R, V];
const bakiyeler = async (): Promise<Record<string, string>> => {
  const satirlar = await prisma.memoryCore.findMany({ where: { userId: { in: TUM } }, select: { userId: true, p1xBalance: true } });
  return Object.fromEntries(satirlar.map(s => [s.userId, s.p1xBalance.toString()]));
};
const mutasyonSayisi = () => prisma.economyMutation.count({ where: { userId: { in: TUM } } });
const fark = (sonra: Record<string, string>, once: Record<string, string>, id: string) =>
  new Prisma.Decimal(sonra[id]).minus(once[id]).toString();

beforeAll(async () => {
  await oyuncu(A);
  await ilerleme(A, 2, D2);
  await zincirGunu(A, D1);
  await zincirGunu(A, D2);
  await odulSatiri(A, `streak-daily:${A}:2031-03-02`, 2000);

  await oyuncu(C);
  await ilerleme(C, 2, D2);
  await zincirGunu(C, D1);
  await zincirGunu(C, D2);

  await oyuncu(G, { isGuest: true, isVerified: false });
  await ilerleme(G, 1, D1);
  await zincirGunu(G, D1);

  await oyuncu(B, { isBot: true });
  await ilerleme(B, 1, D1);
  await zincirGunu(B, D1);

  await oyuncu(L, { linkedAt: new Date('2031-03-02T12:00:00.000Z') });
  await ilerleme(L, 2, D2);
  await zincirGunu(L, D1);

  await oyuncu(N, { cekirdek: false });
  await ilerleme(N, 1, D1);
  await zincirGunu(N, D1);

  await oyuncu(K);
  await ilerleme(K, 1, D3);
  await zincirGunu(K, D1);

  await oyuncu(T);
  await ilerleme(T, 1, D1);
  await zincirGunu(T, D1);
  await odulSatiri(T, `streak-daily-telafi:${T}:2031-03-01`, 1000);

  // ── Misafirlik zincir anına göre (gün sınırı değil) ──
  await oyuncu(M, { linkedAt: saat(D1, '14:00:00.000') });
  await ilerleme(M, 1, D1);
  await zincirGunu(M, D1, { zincir: '10:00:00.000', satir: '10:00:00.050' });

  await oyuncu(S, { linkedAt: saat(D1, '08:00:00.000') });
  await ilerleme(S, 1, D1);
  await zincirGunu(S, D1, { zincir: '15:00:00.000', satir: '15:00:00.050' });

  await oyuncu(Q, { linkedAt: saat(D1, '10:00:30.000') });
  await ilerleme(Q, 1, D1);
  await zincirGunu(Q, D1, { zincir: '10:00:00.000', satir: '10:01:00.000' });

  await oyuncu(E, { linkedAt: saat(D1, '12:00:00.000') });
  await ilerleme(E, 1, D1);
  await zincirGunu(E, D1, { zincir: '12:00:00.000', satir: '12:00:00.050' });

  // ── Çifte ödeme kapıları (ayrı pencereler: D5 · D9–D10) ──
  await oyuncu(R);
  await ilerleme(R, 1, D5);
  await zincirGunu(R, D5);

  await oyuncu(V);
  await ilerleme(V, 2, D10);
  await zincirGunu(V, D9);
  await zincirGunu(V, D10);
}, 60000);

afterAll(async () => {
  await prisma.$disconnect();
});

describe('seri ödülü telafisi', () => {
  it('🔴 T1+T2+T3 KURU KOŞU (varsayılan): adaylar ve sebepler doğru, TEK satır yazılmaz', async () => {
    const onceB = await bakiyeler();
    const onceM = await mutasyonSayisi();

    const r = await calistir(PENCERE, SIMDI);

    expect(r.uygulandi).toBe(false);
    expect(r.sonuc).toBeUndefined();
    expect(r.plan.incelenenZincirliGun).toBe(14); // vakum: tohum gerçekten okundu
    expect(r.plan.adaylar.map(a => [a.userId, a.gun, a.seri, a.tutar])).toEqual(
      [
        [A, '2031-03-01', 1, '1000'], // bugünkü seri 2 DEĞİL — o günkü seri 1
        [C, '2031-03-01', 1, '1000'],
        [C, '2031-03-02', 2, '2000'],
        [S, '2031-03-01', 1, '1000'], // aynı gün ÖNCE bağlandı, SONRA oynadı → hakkı
      ].sort((x, y) => `${x[1]}${x[0]}`.localeCompare(`${y[1]}${y[0]}`)),
    );
    expect(r.plan.toplamP1x).toBe('5000');
    const sebep = Object.fromEntries(r.plan.atlananlar.map(a => [`${a.userId}|${a.gun}`, a.sebep]));
    expect(sebep).toEqual({
      [`${A}|2031-03-02`]: 'odenmis',
      [`${G}|2031-03-01`]: 'uygun-degil',
      [`${B}|2031-03-01`]: 'bot',
      [`${L}|2031-03-01`]: 'o-gun-misafirdi',
      [`${N}|2031-03-01`]: 'memorycore-yok',
      [`${K}|2031-03-01`]: 'tutar-belirsiz',
      [`${T}|2031-03-01`]: 'telafi-edilmis',
      [`${M}|2031-03-01`]: 'o-gun-misafirdi', // aynı gün önce oynadı, SONRA bağlandı
      [`${Q}|2031-03-01`]: 'o-gun-misafirdi', // satır geç doğdu ama zincir bağlanmadan önceydi
      [`${E}|2031-03-01`]: 'o-gun-misafirdi', // eşitlik: belirsizse ödenmez
    });

    expect(await mutasyonSayisi()).toBe(onceM);
    expect(await bakiyeler()).toEqual(onceB);
  }, 30000);

  it('🔴 T4 --uygula: aday başına BİR ödeme, telafi anahtarıyla, asıl ödülün türü/havuzu', async () => {
    const onceB = await bakiyeler();
    const anaHavuz = async (userId: string) =>
      (
        await prisma.memoryCorePoolBalance.findFirstOrThrow({
          where: { pool: 'MAIN', memoryCore: { userId } },
          select: { p1xBalance: true },
        })
      ).p1xBalance;
    const onceHavuzC = await anaHavuz(C);

    const r = await calistir([...PENCERE, '--uygula'], SIMDI);

    expect(r.uygulandi).toBe(true);
    expect(r.sonuc).toEqual({ odenen: 4, replay: 0, canliOdendi: 0, dusen: 0, odenenP1x: '5000' });
    const sonraB = await bakiyeler();
    expect(fark(sonraB, onceB, A)).toBe('1000');
    expect(fark(sonraB, onceB, C)).toBe('3000');
    expect(fark(sonraB, onceB, S)).toBe('1000');
    for (const id of [G, B, L, K, T, M, Q, E]) expect(fark(sonraB, onceB, id)).toBe('0');

    const satirlar = await prisma.economyMutation.findMany({
      where: { idempotencyKey: { startsWith: 'streak-daily-telafi:' }, userId: { in: [A, C, S] } },
      orderBy: { idempotencyKey: 'asc' },
      select: { idempotencyKey: true, kind: true, source: true, deltaP1x: true },
    });
    expect(satirlar.map(s => [s.idempotencyKey, s.kind, s.source, s.deltaP1x.toString()])).toEqual(
      [
        [`streak-daily-telafi:${A}:2031-03-01`, 'STREAK_DAILY_REWARD', 'SYSTEM', '1000'],
        [`streak-daily-telafi:${C}:2031-03-01`, 'STREAK_DAILY_REWARD', 'SYSTEM', '1000'],
        [`streak-daily-telafi:${C}:2031-03-02`, 'STREAK_DAILY_REWARD', 'SYSTEM', '2000'],
        [`streak-daily-telafi:${S}:2031-03-01`, 'STREAK_DAILY_REWARD', 'SYSTEM', '1000'],
      ].sort((x, y) => x[0].localeCompare(y[0])),
    );
    // Havuz MAIN: ödeme ana havuza düştü (asıl ödülle aynı cep).
    expect((await anaHavuz(C)).minus(onceHavuzC).toString()).toBe('3000');
  }, 30000);

  it('🔴 T5 İKİNCİ KOŞU para oynatmaz — plan "telafi-edilmis" der, bayat plan anahtarda replay olur', async () => {
    const onceB = await bakiyeler();
    const onceM = await mutasyonSayisi();

    const r = await calistir([...PENCERE, '--uygula'], SIMDI);
    expect(r.plan.adaylar).toHaveLength(0);
    expect(r.sonuc).toEqual({ odenen: 0, replay: 0, canliOdendi: 0, dusen: 0, odenenP1x: '0' });
    expect(r.plan.atlananlar.filter(a => a.sebep === 'telafi-edilmis')).toHaveLength(5); // A·D1, C·D1, C·D2, S·D1, T·D1

    // Bayat plan (ilk koşunun adayları) yeniden uygulanırsa: fasad anahtarı tanır.
    const bayat = await telafiPlaniCikar({ bas: D1, bit: D3, simdi: SIMDI });
    const zorla = { ...bayat, adaylar: [
      { userId: A, gun: '2031-03-01', seri: 1, tutar: '1000', anahtar: `streak-daily-telafi:${A}:2031-03-01` },
      { userId: C, gun: '2031-03-02', seri: 2, tutar: '2000', anahtar: `streak-daily-telafi:${C}:2031-03-02` },
    ] };
    expect(await telafiUygula(zorla)).toEqual({ odenen: 0, replay: 2, canliOdendi: 0, dusen: 0, odenenP1x: '0' });

    expect(await mutasyonSayisi()).toBe(onceM);
    expect(await bakiyeler()).toEqual(onceB);
  }, 30000);

  it('🔴 T6 ALT SINIR: --bas 2026-08-22\'den önce olamaz (anahtar yoktu → "ödenmemiş" yalan olur)', async () => {
    await expect(calistir(['--bas', '2026-08-21', '--bit', '2026-08-23'])).rejects.toThrow(/2026-08-22/);
    // Kapı planın kendisinde: betiği atlayıp plan çıkaran da geçemez.
    await expect(
      telafiPlaniCikar({ bas: new Date('2026-08-01T00:00:00.000Z'), bit: new Date('2026-08-23T00:00:00.000Z') }),
    ).rejects.toThrow(/2026-08-22/);
    const r = await calistir(['--bas', '2026-08-22', '--bit', '2026-08-23']);
    expect([r.uygulandi, r.plan.bas, r.plan.bit]).toEqual([false, '2026-08-22', '2026-08-23']);
  }, 30000);

  it('🔴 T7 ÖNCE CANLI, SONRA TELAFİ: yazım işlemi canlı anahtarı yeniden sorar — ödenmiş güne ödemez', async () => {
    const plan = await telafiPlaniCikar({ bas: D5, bit: D6, simdi: SIMDI });
    expect(plan.adaylar.map(a => [a.userId, a.gun])).toEqual([[R, '2031-03-05']]);

    // Plan okunduktan SONRA canlı hat o günü öder (anahtarlar farklı — fasad ayırt edemez).
    await odulSatiri(R, `streak-daily:${R}:2031-03-05`, 1000);
    const onceB = await bakiyeler();
    const onceM = await mutasyonSayisi();

    expect(await telafiUygula(plan)).toEqual({ odenen: 0, replay: 0, canliOdendi: 1, dusen: 0, odenenP1x: '0' });
    expect(await mutasyonSayisi()).toBe(onceM);
    expect(await bakiyeler()).toEqual(onceB);
    expect(await prisma.economyMutation.count({ where: { idempotencyKey: `streak-daily-telafi:${R}:2031-03-05` } })).toBe(0);
  }, 30000);

  it('🔴 T8 ÖNCE TELAFİ, SONRA CANLI: bugün telafi edilmez — varsayılan pencere dünde biter', async () => {
    // Canlı hat bugünün ödülünü hâlâ ödeyebilir; bugünü kapsayan pencere reddedilir.
    await expect(calistir(['--bas', '2031-03-09', '--bit', '2031-03-11'], SIMDI)).rejects.toThrow(/bugün/);
    await expect(telafiPlaniCikar({ bas: D9, bit: D11, simdi: SIMDI })).rejects.toThrow(/bugün/);

    const r = await calistir(['--bas', '2031-03-09'], SIMDI); // --bit verilmedi
    expect(r.plan.bit).toBe('2031-03-10'); // bit HARİÇ → son gün dün
    expect(r.plan.incelenenZincirliGun).toBe(1); // V'nin BUGÜNKÜ zinciri okunmadı
    expect(r.plan.adaylar.map(a => [a.userId, a.gun, a.seri, a.tutar])).toEqual([[V, '2031-03-09', 1, '1000']]);
    expect(D10.toISOString().slice(0, 10)).toBe(r.plan.bit); // vakum: "bugün" gerçekten SIMDI'nin günü
  }, 30000);
});
