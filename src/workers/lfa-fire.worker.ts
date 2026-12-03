import redisClient from "../core/config/redis";
import logger from "../core/config/logger";
import { createLFAWatchLease } from "./lfa-watch-lease";

const FIRE_TICK_MS = 100; // 0.1 saniyede bir
const FIRE_EXPIRY_MS = 100_000; // 100s ömür
const FIRE_ACTIVE_SET = "lfa:fire_active_users";

/**
 * WATCH/MULTI için ÖMÜRLÜK tek bağlantı (bkz. lfa-watch-lease.ts).
 *
 * ÖNCEKİ HÂL — ÖLÇÜLDÜ: `processFireTick` her çağrısında
 * `redisClient.duplicate()` + `connect()` yapıyordu ve bu fonksiyon AKTİF ATEŞ
 * YÜKÜ OLAN KULLANICI BAŞINA, 100 ms'de bir çağrılıyor. N oyuncu → saniyede
 * 10×N TCP connect/disconnect (N=100 → 1.000/sn). Kapanan soketler TIME_WAIT'te
 * 60 sn bekler → efemeral port havuzu tükenir. Belirti "Redis yavaşladı",
 * sebep görünmez.
 *
 * Decay worker'ı da AYNI kirayı kendi etiketiyle kurar; iki worker AYNI
 * süreçte koştuğu için (run-worker.ts) bağlantıyı PAYLAŞAMAZLAR — WATCH kümesi
 * bağlantı başınadır ve birbirlerinin EXEC'ini iptal ettirirlerdi.
 */
const fireWatch = createLFAWatchLease("lfa-fire");

/**
 * Fire Worker — Sadece aktif fire stack'i olan kullanıcıları tarar.
 * Her 100ms'de fire_stacks kadar combo ekler.
 * Sunucu yükü: sadece fire_stacks > 0 olan oyuncular işlenir.
 */
export const startLFAFireWorker = () => {
    logger.info("🔥 LFA Fire Worker Started (100ms, active-only)");

    setInterval(async () => {
        try {
            const activeUsers = await redisClient.sMembers(FIRE_ACTIVE_SET);
            if (!activeUsers || activeUsers.length === 0) return;

            const nowMs = Date.now();

            for (const userId of activeUsers) {
                await processFireTick(userId, nowMs);
            }
        } catch (err) {
            // Silent — worker crash etmemeli
        }
    }, FIRE_TICK_MS);
};

/**
 * Plan §60 PASS 19 — atomic combo += fireStacks via WATCH/MULTI.
 *
 * KÖK BUG: Eski sürüm read-then-write non-atomic'ti:
 *   const data = await hmGet(...)        // [1] snapshot combo=X
 *   comboBN = BigInt(data.combo) + N     // [2] math on snapshot
 *   await hSet(combo: comboBN)           // [3] write — concurrent biological
 *                                        //     tap arasındaysa user'ın +100'ü
 *                                        //     EZİLİR, sadece +N kalır.
 *
 * User raporu: "Omegatsu fazında Onegetsu +100 yerine 40-60 görünüyor."
 * Hipotez: 100ms tick race'inde Onegetsu'nun yazımı fire worker write'ı
 * tarafından overwrite ediliyor → delta = fireStacks (4-60 range).
 *
 * FIX: WATCH/MULTI optimistic locking. Concurrent biological tap olursa
 * multi.exec() null döner → bu tick'i atla (100ms sonra retry tick gelir).
 */
async function processFireTick(userId: string, nowMs: number) {
    const key = `lfa:state:${userId}`;
    const maxRetries = 5;

    // Pre-check expiry/empty stacks WITHOUT holding a watch — eğer söndüyse
    // expiry path atomik gerekmez (combo'yu değiştirmiyoruz).
    let snapshotStacks: number;
    let snapshotLastTs: number;
    try {
        const snapshot = await redisClient.hmGet(key, ['fire_stacks', 'fire_last_stack_ts']);
        snapshotStacks = parseInt(snapshot[0] ?? "0", 10);
        snapshotLastTs = parseInt(snapshot[1] ?? "0", 10);
    } catch {
        return;
    }

    // Stack yok veya süresi dolmuş → set'ten çıkar (combo'ya dokunmuyoruz)
    if (snapshotStacks <= 0 || (snapshotLastTs > 0 && (nowMs - snapshotLastTs) >= FIRE_EXPIRY_MS)) {
        try {
            await redisClient.hSet(key, { fire_stacks: "0", fire_aps_accumulator: "0" });
            await redisClient.sRem(FIRE_ACTIVE_SET, userId);

            // Stale combo/score okuma kabul — yalnız "söndü" sinyali için
            const stale = await redisClient.hmGet(key, ['combo', 'score', 'omegatsu_end_ts']);
            redisClient.publish('lfa:decay_update', JSON.stringify({
                userId,
                combo: stale[0] ?? "0",
                score: stale[1] ?? "0",
                fireStacks: 0,
                omegatsuEndTs: stale[2] ?? "0",
            })).catch(() => {});
        } catch {
            // Silent
        }
        return;
    }

    // Atomic combo += fireStacks via WATCH/MULTI. Bağlantı artık ÇAĞRI BAŞINA
    // açılmaz; ömürlük kiradan alınır (yukarıdaki gerekçe). Kira meşgulse — yani
    // önceki tick hâlâ sürüyorsa — bu tur ATLANIR; 100 ms sonra yeni tick gelir.
    // Aritmetik, sıra ve yayınlanan olay AYNEN korunmuştur.
    await fireWatch.run(async (isolatedClient) => {
        for (let i = 0; i < maxRetries; i++) {
            try {
                await isolatedClient.watch(key);
                const data = await isolatedClient.hGetAll(key);

                const currentStacks = parseInt(data.fire_stacks ?? "0", 10);
                if (currentStacks <= 0) {
                    // Sönmüş — bu tick'te bir şey yapma
                    await isolatedClient.unwatch();
                    return;
                }

                let comboBN = BigInt(data.combo ?? "0");
                comboBN += BigInt(currentStacks);

                const multi = isolatedClient.multi();
                multi.hSet(key, "combo", comboBN.toString());
                // Plan §60 PASS 24 — Damage decay reset.
                // Spec: "Damage vermek combo biriktirir... 1.9 saniye içerisinde
                // tekrar Damage vermelidir... Damage vermenin tek yolu biyolojik
                // actionlar değildir." Fire damage da DAMAGE → decay'i resetler.
                // Önceki tasarım yanlıştı (only biological prevents decay).
                multi.hSet(key, "last_damage_ts", nowMs.toString());
                const result = await multi.exec();

                // ⚠ ÖLÇÜLDÜ (node-redis 5.9.0): `exec()` iptal olan transaction'da
                // null DÖNMEZ, `WatchError` FIRLATIR (`_executeMulti`:
                // `if (execResult === null) throw new WatchError()`). Yani bu dal
                // ULAŞILMAZDIR ve gerçek iptal yolu aşağıdaki `catch`tir: uyarı
                // loglanır ve bu tick ATLANIR (dosya başındaki yorumun anlattığı
                // davranış). Dal, davranışı değiştirmemek için OLDUĞU GİBİ
                // bırakıldı — combo mekaniği DONUK.
                if (!result) {
                    // Concurrent biological tap aborted tx — retry inner loop
                    continue;
                }

                // Client'a güncel combo + güncel fire stack sayısı push et.
                redisClient.publish('lfa:decay_update', JSON.stringify({
                    userId,
                    combo: comboBN.toString(),
                    score: data.score ?? "0",
                    fireStacks: currentStacks,
                    omegatsuEndTs: data.omegatsu_end_ts, // boss fazı bayrağı bundan türer (omegatsu-fazi.ts)
                })).catch(() => {});

                return; // Success
            } catch (e: any) {
                // Beklenmeyen hata — abort, bir sonraki tick (100ms) yeniden dener
                logger.warn(`LFA Fire tx error for ${userId}:`, e?.message ?? e);
                return;
            }
        }
        // Retry exhausted — bir sonraki tick (100ms) tekrar dener
        logger.debug(`LFA Fire exhausted ${maxRetries} retries for ${userId}`);
    }, undefined);
}
