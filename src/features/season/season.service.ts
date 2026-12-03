/**
 * FAZ-3 — Highway Pass (Season / Battle Pass) servisi.
 *
 * Kurallar (master plan §108-118 + guardrail'ler):
 *  - SEASON_ENABLED kapalıyken HERKESE available:false; SeasonDefinition ayrıca
 *    active:false doğar — çifte karanlık.
 *  - HXP bakiye DEĞİL: SeasonXpEvent defteri + UserSeasonProgress.xp; sezon
 *    sonu sıfırlanır (enflasyon-immün); yalnız server-authoritative gerçek
 *    oyun eyleminden. İstemci asla XP hesaplamaz.
 *  - Çift-tüketim savunması: SeasonXpEvent.dedupeKey @unique + günlük cap.
 *  - Ödül YALNIZ Gold + item; economy fasadı üzerinden idempotent
 *    (idempotencyKey `season:<userId>:<seasonId>:<tier>:<track>`). Premium şerit
 *    P1X ASLA vermez — invariant zaten economy fasadında (source GAMEPLAY).
 *  - Claim idempotent: UserSeasonRewardClaim @@unique birincil savunma.
 *  - Premium yalnız DOĞRULANMIŞ IAP ile açılır (purchase.service köprüsü);
 *    retro-unlock = premium açılınca kazanılmış premium tier'lar claimable olur.
 *  - tickSeasonXp FIRE-AND-FORGET: oyun yollarına sıfır etki — hata asla taşmaz.
 */

import { Prisma, PaymentProvider } from '@prisma/client';
import { assertLinkedAccount, isRewardEligibleUser } from '../user/account-link.guard';
import prisma from '../../core/config/db';
import logger from '../../core/config/logger';
import { HttpError } from '../../core/types/error';
import { evaluateFlagsForUser } from '../configuration/feature-flag.service';
import { isPackBlocked } from '../purchase/storefront-guard';
import { applyMutationTx, EconomyItemGrant } from '../memoryCore/economy.service';
import { toUtcMidnight } from '../../utils/time';
import { EFFORT_METRICS, EffortMetric, isEffortMetric } from './effort-metrics.config';

const TRACK_FREE = 'FREE';
const TRACK_PREMIUM = 'PREMIUM';

/**
 * HXP kazanım tablosu — metric → (event başına XP, GÜNLÜK cap sayısı). Cap,
 * tek metric'i günde kaç KEZ sayacağımızı sınırlar (grind-baskısı yok, sağlıklı
 * tavan). Quest ile aynı gerçek-oyun event'lerini paylaşır; SeasonXpEvent tek
 * pipeline olduğu için çift-tüketim yoktur.
 *
 * 🔴 ANAHTAR TİPİ `string` DEĞİL `EffortMetric` (2026-08-22). Eskiden
 * `Record<string, …>` idi: yazım hatası (`TRADE_COMPLETED`) ya da uydurma bir
 * ad derleme zamanında YAKALANMIYORDU — tablo onu kabul ediyor, `tickSeasonXp`
 * `undefined` bulup sessizce no-op yapıyordu; yani ödeme sessizce ölürdü.
 * Artık anahtar kümesi ortak sözlüğe (`EFFORT_METRICS`) çivili: eksik anahtar
 * da fazlası da TS HATASI. DEĞERLER BİREBİR KORUNDU — bu bir tip işidir,
 * ekonomi değişikliği DEĞİLDİR. `export` sebebi: `tests/season/
 * effort-metrics.test.ts` anahtar kümesini METİN AYIKLAYARAK değil DOĞRUDAN
 * okur (ikinci bir kaynak-parse'ı = ikiz; ikiz yaratılmaz).
 */
export const XP_CONFIG: Readonly<Record<EffortMetric, { xp: number; dailyCap: number }>> = {
  LOGIN: { xp: 100, dailyCap: 1 },
  OMEGATSU_COMPLETE: { xp: 20, dailyCap: 50 },
  LFA_DROP: { xp: 30, dailyCap: 30 },
  TRADE_COMPLETE: { xp: 40, dailyCap: 25 },
  FIGHTARENA_BOUT: { xp: 25, dailyCap: 10 },
};

async function seasonEnabled(userId: string): Promise<boolean> {
  const flags = await evaluateFlagsForUser(userId);
  return flags.SEASON_ENABLED?.enabled === true;
}

// ── DOUBLE_YIELD güvenli hedefi: Season HXP ──────────────────────────────────
// DOUBLE_YIELD event'i AKTİFken HXP kazanımı 2×. GÜVENLİ çünkü: (1) LFA'ya
// temas YOK (season pipeline ayrı); (2) P1X YOK; (3) ENFLASYON YOK — toplam
// sezon ödül havuzu SABİT + idempotent (50 tier, her biri bir kez): 2× yalnız
// ilerlemeyi HIZLANDIRIR, toplam Gold ödemesini ARTIRMAZ. HXP zaten sezon-sonu
// sıfırlanır (bakiye değil). Hafif wall-clock cache (30sn) — her tick'te sorgu
// atmadan; reconciler status'u zaten dakikalarda çevirir.
let doubleYieldCache: { active: boolean; at: number } | null = null;
const DOUBLE_YIELD_CACHE_MS = 30_000;

/**
 * HXP'yi ÇARPAN etkinlik tipi — TEK KAYNAK (2026-12-03).
 *
 * İki taraf aynı dizeyi okur: ÖDEME (`isDoubleYieldActive` → `tickSeasonXp`
 * 2×) ve DUYURU (`events.service` › takvim · detay · katılım boş-vaat süzgeci). Tip
 * adı bir yerde değişip ötekinde kalsaydı ya etkinlik duyurulur ama HXP'yi
 * çarpmaz ya da çarpar ama süzgeç onu tanımaz — ikisi de sessiz bir ikiz.
 */
export const HXP_CARPAN_ETKINLIK_TIPI = 'DOUBLE_YIELD';

/**
 * 🔴 BOŞ VAAT KAPISI — HXP ÇARPAN ETKİNLİĞİ YALNIZ HXP İŞLEYEN BİR PENCEREDE
 * DUYURULUR (2026-12-03 · kol S-sezon).
 *
 * ═══ KUSUR (canlı, salt-okur ölçüm: `tools/prod-yaz/sezon-4-durum-oku.js`) ═══
 * Sezon 3 2026-10-18T21:13Z'de bitti ve ardılı yok. Etkinlik devri
 * (`event-rotation.job`) her hafta sonu "2X HIGHWAY PASS XP"nin yeni bir
 * kopyasını doğurmaya devam etti: 23 Ekim → 29 Kasım arası 6 tur, hiçbirinin
 * penceresinde açık sezon YOK; 7.'si 2026-12-04T18:00Z'de başlıyor ve takvim
 * onu "STARTING SOON" diye duyuruyor. Bu etkinliğin TEK etkisi `tickSeasonXp`
 * içindeki 2× çarpandır — ve `tickSeasonXp` aktif sezon yoksa çarpana HİÇ
 * ULAŞMADAN döner. Ekrandaki vaadin ödeme yolunda karşılığı yoktu.
 *
 * ═══ KURAL — RAF BAŞINA AYRI SORU (onarım 2026-12-03, şüpheci inceleme) ═══
 * Vaadin anlamı rafın ZAMANINA göre değişir; tek bir "kesişiyor mu" sorusu
 * üç rafa birden cevap veremez (`hxpEtkinligiDuyurulur`):
 *   · ŞİMDİ (ACTIVE)    → ŞU AN 2× ödeniyor mu = `getActiveSeason(now)` —
 *                         `tickSeasonXp`in kullandığı AYNI sorgu, ikinci bir
 *                         kopya değil — VE etkinliğin kendi penceresi şimdiyi
 *                         kapsıyor mu (`isDoubleYieldActive`in `startsAt <= now
 *                         < endsAt` koşulu: uzlaştırıcı 5 dakikada bir koşar,
 *                         süresi dolmuş "2X" o dakikalarda hâlâ ACTIVE görünür
 *                         ama 2× ÖDEMEZ). İlk kapı burada da kesişime bakıyordu:
 *                         sezon "2X"in ORTASINDA biterse etkinlik sezon
 *                         bittikten sonra da LIVE NOW kalıyor, iOS PulseLedger
 *                         CANLI noktasını yakıyor, `tickSeasonXp` 0 yazıyordu
 *                         (S4 "--uygula + 30 gün" → 2-3 Ocak 2027; 1-3 Ocak
 *                         bir "2X" hafta sonu). Ortada BAŞLAYAN sezon da aynı
 *                         sınıf: başlayana kadar 2× yok.
 *   · YAKINDA (SCHEDULED) → etkinliğin KALAN penceresi
 *                         [max(başlangıç, şimdi), bitiş) açılmış bir sezonla
 *                         kesişiyor mu. (Devri gecikmiş, başlangıcı geçmiş
 *                         SCHEDULED satırda geçmişte kalan kısım vaat sayılmaz.)
 *   · GEÇMİŞ (SETTLING/ENDED) → penceresi açılmış bir sezonla kesişti mi —
 *                         yani gerçekten bir an 2× ödedi mi.
 * Kesişimde `status`e bilerek bakılmaz: SCHEDULED sezon devirde ACTIVE olur,
 * ENDED sezon geçmişte ödemiştir — ikisi de PENCEREYLE ölçülür. `active: false`
 * (karanlık doğmuş, açılmamış) sezon SAYILMAZ: o pencerede `getActiveSeason`
 * null döner, HXP işlemez. Oyuncu bayrağı (`SEASON_ENABLED`) çağıranın işidir
 * — bayrak kapalı oyuncuya `tickSeasonXp` zaten hiç yazmaz (`HXP_VAAT_YOK`).
 *
 * ⚠ YENİ METİN YOK: kapı yalnız GİZLER; boş raf istemcinin mevcut boş-raf
 *   satırıyla çizilir.
 */
export function hxpPenceresiyleKesisir(
  etkinlik: { startsAt: Date; endsAt: Date },
  sezonPencereleri: ReadonlyArray<{ startsAt: Date; endsAt: Date }>,
): boolean {
  return sezonPencereleri.some(s => s.startsAt < etkinlik.endsAt && s.endsAt > etkinlik.startsAt);
}

/** Boş-vaat kapısının bir andaki sezon bilgisi — `hxpVaatBaglami` doldurur. */
export interface HxpVaatBaglami {
  /** ŞU AN HXP işleyen (oyuncuya görünen) sezon var mı — `getActiveSeason` ile. */
  readonly suAnIsliyor: boolean;
  /** Açılmış (`active: true`) sezonların pencereleri — YAKINDA/GEÇMİŞ rafının ölçüsü. */
  readonly pencereler: ReadonlyArray<{ startsAt: Date; endsAt: Date }>;
}

/** Sezonu olmayan (ya da `SEASON_ENABLED` kapalı) oyuncunun bağlamı: hiçbir HXP vaadi yok. */
export const HXP_VAAT_YOK: HxpVaatBaglami = Object.freeze({ suAnIsliyor: false, pencereler: [] });

/** Boş-vaat kapısının TEK sorgu noktası (takvim · detay · katılım aynı yerden okur). */
export async function hxpVaatBaglami(now: Date): Promise<HxpVaatBaglami> {
  const aktif = await getActiveSeason(now);
  const pencereler = await prisma.seasonDefinition.findMany({
    where: { active: true },
    select: { startsAt: true, endsAt: true },
  });
  return { suAnIsliyor: aktif != null, pencereler };
}

/** HXP çarpan etkinliği bu bağlamda oyuncuya DUYURULABİLİR mi — kural yukarıda. */
export function hxpEtkinligiDuyurulur(
  etkinlik: { status: string; startsAt: Date; endsAt: Date },
  baglam: HxpVaatBaglami,
  now: Date,
): boolean {
  switch (etkinlik.status) {
    case 'ACTIVE':
      return baglam.suAnIsliyor && etkinlik.startsAt <= now && etkinlik.endsAt > now;
    case 'SCHEDULED': {
      const kalanBaslangic = etkinlik.startsAt > now ? etkinlik.startsAt : now;
      return hxpPenceresiyleKesisir({ startsAt: kalanBaslangic, endsAt: etkinlik.endsAt }, baglam.pencereler);
    }
    default:
      return hxpPenceresiyleKesisir(etkinlik, baglam.pencereler);
  }
}

/**
 * Şu an oyuncuya görünen (HXP işleyen) sezonun kodu — `getActiveSeason`in salt-okur
 * dış yüzü. Açılış betiği (`scripts/open-season-4.ts`) "oyuncuya görünür mü"
 * doğrulamasını buradan yapar: dört kapının (ACTIVE + active + pencere) ikinci bir
 * kopyası yazılmaz.
 */
export async function gorunenSezonKodu(now: Date = new Date()): Promise<string | null> {
  return (await getActiveSeason(now))?.code ?? null;
}

/** Test yardımcısı — cache'i sıfırla (deterministik faz testleri). */
export function __resetDoubleYieldCache(): void {
  doubleYieldCache = null;
}

async function isDoubleYieldActive(now: Date): Promise<boolean> {
  const wall = Date.now();
  if (doubleYieldCache && wall - doubleYieldCache.at < DOUBLE_YIELD_CACHE_MS) {
    return doubleYieldCache.active;
  }
  const ev = await prisma.liveEvent.findFirst({
    where: {
      type: HXP_CARPAN_ETKINLIK_TIPI,
      status: 'ACTIVE',
      active: true,
      startsAt: { lte: now },
      endsAt: { gt: now },
    },
    select: { id: true },
  });
  doubleYieldCache = { active: ev != null, at: wall };
  return doubleYieldCache.active;
}

/** Aktif sezon satırı (ACTIVE + active + pencere içinde). Yoksa null. */
async function getActiveSeason(now: Date) {
  return prisma.seasonDefinition.findFirst({
    where: {
      status: 'ACTIVE',
      active: true,
      startsAt: { lte: now },
      endsAt: { gt: now },
    },
    // 🔴 BELİRLENİMSİZ SEÇİM KAPATILDI (2026-08-22).
    // `processSeasonRollover` iki LİMİTSİZ `updateMany` koşturuyor: penceresi
    // `now`u kapsayan TÜM SCHEDULED sezonlar aynı anda ACTIVE olur. İki ACTIVE
    // sezon varsa `orderBy`sız `findFirst` hangisini döneceğini SÖYLEMEZ —
    // Postgres satır sırası garanti değildir. Aynı istek iki farklı sezon
    // dönebilir: oyuncunun ilerlemesi, ödülü ve premium şeridi el değiştirir.
    //
    // Deponun kapattığı emsallerle aynı sınıf (`grantAnchorOf` determinizmi,
    // aylık grant satır seçimi): eşitlikte deterministik bir sıra ŞARTTIR.
    // En GEÇ başlayan kazanır — devir anında yeni sezon eskisini yener.
    orderBy: [{ startsAt: 'desc' }, { id: 'asc' }],
  });
}

/**
 * SÖZLEŞME ONARIMI (2026-08-10, satış kataloğu K1) — "ALDIĞIN ŞERİT KAPANMAZ."
 *
 * Bulunan hata: `claimReward` sezonu YALNIZ `getActiveSeason` ile çözüyordu
 * (`endsAt: { gt: now }`). Sezon bitişinde ödenmiş premium şeritte KAZANILMIŞ
 * ama henüz claim edilmemiş her ödül 404'e düşüyor, yani kalıcı olarak
 * yanıyordu — "para alındı, hak buharlaştı" sınıfı. Sezon 1 19 Ağu'da bitiyor.
 *
 * Onarım: HXP sezona bağlı kalır (tickSeasonXp değişmez — bitmiş sezona XP
 * yazılmaz), ama KAZANILMIŞ ödül süresizdir. Claim, önce aktif sezona, sonra
 * oyuncunun ilerlemesi olan bitmiş sezonlara (en yeniden eskiye) bakar.
 */
async function getClaimCandidateSeasons(userId: string, now: Date) {
  const active = await getActiveSeason(now);
  const progressRows = await prisma.userSeasonProgress.findMany({
    where: { userId },
    select: { seasonId: true },
  });
  const archivedIds = progressRows.map(p => p.seasonId).filter(id => id !== active?.id);
  const archived = archivedIds.length
    ? await prisma.seasonDefinition.findMany({
        where: { id: { in: archivedIds }, endsAt: { lte: now } },
        orderBy: { endsAt: 'desc' },
      })
    : [];
  return { active, archived, all: [...(active ? [active] : []), ...archived] };
}

function tierFromXp(xp: number, xpPerTier: number, maxTier: number): number {
  if (xpPerTier <= 0) return 0;
  return Math.min(maxTier, Math.floor(xp / xpPerTier));
}

/** Progress satırını garanti eder (idempotent upsert). */
async function ensureProgress(
  userId: string,
  seasonId: string,
  tx: Prisma.TransactionClient = prisma,
) {
  return tx.userSeasonProgress.upsert({
    where: { userId_seasonId: { userId, seasonId } },
    update: {},
    create: { userId, seasonId },
  });
}

// ── HOME ────────────────────────────────────────────────────────────────────

export interface SeasonHome {
  available: boolean;
  /**
   * GEREK-1076 — ÖDÜL UYGUNLUĞU ÖNCEDEN SÖYLENİR (2026-08-23).
   *
   * false → bu hesap (misafir ya da bağlanmış-ama-doğrulanmamış) sezon
   * ödülünü TOPLAYAMAZ. Kuralın ilk yarısı zaten kapalıydı: `claimReward`
   * 403 `ACCOUNT_LINK_REQUIRED` veriyor. Eksik olan İKİNCİ yarıydı ve
   * eksikliği sessizdi — misafir şeridi görüyor, HXP kazanıyor, kademe
   * ilerliyor ve ANCAK claim'e bastığında duvara çarpıyordu.
   *
   * Emek harcandıktan SONRA söylemek, hiç söylememenin pahalı biçimidir:
   * oyuncunun kaybettiği şey ödül değil, o ödüle harcadığı ZAMANDIR.
   *
   * İstemci bunu kendi türetemez (`linkedAt` istemci modelinde yok) —
   * karar sunucunun, istemci yalnız okur. Emsal: `mission.progress`
   * `isDailyStreakRewardEligible`, aynı predikattan beslenir.
   */
  rewardEligible: boolean;
  season?: {
    code: string;
    title: string;
    endsAt: string;
    maxTier: number;
    xpPerTier: number;
    hasPremium: boolean;
    /** Premium şerit ŞU AN satın alınabiliyor mu (kalkan kapısı dahil).
     *  CTA yalnız buna bakar; `hasPremium` kilitli tier çizimine bakar. */
    premiumPurchasable: boolean;
    /**
     * true → sezon BİTTİ, ekran arşiv modunda: HXP artık işlemez, yalnız
     * kazanılmış ama claim edilmemiş ödüller toplanır ("aldığın şerit
     * kapanmaz" sözleşmesi). iOS bu bayrakla ilerleme dilini susturur.
     */
    archived: boolean;
  };
  /**
   * N-21 (2026-08-11) — ARŞİV, AKTİF SEZONUN YANINDA DA ERİŞİLEBİLİR.
   *
   * Eski hâl `active ?? archived[0]` idi: arşiv YALNIZ aktif sezon yokken
   * açılıyordu. Sezon 2 başladığı AN, Sezon 1'in toplanmamış ödülleri
   * ekrandan kayboluyordu — `claimReward` onları hâlâ verebiliyor (aday
   * sezonları geziyor) ama oyuncunun o kademeleri GÖREBİLECEĞİ bir yol
   * kalmıyordu. Yani "aldığın şerit kapanmaz" sözü, Sezon 2'nin ilk günü
   * sessizce yalana dönüyordu.
   *
   * Bu liste YALNIZ gerçekten toplanacak ödülü olan arşiv sezonlarını taşır
   * — boş bir arşiv girişi ölü buton olurdu. iOS bunu "geçmiş sezonlarda
   * seni bekleyen var" girişi olarak sunar.
   */
  pendingArchives?: Array<{
    id: string;
    code: string;
    title: string;
    endsAt: string;
    claimableCount: number;
  }>;
  progress?: {
    xp: number;
    tier: number;
    premium: boolean;
    xpIntoTier: number;
    xpForNextTier: number;
  };
  tiers?: Array<{
    tier: number;
    track: string;
    deltaGold: number;
    items: EconomyItemGrant[];
    label: string | null;
    claimed: boolean;
    claimable: boolean;
  }>;
  /**
   * 🔴 GÜNLÜK KOTA — SESSİZ KAYBIN GÖRÜNEN YÜZÜ (2026-09-10).
   *
   * ═══ KAPATILAN KUSUR ═════════════════════════════════════════════════
   * `tickSeasonXp` içindeki `if (used >= cfg.dailyCap) return;` satırı
   * BUGÜNE KADAR SESSİZDİ. Oyuncu 50. Omegatsu'dan sonra tamamen aynı emeği
   * veriyor, **0 HXP** alıyor ve bunu HİÇBİR YERDEN öğrenemiyordu. Kayıp
   * ödül değil, o ödüle harcanan ZAMANDIR — `rewardEligible`in kapattığı
   * kusurun birebir ikizi ("emek harcandıktan SONRA söylemek, hiç
   * söylememenin pahalı biçimidir"), yalnız bu sefer hiç söylenmiyordu.
   *
   * ═══ VE KURAL İKİ YERDEYDİ ═══════════════════════════════════════════
   * `HighwayPassView.hxpSources` aynı tabloyu (100/1 · 20/50 · 30/30 ·
   * 40/25 · 25/10) ELLE ikinci kez yazıyordu. İki kopya kaçınılmaz olarak
   * iki gerçeğe ayrışır ve ayrıştığında hangisinin yalan söylediğini
   * kimse göremez. Artık tek kaynak `XP_CONFIG`; istemci HESAPLAMAZ, OKUR.
   *
   * ═══ NEDEN `xp` BURADA "ETKİN" DEĞER ═════════════════════════════════
   * DOUBLE_YIELD açıkken sunucu `cfg.xp * 2` ödüyor ama istemcinin elle
   * yazdığı tablo hâlâ "+20" basıyordu — yani tabloyu sunucuya taşırken
   * ham `XP_CONFIG.xp` göndermek YALANI TAŞIMAK olurdu. `xp` bugün fiilen
   * ödenen değerdir; `doubleYield` bayrağı istemciye bunu ETİKETLEME
   * hakkı verir (2× rozeti), hesaplama hakkı değil.
   *
   * ⚠ ARŞİV SEZONDA HİÇ GÖNDERİLMEZ: bitmiş sezonda HXP işlemez, kota
   * kartı çizmek ölü bir vaat olurdu (`season.archived` ile aynı dil).
   */
  dailyQuota?: SeasonDailyQuota[];
  /** Bugün DOUBLE_YIELD açık mı — `dailyQuota[].xp` zaten 2× İÇERİR. */
  doubleYield?: boolean;
}

/**
 * Tek bir HXP kaynağının BUGÜNKÜ durumu. `used`/`remaining` CANLI sayaçtır:
 * `tickSeasonXp`in tavan kapısında saydığı ile AYNI sorgudan gelir.
 */
export interface SeasonDailyQuota {
  metric: EffortMetric;
  /** Bugün bu eylemin fiilen ödediği HXP (DOUBLE_YIELD dahil). */
  xp: number;
  dailyCap: number;
  /** Bugün KAÇ KEZ sayıldı (cap'e kırpılır — aşağıdaki nota bak). */
  used: number;
  /** `dailyCap - used`. 0 ⇒ bugünün kotası doldu, emek HXP'ye dönmüyor. */
  remaining: number;
}

/**
 * Bugünün kota tablosu — `tickSeasonXp`in tavan kapısıyla AYNI ölçüm.
 *
 * Tek `groupBy` ile 5 metrik: metrik başına ayrı `count` atmak aynı gerçeği
 * beş kez sorgulamak olurdu ve home her ekran açılışında koşar.
 */
async function getDailyQuota(
  userId: string,
  seasonId: string,
  now: Date,
): Promise<{ quota: SeasonDailyQuota[]; doubleYield: boolean }> {
  const dayKey = toUtcMidnight(now);
  const [rows, doubleYield] = await Promise.all([
    prisma.seasonXpEvent.groupBy({
      by: ['metric'],
      where: { userId, seasonId, dayKeyUtc: dayKey },
      _count: { _all: true },
    }),
    isDoubleYieldActive(now),
  ]);
  const hamSayim = new Map<string, number>(rows.map(r => [r.metric, r._count._all]));

  const carpan = doubleYield ? 2 : 1;
  const quota = EFFORT_METRICS.map(metric => {
    const cfg = XP_CONFIG[metric];
    const ham = hamSayim.get(metric) ?? 0;
    // ⚠ KIRPMA GÖRÜNTÜ İÇİNDİR, SUSTURMAK İÇİN DEĞİL. `52/50` göstermek
    // oyuncuya bir şey anlatmaz; ama ham sayı cap'i AŞMIŞSA bu, tavan
    // kapısının bir yerden delindiği anlamına gelir ve sessizce yutulamaz
    // (non-fatal her dalı AYRI sayılır). Kırpma `remaining`i asla
    // gizlemez: ham 52 → gösterilen 50 → remaining 0, yani "doldu" hükmü
    // her iki hâlde de aynı.
    if (ham > cfg.dailyCap) {
      logger.warn('season.quota.cap_asildi', {
        userId,
        seasonId,
        metric,
        ham,
        dailyCap: cfg.dailyCap,
        why: 'gün içinde cap sayısından FAZLA olay yazılmış — tavan kapısı delinmiş olabilir',
      });
    }
    const used = Math.min(ham, cfg.dailyCap);
    return { metric, xp: cfg.xp * carpan, dailyCap: cfg.dailyCap, used, remaining: cfg.dailyCap - used };
  });
  return { quota, doubleYield };
}

/**
 * N-21 — bir ARŞİV sezonunda oyuncunun toplayabileceği kaç ödül kaldı?
 * `getSeasonHome`in tier hesabıyla AYNI kuralları kullanır (kazanılmış +
 * şerit açık + henüz alınmamış); iki yerin farklı sayması, ekranda "3 ödül
 * var" deyip claim'de hiçbir şey vermemek demek olurdu.
 */
async function claimableInSeason(
  userId: string,
  season: { id: string; xpPerTier: number; maxTier: number },
): Promise<Array<{ tier: number; track: string }>> {
  const progress = await prisma.userSeasonProgress.findUnique({
    where: { userId_seasonId: { userId, seasonId: season.id } },
  });
  if (!progress) return [];
  const tier = tierFromXp(progress.xp, season.xpPerTier, season.maxTier);
  if (tier <= 0) return [];

  const [rewardTiers, claims] = await Promise.all([
    prisma.seasonRewardTier.findMany({ where: { seasonId: season.id } }),
    prisma.userSeasonRewardClaim.findMany({
      where: { userId, seasonId: season.id },
      select: { tier: true, track: true },
    }),
  ]);
  const claimedSet = new Set(claims.map(c => `${c.tier}:${c.track}`));
  return rewardTiers
    .filter(rt => {
      const trackOpen = rt.track === TRACK_FREE || progress.premium;
      return rt.tier <= tier && trackOpen && !claimedSet.has(`${rt.tier}:${rt.track}`);
    })
    .map(rt => ({ tier: rt.tier, track: rt.track }))
    .sort((a, b) => a.tier - b.tier || (a.track === TRACK_FREE ? -1 : 1));
}

/**
 * ⚠ SAYI, LİSTENİN UZUNLUĞUDUR — ayrı hesaplanmaz.
 * Ekranda "3 ödül var" deyip claim'de hiçbir şey vermemek, iki yerin farklı
 * saymasından doğar. Tek kaynak bu ihtimali yapısal olarak kapatır.
 */
async function countClaimableInSeason(
  userId: string,
  season: { id: string; xpPerTier: number; maxTier: number },
): Promise<number> {
  return (await claimableInSeason(userId, season)).length;
}

export async function getSeasonHome(userId: string, now: Date = new Date()): Promise<SeasonHome> {
  // Tek ölçüm, tüm dönüş yollarında aynı cevap. Sezon KAPALI olsa bile
  // misafirlik durumu geçerlidir — istemci kartı çizmeden önce bilir.
  const rewardEligible = await isRewardEligibleUser(userId);
  if (!(await seasonEnabled(userId))) return { available: false, rewardEligible };
  const { active, archived } = await getClaimCandidateSeasons(userId, now);
  // Aktif sezon yoksa: oyuncunun ilerlemesi olan EN SON bitmiş sezon arşiv
  // modunda açılır — ama YALNIZ toplanacak bir şey varsa (aşağıda kontrol
  // edilir). Boş bir arşiv kartı göstermek ölü buton olurdu.
  const season = active ?? archived[0];
  if (!season) return { available: false, rewardEligible };
  const isArchived = season.id !== active?.id;

  const progress = await ensureProgress(userId, season.id);
  const tier = tierFromXp(progress.xp, season.xpPerTier, season.maxTier);

  const [rewardTiers, claims] = await Promise.all([
    prisma.seasonRewardTier.findMany({
      where: { seasonId: season.id },
      orderBy: [{ tier: 'asc' }, { track: 'asc' }],
    }),
    prisma.userSeasonRewardClaim.findMany({
      where: { userId, seasonId: season.id },
      select: { tier: true, track: true },
    }),
  ]);
  const claimedSet = new Set(claims.map(c => `${c.tier}:${c.track}`));

  // Premium henüz kurulmadıysa (premiumPackKey yok → satın alınamaz) PREMIUM
  // şeridini GİZLE → dead-end CTA yok, orphan premium tier yok (Free-first
  // launch). Premium ASC ürünü hazır olunca premiumPackKey geri gelir → görünür.
  // `|| progress.premium`: premium ŞERİDİ SATIN ALMIŞ oyuncu, sezon arşive
  // düşüp premiumPackKey sökülse bile kendi kazanımını GÖRÜR. Aksi hâlde
  // ödediği şerit ekrandan kaybolurdu.
  const visibleTiers =
    season.premiumPackKey || progress.premium
      ? rewardTiers
      : rewardTiers.filter(rt => rt.track === TRACK_FREE);

  const tiers = visibleTiers.map(rt => {
    const claimed = claimedSet.has(`${rt.tier}:${rt.track}`);
    const earned = rt.tier <= tier;
    const trackOpen = rt.track === TRACK_FREE || progress.premium;
    return {
      tier: rt.tier,
      track: rt.track,
      deltaGold: rt.deltaGold,
      items: (rt.itemsJson as EconomyItemGrant[] | null) ?? [],
      label: rt.label,
      claimed,
      claimable: earned && trackOpen && !claimed,
    };
  });

  // Arşiv modunda toplanacak hiçbir şey kalmadıysa ekran açılmaz.
  if (isArchived && !tiers.some(t => t.claimable)) return { available: false, rewardEligible };

  const xpIntoTier = progress.xp - tier * season.xpPerTier;
  const xpForNextTier = tier >= season.maxTier ? 0 : season.xpPerTier;

  // N-21 — AKTİF sezon açıkken bile, geçmiş sezonlarda bekleyen ödüller
  // görünür kalmalı. Yalnız gerçekten toplanacak şey olanlar listelenir.
  const pendingArchives: NonNullable<SeasonHome['pendingArchives']> = [];
  if (!isArchived) {
    for (const a of archived) {
      const n = await countClaimableInSeason(userId, a);
      if (n > 0) {
        pendingArchives.push({
          id: a.id,
          code: a.code,
          title: a.title,
          endsAt: a.endsAt.toISOString(),
          claimableCount: n,
        });
      }
    }
  }

  // 🔴 KOTA YALNIZ AKTİF SEZONDA. Arşiv modunda HXP işlemez — orada kota
  // kartı çizmek, kazanılamayacak bir şeyi "kalan 50" diye vaat etmek olur.
  const kota = isArchived ? null : await getDailyQuota(userId, season.id, now);

  return {
    available: true,
    rewardEligible,
    ...(pendingArchives.length ? { pendingArchives } : {}),
    ...(kota ? { dailyQuota: kota.quota, doubleYield: kota.doubleYield } : {}),
    season: {
      code: season.code,
      title: season.title,
      endsAt: season.endsAt.toISOString(),
      maxTier: season.maxTier,
      xpPerTier: season.xpPerTier,
      // hasPremium = "premium şerit VAR mı" — kilitli tier'ların çizilmesi
      // buna bakar (dürüst: şerit var, sende yok).
      hasPremium: season.premiumPackKey != null,
      // ══ SATIN ALMA CTA'SI AYRI BİR SORUDUR (2026-08-12) ═════════════════
      //
      // Bu satırın yorumu "hasPremium = premium şerit SATILIYOR mu (satın alma
      // CTA'sı)" diyordu ama uygulaması `premiumPackKey != null` idi: yani
      // "bir anahtar TANIMLI mı". İkisi aynı şey değil ve fark PARA YÜZEYİNDE
      // patlıyordu.
      //
      // Canlı sonuç: Sezon 1'in premium ürünü ASC'de YOK (T0-1) → kalkan onu
      // ÖLÜ_BUTON olarak işaretliyor → `HighwayPassView:62` yine de
      // "Unlock Premium Pass" CTA'sını çiziyor → oyuncu dokunuyor, Packs
      // sekmesine düşüyor ve KART ORADA YOK (kartlar StoreKit ürünü yoksa
      // render edilmiyor — doğru davranış). Yani CTA hiçbir yere çıkmıyor.
      //
      // İstemci bunu bilemez: `premiumPackKey`in satılabilirliğini yalnız
      // sunucu (kalkan) bilir. Ayrı alan, ayrı gerçek.
      // 🔴 ARŞİV SEZONDA CTA ÖLÜDÜR (2026-08-22).
      // Bu ifade `isArchived`e BAKMIYORDU ve tek koruması `isPackBlocked`ti.
      // Ama kalkan YALNIZ `active: true` paketleri tarar; bitmiş sezonun
      // paketi devirde `active: false` yapılır → kalkanın kümesine HİÇ
      // girmez → `isPackBlocked` false döner → arşiv sezonun ekranında
      // satın alma CTA'sı ÇİZİLİR ve basıldığında satılamaz bir ürüne gider.
      // Sezon 1 arşivi bugün tam bu durumda (pass `active:false`).
      // Kalkanın kör noktası: "bir şeyin engellenmemiş olması, satılabilir
      // olduğu anlamına gelmez" — engellenmemiş olabilir çünkü hiç bakılmamıştır.
      premiumPurchasable:
        !isArchived &&
        season.premiumPackKey != null &&
        !isPackBlocked(season.premiumPackKey),
      archived: isArchived,
    },
    progress: {
      xp: progress.xp,
      tier,
      premium: progress.premium,
      xpIntoTier: Math.max(0, xpIntoTier),
      xpForNextTier,
    },
    tiers,
  };
}

// ── XP ACCRUAL (fire-and-forget) ─────────────────────────────────────────────

export async function tickSeasonXp(
  userId: string,
  metric: string,
  amount = 1,
  now: Date = new Date(),
): Promise<void> {
  try {
    if (!(await seasonEnabled(userId))) return;
    // 🔴 ORTAK SÖZLÜK KAPISI (2026-08-22). İmza hâlâ `string` — çünkü metrik
    // adı çağrı noktasından da (literal) gelebilir, ileride konfigürasyondan
    // da; kapı ÇALIŞMA ZAMANINDA durmalı. Eski `if (!cfg) return` satırı
    // SİLİNDİ çünkü artık TİP üstleniyor: `XP_CONFIG` tam (5/5) bir
    // `Record<EffortMetric, …>`, dolayısıyla bu noktadan sonra `cfg` asla
    // undefined olamaz. Davranış birebir aynı — eskiden bilinmeyen metrik
    // `undefined` cfg ile return ediyordu, şimdi kapıdan return ediyor.
    if (!isEffortMetric(metric)) return;
    const cfg = XP_CONFIG[metric];

    const season = await getActiveSeason(now);
    if (!season) {
      // 🔴 SESSİZ KAYBI GÖRÜNÜR KILAR (2026-08-19). Buradaki çıplak `return`
      // iki APAYRI durumu aynı sessizlikle geçiyordu:
      //   (a) MEŞRU: sezonlar arası gerçek boşluk / sezon hiç yok → kayıp yok,
      //       kazanılacak bir şey de yok.
      //   (b) KUSUR: takvim "sezon içindeyiz" diyor ama `status` etiketi
      //       henüz yazılmamış (devir cron'u tiklemedi) → oyuncu oynuyor,
      //       HXP'si ÇÖPE GİDİYOR ve hiçbir yerde iz kalmıyor.
      // (b) tam olarak devir gecesinin penceresidir: tarife saat başıydı ve
      // sezon 21:13Z'de bitiyordu — 47 dakika. Tarife dakika başına indi,
      // ama pencere sıfır değil; sıfır olmadığı sürece ÖLÇÜLEBİLİR olmalı.
      const takvimeGoreVar = await prisma.seasonDefinition.findFirst({
        where: { active: true, startsAt: { lte: now }, endsAt: { gt: now } },
        select: { code: true, status: true },
      });
      if (takvimeGoreVar) {
        logger.warn('season.xp.lost_in_rollover_gap', {
          userId,
          metric,
          seasonCode: takvimeGoreVar.code,
          status: takvimeGoreVar.status,
          why: 'takvim sezon içinde diyor ama status ACTIVE değil — devir tiki gecikti, bu HXP kaydedilmedi',
        });
      }
      return;
    }

    await ensureProgress(userId, season.id);

    const dayKey = toUtcMidnight(now);
    // amount her zaman 1 sayılır (event başına); günlük cap KEZ sınırıdır.
    const used = await prisma.seasonXpEvent.count({
      where: { userId, seasonId: season.id, metric, dayKeyUtc: dayKey },
    });
    if (used >= cfg.dailyCap) return;

    // DOUBLE_YIELD güvenli hedefi — HXP 2× (toplam ödül SABİT; yalnız hızlanır).
    // Günlük cap KEZ sınırı olduğu için maks HXP/gün = dailyCap × xp × 2 (bounded).
    const grantedXp = (await isDoubleYieldActive(now)) ? cfg.xp * 2 : cfg.xp;

    const dedupeKey = `season:${userId}:${season.id}:${metric}:${dayKey.toISOString()}:${used}`;
    await prisma.$transaction(async tx => {
      // dedupeKey @unique → yarış durumunda ikinci create atar → catch yutar.
      await tx.seasonXpEvent.create({
        data: { userId, seasonId: season.id, metric, xp: grantedXp, dayKeyUtc: dayKey, dedupeKey },
      });
      await tx.userSeasonProgress.update({
        where: { userId_seasonId: { userId, seasonId: season.id } },
        data: { xp: { increment: grantedXp } },
      });
    });
  } catch (err) {
    logger.warn('season.tick_failed', { userId, metric, err: String(err) });
  }
}

// ── CLAIM ────────────────────────────────────────────────────────────────────

export interface SeasonClaimResult {
  claimed: boolean;
  alreadyClaimed?: boolean;
  tier?: number;
  track?: string;
  reward?: { deltaGold: number; items: EconomyItemGrant[] };
}

export async function claimReward(
  userId: string,
  tier: number,
  track: string,
  now: Date = new Date(),
): Promise<SeasonClaimResult> {
  // MİSAFİR S2 — ÇEKEN ödül kapısı (bugün no-op).
  await assertLinkedAccount(userId);
  if (!(await seasonEnabled(userId))) throw new HttpError(404, 'Season not available');
  if (track !== TRACK_FREE && track !== TRACK_PREMIUM) {
    throw new HttpError(400, 'Invalid track');
  }

  // Aday sezonlar: önce aktif, sonra oyuncunun ilerlemesi olan bitmiş sezonlar
  // (en yeniden eskiye). İlk GEÇERLİ adayda claim edilir; hiçbiri geçerli
  // değilse en bilgilendirici hata döner (sessiz 404 yok).
  const { all: candidates } = await getClaimCandidateSeasons(userId, now);
  if (candidates.length === 0) throw new HttpError(404, 'No active season');

  let season: (typeof candidates)[number] | null = null;
  let rewardTier: Awaited<ReturnType<typeof prisma.seasonRewardTier.findUnique>> = null;
  let lastError: HttpError = new HttpError(404, 'Reward tier not found');

  // 🔴 ZATEN ALINMIŞ ADAY, SIRAYI TIKAMAZ (2026-08-19).
  //
  // Döngü ilk UYGUN adayda `break` ediyordu ve "bu tier bu sezonda zaten
  // alınmış mı" sorusunu HİÇ sormuyordu — o kontrol aşağıda, sezon SEÇİLDİKTEN
  // sonra, transaction'ın içinde yapılıyordu. Sonuç:
  //   aktif sezonun tier 1 FREE'si ALINMIŞ + arşivde tier 1 FREE ALINMAMIŞ
  //   → claimReward(1, FREE) aktifi seçer, `existing` bulur, `alreadyClaimed`
  //     döner ve ARŞİVE HİÇ BAKMAZ.
  // Yani arşivdeki o ödüle API'den de ulaşılamıyordu; oyuncunun kazandığı
  // hak, aynı numarayı taşıyan yeni bir tier tarafından gölgeleniyordu.
  // Planın kendi yasası bunu yasaklıyor: *"ALDIĞIN ŞERİT KAPANMAZ."*
  let zatenAlinmisVardi = false;
  for (const candidate of candidates) {
    const rt = await prisma.seasonRewardTier.findUnique({
      where: { seasonId_tier_track: { seasonId: candidate.id, tier, track } },
    });
    if (!rt) continue;

    const mevcutClaim = await prisma.userSeasonRewardClaim.findUnique({
      where: { userId_seasonId_tier_track: { userId, seasonId: candidate.id, tier, track } },
      select: { id: true },
    });
    if (mevcutClaim) {
      // Bu adayda alınmış — SIRADAKİNE bak. Hiçbirinde alınmamış bir kopya
      // yoksa aşağıda `alreadyClaimed` döneriz (sözleşme korunur).
      zatenAlinmisVardi = true;
      continue;
    }

    const p = await ensureProgress(userId, candidate.id);
    const currentTier = tierFromXp(p.xp, candidate.xpPerTier, candidate.maxTier);
    if (tier > currentTier) {
      lastError = new HttpError(409, 'Tier not reached');
      continue;
    }
    if (track === TRACK_PREMIUM && !p.premium) {
      lastError = new HttpError(403, 'Premium pass required');
      continue;
    }
    season = candidate;
    rewardTier = rt;
    break;
  }

  // Hiçbir adayda alınmamış kopya kalmadıysa bu bir HATA değil, bir DURUMDUR:
  // sözleşme korunur (`alreadyClaimed`), çağıran taraf 409 görmez.
  if (!season || !rewardTier) {
    if (zatenAlinmisVardi) return { claimed: false, alreadyClaimed: true, tier, track };
    throw lastError;
  }

  const items = (rewardTier.itemsJson as EconomyItemGrant[] | null) ?? [];

  return prisma.$transaction(async tx => {
    const existing = await tx.userSeasonRewardClaim.findUnique({
      where: {
        userId_seasonId_tier_track: { userId, seasonId: season.id, tier, track },
      },
      select: { id: true },
    });
    if (existing) {
      return { claimed: false, alreadyClaimed: true, tier, track };
    }

    const res = await applyMutationTx(tx, {
      userId,
      kind: 'SEASON_REWARD',
      source: 'GAMEPLAY',
      deltaGold: rewardTier.deltaGold,
      items,
      // KAZANIM İZİ — sezon kademesi TIRMANILARAK kazanılır; teslimat artık
      // rozetsiz gelmiyor. Geçit tahmin etmiyor, BİLEN taraf söylüyor.
      //
      // 🔴 YALNIZ ÜCRETSİZ HAT ROZET ALIR. PREMIUM hattı SATIN ALINIR; oradan
      //    gelen parçaya `EARNED_*` yazmak zorluğu SATMAK olurdu ve bu
      //    deponun para etiği tam olarak bunu yasaklıyor ("pay-to-win yapısal
      //    olarak imkânsız" · "zorluk satılamaz"). Tırmanışın kendisi (HXP)
      //    iki hatta da AYNI — rozeti veren tırmanış değil, tırmanışın
      //    ÖDEMESİZ karşılığıdır. PREMIUM satırı izsiz (`UNKNOWN`) doğar ve
      //    `UNKNOWN` rozet basmaz: eşya verilir, KANIT verilmez.
      acquisition: track === TRACK_FREE ? 'EARNED_SEASON' : undefined,
      // Oyuncunun okuduğu etiket — mühür defterinin `bugunkuEtiket`i.
      acquisitionLabel: track === TRACK_FREE ? 'Sezon kademesi' : undefined,
      idempotencyKey: `season:${userId}:${season.id}:${tier}:${track}`,
      refId: season.id,
      description: `Season ${season.code} ${track} tier ${tier}`,
    });

    await tx.userSeasonRewardClaim.create({
      data: { userId, seasonId: season.id, tier, track, mutationId: res.mutationId },
    });

    return {
      claimed: true,
      tier,
      track,
      reward: { deltaGold: rewardTier.deltaGold, items },
    };
  });
}

/**
 * Şu an claim edilebilir TÜM tier'ları sırayla claim eder — retro-unlock
 * kaskadı (premium satın alınca kazanılmış premium node'lar dahil). Sıralı
 * liste döner ki iOS node'ları sırayla parlatabilsin. Her claim kendi tx'inde
 * idempotent (kısmi başarı güvenli).
 */
export async function claimAll(
  userId: string,
  now: Date = new Date(),
): Promise<{ granted: SeasonClaimResult[] }> {
  // MİSAFİR S2 — ÇEKEN ödül kapısı (bugün no-op).
  await assertLinkedAccount(userId);
  if (!(await seasonEnabled(userId))) return { granted: [] };

  // 🔴 ARŞİV DE TOPLANIR (2026-08-19).
  //
  // Eskiden iş listesi YALNIZ `getSeasonHome().tiers` idi ve o liste TEK
  // sezondan üretiliyor (`const season = active ?? archived[0]`). Aktif sezon
  // varken liste YENİ sezonun tier'larıdır; devir gecesinin sabahında yeni
  // sezonda xp=0 olduğu için hiçbiri `claimable` değildir.
  // Sonuç: Sezon 1'de 12 toplanmamış ödülü olan oyuncunun `claim-all` çağrısı
  // `{granted: []}` döner. Hata yok, log yok, 200. Ve iOS `hasClaimable`
  // false gördüğü için "Claim All" butonunu ZATEN çizmez — yani toplu yol
  // hem sunucuda boş döner hem istemcide görünmez.
  //
  // Arşiv ödülleri `pendingArchives` ile SAYI olarak zaten gösteriliyordu;
  // gösterilen ama toplanamayan ödül, gösterilmeyeninden daha kötüdür.
  const { all: adaySezonlar } = await getClaimCandidateSeasons(userId, now);
  const claimable: Array<{ tier: number; track: string }> = [];
  for (const sezon of adaySezonlar) {
    claimable.push(...(await claimableInSeason(userId, sezon)));
  }

  const granted: SeasonClaimResult[] = [];
  for (const t of claimable) {
    try {
      const r = await claimReward(userId, t.tier, t.track, now);
      if (r.claimed) granted.push(r);
    } catch (err) {
      logger.warn('season.claimAll_item_failed', { userId, tier: t.tier, track: t.track, err: String(err) });
    }
  }
  return { granted };
}

// ── PREMIUM PASS GRANT (purchase.service köprüsü) ────────────────────────────

/**
 * `PurchaseIncident.stage` — YETİM SEZON PAKETİ. `/admin/kpi` açık-borç
 * panosu `stage`e göre kırılım basar; sabit burada yaşar ki hem yazan hem
 * okuyan aynı dizeyi kullansın (elle yazılan iki dize sessizce ayrışır).
 */
export const SEASON_ORPHAN_PACKKEY_STAGE = 'season_orphan_packkey';

/**
 * 🔴 YETİM DEDEKTÖRÜNÜN YASLANDIĞI SÖZLEŞME (20.10 · 2026-09-06'da tek kaynağa alındı).
 *
 * `grantSeasonPremiumByPackKey` bir anahtarın "sezon paketi mi, normal paket mi"
 * olduğunu YALNIZ bu sonekten anlar. Eşleşen sezon YOKSA:
 *   · sonek VARSA  → yetim ⇒ `PurchaseIncident` (borç deftere düşer)
 *   · sonek YOKSA  → normal paket ⇒ sessiz `return`
 *
 * Yani sözleşme bozulursa dedektör O SEZONA KÖRDÜR: oyuncu öder, premium şerit
 * açılmaz, HİÇBİR kayıt oluşmaz — 20.10'un kapatmak için var olduğu sessiz
 * kaybın ta kendisi geri gelir. Bu yüzden sonek artık bir literal değil, bir
 * SABİT; ve `storefront-guard` her sezonun `premiumPackKey`inin ona uyduğunu
 * denetler (uymayan sezon = SEED_SAPMASI).
 */
export const SEZON_PREMIUM_PACK_SONEKI = '__premium_pass';

/** Açık-borç satırının `errorCode`u — provider GERÇEKTEN okunabildiğinde. */
const ORPHAN_ERR = 'SEASON_ORPHAN_PACKKEY';
/** …ve okunamadığında. Bilinmeyen, BİLİNMİYOR diye işaretlenir. */
const ORPHAN_ERR_PROVIDER_YOK = 'SEASON_ORPHAN_PACKKEY_PROVIDER_UNRESOLVED';

/**
 * 🔴 LOG BİR DEFTER DEĞİLDİR (2026-08-22).
 *
 * ═══ KUSUR ═══════════════════════════════════════════════════════════════
 * `grantSeasonPremiumByPackKey` yetim bir `__premium_pass` anahtarında
 * `logger.error('season.premium.orphanPackKey')` basıp `return` ediyordu.
 * Log'un içeriği doğruydu ve hiçbir işe yaramıyordu; şöyle görünüyordu:
 *   · satın alma akışı BAŞARIYLA devam ediyor — hemen öncesinde
 *     `purchase.pack.granted` zaten "başarı" olarak basılmış,
 *   · `Purchase` satırı COMPLETED yazılıyor (para alınmış, kayıt yeşil),
 *   · `PurchaseIncident` defteri BOŞ kalıyor.
 * Sonuç: "para alındı, premium açılmadı" anı SORGULANAMIYOR. `/admin/kpi`
 * açık-borç panosu 0 gösteriyor, destek talebinde eşleştirilecek satır yok,
 * kaç oyuncunun başına geldiği SAYILAMIYOR.
 *
 * Karşı emsal aynı depoda duruyordu: `purchase.service.ts` defteri YALNIZ
 * `catch (createError)` dalında dolduruyor (`stage: 'grant_failed'`). Yani
 * defter SADECE throw yolunda yazılıyordu — bu dal throw ETMEDİĞİ için
 * defterde hiç görünmüyordu.
 *
 * ═══ NEDEN `tx.` — ve neden bu, purchase.service'in `prisma.` KURALINI
 *     ÇİĞNEMEZ ═══════════════════════════════════════════════════════════
 * Oradaki kural şudur: "grant `$transaction`ı GERİ ALINDIĞINDA kayıt da
 * silinmesin diye `prisma.` kullanılır" — ve orası rollback'in KESİN olduğu
 * `catch` dalıdır; `tx.` orada zaten imkânsızdır.
 * BURASI TAM TERSİ: bu dal throw ETMİYOR, işlem COMMIT ediyor, `Purchase`
 * satırı YAZILIYOR. `prisma.` yazılsaydı dış işlem başka bir sebeple geri
 * alındığında "olay var, satın alma yok" HAYALET satırı doğardı — üstelik
 * purchase.service'in kendi `catch`i AYRICA bir `grant_failed` satırı
 * yazacağı için aynı işlem İKİ kez defterlenirdi. Kayıt, ölçtüğü satın
 * almayla AYNI ölçekte durmalı: aynı işlem, aynı akıbet.
 *
 * ═══ `provider` UYDURULMAZ, OKUNUR ═══════════════════════════════════════
 * Fonksiyon imzasında provider yok (imzayı değiştirmek çağıranı da
 * değiştirmek demekti). Ama `Purchase` satırı AYNI işlemde ve BU çağrıdan
 * ÖNCE yaratılıyor (`_processPurchaseTransaction` → `tx.purchase.create` →
 * PACK dalı → burası), yani gerçek değer OKUNABİLİR. Okunamazsa
 * uydurulmaz: `errorCode` ve `payloadJson.providerResolved` bunu AÇIKÇA
 * söyler. (Şema `provider`ı zorunlu tutuyor ve enum'da UNKNOWN yok; o
 * yüzden kolon bir değer taşımak ZORUNDA — ama okuyan hiçbir zaman onu
 * ölçülmüş sanmaz.)
 *
 * ═══ SATIN ALMA İPTAL EDİLMEZ ════════════════════════════════════════════
 * Throw yok, `return` korunur: oyuncunun ZATEN verilmiş Gold/item'ı geri
 * alınmaz. Yalnız KARŞILIKSIZ KALAN kısım deftere düşer.
 */
async function defterleYetimSezonPaketi(
  tx: Prisma.TransactionClient,
  userId: string,
  packKey: string,
  transactionId: string,
): Promise<void> {
  // AYNI işlemde, BU çağrıdan önce yazılmış satın alma satırı. `Purchase`
  // benzersizliği `[provider, transactionId]` ÇİFTİ üzerindedir — yani
  // `transactionId` tek başına unique DEĞİL; `findUnique` kullanılamaz.
  const satinAlma = await tx.purchase.findFirst({
    where: { transactionId },
    orderBy: { createdAt: 'desc' },
    select: { provider: true, originalTransactionId: true },
  });

  try {
    await tx.purchaseIncident.create({
      data: {
        userId,
        provider: satinAlma?.provider ?? PaymentProvider.APPLE,
        transactionId,
        originalTransactionId: satinAlma?.originalTransactionId ?? null,
        productRef: packKey,
        stage: SEASON_ORPHAN_PACKKEY_STAGE,
        errorCode: satinAlma ? ORPHAN_ERR : ORPHAN_ERR_PROVIDER_YOK,
        errorMessage:
          `premiumPackKey='${packKey}' ile eşleşen SeasonDefinition YOK. ` +
          'Ödeme alındı ve paketin Gold/item kısmı verildi; PREMIUM ŞERİT AÇILMADI. ' +
          'Telafi: eşleşen sezon seed edilip premium elle açılır ya da iade edilir.',
        payloadJson: {
          grant: 'season_premium_pass',
          packKey,
          // 🔴 Yukarıdaki `provider` ÖLÇÜLDÜ MÜ, yoksa şema zorunlu tuttuğu
          // için mi dolduruldu — okuyan bunu ayırt edebilmeli.
          providerResolved: satinAlma != null,
        } as Prisma.InputJsonValue,
      },
    });
  } catch (defterHatasi) {
    // ⚠ DEFTER YAZIMI ASIL AKIŞI DÜŞÜREMEZ. Buradan throw edilseydi dış
    // `$transaction` geri alınır ve oyuncunun ZATEN VERİLMİŞ Gold'u da
    // silinirdi: bir kayıt tutma girişimi, tuttuğu kaydın konusundan daha
    // büyük bir zarar üretirdi.
    //
    // DÜRÜSTLÜK NOTU: yutmak her hâlde kurtarmaz. Hata DB katında oluştuysa
    // Postgres işlemi zaten "aborted" durumdadır ve commit patlar — o zaman
    // purchase.service'in `catch`i devreye girip `prisma.` ile bir
    // `grant_failed` satırı yazar; yani borç YİNE deftere düşer. Yutmanın
    // gerçekten kurtardığı hâl, DB'ye hiç gitmeyen istemci-katı hatasıdır
    // (yanlış alan/şekil) — orada satın alma sağ kalır.
    logger.error('season.premium.orphanIncidentWriteFailed', {
      userId,
      packKey,
      transactionId,
      err: String(defterHatasi),
    });
  }
}

/**
 * Doğrulanmış IAP → premium şerit aç (idempotent). purchase.service PACK grant
 * dalından çağrılır; paket anahtarı `<seasonCode>__premium_pass` biçiminde bir
 * sezonun premiumPackKey'iyle eşleşirse premium=true yazılır. Season pack
 * DEĞİLSE sessiz no-op (normal paketleri etkilemez). P1X vermez (yalnız erişim
 * kilidi açar; ödüller ayrıca claim edilir).
 */
export async function grantSeasonPremiumByPackKey(
  tx: Prisma.TransactionClient,
  userId: string,
  packKey: string | undefined,
  transactionId: string,
): Promise<void> {
  if (!packKey) return;
  // BELİRLENİMSİZ SEÇİM KAPATILDI (2026-08-12, S-19): `findFirst` sırasız
  // çağrıldığında AYNI `premiumPackKey`i taşıyan birden çok sezon varsa
  // hangisinin döneceği garanti DEĞİLDİR. Bu teorik bir risk değil — mağaza
  // denetimi bu depoda mükerrer SKU'yu FİİLEN buldu (aynı adı taşıyan iki
  // aktif "Starter Pack", biri $0). Aynı sınıf sezon tarafında oluşursa
  // oyuncunun parası bir sezona, erişimi başkasına yazılır.
  // Kural: en YENİ sezon kazanır (oyuncu güncel olanı satın alır).
  const season = await tx.seasonDefinition.findFirst({
    where: { premiumPackKey: packKey },
    orderBy: { startsAt: 'desc' },
    select: { id: true, code: true },
  });
  if (!season) {
    // SESSİZ KAYIP KAPATILDI: anahtar sezon-premium BİÇİMİNDEYSE ama eşleşen
    // sezon yoksa bu "normal paket" değildir — seed/ASC uyuşmazlığıdır ve
    // oyuncunun parası alınmış, erişimi açılmamıştır. Eskiden bu dal
    // `return` ile tamamen sessizdi.
    if (packKey.endsWith(SEZON_PREMIUM_PACK_SONEKI)) {
      logger.error('season.premium.orphanPackKey', { userId, packKey, transactionId });
      // 🔴 LOG YETMEZ — BORÇ DEFTERE DÜŞER (2026-08-22; tam gerekçe
      // `defterleYetimSezonPaketi` başında). Log dönerli bir dosyada kaybolur;
      // `PurchaseIncident` ise `/admin/kpi` açık-borç panosunun okuduğu tek
      // kaynaktır. Satın alma İPTAL EDİLMEZ: aşağıdaki `return` korunur.
      await defterleYetimSezonPaketi(tx, userId, packKey, transactionId);
    }
    return; // sezon paketi değil — normal PACK
  }

  const progress = await tx.userSeasonProgress.upsert({
    where: { userId_seasonId: { userId, seasonId: season.id } },
    update: {},
    create: { userId, seasonId: season.id },
    select: { premium: true, premiumTxId: true },
  });
  if (progress.premium) {
    // İdempotent kalır — İKİNCİ KEZ GRANT EDİLMEZ. Ama artık SESSİZ değil:
    // gelen işlem kimliği kayıtlı olandan FARKLIYSA, bu ikinci bir ödeme
    // demektir ve görünmez kalmamalıdır (Apple non-consumable'da iki kez
    // tahsil etmez, ama CONSUMABLE'a çevrilir ya da sağlayıcı değişirse
    // eder — o gün bunu fark edecek tek şey bu satırdır).
    if (progress.premiumTxId && progress.premiumTxId !== transactionId) {
      logger.warn('season.premium.repeatPayment', {
        userId,
        seasonCode: season.code,
        storedTxId: progress.premiumTxId,
        incomingTxId: transactionId,
      });
    }
    return;
  }

  await tx.userSeasonProgress.update({
    where: { userId_seasonId: { userId, seasonId: season.id } },
    data: { premium: true, premiumTxId: transactionId },
  });
  logger.info('season.premium.granted', { userId, seasonCode: season.code, transactionId });
}
