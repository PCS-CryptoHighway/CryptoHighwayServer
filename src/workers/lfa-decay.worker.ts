import redisClient from "../core/config/redis";
import logger from "../core/config/logger";
import { createLFAWatchLease } from "./lfa-watch-lease";

/**
 * TARAMA TOPLU YAPILIR — kullanıcı başına gidiş-dönüş DEĞİL.
 *
 * ÖNCEKİ HÂL — ÖLÇÜLDÜ: süpürücü her 500 ms'de ONLINE KULLANICI BAŞINA İKİ
 * ardışık (await'li, yani ardışıklığı zorunlu) round-trip yapıyordu:
 *   1) `eval(CHECK_DECAY_LUA)` — tek anahtar için combo/last_damage_ts okuma
 *   2) `checkFireExpiry` → `hmGet` — aynı anahtarın iki alanı daha
 * Yani saniyede 4N gidiş-dönüş, hepsi SIRAYLA. Uzak Redis'te ~1 ms RTT ile
 * N=250 online oyuncu tek başına 500 ms'lik turu doldurur; turlar üst üste
 * biner ve decay kayar. Darboğaz bant genişliği değil GECİKMENİN SERİLİĞİDİR.
 *
 * ŞİMDİ: aynı iki okuma, N anahtarı tek seferde gezen iki Lua betiğine
 * dönüştürüldü → tur başına 1 + 2×⌈N/128⌉ gidiş-dönüş. N=1.000'de 4.002 yerine
 * 17. Betikler `redisClient.eval` emsalini (bu dosyanın kendisi ve
 * lfa.leaderboard.ts) kullanır; yeni bir yüzey yoktur.
 *
 * ⚠ KURAL DEĞİŞMEDİ. Aşağıdaki iki sabit LFA mekaniğidir ve DONUKTUR:
 *     1900   → combo decay eşiği (1,9 sn)
 *     100000 → ateş yükü ömrü (100 sn)
 *   Karşılaştırmalar (`>= 1900`, `>= 100000`), "combo '0' ise decay yok"
 *   koşulu, 0 tabanı ve -1 azaltma AYNEN korunmuştur. Değişen tek şey ERİŞİM
 *   BİÇİMİDİR: N ayrı çağrı yerine N anahtarlı tek çağrı.
 *
 * ⚠ SIRA DA KORUNDU. Eskiden bir kullanıcı için sıra "önce decay, sonra ateş
 *   ömrü"ydü ve `processDecayFallback` yayınladığı `fireStacks` değerini
 *   ömür kontrolünden ÖNCE okuyordu. Bu yüzden iki tarama BİRLEŞTİRİLMEDİ:
 *   önce decay taraması + decay'ler, SONRA ömür taraması. Tek betiğe indirmek
 *   1 gidiş-dönüş daha kazandırırdı ama aynı turda hem decay eden hem ateşi
 *   sönen kullanıcının yayınına farklı bir `fireStacks` yazardı.
 */
const SWEEP_BATCH = 128;

/**
 * Combo decay taraması — N anahtar, tek çağrı. Yazma YOK (saf okuma).
 * Dönüş: her anahtar için 1 (decay gerekiyor) veya 0.
 *
 * Tek-anahtarlı öncülüyle (CHECK_DECAY_LUA) satır satır aynı koşullar:
 *   combo yok / combo == '0' / last_damage_ts yok → 0
 *   now - last_damage_ts >= 1900                  → 1
 * TEK FARK: `last_damage_ts` sayıya çevrilemiyorsa eskiden `now - nil` Lua
 * hatası fırlar ve TÜM turu düşürürdü (tek bozuk anahtar herkesin decay'ini
 * durduruyordu). Şimdi o anahtar 0 döner, tarama devam eder.
 */
const DECAY_SWEEP_LUA = `
    local now = tonumber(ARGV[1])
    local out = {}
    for i = 1, #KEYS do
        local data = redis.call('HMGET', KEYS[i], 'combo', 'last_damage_ts')
        local flag = 0
        if data[1] and data[1] ~= '0' and data[2] then
            local last = tonumber(data[2])
            if last and (now - last) >= 1900 then flag = 1 end
        end
        out[i] = flag
    end
    return out
`;

/**
 * Ateş yükü ömür taraması — N anahtar, tek çağrı.
 * `checkFireExpiry`in birebir karşılığı: 100 sn boyunca yeni yük eklenmediyse
 * `fire_stacks` ve `fire_aps_accumulator` sıfırlanır. Koşul da yazılan alanlar
 * da AYNI; JS kopyası kaldırıldı ki donmuş kural iki yerde yaşamasın.
 */
const FIRE_EXPIRY_SWEEP_LUA = `
    local now = tonumber(ARGV[1])
    for i = 1, #KEYS do
        local data = redis.call('HMGET', KEYS[i], 'fire_stacks', 'fire_last_stack_ts')
        local stacks = tonumber(data[1])
        local lastTs = tonumber(data[2])
        if stacks and lastTs and stacks > 0 and lastTs > 0 and (now - lastTs) >= 100000 then
            redis.call('HSET', KEYS[i], 'fire_stacks', '0', 'fire_aps_accumulator', '0')
        end
    end
    return 1
`;

/**
 * WATCH/MULTI için ÖMÜRLÜK tek bağlantı (bkz. lfa-watch-lease.ts).
 * Fire worker'ınkinden AYRI olmak ZORUNDA: ikisi aynı süreçte koşar ve WATCH
 * kümesi bağlantı başınadır — paylaşsalardı birbirlerinin EXEC'ini iptal
 * ettirirlerdi.
 */
const decayWatch = createLFAWatchLease("lfa-decay");

export const startLFADecayWorker = () => {
    logger.info("⚡ LFA Decay Engine Started (1.9s ruthless cadence)");

    // Sweeper loops every 500ms to guarantee 1.9s sharp cuts
    setInterval(async () => {
        try {
            const onlineUsers = await redisClient.sMembers('ws:online_users');
            if (!onlineUsers || onlineUsers.length === 0) return;

            const nowMs = Date.now();

            for (let start = 0; start < onlineUsers.length; start += SWEEP_BATCH) {
                const chunk = onlineUsers.slice(start, start + SWEEP_BATCH);
                const keys = chunk.map(userId => `lfa:state:${userId}`);

                // 1) Combo decay taraması — tek çağrı, N anahtar.
                const raw = await redisClient.eval(DECAY_SWEEP_LUA, {
                    keys,
                    arguments: [nowMs.toString()],
                });

                // `eval` dış dünyadan gelir; `as` ile SUSTURULMAZ, DARALTILIR.
                const flags: unknown[] = Array.isArray(raw) ? raw : [];

                for (let i = 0; i < chunk.length; i++) {
                    if (Number(flags[i]) === 1) {
                        await processDecayFallback(chunk[i], nowMs);
                    }
                }

                // 2) Ateş yükü ömür taraması — decay'lerden SONRA (sıra korundu).
                await redisClient.eval(FIRE_EXPIRY_SWEEP_LUA, {
                    keys,
                    arguments: [nowMs.toString()],
                });
            }
        } catch (err) {
            logger.error(`LFA Decay Worker critical slip:`, err);
        }
    }, 500);
};

/**
 * Processes combo decay using a duplicated Redis client for WATCH/MULTI isolation.
 * node-redis v5 createClient() does not support executeIsolated() —
 * we use duplicate() + manual connect/disconnect instead.
 *
 * Plan §60 PASS 19 — connection-scope düzeltmesi.
 * Eski sürüm her retry attempt'inde yeni TCP connection açıyordu (max 10×).
 * Concurrent online user decay'lerinde WATCH key invalidation race → silent
 * retry exhaustion → decay miss → combo "yapışık" kalma riski. Fix:
 * processBiologicalInput pattern'i ile connect-once-outside, retry içinde reuse.
 *
 * 2026-08-23 — PASS 19 yalnız RETRY'ler arasındaki churn'ü kapatmıştı; ÇAĞRI
 * BAŞINA açılan bağlantı duruyordu. Bu, fire worker'daki kusurun İKİZİDİR ve
 * burada daha sinsidir: decay her turda combo'yu YALNIZ 1 azaltır ve
 * `last_damage_ts`i 1900 ilerletir, yani combo'su 5.000 olan TEK bir boştaki
 * oyuncu combo sıfırlanana kadar (≈2,6 saat) saniyede 2 soket açtırır.
 * Bağlantı artık ömürlük kiradan alınır (bkz. lfa-watch-lease.ts).
 * Kira meşgulse bu tur atlanır — decay KAYBOLMAZ, çünkü eşik hâlâ aşılmış
 * durumdadır ve bir sonraki 500 ms turunda yeniden işaretlenir.
 */
const processDecayFallback = async (userId: string, nowMs: number) => {
    const key = `lfa:state:${userId}`;
    const maxRetries = 10;

    await decayWatch.run(async (isolatedClient) => {
        for (let i = 0; i < maxRetries; i++) {
            try {
                await isolatedClient.watch(key);
                const data = await isolatedClient.hGetAll(key);

                if (!data || data.combo === "0") {
                    await isolatedClient.unwatch();
                    return; // Safe bounds
                }

                const lastTs = parseInt(data.last_damage_ts ?? "0", 10);
                if (nowMs - lastTs < 1900) {
                    await isolatedClient.unwatch();
                    return; // Biological input saved them
                }

                // Arbitrary precision -1
                let combo = BigInt(data.combo);
                combo -= 1n;
                if (combo < 0n) combo = 0n;

                const multi = isolatedClient.multi();
                multi.hSet(key, "combo", combo.toString());

                // Advance tracker by exactly 1900ms to maintain ruthless unyielding physics cadence
                const newTs = lastTs + 1900;
                multi.hSet(key, "last_damage_ts", newTs.toString());

                const result = await multi.exec();
                if (!result) throw new Error("RETRY");

                // Publish decay event to WebSocket layer for real-time client push.
                // fireStacks paylaşılır — wssOnline forwarder hardcoded 0 yerine gerçek değeri gönderir.
                const score = data.score ?? "0";
                const fireStacks = parseInt(data.fire_stacks ?? "0", 10);
                redisClient.publish('lfa:decay_update', JSON.stringify({
                    userId,
                    combo: combo.toString(),
                    score,
                    fireStacks,
                    // Boss fazı bayrağı bundan türer (omegatsu-fazi.ts). Combo 0'a indiyse bu SON yayındır:
                    // bayrak açık giderse sıradaki dokunuşa dek kapatacak kare gelmez.
                    omegatsuEndTs: combo > 0n ? data.omegatsu_end_ts : "0",
                })).catch(() => {});

                return; // Success
            } catch (e: any) {
                if (e.message !== "RETRY") {
                    logger.error(`LFA Decay tx error for ${userId}:`, e);
                    return;
                }
                // RETRY: continue inner loop, reuse same isolated connection
            }
        }
        logger.warn(`LFA Decay exhausted ${maxRetries} retries for ${userId}`);
    }, undefined);
    // Bağlantı KAPATILMAZ — kira sahibidir ve bir sonraki decay'de yeniden
    // kullanılır. Kira, asılı kalmış bir WATCH'ı bırakırken kendisi temizler.
}

// `checkFireExpiry` KALDIRILDI — davranışı FIRE_EXPIRY_SWEEP_LUA'ya taşındı
// (aynı koşul, aynı iki alan, aynı 100000 eşiği), böylece kullanıcı başına
// `hmGet` gidiş-dönüşü ortadan kalktı. Donmuş kuralın JS'te ikinci bir kopyası
// bırakılmadı: iki kopya, biri güncellenip diğeri unutulduğunda sessizce
// ayrışır.
