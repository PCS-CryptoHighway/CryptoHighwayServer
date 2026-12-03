/**
 * SERİ ÖDÜLÜ TELAFİSİ — VARSAYILAN KURU KOŞU (2026-12-03 · kol S-seri)
 *
 * ═══ NE TELAFİ EDİLİR ═══════════════════════════════════════════════════
 * `recordActivity` (fix/seri-odulu-ilk-yurutme öncesi) "günün ilk zinciri"ni seri
 * dalından türetiyordu: günün ilk kaydı REACTION (sinyal Uygula · elle kapatma ·
 * Daily Challenge talebi) olunca aynı günün ilk LFA zinciri ödülsüz kalıyordu.
 * Kaybolan para: o günkü seri × 1000 P1X (`computeDailyStreakP1xReward`).
 *
 * ═══ ÖLÇÜT (salt-okur sayımla AYNI: tools/prod-yaz/seri-odulu-kayip-oku.js) ══
 *   · o gün EXECUTE var  = LfaLeaderboard DAILY satırı (periodStart = gün, playCount ≥ 1);
 *     LFA soketinde sıralama işi ile recordActivity('EXECUTE') aynı (bayraksız) dalda.
 *   · o gün ÖDENMEMİŞ    = `streak-daily:<user>:<gün>` satırı yok
 *   · daha önce TELAFİ EDİLMEMİŞ = `streak-daily-telafi:<user>:<gün>` satırı yok
 *   · o gün UYGUN        = `isDailyStreakRewardEligible` (tek kaynak) + bot değil +
 *     o gün bağlıydı (linkedAt o günden sonra değil) + MemoryCore var
 *   · TUTAR              = o günkü seri × 1000; o günkü seri = currentStreak −
 *     (lastActiveDate − gün), yalnız seri o günden bugüne kırılmadıysa (≥ 1).
 *     Belirsizse ÖDENMEZ — tutar UYDURULMAZ; sayılır ve basılır.
 *
 * ═══ YAZIM (yalnız --uygula) ════════════════════════════════════════════
 * `applyMutationTx` (fasad: audit satırı + idempotency + P1X-satılmaz invaryantı) ·
 * kind STREAK_DAILY_REWARD · source SYSTEM · pool MAIN · açıklama asıl ödülle AYNI
 * biçim (yeni oyuncu metni YOK) · idempotencyKey `streak-daily-telafi:<user>:<gün>`
 * → ikinci koşu replay olur, para oynamaz. Satır başına ayrı işlem: biri düşerse
 * ötekiler geri sarılmaz, düşen sayılır.
 *
 * ⚠ CANLI VERİYE YAZAR → yalnız Reader'ın açık "evet"iyle (yetki testi: prod verisi).
 *   npx tsx scripts/telafi-seri-odulu.ts                      → sayar/basar, YAZMAZ
 *   npx tsx scripts/telafi-seri-odulu.ts --uygula             → yazar
 *   --bas 2026-12-02 --bit 2026-12-04                          (UTC gün; bit HARİÇ;
 *                                                               varsayılan bas 2026-12-02, bit yarın)
 * Kimlik basılmaz; satırlar kısaltılmış kimlik (8 hane) + gün + seri + tutar.
 */
import { Prisma } from '@prisma/client';
import prisma from '../src/core/config/db';
import { applyMutationTx } from '../src/features/memoryCore/economy.service';
import {
  computeDailyStreakP1xReward,
  isDailyStreakRewardEligible,
} from '../src/features/mission/mission.progress.service';

const GUN_MS = 86_400_000;
export const VARSAYILAN_BAS = '2026-12-02';

export type AtlamaSebebi =
  | 'odenmis'
  | 'telafi-edilmis'
  | 'kullanici-yok'
  | 'bot'
  | 'uygun-degil'
  | 'o-gun-misafirdi'
  | 'memorycore-yok'
  | 'tutar-belirsiz';

export interface TelafiAdayi {
  userId: string;
  gun: string; // YYYY-MM-DD (UTC)
  seri: number;
  tutar: string; // P1X, tam sayı metni
  anahtar: string;
}

export interface TelafiPlani {
  bas: string;
  bit: string;
  incelenenZincirliGun: number;
  adaylar: TelafiAdayi[];
  atlananlar: { userId: string; gun: string; sebep: AtlamaSebebi }[];
  toplamP1x: string;
}

export const asilAnahtar = (userId: string, gun: string): string => `streak-daily:${userId}:${gun}`;
export const telafiAnahtari = (userId: string, gun: string): string => `streak-daily-telafi:${userId}:${gun}`;

const gunMetni = (d: Date): string => d.toISOString().slice(0, 10);
const utcGece = (d: Date): Date => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
const kisalt = (id: string): string => id.slice(0, 8);

/** O günkü seri — seri o günden `lastActiveDate`e kırılmadıysa; aksi `null` (belirsiz). */
export function oGunkuSeri(
  ilerleme: { currentStreak: number; lastActiveDate: Date | null } | undefined,
  gun: Date,
): number | null {
  if (!ilerleme || !ilerleme.lastActiveDate) return null;
  const fark = Math.round((utcGece(ilerleme.lastActiveDate).getTime() - gun.getTime()) / GUN_MS);
  if (fark < 0) return null;
  const seri = ilerleme.currentStreak - fark;
  return seri >= 1 ? seri : null;
}

/** O gün ödüle uygun muydu — `null` = uygun, aksi atlama sebebi. */
export function oGunUygunlugu(
  kullanici: { id: string; isBot: boolean; isGuest: boolean; linkedAt: Date | null; isVerified: boolean } | undefined,
  gun: Date,
): AtlamaSebebi | null {
  if (!kullanici) return 'kullanici-yok';
  if (kullanici.isBot || kullanici.id.startsWith('bot_')) return 'bot';
  if (
    !isDailyStreakRewardEligible({
      isGuest: kullanici.isGuest,
      linkedAt: kullanici.linkedAt,
      isVerified: kullanici.isVerified,
    })
  ) {
    return 'uygun-degil';
  }
  // Bugün bağlı ama o gün misafirdi: ödeme hattı o gün de ödemezdi.
  if (kullanici.linkedAt && kullanici.linkedAt.getTime() >= gun.getTime() + GUN_MS) return 'o-gun-misafirdi';
  return null;
}

async function dilimle<T, R>(liste: T[], boy: number, is: (dilim: T[]) => Promise<R[]>): Promise<R[]> {
  const sonuc: R[] = [];
  for (let i = 0; i < liste.length; i += boy) sonuc.push(...(await is(liste.slice(i, i + boy))));
  return sonuc;
}

/**
 * Salt OKUR — veritabanı da ZORLAR: okumalar tek işlemde, işlemin ilk ifadesi
 * `SET TRANSACTION READ ONLY` (canlı okuma kuralı). Kuru koşunun yazamadığı
 * yalnız koşulla değil yapıyla da garantidir.
 */
export async function telafiPlaniCikar(opts: { bas: Date; bit: Date }): Promise<TelafiPlani> {
  const bas = utcGece(opts.bas);
  const bit = utcGece(opts.bit);
  const veri = await prisma.$transaction(
    async tx => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      const zincirliGunler = await tx.lfaLeaderboard.findMany({
        where: { periodType: 'DAILY', periodStart: { gte: bas, lt: bit }, playCount: { gte: 1 } },
        select: { userId: true, periodStart: true },
        orderBy: [{ periodStart: 'asc' }, { userId: 'asc' }],
      });
      const kimlikler = [...new Set(zincirliGunler.map(z => z.userId))];
      const anahtarlar = zincirliGunler.flatMap(z => {
        const g = gunMetni(utcGece(z.periodStart));
        return [asilAnahtar(z.userId, g), telafiAnahtari(z.userId, g)];
      });
      const mevcutAnahtarlar = await dilimle(anahtarlar, 500, dilim =>
        tx.economyMutation.findMany({ where: { idempotencyKey: { in: dilim } }, select: { idempotencyKey: true } }),
      );
      const kullanicilar = await dilimle(kimlikler, 500, dilim =>
        tx.user.findMany({
          where: { id: { in: dilim } },
          select: { id: true, isBot: true, isGuest: true, linkedAt: true, isVerified: true },
        }),
      );
      const ilerlemeler = await dilimle(kimlikler, 500, dilim =>
        tx.userMissionProgress.findMany({
          where: { userId: { in: dilim } },
          select: { userId: true, currentStreak: true, lastActiveDate: true },
        }),
      );
      const cekirdekler = await dilimle(kimlikler, 500, dilim =>
        tx.memoryCore.findMany({ where: { userId: { in: dilim } }, select: { userId: true } }),
      );
      return { zincirliGunler, mevcutAnahtarlar, kullanicilar, ilerlemeler, cekirdekler };
    },
    { timeout: 120000, maxWait: 20000 },
  );
  const zincirliGunler = veri.zincirliGunler;
  const mevcutAnahtarlar = new Set(veri.mevcutAnahtarlar.map(m => m.idempotencyKey));
  const kullanicilar = new Map(veri.kullanicilar.map(u => [u.id, u]));
  const ilerlemeler = new Map(veri.ilerlemeler.map(p => [p.userId, p]));
  const cekirdekli = new Set(veri.cekirdekler.map(m => m.userId));

  const adaylar: TelafiAdayi[] = [];
  const atlananlar: TelafiPlani['atlananlar'] = [];
  let toplam = new Prisma.Decimal(0);
  for (const z of zincirliGunler) {
    const gun = utcGece(z.periodStart);
    const g = gunMetni(gun);
    const atla = (sebep: AtlamaSebebi) => atlananlar.push({ userId: z.userId, gun: g, sebep });
    if (mevcutAnahtarlar.has(asilAnahtar(z.userId, g))) { atla('odenmis'); continue; }
    if (mevcutAnahtarlar.has(telafiAnahtari(z.userId, g))) { atla('telafi-edilmis'); continue; }
    const uygunluk = oGunUygunlugu(kullanicilar.get(z.userId), gun);
    if (uygunluk) { atla(uygunluk); continue; }
    if (!cekirdekli.has(z.userId)) { atla('memorycore-yok'); continue; }
    const seri = oGunkuSeri(ilerlemeler.get(z.userId), gun);
    if (seri === null) { atla('tutar-belirsiz'); continue; }
    const tutar = computeDailyStreakP1xReward(seri);
    toplam = toplam.plus(tutar);
    adaylar.push({ userId: z.userId, gun: g, seri, tutar, anahtar: telafiAnahtari(z.userId, g) });
  }
  return {
    bas: gunMetni(bas),
    bit: gunMetni(bit),
    incelenenZincirliGun: zincirliGunler.length,
    adaylar,
    atlananlar,
    toplamP1x: toplam.toFixed(0),
  };
}

/** YAZAR — yalnız `calistir` içinden, `--uygula` ile çağrılır. */
export async function telafiUygula(plan: TelafiPlani): Promise<{ odenen: number; replay: number; dusen: number; odenenP1x: string }> {
  let odenen = 0;
  let replay = 0;
  let dusen = 0;
  let odenenP1x = new Prisma.Decimal(0);
  for (const a of plan.adaylar) {
    try {
      const { replayed } = await prisma.$transaction(tx =>
        applyMutationTx(tx, {
          userId: a.userId,
          kind: 'STREAK_DAILY_REWARD',
          source: 'SYSTEM',
          deltaP1x: new Prisma.Decimal(a.tutar),
          pool: 'MAIN',
          idempotencyKey: a.anahtar,
          // Asıl ödülün açıklamasıyla AYNI biçim — yeni oyuncu metni doğmaz.
          description: `Daily streak reward (streak ${a.seri})`,
        }),
      );
      if (replayed) replay += 1;
      else {
        odenen += 1;
        odenenP1x = odenenP1x.plus(a.tutar);
      }
    } catch (err) {
      dusen += 1;
      console.error(`[telafi] DÜŞTÜ ${kisalt(a.userId)} ${a.gun}: ${String((err as Error)?.message ?? err).slice(0, 200)}`);
    }
  }
  return { odenen, replay, dusen, odenenP1x: odenenP1x.toFixed(0) };
}

function bayrakDegeri(argv: string[], ad: string): string | undefined {
  const i = argv.indexOf(ad);
  return i >= 0 ? argv[i + 1] : undefined;
}

export async function calistir(argv: string[]): Promise<{ plan: TelafiPlani; uygulandi: boolean; sonuc?: Awaited<ReturnType<typeof telafiUygula>> }> {
  const uygula = argv.includes('--uygula');
  const yarin = new Date(utcGece(new Date()).getTime() + GUN_MS);
  const bas = new Date(`${bayrakDegeri(argv, '--bas') ?? VARSAYILAN_BAS}T00:00:00.000Z`);
  const bit = new Date(`${bayrakDegeri(argv, '--bit') ?? gunMetni(yarin)}T00:00:00.000Z`);
  if (Number.isNaN(bas.getTime()) || Number.isNaN(bit.getTime()) || bas >= bit) {
    throw new Error('--bas / --bit geçersiz (YYYY-MM-DD, bas < bit)');
  }

  const plan = await telafiPlaniCikar({ bas, bit });
  const sebepler: Record<string, number> = {};
  for (const a of plan.atlananlar) sebepler[a.sebep] = (sebepler[a.sebep] ?? 0) + 1;
  console.log(
    `[telafi] mod=${uygula ? 'UYGULA' : 'KURU'} · pencere ${plan.bas} → ${plan.bit} (bit hariç) · ` +
      `incelenen zincirli oyuncu-gün ${plan.incelenenZincirliGun} · ADAY ${plan.adaylar.length} · ` +
      `toplam ${plan.toplamP1x} P1X · atlanan ${JSON.stringify(sebepler)}`,
  );
  for (const a of plan.adaylar) {
    console.log(`  aday ${kisalt(a.userId)} · ${a.gun} · seri ${a.seri} · ${a.tutar} P1X`);
  }
  if (!uygula) {
    console.log('[telafi] KURU KOŞU — hiçbir satır yazılmadı. Yazmak için --uygula (Reader evet\'i şart).');
    return { plan, uygulandi: false };
  }
  const sonuc = await telafiUygula(plan);
  console.log(
    `[telafi] UYGULANDI · ödenen ${sonuc.odenen} (${sonuc.odenenP1x} P1X) · replay ${sonuc.replay} · düşen ${sonuc.dusen}`,
  );
  return { plan, uygulandi: true, sonuc };
}

if (require.main === module) {
  calistir(process.argv.slice(2))
    .then(r => {
      if (r.sonuc && r.sonuc.dusen > 0) process.exitCode = 1;
    })
    .catch(err => {
      console.error('[telafi] hata', String((err as Error)?.message ?? err).slice(0, 300));
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
