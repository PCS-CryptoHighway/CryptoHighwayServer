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
 *   · o gün UYGUN        = `seriGunuUygunlugu` (TEK kural, sayımla ortak:
 *     src/features/mission/seri-odulu-gun-kurali.ts) + MemoryCore var. Kural: bot
 *     değil + ödül predikatı (`isRewardEligible`) + o günün İLK ZİNCİRİNDE bağlıydı
 *     (zincir anı > linkedAt; gün sınırı DEĞİL — aynı gün önce oynayıp sonra
 *     bağlanan o gün misafirdi, önce bağlanıp sonra oynayan değildi).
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
 * ═══ ÇİFTE ÖDEME — İKİ SIRA, İKİ KAPI (2026-12-03 onarımı) ══════════════
 * Telafi anahtarı canlı ödülün anahtarından farklı; fasad iki ödemeyi ayırt EDEMEZ.
 *   · Önce canlı, sonra telafi: yazım işleminin İÇİNDE `streak-daily:<user>:<gün>`
 *     yeniden sorulur; varsa ödenmez, `canliOdendi` sayılır.
 *   · Önce telafi, sonra canlı: canlı hat yalnız BUGÜNÜ öder (anahtar o anki UTC gün).
 *     Bugün telafi edilmez — pencere en geç bugün başında biter (bit ≤ bugün). Günün
 *     ilk zincirinde recordActivity geri sarıldıysa canlı hat aynı günün sonraki
 *     zincirinde öder; telafi o güne ancak ertesi gün bakar.
 *
 * ⚠ CANLI VERİYE YAZAR → yalnız Reader'ın açık "evet"iyle (yetki testi: prod verisi).
 *   npx tsx scripts/telafi-seri-odulu.ts                      → sayar/basar, YAZMAZ
 *   npx tsx scripts/telafi-seri-odulu.ts --uygula             → yazar
 *   --bas 2026-12-02 --bit 2026-12-04                          (UTC gün; bit HARİÇ;
 *                                                               varsayılan bas 2026-12-02, bit BUGÜN;
 *                                                               bas ≥ ALT_SINIR 2026-08-22, bit ≤ bugün)
 *   Deploy günü dahil edilecekse ertesi gün koşulur (bugün hariç kuralı).
 * Kimlik basılmaz; satırlar kısaltılmış kimlik (8 hane) + gün + seri + tutar.
 */
import { Prisma } from '@prisma/client';
import prisma from '../src/core/config/db';
import { applyMutationTx } from '../src/features/memoryCore/economy.service';
import { computeDailyStreakP1xReward } from '../src/features/mission/mission.progress.service';
import {
  ilkZincirAni,
  seriGunuUygunlugu,
  type SeriGunuSebebi,
} from '../src/features/mission/seri-odulu-gun-kurali';

const GUN_MS = 86_400_000;
export const VARSAYILAN_BAS = '2026-12-02';

/**
 * PENCERENİN ALT SINIRI (2026-12-03 onarımı). `streak-daily:` anahtarı 20018d7 ile doğdu
 * (2026-08-21) — o güne dek ödül fasadsız ve ANAHTARSIZ yazılıyordu. Daha eski zincirli
 * bir gün "ödenmemiş" GÖRÜNÜR ama ödenmişti; seri kırılmadıysa tutar da hesaplanır →
 * FAZLA ödeme. İlk tam gün 2026-08-22 (anahtarın doğduğu gün yarım). Ölçüm tutarlı:
 * 08-22 → 12-01 arası 30 ödenmiş, 0 ödenmemiş-uygun (rapor §4) — anahtar o günlerde
 * canlıydı. Salt-okur sayımın BAGLAM_BAS'ı da bu gündür.
 */
export const ALT_SINIR = '2026-08-22';

/** Pencere kapısı — her plan buradan geçer; geçmezse tek satır okunmaz. */
export function pencereyiDogrula(bas: Date, bit: Date, bugun: Date): void {
  if (Number.isNaN(bas.getTime()) || Number.isNaN(bit.getTime()) || bas >= bit) {
    throw new Error('--bas / --bit geçersiz (YYYY-MM-DD, bas < bit)');
  }
  // Bugün canlı hat hâlâ ödeyebilir (önce telafi, sonra canlı = çifte ödeme).
  if (bit.getTime() > bugun.getTime()) {
    throw new Error(
      `--bit bugünü (${gunMetni(bugun)}) geçemez: canlı hat bugünün ödülünü hâlâ ödeyebilir — ` +
        'telafi yalnız geçmiş günleri kapsar, bugünün kaybı yarın koşulur',
    );
  }
  if (bas.getTime() < Date.parse(`${ALT_SINIR}T00:00:00.000Z`)) {
    throw new Error(
      `--bas ${ALT_SINIR} gününden önce olamaz: streak-daily anahtarı 2026-08-21'de doğdu, ` +
        'öncesinde "ödenmemiş" görünen gün ödenmişti',
    );
  }
}

export type AtlamaSebebi = SeriGunuSebebi | 'odenmis' | 'telafi-edilmis' | 'memorycore-yok' | 'tutar-belirsiz';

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
export async function telafiPlaniCikar(opts: { bas: Date; bit: Date; simdi?: Date }): Promise<TelafiPlani> {
  const bas = utcGece(opts.bas);
  const bit = utcGece(opts.bit);
  pencereyiDogrula(bas, bit, utcGece(opts.simdi ?? new Date()));
  const veri = await prisma.$transaction(
    async tx => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      const zincirliGunler = await tx.lfaLeaderboard.findMany({
        where: { periodType: 'DAILY', periodStart: { gte: bas, lt: bit }, playCount: { gte: 1 } },
        // createdAt + bestScoredAt: o günün ilk zincir anı (`ilkZincirAni`) bu ikisinden okunur.
        select: { userId: true, periodStart: true, createdAt: true, bestScoredAt: true },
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
    const uygunluk = seriGunuUygunlugu(kullanicilar.get(z.userId), ilkZincirAni(z));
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
export async function telafiUygula(
  plan: TelafiPlani,
): Promise<{ odenen: number; replay: number; canliOdendi: number; dusen: number; odenenP1x: string }> {
  let odenen = 0;
  let replay = 0;
  let canliOdendi = 0;
  let dusen = 0;
  let odenenP1x = new Prisma.Decimal(0);
  for (const a of plan.adaylar) {
    try {
      const sonuc = await prisma.$transaction(async tx => {
        // 🔴 CANLI ANAHTAR YAZIMIN İÇİNDE yeniden sorulur: plan okunduktan sonra canlı
        // hat o günü ödemiş olabilir; anahtarlar farklı olduğu için fasad bunu görmez.
        const canli = await tx.economyMutation.findUnique({
          where: { idempotencyKey: asilAnahtar(a.userId, a.gun) },
          select: { id: true },
        });
        if (canli) return 'canli-odendi' as const;
        const { replayed } = await applyMutationTx(tx, {
          userId: a.userId,
          kind: 'STREAK_DAILY_REWARD',
          source: 'SYSTEM',
          deltaP1x: new Prisma.Decimal(a.tutar),
          pool: 'MAIN',
          idempotencyKey: a.anahtar,
          // Asıl ödülün açıklamasıyla AYNI biçim — yeni oyuncu metni doğmaz.
          description: `Daily streak reward (streak ${a.seri})`,
        });
        return replayed ? ('replay' as const) : ('odendi' as const);
      });
      if (sonuc === 'canli-odendi') canliOdendi += 1;
      else if (sonuc === 'replay') replay += 1;
      else {
        odenen += 1;
        odenenP1x = odenenP1x.plus(a.tutar);
      }
    } catch (err) {
      dusen += 1;
      console.error(`[telafi] DÜŞTÜ ${kisalt(a.userId)} ${a.gun}: ${String((err as Error)?.message ?? err).slice(0, 200)}`);
    }
  }
  return { odenen, replay, canliOdendi, dusen, odenenP1x: odenenP1x.toFixed(0) };
}

function bayrakDegeri(argv: string[], ad: string): string | undefined {
  const i = argv.indexOf(ad);
  return i >= 0 ? argv[i + 1] : undefined;
}

export async function calistir(
  argv: string[],
  simdi: Date = new Date(),
): Promise<{ plan: TelafiPlani; uygulandi: boolean; sonuc?: Awaited<ReturnType<typeof telafiUygula>> }> {
  const uygula = argv.includes('--uygula');
  const bugun = utcGece(simdi);
  const bas = new Date(`${bayrakDegeri(argv, '--bas') ?? VARSAYILAN_BAS}T00:00:00.000Z`);
  // Varsayılan bit = BUGÜN (hariç): pencere dünde biter; bugün canlı hatta.
  const bit = new Date(`${bayrakDegeri(argv, '--bit') ?? gunMetni(bugun)}T00:00:00.000Z`);
  const plan = await telafiPlaniCikar({ bas, bit, simdi }); // pencere kapısı içeride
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
    `[telafi] UYGULANDI · ödenen ${sonuc.odenen} (${sonuc.odenenP1x} P1X) · replay ${sonuc.replay} · ` +
      `canlı hat ödemiş ${sonuc.canliOdendi} · düşen ${sonuc.dusen}`,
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
