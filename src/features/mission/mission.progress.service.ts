import prisma from '../../core/config/db';
import { isRewardEligible } from '../user/account-link.guard';
import logger from '../../core/config/logger';
import { evaluateFlagsForUser } from '../configuration/feature-flag.service';
import { applyMutationTx } from '../memoryCore/economy.service';
import { Prisma } from '@prisma/client';
import { kullanicininAktifAboneligiWhere } from '../subscription/subscription.predicate';

const XP_EXECUTE = 10;
const XP_REACTION = 3;

const STREAK_LEVEL_2 = 316;
const STREAK_LEVEL_3 = 640;
const PAID_TIER_RECOVERY_STREAK = 14;

/**
 * OmegatsuMaster pasifinin streak versiyonu:
 * Streak günü = Omegatsu fazı sırasında her tap'in combo çarpanı (max(1, streakDays)).
 *
 * Uygulandığı yer: lfa.redis.ts processBiologicalInput → comboMultiplier = 10n × streakMul.
 * Drop rate'e DOĞRUDAN etkisi yok; combo amplification yoluyla dolaylı.
 *
 * Streak 0 → ×1 (baseline, no amplification)
 * Streak 5 → ×5 per tap during Omegatsu (Normal +1 → +5×10=+50 combo)
 * Streak 100 → ×100 per tap (Normal +1 → +1000 combo)
 */
export const computeStreakOmegatsuMultiplier = (currentStreak: number): number =>
  Math.max(1, currentStreak);

/**
 * Günlük streak bonus P1X — sadece o günün ilk chain'inde verilir.
 * Formül: `streakDays × DAILY_STREAK_P1X_PER_DAY`.
 * Streak 1 → 1.000 P1X, Streak 10 → 10.000, Streak 100 → 100.000.
 * Sonraki chain'lerde aynı gün tekrar verilmez. İki kapı (2026-12-03):
 *  1. "Günün ilk chain'i" bugünün zincir sayacından okunur (`dailyChainCount`
 *     + `dailyChainDate`) — `lastActiveDate`ten DEĞİL: REACTION'lar da
 *     `lastActiveDate`i bugüne çeker ve eski kapı, günün ilk kaydı REACTION
 *     olunca ödülü o gün hiç ödemiyordu.
 *  2. idempotencyKey `streak-daily:<userId>:<UTC gün>` — aynı gün ikinci ödeme
 *     fasadda replay olur, para hareket etmez.
 */
export const DAILY_STREAK_P1X_PER_DAY = 1000;

export const computeDailyStreakP1xReward = (streakDays: number): string =>
  Math.max(0, streakDays * DAILY_STREAK_P1X_PER_DAY).toString();

const getToday = () => {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
};

export const getOrCreateProgress = async (userId: string) => {
  return prisma.userMissionProgress.upsert({
    where: { userId },
    create: { userId },
    update: {},
  });
};

export const computeLevel = (progress: {
  currentStreak: number;
  paidTier: number;
}): number => {
  const { currentStreak, paidTier } = progress;

  // 2026-05-05 — Ultimate (tier 4) instant max level. Sub'ın "max tier"
  // duruşu — recovery streak gerekmez (Ultimate satın alınmıştır,
  // disiplin streak'i ayrı kavram olarak tier badge T1-T7'de surface'lanır).
  if (paidTier === 4) return 4;

  // Paid tier with recovery streak
  if (paidTier === 3 && currentStreak >= PAID_TIER_RECOVERY_STREAK) return 3;
  if (paidTier === 2 && currentStreak >= PAID_TIER_RECOVERY_STREAK) return 2;

  // Free streak-based levels
  if (currentStreak >= STREAK_LEVEL_3) return 3;
  if (currentStreak >= STREAK_LEVEL_2) return 2;

  return 1;
};

export interface RecordActivityResult {
  progress: Awaited<ReturnType<typeof getOrCreateProgress>>;
  /// O günün ilk chain'inde verilen P1X bonusu (string Decimal). "0" = no reward.
  dailyP1xReward: string;
  /// Bu chain o UTC günün ilki miydi?
  isFirstChainOfDay: boolean;
  /// F04 §3.2 — SUNUCU KIRILMAYI SÖYLER: bu eylem eski seriyi sıfırladı mı?
  /// (Eskiden tx içinde hesaplanıp DIŞARI ÇIKMIYORDU.)
  streakBroken: boolean;
  /// Kaybedilen seri (kırılma yoksa null). Rekor `longestStreak`ta durur.
  brokenFrom: number | null;
  /// THE ROAD (§5.3) — bu geçişte ÖMÜRDE BİR KEZ mühürlenen basamak günleri.
  newlySealed: number[];
}

/** UTC gün kesimi (00:00). */
const DAY_MS = 86_400_000;
const utcMidnight = (d: Date): Date =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/**
 * THE ROAD idempotency anahtarı (F04 §5.2) — BUGÜN currency yok, çağrılmaz;
 * DEFTER B (regalia) doğduğunda `applyMutationTx` bu anahtar + kind
 * 'STREAK_MILESTONE' + source 'GAMEPLAY' ile yazar. Şimdiden sabit.
 */
export const streakMilestoneIdempotencyKey = (userId: string, day: number): string =>
  `streak-milestone:${userId}:${day}`;

/**
 * @param peakAps Bu Omegatsu'nun peak APS'i. `bestPeakAps` ile karşılaştırılır,
 *   daha yüksekse güncellenir. Effort metriği — Streak page'de gösterilir.
 *
 * Plan §40.5 — Race-safe via Serializable transaction + retry loop.
 * Eski 4 sequential DB call (upsert + update + memoryCore.findUnique +
 * memoryCore.update + pool.upsert) atomik değildi: iki concurrent EXECUTE
 * (WS re-trigger / network duplicate) double daily P1X grant verebiliyordu.
 *
 * Şimdi tüm akış tek $transaction içinde, isolationLevel: Serializable.
 * PostgreSQL iki concurrent T1+T2'yi serialize eder: biri commit, diğeri
 * 40001 serialization_failure → retry. Single-user normal akış zero-cost.
 */
export const recordActivity = async (
  userId: string,
  type: 'EXECUTE' | 'REACTION',
  peakAps: number = 0,
): Promise<RecordActivityResult> => {
  const today = getToday();
  const xpGain = type === 'EXECUTE' ? XP_EXECUTE : XP_REACTION;

  const MAX_ATTEMPTS = 3;
  let lastError: unknown;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const result = await prisma.$transaction(
        async tx => {
          // Read progress inside transaction — Serializable seeing consistent
          // snapshot. Concurrent transaction'ın update'i bu read'e yansımaz.
          const progress = await tx.userMissionProgress.upsert({
            where: { userId },
            create: { userId },
            update: {},
          });

          const rawLastActive = progress.lastActiveDate;
          const lastActive = rawLastActive
            ? new Date(
                Date.UTC(
                  rawLastActive.getUTCFullYear(),
                  rawLastActive.getUTCMonth(),
                  rawLastActive.getUTCDate(),
                ),
              )
            : null;
          const yesterday = new Date(today);
          yesterday.setUTCDate(yesterday.getUTCDate() - 1);

          // 🔴 BUGÜNÜN ZİNCİRİ — `currentChainCount`tan AYRI (2026-08-22).
          //
          // Aşağıdaki `currentChainCount` şemada BİLİNÇLİ olarak çok-günlük:
          // "aynı gün birden fazla chain olursa hepsi sayılır", streak boyunca
          // birikir. Daily Challenge onu "BUGÜNKÜ ilerleme" diye okuyordu →
          // eşiği bir kez geçen oyuncu HİÇ OYNAMADAN her gün ödül alabiliyordu.
          //
          // Bu sayaç UTC gün değişince SIFIRLANIR. Tarih ayrı tutulur çünkü
          // sayının kendisi bayat mı taze mi olduğunu söyleyemez — okuyan
          // taraf tarihi karşılaştırmadan sayıya GÜVENEMEZ.
          const oncekiGun = progress.dailyChainDate
            ? new Date(
                Date.UTC(
                  progress.dailyChainDate.getUTCFullYear(),
                  progress.dailyChainDate.getUTCMonth(),
                  progress.dailyChainDate.getUTCDate(),
                ),
              )
            : null;
          const ayniGun = oncekiGun !== null && oncekiGun.getTime() === today.getTime();

          // 🔴 GÜNÜN İLK ZİNCİRİ OLAY SIRASINDAN BAĞIMSIZ (2026-12-03).
          //
          // ESKİ HÂL: bu bayrak seri dalından türüyordu — yalnız "dün aktif" ve
          // "boşluk" dallarında `type === 'EXECUTE'` oluyor, "bugün zaten aktif"
          // dalında HİÇ true olmuyordu. `'REACTION'` yazan üç eylem (sinyal
          // Uygula · elle pozisyon kapatma · Daily Challenge talebi) de
          // `lastActiveDate`i bugüne çekiyor. Sonuç: günün ilk kaydı bir
          // REACTION ise aynı günün ilk LFA zinciri "aynı gün" dalına düşüyor,
          // günlük P1X o gün HİÇ ödenmiyordu — oyuncuya tek kelime söylenmeden.
          // Activity'nin olağan akışı (önce bugünün sinyalini UYGULA, sonra LFA)
          // bu kaybı HER GÜN üretiyordu.
          //
          // NİYET üç yerde aynı: sistem kartı (`docs/SISTEM-KARTI-GUNLUK-SINYAL-
          // STREAK.md` §3: sinyal REACTION'ı "zincir sayacına ve günlük P1X'e
          // dokunmaz"), REACTION çağrı yerlerinin yorumu ("zincir bonusu
          // LFA'nın") ve ekranın vaadi (StreakHub "Yarınki zincir: +NK P1X").
          //
          // YENİ KURAL: günün ilk zinciri = bugünün sayacı (`dailyChainCount`,
          // tarihi `dailyChainDate`) henüz 0 iken gelen EXECUTE. REACTION yeni
          // günde sayacı 0'a kurar, aynı gün dokunmaz → aynı gün kaç REACTION
          // gelirse gelsin ilk EXECUTE yine ilk sayılır; ikinci EXECUTE sayacı
          // 1+ bulur. Ödül tutarı değişmedi: REACTION seriyi zaten bugüne
          // taşıdığı için `newStreak` iki sırada da AYNI sayıdır.
          const bugunZincirVardi = ayniGun && progress.dailyChainCount > 0;
          const isFirstChainOfDay = type === 'EXECUTE' && !bugunZincirVardi;

          let newStreak: number;
          let streakBroken = false;
          if (lastActive && lastActive.getTime() === today.getTime()) {
            newStreak = progress.currentStreak;
          } else if (lastActive && lastActive.getTime() === yesterday.getTime()) {
            newStreak = progress.currentStreak + 1;
          } else {
            newStreak = 1;
            streakBroken = lastActive !== null;
          }

          // Seri kırıldıysa eski zincir sayısı da biter — kırılmayı HANGİ EYLEM yazarsa yazsın
          // (2026-12-03). Sıfırlama yalnız EXECUTE dalındaydı: geri dönen oyuncu önce sinyali
          // uygulayınca (REACTION) seri 1'e dönüyor, sayaç 46'da kalıyor, ilk LFA zinciri onu 47
          // yapıyordu. REACTION zincir SAYMAZ; burada yalnız ölen serinin sayacı düşer.
          const zincirTabani = streakBroken ? 0 : progress.currentChainCount;
          const newChainCount = type === 'EXECUTE' ? zincirTabani + 1 : zincirTabani;
          const newLongestChain = Math.max(progress.longestChainCount, newChainCount);

          // Bugünün zinciri (yukarıda `ayniGun` ile tarihi okundu).
          const newDailyChain =
            type === 'EXECUTE' ? (ayniGun ? progress.dailyChainCount + 1 : 1) : ayniGun ? progress.dailyChainCount : 0;

          const newXp = progress.signalXp + xpGain;
          const newLongest = Math.max(progress.longestStreak, newStreak);
          const newLevel = computeLevel({
            currentStreak: newStreak,
            paidTier: progress.paidTier,
          });
          const newBestPeakAps =
            peakAps > 0 ? Math.max(progress.bestPeakAps, peakAps) : progress.bestPeakAps;

          const updated = await tx.userMissionProgress.update({
            where: { userId },
            data: {
              dailyChainCount: newDailyChain,
              dailyChainDate: today,
              currentStreak: newStreak,
              longestStreak: newLongest,
              lastActiveDate: today,
              signalXp: newXp,
              signalLevel: newLevel,
              currentChainCount: newChainCount,
              longestChainCount: newLongestChain,
              bestPeakAps: newBestPeakAps,
              ...(type === 'EXECUTE' ? { totalExecutions: { increment: 1 } } : {}),
              // F04 §3.2 — KIRILMA GERÇEĞİ KALICI: kaçırılan ilk gün + kaybedilen seri.
              // `getProgress` aynı kırılmayı tembel yoldan ÖNCE yazmış olabilir
              // (uygulama açılışı, eylemden önce); aynı tarihse tek-atış kapısına
              // dokunulmaz — kart iki kez çıkmaz.
              ...(streakBroken && lastActive
                ? (() => {
                    const brokenAt = new Date(lastActive.getTime() + DAY_MS);
                    const ayni = progress.lastBrokenAt?.getTime() === brokenAt.getTime();
                    return ayni
                      ? {}
                      : { lastBrokenAt: brokenAt, lastBrokenFrom: progress.currentStreak, brokenNoticeSeenAt: null };
                  })()
                : {}),
            },
          });

          // Daily streak P1X reward — atomic with progress update.
          //
          // MİSAFİR AYRIMI (2026-08-11): seri İLERLER, para ÖDENMEZ.
          // `assertLinkedAccount`in doktrini "bağlanmamış hesap parayla/ödülle
          // temas edemez" — ama burada kapıyı çağırmak YANLIŞ olurdu, çünkü o
          // 403 fırlatır ve misafirin OYNAMASINI engellerdi. Misafirin serisi
          // gerçek bir ilerlemedir ve hesabını bağladığında onunla gelir;
          // ödenmeyen tek şey P1X'tir. Kapı fırlatmaz, yalnız ödemeyi keser.
          let dailyP1xReward = '0';
          const claimant = await tx.user.findUnique({
            where: { id: userId },
            select: { isGuest: true, linkedAt: true, isVerified: true },
          });
          const rewardEligible = isDailyStreakRewardEligible({
            isGuest: claimant?.isGuest ?? null,
            linkedAt: claimant?.linkedAt ?? null,
            isVerified: claimant?.isVerified ?? null,
          });
          if (isFirstChainOfDay && rewardEligible) {
            dailyP1xReward = computeDailyStreakP1xReward(newStreak);
            if (dailyP1xReward !== '0') {
              // 🔴 FASADA ALINDI (2026-08-21). Eski hâl `p1xBalance`i DOĞRUDAN
              // artırıyordu: `EconomyService`in üç garantisinin ÜÇÜ DE atlanıyordu
              // — idempotency anahtarı yok, `EconomyMutation` audit satırı yok,
              // P1X-satılmaz invaryantı hiç sorulmuyordu.
              //
              // Fasadın kendi başlığı bunu zaten yasaklıyordu: *"TÜM grant/mutasyon
              // yolları buradan geçer"* ve *"önce grant'ler (para basan yollar) tek
              // kapıya alınır."* `EconomyMutationKind` listesinde DAILY_RETURN,
              // DAILY_CHALLENGE, QUEST vardı — STREAK yoktu. Kural yazılmış,
              // bu yolda uygulanmamıştı.
              //
              // Prod ölçümü: `EconomyMutation` 167 satır, STREAK izli **0**.
              // Yani bu ödül hattı denetim defterinde HİÇ görünmüyordu.
              //
              // ⚠ LFA tap'i BİLEREK fasada girmez ve bu tutarsızlık değildir:
              // saniyede ~15 tap için audit satırı yazmak ölçüm değil yüktür.
              // Fasad "hasat"ı tanır (`LFA_HARVEST`), her vuruşu değil. Streak
              // ödülü ise günde BİR kez doğan, oyuncunun HAKKI olan bir grant —
              // tam da fasadın tanımladığı sınıf.
              const mc = await tx.memoryCore.findUnique({ where: { userId } });
              if (mc) {
                // ⚠ `pool: 'MAIN'` KORUNDU: fasadın varsayılanı ACTIVITY'dir ve
                // sessizce havuz değiştirmek bakiyeyi başka bir cebe yazardı.
                const { replayed } = await applyMutationTx(tx, {
                  userId,
                  kind: 'STREAK_DAILY_REWARD',
                  source: 'GAMEPLAY',
                  deltaP1x: new Prisma.Decimal(dailyP1xReward),
                  pool: 'MAIN',
                  // Gün başına BİR ödül; aynı gün ikinci çağrı iş yapmaz.
                  idempotencyKey: `streak-daily:${userId}:${today.toISOString().slice(0, 10)}`,
                  description: `Daily streak reward (streak ${newStreak})`,
                });
                if (replayed) {
                  // REPLAY = bugünün ödülü ZATEN ödenmiş; bu çağrı para
                  // oynatmadı. Cevap da oynatmış gibi konuşmaz: istemci
                  // "daily streak bonus +N P1X" hapını bu alandan çizer,
                  // ödenmeyen bir parayı göstermek başarı taklididir.
                  // Olağan akışta bu dala GİRİLMEZ (kapı 1 aynı tx'te sayacı
                  // 1'e çeker); girildiyse sebep görünür kalsın.
                  logger.warn('streak.dailyReward.replayed', { userId, streak: newStreak });
                  dailyP1xReward = '0';
                }
              } else {
                // ⚠ BU DAL KORUNDU: MemoryCore yoksa fasad hata atar ve
                // Serializable transaction'ın TAMAMI düşer — yani streak
                // ilerlemesi de kaybolurdu. Ödeme kesilir, ilerleme yaşar.
                logger.warn('streak.dailyReward.memoryCoreMissing', { userId });
                dailyP1xReward = '0';
              }
            }
          }

          // THE ROAD (§5.3) — MÜHÜRLEME, aynı Serializable tx içinde.
          // Anahtar max(longestStreak): kırılma işareti silmez, tekrar da açmaz.
          // Misafir SESSİZ atlanır (throw etmez — auth middleware'inden çağrılıyor).
          // Çifte karanlık: bayrak + `def.active`. Retro kaskadı ücretsiz: day <= reach
          // olan TÜM basamaklar aynı geçişte; @@unique + skipDuplicates = ömürde bir kez.
          let newlySealed: number[] = [];
          if (!(claimant?.isGuest ?? false) && (await streakMilestonesEnabled(userId))) {
            const reach = Math.max(newLongest, newStreak);
            const defs = await tx.streakMilestoneDef.findMany({
              where: { active: true, day: { lte: reach } },
              orderBy: { day: 'asc' },
            });
            for (const d of defs) {
              const r = await tx.userStreakMilestone.createMany({
                data: [{ userId, day: d.day, retro: false }],
                skipDuplicates: true,
              });
              if (r.count > 0) newlySealed.push(d.day);
            }
          }

          return {
            updated,
            dailyP1xReward,
            isFirstChainOfDay,
            newStreak,
            newChainCount,
            newXp,
            newLevel,
            streakBroken,
            brokenFrom: streakBroken ? progress.currentStreak : null,
            newlySealed,
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );

      if (result.dailyP1xReward !== '0') {
        logger.info('streak.dailyReward.granted', {
          userId,
          streak: result.newStreak,
          p1xReward: result.dailyP1xReward,
        });
      }

      logger.debug('signal.progress.recorded', {
        userId,
        type,
        streak: result.newStreak,
        chain: result.newChainCount,
        xp: result.newXp,
        level: result.newLevel,
        isFirstChainOfDay: result.isFirstChainOfDay,
        dailyP1xReward: result.dailyP1xReward,
        attempt,
      });

      if (result.newlySealed.length > 0) {
        logger.info('streak.road.sealed', { userId, days: result.newlySealed });
      }

      return {
        progress: result.updated,
        dailyP1xReward: result.dailyP1xReward,
        isFirstChainOfDay: result.isFirstChainOfDay,
        streakBroken: result.streakBroken,
        brokenFrom: result.brokenFrom,
        newlySealed: result.newlySealed,
      };
    } catch (err: unknown) {
      lastError = err;
      // PostgreSQL 40001 serialization_failure → Prisma error code P2034.
      // Concurrent transaction race — retry with exponential backoff.
      const isSerializationConflict =
        err instanceof Prisma.PrismaClientKnownRequestError &&
        (err.code === 'P2034' || err.message?.includes('serialization'));

      if (isSerializationConflict && attempt < MAX_ATTEMPTS) {
        const delayMs = 30 * attempt; // 30ms, 60ms (2 retries max)
        logger.warn('recordActivity.serializationRetry', {
          userId,
          attempt,
          delayMs,
        });
        await new Promise(r => setTimeout(r, delayMs));
        continue;
      }

      // Non-retriable or max attempts exhausted
      logger.error('recordActivity.failed', { userId, attempt, err });
      throw err;
    }
  }

  // Should be unreachable; throw to satisfy TS control flow.
  throw lastError ?? new Error('recordActivity: max retries exhausted');
};

/**
 * 2026-05-05 — Daily streak gateway. User spec: "tier1 için 1280 day streak;
 * lfa or cryptomarket or daily challenge or terminal — daily ANY action
 * streaks accumulate 1 per day."
 *
 * Gerçekleme: auth middleware (REST) + WS connection accept'ten çağrılır.
 * In-memory cache (userId → utcDateKey) sayesinde 1 DB hit/kullanıcı/gün.
 * Cache miss → recordActivity (idempotent, gün içinde tekrar çağrı no-op).
 * Cache hit → instant return, network/DB cost 0.
 *
 * recordActivity SADECE gün geçişinde streak +1 yapar; aynı gün ikinci çağrı
 * DB seviyesinde de no-op. In-memory cache sadece ekstra round-trip elimine
 * eder. Server restart'ta cache sıfırlanır → bir defa DB'ye dokunup tekrar
 * cache dolar (zarar yok).
 */
const dailyStreakFiredCache = new Map<string, string>();

function utcDateKeyToday(): string {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  )
    .toISOString()
    .slice(0, 10);
}

/**
 * GÜNLÜK BAKIM — streak VERMEZ.
 *
 * 2026-08-11 — STREAK KAPISI SÖKÜLDÜ. Bu fonksiyon `auth.ts` middleware'inden
 * HER kimlikli istekte çağrılıyor ve içinde `recordActivity('EXECUTE')` vardı.
 * Yani token yenileme, arka plan WS reconnect, bir push'a dokunma — hepsi
 * +1 streak veriyordu. Oyunu AÇMAK seri tutmaya yetiyordu.
 *
 * Bu, spec'in kendisiyle çelişiyordu (aynı dosyanın yorumu): *"lfa or
 * cryptomarket or daily challenge or terminal — daily ANY action"*. "Action"
 * bir OYUN EYLEMİDİR, bir HTTP isteği değil. Ve doktrinin çekirdeğiyle
 * çelişiyordu: satın alınamayan tek eksen, bedelsiz de kazanılamamalı.
 *
 * Streak artık YALNIZ dört gerçek eylemden gelir:
 *   1. LFA Omegatsu tamamlama   → lfa.socket.ts
 *   2. Terminal/CryptoMarket'te MANUEL pozisyon kapatma → activeMission.service.ts
 *      (TP/SL SAYILMAZ — kodun kendi yorumu: "oyuncunun O AN verdiği bir karar DEĞİLDİR")
 *   3. Daily Challenge ödülü toplama → daily-challenge.service.ts
 *   4. (LFA zaten 1'de)
 *
 * Burada KALAN tek iş `syncPaidTier`: sub purchase/restore/cancel yollarının
 * hiçbiri paidTier'a yazmıyor; günde bir kez hizalanması ŞART (Ultimate ACTIVE
 * olduğu hâlde backend "sub yokmuş gibi" davranıyordu). O yüzden bu çağrı
 * auth'ta kalır — ama artık seri dağıtmaz.
 */
export const ensureDailySync = async (userId: string): Promise<void> => {
  const today = utcDateKeyToday();
  if (dailyStreakFiredCache.get(userId) === today) return;

  try {
    await syncPaidTier(userId);
    dailyStreakFiredCache.set(userId, today);
  } catch (err) {
    // Non-fatal: hata olsa bile request akışı bozulmaz. Bir sonraki request
    // retry yapar (cache set edilmedi).
    logger.warn('dailySync.ensure.failed', { userId, err });
  }
};

/**
 * 2026-05-05 — paidTier subscription-driven sync. User'ın aktif (ACTIVE
 * status, expiresAt > now) subscription'ı varsa userMissionProgress.paidTier
 * onun tierLevel'ına eşitlenir; aktif sub yoksa 0'a indirilir. signalLevel
 * recompute edilir.
 *
 * Streak ≠ tier prensibi: paidTier sub'tan gelir (Ultimate Lv.4 buff layer);
 * currentStreak organik (ne kadar disiplin) — ikisi ortogonal. Tier badge
 * T1-T7 (frontend) sadece currentStreak'e bakar, paidTier'a değil.
 *
 * Çağrı yerleri: ensureDailyStreak (her gün auth), subscription-purchase /
 * restore endpoint'leri (gelecek), cancel/expire webhook'ları (gelecek).
 */
export const syncPaidTier = async (userId: string): Promise<void> => {
  try {
    const now = new Date();
    // SEÇİM KURALI (2026-08-10 denetimi): birden fazla aktif abonelik varsa
    // paidTier EN YÜKSEK tier'dır — "en geç biten" DEĞİL. Eski hâli
    // `findFirst + orderBy expiresAt desc` idi: daha geç biten UCUZ bir
    // abonelik, aynı anda aktif olan Ultimate'i eziyor ve $44.99 ödeyen
    // müşterinin buff katmanı sessizce tier 1'e düşüyordu.
    // N-29 (2026-08-11): `expiresAt: { gt: now }` SÜRESİZ abonelikleri
    // (`expiresAt === null`) DIŞLIYORDU. Prod ölçümü: **12 aktif aboneliğin
    // 10'unda `expiresAt` NULL** (erken-destekçi Basic hattı) → o oyuncuların
    // `paidTier`ı her günlük hizalamada 0'a düşüyordu.
    //
    // Bu tam olarak bu fonksiyonun VAR OLMA sebebindeki hatanın ikizidir —
    // yukarıdaki yorum: *"Ultimate ACTIVE olduğu hâlde backend 'sub yokmuş
    // gibi' davranıyordu."* Filtre onu süresiz abonelikler için geri getirmiş.
    //
    // Kardeş fonksiyon `vip.service.hasActiveSubscription` AYNI soruyu
    // `OR: [{ expiresAt: null }, { expiresAt: { gt: now } }]` ile doğru
    // cevaplıyordu. İki fonksiyon "bu abonelik aktif mi" sorusuna farklı
    // cevap veremez — yüklem hizalandı.
    //
    // BUGÜNKÜ ETKİ SINIRLI ve bunu abartmamak gerekir: `paidTier` yalnız
    // `signalLevel`i besliyor ve `signalLevel`in `src/` içinde OKUYUCUSU YOK
    // (kozmetik). Kırık, para/mekanik kapısı değil; ama `paidTier`ı "abonesi
    // var mı" diye okuyacak İLK kod, abonelerin %83'ünü ücretsiz sayardı.
    const activeSubs = await prisma.userSubscription.findMany({
      // TEK YÜKLEM (2026-08-17) — N-29'un tekrarını YAPISAL olarak imkânsız
      // kılar: yüklem artık elle yazılmıyor.
      where: kullanicininAktifAboneligiWhere(userId, now),
      select: { subscriptionPlan: { select: { tierLevel: true } } },
    });

    const desiredPaidTier = activeSubs.reduce(
      (max, s) => Math.max(max, s.subscriptionPlan?.tierLevel ?? 0),
      0,
    );

    const progress = await prisma.userMissionProgress.upsert({
      where: { userId },
      create: { userId, paidTier: desiredPaidTier },
      update: {},
    });

    if (progress.paidTier !== desiredPaidTier) {
      const newLevel = computeLevel({
        currentStreak: progress.currentStreak,
        paidTier: desiredPaidTier,
      });
      await prisma.userMissionProgress.update({
        where: { userId },
        data: {
          paidTier: desiredPaidTier,
          signalLevel: newLevel,
        },
      });
      logger.info('paidTier.synced', {
        userId,
        old: progress.paidTier,
        new: desiredPaidTier,
        signalLevel: newLevel,
      });
    } else {
      // paidTier zaten doğru; signalLevel'in tutarlılığı için recompute
      // (eski hatalı kayıtları toparlar — örn. paidTier=4 ama signalLevel=1
      // kalmış kayıtlar bu sync'te düzelir).
      const newLevel = computeLevel({
        currentStreak: progress.currentStreak,
        paidTier: progress.paidTier,
      });
      if (newLevel !== progress.signalLevel) {
        await prisma.userMissionProgress.update({
          where: { userId },
          data: { signalLevel: newLevel },
        });
        logger.info('signalLevel.recomputed', {
          userId,
          paidTier: progress.paidTier,
          old: progress.signalLevel,
          new: newLevel,
        });
      }
    }
  } catch (err) {
    logger.warn('paidTier.sync.failed', { userId, err });
  }
};

export const resetStreak = async (userId: string) => {
  const progress = await getOrCreateProgress(userId);
  const newLevel = computeLevel({ currentStreak: 0, paidTier: progress.paidTier });

  return prisma.userMissionProgress.update({
    where: { userId },
    data: {
      currentStreak: 0,
      signalLevel: newLevel,
    },
  });
};

/**
 * GÜNLÜK STREAK P1X'İ BU HESABA ÖDENİR Mİ — TEK KAYNAK.
 *
 * NEDEN AYRI FONKSİYON (2026-08-12, ADIM 5): kural ödeme hattının içine
 * gömülüydü ve istemci onu BİLMİYORDU. Sonuç: StreakHub her gün "Yarınki
 * zincir: +NK P1X" yazıyordu — misafire ve bağlı-ama-doğrulanmamış hesaba,
 * yani o P1X'i HİÇBİR ZAMAN almayacak oyuncuya. Her gün tekrarlanan bir vaat,
 * her gün tekrarlanan bir kırılma.
 *
 * İstemci bu kararı KENDİ TÜRETEMEZ: `linkedAt` istemci modelinde yok ve
 * olsaydı bile kural iki yerde yazılmış olur, biri değişince diğeri yalan
 * söylerdi. Karar sunucunun; istemci yalnız okur.
 */
export function isDailyStreakRewardEligible(claimant: {
  isGuest: boolean | null;
  linkedAt: Date | null;
  isVerified: boolean | null;
}): boolean {
  // 🔴 GÖVDE TEK KAYNAĞA BAĞLANDI (2026-08-23). Bu fonksiyon aynı üç alan
  // üzerinde `assertLinkedAccount` ile BİREBİR aynı mantığı taşıyordu —
  // iki kopya, iki ayrı dosya. Biri sertleşse öteki sessizce eski kuralı
  // uygulamaya devam ederdi ([[feedback-ikiz-ekran]]).
  // İsim burada KALIYOR (çağrı yerleri ve testleri var); değişen yalnız
  // kuralın NEREDE yaşadığı.
  return isRewardEligible(claimant);
}

/** THE ROAD bayrağı (§5.6) — kullanıcı için değerlendirilmiş. */
export const streakMilestonesEnabled = async (userId: string): Promise<boolean> => {
  const flags = await evaluateFlagsForUser(userId);
  return flags.STREAK_MILESTONES_ENABLED?.enabled === true;
};

/**
 * F04 §3.2 — KIRILMA GERÇEĞİ, TEK ATIŞ.
 *
 * İki yol aynı gerçeğe çıkar:
 *  · TEMBEL: seri DB'de hâlâ yaşıyor (`currentStreak > 0`) ama dün kaçırıldı —
 *    reset eylemle olur; oyuncu uygulamayı açtığında sunucu bunu ZATEN bilir ve
 *    söyler (kaydı da yazar ki eylem sonrası ikinci kez söylemesin).
 *  · EYLEMLİ: `recordActivity` sıfırlarken kaydetti.
 * Bir kez okununca `brokenNoticeSeenAt` yazılır; sonraki okumalar susar
 * ("kırılma başına tek atış"). Rekor dokunulmaz; kart yalnız gerçeği söyler.
 */
const kirilmaGercegi = async (
  userId: string,
  progress: Awaited<ReturnType<typeof getOrCreateProgress>>,
): Promise<{ streakBroken: boolean; brokenFrom: number | null; brokenAt: Date | null }> => {
  const today = getToday();
  let brokenAt = progress.lastBrokenAt;
  let brokenFrom = progress.lastBrokenFrom;
  let seenAt = progress.brokenNoticeSeenAt;
  if (progress.currentStreak > 0 && progress.lastActiveDate) {
    const la = utcMidnight(progress.lastActiveDate);
    if (la.getTime() < today.getTime() - DAY_MS) {
      const aday = new Date(la.getTime() + DAY_MS);
      if (!brokenAt || brokenAt.getTime() < aday.getTime()) {
        brokenAt = aday;
        brokenFrom = progress.currentStreak;
        seenAt = null;
        await prisma.userMissionProgress.update({
          where: { userId },
          data: { lastBrokenAt: aday, lastBrokenFrom: progress.currentStreak, brokenNoticeSeenAt: null },
        });
      }
    }
  }
  const streakBroken = brokenAt !== null && seenAt === null;
  if (streakBroken) {
    await prisma.userMissionProgress.update({ where: { userId }, data: { brokenNoticeSeenAt: new Date() } });
  }
  return { streakBroken, brokenFrom: streakBroken ? brokenFrom : null, brokenAt: streakBroken ? brokenAt : null };
};

/**
 * THE ROAD (§5.5) — bekleyen seremoniler SUNUCU-OTORİTER: `ceremonyShownAt IS NULL`.
 * İstemci merdiveni BİLMEZ, sunucudan alır; tekrar-koruması DB kolonu (`@State` değil).
 */
const bekleyenSeremoni = async (userId: string) => {
  const rows = await prisma.userStreakMilestone.findMany({
    where: { userId, ceremonyShownAt: null },
    include: { def: true },
    orderBy: { day: 'asc' },
  });
  return rows.map(r => ({
    day: r.day,
    code: r.def.code,
    markAsset: r.def.markAsset,
    titleEn: r.def.titleEn,
    titleTr: r.def.titleTr,
    // DEFTER B (regalia): basamağın regalia KODU — defter doğmadı, bugün null.
    // Zarf kodu bugünden taşır: iOS onu tanıdığı gün sunucu değişmez
    // (kolon yazılıp okunmayan bir niyet beyanı olarak kalmaz — okunmayan-alan cırcırı).
    regaliaCode: r.def.regaliaCode,
    retro: r.retro,
  }));
};

/** POST /intel/streak/ceremony-ack — seremoni gösterildi (tekrar çıkmaz). Döner: işaretlenen sayı. */
export const ackStreakCeremony = async (userId: string, days: number[]): Promise<number> => {
  const r = await prisma.userStreakMilestone.updateMany({
    where: { userId, day: { in: days }, ceremonyShownAt: null },
    data: { ceremonyShownAt: new Date() },
  });
  return r.count;
};

export const getProgress = async (userId: string) => {
  const progress = await getOrCreateProgress(userId);
  const claimant = await prisma.user.findUnique({
    where: { id: userId },
    select: { isGuest: true, linkedAt: true, isVerified: true },
  });
  const kirilma = await kirilmaGercegi(userId, progress);
  const pendingCeremony = await bekleyenSeremoni(userId);
  // Kırılma kartı "işaretlerin mühürlü kalır" der — bu cümle yalnız GERÇEKTEN mühür
  // varsa basılır; istemci merdiveni bilmediği için (§8.8) sayıyı sunucu verir.
  const sealedMilestoneCount = await prisma.userStreakMilestone.count({ where: { userId } });
  return {
    // F04 §3.2 — sunucu kırılmayı SÖYLER (tek atış). İstemci `old != nil` çıkarımı yapmaz.
    streakBroken: kirilma.streakBroken,
    brokenFrom: kirilma.brokenFrom,
    brokenAt: kirilma.brokenAt,
    // THE ROAD §5.5 — gösterilmemiş basamak seremonileri (sunucu-otoriter).
    pendingCeremony,
    sealedMilestoneCount,
    currentStreak: progress.currentStreak,
    longestStreak: progress.longestStreak,
    totalExecutions: progress.totalExecutions,
    signalLevel: progress.signalLevel,
    signalXp: progress.signalXp,
    paidTier: progress.paidTier,
    lastActiveDate: progress.lastActiveDate,
    currentChainCount: progress.currentChainCount,
    longestChainCount: progress.longestChainCount,
    // BUGÜNÜN zinciri — `currentChainCount` çok-günlüktür ve "bugün ne
    // yaptın" sorusuna cevap veremez. Tarih AYRICA taşınır: sayı tek başına
    // bayat mı taze mi olduğunu söyleyemez, okuyan taraf karşılaştırmalı.
    dailyChainCount: progress.dailyChainCount,
    dailyChainDate: progress.dailyChainDate,
    // OmegatsuMaster-style: streak günü = Omegatsu fazı combo çarpanı (max(1, streak)).
    // UI'da "×N" rozet olarak gösterilir; lfa.redis.ts per-tap apply eder.
    omegatsuComboMultiplier: computeStreakOmegatsuMultiplier(progress.currentStreak),
    // Effort metriği: tüm zamanların en yüksek peak APS değeri (Streak page "EFFORT" tile).
    bestPeakAps: progress.bestPeakAps,
    // Günlük streak P1X'i bu hesaba ÖDENİR Mİ — vaadin ekranda basılıp
    // basılmayacağına bu alan karar verir (yukarıdaki tek kaynak).
    dailyRewardEligible: isDailyStreakRewardEligible({
      isGuest: claimant?.isGuest ?? null,
      linkedAt: claimant?.linkedAt ?? null,
      isVerified: claimant?.isVerified ?? null,
    }),
  };
};
