import redisClient from "../core/config/redis";
import {
    daraltmaUygulanirMi,
    kategoriyeDaralt,
} from '../features/leaderboard/reward/av-defteri-daraltma';
import prisma from "../core/config/db";
import logger from "../core/config/logger";
import { kazanimIziniYukselt } from "../features/user/item/kazanim.db";
import cron from "node-cron";
import { withoutBots } from "../features/bots/bot.identity";
import { getExcludedRewardUserIds } from "../features/user/account-link.guard";
import { resolvePeriodDates } from "../utils/time";
import type { LeaderboardPeriodType } from "@prisma/client";
import { NotificationTopic } from "@prisma/client";
import { sendNotificationEvent } from "../features/notification/notification.queue";
import { periyotEtiketi } from "../features/leaderboard/reward/periyot-etiketi";

/**
 * Bu worker'ın dağıtım defterindeki kimliği. `LeaderboardRewardDistribution`
 * modelinde `leaderboardId` bir FK DEĞİL düz `String` — yani LFA bu deftere
 * migration'sız yazabilir ve DB tabanlı yolun disiplinini paylaşabilir.
 */
const LFA_BOARD_ID = 'lfa';

/**
 * LFA Leaderboard Reward Worker
 * 
 * Distributes item rewards based on leaderboard rankings, then resets the leaderboard.
 * Schedule:
 *   - Daily:   Every day at 00:00 UTC
 *   - Weekly:  Every Monday at 00:00 UTC
 *   - Monthly: 1st of each month at 00:00 UTC
 * 
 * Reward Table:
 *   1st:     1x Primal Item  (level: 11010)
 *   2-3:     1x Ancient Item (level: 1010)
 *   4-10:    1x Paragon Item (level: 10)
 *   11-25:   1x Normal Item  (level: 0)
 *   26-100:  1x Basic Item   (level: 0, consumable)
 */

const BASIC_CONSUMABLE_CODES = ['GOLD', 'REFINEMENT_BOOST_SCROLL', 'REFINEMENT_COPY_SCROLL'];

interface RewardTier {
    rankStart: number;
    rankEnd: number;
    tierName: string;
    level: number;
    consumableOnly: boolean;
}

/** Ödeyen tablo. Oyuncunun gördüğü ödül önizlemesi de BUNU okur (`getRewardPreviewHandler`). */
export const REWARD_TABLE: RewardTier[] = [
    { rankStart: 1,  rankEnd: 1,   tierName: "Primal",  level: 11010, consumableOnly: false },
    { rankStart: 2,  rankEnd: 3,   tierName: "Ancient",  level: 1010,  consumableOnly: false },
    { rankStart: 4,  rankEnd: 10,  tierName: "Paragon",  level: 10,    consumableOnly: false },
    { rankStart: 11, rankEnd: 25,  tierName: "Normal",   level: 0,     consumableOnly: false },
    { rankStart: 26, rankEnd: 100, tierName: "Basic",    level: 0,     consumableOnly: true },
];

/**
 * Resolves leaderboard entries to userId list (sorted by lexicographic rank descending).
 * The lex key format is: {padScore}:{padAps}:{invertedTs}:{userId}
 */
async function getLeaderboardRanking(leaderboardKey: string): Promise<string[]> {
    // ZREVRANGEBYLEX returns members in descending lexicographic order
    const members = await redisClient.zRangeByLex(leaderboardKey, '-', '+');
    // Reverse for descending (best first)
    const sorted = members.reverse();
    return sorted.map(m => {
        const parts = m.split(':');
        return parts[parts.length - 1]; // userId is always the last segment
    });
}

/**
 * Grants a random item to the user based on the reward tier.
 */
/**
 * 🔴 DÖNÜŞ TİPİ `boolean`DAN GENİŞLEDİ — VE SEBEBİ CANLI BİR ŞİKÂYET
 * (The Reader, 2026-08-31): *"ödülleri de gelmiyor, ne ödül alacaklarını bile
 * bilmiyorlar."*
 *
 * Ölçüm bunu düzeltti ve gerçeği daha kötü buldu: **ödül VERİLİYOR.** Prod
 * logu kanıt — üç oyuncuya kademeli item düştü (Primal · Ancient · Ancient).
 * Eksik olan teslim değil **HABER**: bu dosyada `sendNotification` **0 isabet**
 * veriyordu. Oyuncunun envanterine oyunun en pahalı nesnesi giriyor ve kimse
 * ona bir şey söylemiyor.
 *
 * Bir hakkı vermek onu teslim etmek DEĞİLDİR
 * ([[feedback_icerik_kazanimla_gelir]]: kanalı olmayan içerik ölüdür).
 * ⇒ Fonksiyon artık NE verdiğini döndürüyor ki çağıran onu SÖYLEYEBİLSİN.
 */
type VerilenOdul = { ad: string; tier: string; level: number };

async function grantRewardItem(userId: string, tier: RewardTier): Promise<VerilenOdul | null> {
    try {
        let items;
        if (tier.consumableOnly) {
            // Basic: random consumable
            items = await prisma.item.findMany({
                where: { itemCode: { in: BASIC_CONSUMABLE_CODES }, status: 'ACTIVE' },
            });
        } else {
            // Tiered: random non-consumable from ALL items
            items = await prisma.item.findMany({
                where: { 
                    status: 'ACTIVE', 
                    consumable: false,
                    itemCode: { notIn: BASIC_CONSUMABLE_CODES },
                },
            });
        }

        if (items.length === 0) {
            logger.warn(`[LFA Reward] No items available for tier ${tier.tierName}`);
            return null;
        }

        // ═══ AV DEFTERİ · HAVUZ DARALTMA (2026-09-12 · 21.19) ═════════════
        // Oyuncu ulaşamadığı şeyi HEDEFİM diye işaretledi; KAZANILMIŞ teslim
        // noktasında havuz o hedefin kategorisi lehine daralır.
        //
        // ⚠ KADEME · ORAN · SIRA DEĞİŞMEZ. Daraltma bir düşüş oranı değil
        //   yalnız KAZANILMIŞ kademenin İÇİNDEKİ seçimi yönlendirir. Rastgele
        //   seçim yine yapılır — daha dar bir havuzdan.
        // ⚠ DARALTMA HAK YEMEZ: ilan edilen kategoride bu kademede eşya yoksa
        //   daraltma DÜŞER ve tam havuz kullanılır (`basamak: 'tam'`).
        //   Sessiz kayıp ağırlık merdiveninin birinci sırasıdır.
        // ⚠ CONSUMABLE KADEME DARALTILMAZ (Basic 26-100: GOLD/scroll) — orada
        //   aile yoktur; kapı `daraltmaUygulanirMi` ile sorulur.
        // ⚠ EKSEN TİPTİR (`Item.categoryId`), kod listesi DEĞİL: elle yazılan
        //   bir liste, listeye girmeyen canlı kardeş tipi sessizce dışarıda
        //   bırakırdı.
        let havuz = items;
        let daraltmaBasamagi = 'daraltma-yok';
        if (daraltmaUygulanirMi(tier.consumableOnly)) {
            try {
                const hedefler = await prisma.userHunt.findMany({
                    where: { userId, hedefKodu: { not: null } },
                    select: { categoryId: true },
                });
                const kategoriler = hedefler
                    .map((h: { categoryId: string | null }) => h.categoryId)
                    .filter((k: string | null): k is string => typeof k === 'string' && k.length > 0);
                if (kategoriler.length > 0) {
                    const sahipOlunan = await prisma.userItem.findMany({
                        where: { userId },
                        select: { item: { select: { itemCode: true } } },
                    });
                    const kodlar = new Set(
                        sahipOlunan.map((u: { item: { itemCode: string } }) => u.item.itemCode),
                    );
                    const sonuc = kategoriyeDaralt(items, kategoriler, kodlar);
                    havuz = sonuc.havuz;
                    daraltmaBasamagi = sonuc.basamak;
                }
            } catch (daraltmaHatasi) {
                // 🔴 DARALTMA DÜŞERSE ÖDÜL DÜŞMEZ. Bu bir yönlendirmedir, bir
                //    hak değil; hatası KAZANILMIŞ ödülü yutamaz. Ama düşüş
                //    SESSİZ de kalmaz — sayılır.
                logger.warn('[LFA Reward] hunt daraltma düştü, tam havuz kullanıldı', {
                    userId,
                    error: String((daraltmaHatasi as Error)?.message ?? daraltmaHatasi),
                });
            }
        }

        const chosen = havuz[Math.floor(Math.random() * havuz.length)];

        // KAZANIM İZİ: SIRALAMA ödülü — kanıtın EN GÜÇLÜ biçimi. Bu parça
        // satın alınamaz; oyuncu onu bir dönem boyunca sıralamada durarak
        // aldı ve bu iz başka hiçbir yolla üretilemez.
        const odul = await prisma.userItem.upsert({
            where: { user_item_unique_user_item: { userId, itemId: chosen.id, level: tier.level } },
            update: { quantity: { increment: 1 } },
            create: {
                userId, itemId: chosen.id, level: tier.level, quantity: 1,
                origin: 'EARNED', acquisition: 'EARNED_RANK',
            },
        });
        // Aynı parça daha önce satın alınmış olabilir — iz YUKARI çıkar.
        await kazanimIziniYukselt(
            prisma, odul.id, 'EARNED_RANK', `Sıralama · ${tier.tierName}`,
        );

        logger.info(`🏆 [LFA Reward] ${tier.tierName} item "${chosen.name}" granted to ${userId} (level: ${tier.level}, daraltma: ${daraltmaBasamagi})`);
        return { ad: chosen.name, tier: tier.tierName, level: tier.level };
    } catch (err) {
        // 🔴 HATA ARTIK YUTULMUYOR (2026-08-19). Eskiden bu fonksiyon
        // `Promise<void>` dönüyordu ve çağıran BAŞARILI sanıyordu — sayacı
        // koşulsuz artırıp "dağıtıldı" logu yazıyordu. Log YALAN söylüyordu.
        logger.error(`[LFA Reward] Failed to grant ${tier.tierName} item to ${userId}`, err);
        return null;
    }
}

/**
 * Processes a single leaderboard: distributes rewards and resets.
 */
export interface LfaRewardOutcome {
    status: 'SKIPPED' | 'EMPTY' | 'COMPLETED' | 'COMPLETED_WITH_ERRORS' | 'FAILED';
    rewarded: number;
    failed: number;
    /** Sıralama anahtarı gerçekten silindi mi (kanıt yok edildi mi). */
    reset: boolean;
}

/**
 * Bir lider tablosunu işler: ödülleri dağıtır, DEFTERE yazar, sonra sıfırlar.
 *
 * ═══ ÜÇ KUSUR BİRDEN BURADAYDI (2026-08-19, denetim 3/3 × 2 bulgu) ═══════
 *
 * 1. HATA YUTULUYORDU — `grantRewardItem` `void` dönüyordu, `rewarded++`
 *    KOŞULSUZDU. Tüm dağıtım düşse bile log "80 oyuncuya dağıtıldı" derdi.
 * 2. KANIT YOK EDİLİYORDU — `redisClient.del(leaderboardKey)` her hâlükârda
 *    koşuyordu. Kimse ödül almasa bile o günün sıralaması geri dönülemez
 *    biçimde siliniyordu; kim ne aldı/almadı sorusunun cevabı hiçbir yerde
 *    yoktu (bu yolda defter kaydı da yazılmıyordu).
 * 3. İDEMPOTENT DEĞİLDİ — tek "işlendi" işareti `del` çağrısının KENDİSİYDİ
 *    ve grant'lardan SONRA, korumasız koşuyordu. `del` düşerse (Redis bir
 *    saniyelik kesinti) zset dünkü üyeleri taşımaya devam eder ve ertesi
 *    gece AYNI top-100'e İKİNCİ KEZ ödül verilir. `userItem.upsert` +
 *    `increment: 1` her koşuda bir tane daha ekler; hiçbir idempotency
 *    çapası (`applyMutationTx`/`idempotencyKey`) kullanılmıyordu.
 *
 * ═══ ONARIM: DEPONUN KENDİ DOĞRU DESENİ ═════════════════════════════════
 * `leaderboard.reward.service.ts` bu işi ZATEN doğru yapıyor —
 * `leaderboardRewardDistribution` defteri + `failedUserIds` + kısmi durum.
 * LFA yolu o servisin DIŞINDA bırakılmış (`scheduler.ts`: `if (board === 'lfa') continue;`),
 * yani bu worker LFA ödüllerinin TEK yolu ve disiplini paylaşmıyordu.
 * Artık aynı deftere yazıyor (model `leaderboardId`i düz String tutuyor →
 * migration gerekmez).
 *
 * SIRA ÖNEMLİ: defter `del`den ÖNCE yazılır. Tersi olsaydı `del` başarılı,
 * defter başarısız olduğunda "bu dönem işlendi mi" sorusunun cevabı kalmazdı.
 *
 * VE HİÇBİR ŞEY TESLİM EDİLEMEDİYSE SIRALAMA SİLİNMEZ: defter COMPLETED
 * yazılmaz, anahtar durur, bir sonraki koşu yeniden dener. Kanıtı yok etmek,
 * kaybı ölçülemez kılmanın en pahalı biçimidir.
 */
async function processLeaderboardRewards(
    leaderboardKey: string,
    period: string,
    periodTypeParam: 'DAILY' | 'WEEKLY' | 'MONTHLY',
    now: Date = new Date(),
): Promise<LfaRewardOutcome> {
    // Dönem, KAPANMIŞ olandır: cron 00:00'da koşar ve dünü ödüllendirir.
    // Bir gün geri gitmek üç periyotta da doğru sonuç verir ve hafta-başı
    // konvansiyonundan BAĞIMSIZDIR (Pazartesi 00:00 − 1 gün = kapanan haftanın
    // son günü; `getUtcWeekStart` onu o haftanın başına eşler).
    const hedefTarih = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const { periodType, periodStart } = resolvePeriodDates(periodTypeParam, hedefTarih);

    try {
        logger.info(`[LFA Reward] Processing ${period} leaderboard rewards...`);

        // ── İDEMPOTENCY ÇAPASI: bu dönem zaten kapandıysa DOKUNMA.
        const defter = await prisma.leaderboardRewardDistribution.findUnique({
            where: {
                leaderboardId_periodType_periodStart: {
                    leaderboardId: LFA_BOARD_ID,
                    periodType: periodType as LeaderboardPeriodType,
                    periodStart,
                },
            },
        });
        if (defter && defter.status !== 'FAILED') {
            logger.warn('[LFA Reward] bu dönem ZATEN işlenmiş — çift dağıtım engellendi', {
                period,
                periodStart: periodStart.toISOString(),
                onceki: defter.status,
            });
            return { status: 'SKIPPED', rewarded: 0, failed: 0, reset: false };
        }

        const rawRankedUserIds = await getLeaderboardRanking(leaderboardKey);

        if (rawRankedUserIds.length === 0) {
            // 🪞 İKİZ KUSUR — VE BEN BİRİNİ KAPATIP DİĞERİNİ BIRAKMIŞTIM
            // (2026-08-31). Aynı tur içinde `leaderboard.reward.service.ts`te
            // "boş tahtada defter satırı yazılmıyor" kusurunu kapattım; bu
            // dosya onun İKİZİ ve aynı boşluğu taşıyordu
            // ([[feedback_ikiz_ekran]]: tek yerde kapatılan kusur ikizinde yaşar).
            //
            // 🔬 CANLI KANIT: LFA GÜNLÜK dağıtımının **2026-08-30 satırı hiç
            // doğmamıştı**. Defterde 08-29 var, 08-31'de yalnız HAFTALIK var,
            // arada BOŞLUK. Ve o boşluk bir arıza gibi okunuyordu — oysa
            // sebep basitti: Reader'ın iki hesabı da anti-cheat tarafından
            // flaglenmişti ⇒ skorlar tahtaya hiç yazılmadı ⇒ tahta boş ⇒
            // `return` ⇒ **defter sustu.**
            //
            // ⇒ *"Bu dönem çalıştı mı?"* sorusunun cevabı SATIRIN YOKLUĞU
            // olamaz — yokluk hem "koşmadı"yı hem "koştu ama boştu"yu
            // anlatır ([[feedback_yokluk_iddiasi]]). Boş tahta bir
            // BAŞARISIZLIK değil bir SONUÇTUR ve deftere öyle yazılır.
            await yazDefter(periodType, periodStart, 'SKIPPED_NO_DATA', {
                rewarded: 0,
                failedUserIds: [],
                reason: 'leaderboard_empty',
            });
            logger.info(`[LFA Reward] ${period} leaderboard is empty, skipping.`);
            return { status: 'EMPTY', rewarded: 0, failed: 0, reset: false };
        }

        // BOT AYRIMI — botlar sıralamada GÖRÜNÜR ama ödül dağıtımında YOKTUR.
        // Düşürüp YENİDEN sıralıyoruz: bir bot 1. sıradaysa 2. sıradaki insan
        // 1. sıranın ödülünü alır. "Bot ödül almasın" yeterli değil; bot sıra
        // da işgal etmemeli — yoksa insandan gerçek değer çalınır. Buradaki
        // ödüller oyunun en pahalı nesneleri (rank 1 = Primal 11010).
        // MİSAFİR S2 — dışlama kümesi artık bot ∪ misafir (aynı null semantiği).
        const botIds = await getExcludedRewardUserIds();
        if (!botIds) {
            logger.warn('[LFA Reward] bot kimlikleri okunamadı — filtre uygulanmadan devam ediliyor', {
                period,
            });
        }
        const rankedUserIds = withoutBots(rawRankedUserIds, botIds, id => id);
        const skippedBots = rawRankedUserIds.length - rankedUserIds.length;
        if (skippedBots > 0) {
            logger.info('[LFA Reward] bot elendi, sıralar kaydırıldı', { period, skippedBots });
        }

        let rewarded = 0;
        const failedUserIds: string[] = [];
        for (let i = 0; i < Math.min(rankedUserIds.length, 100); i++) {
            const rank = i + 1;
            const userId = rankedUserIds[i];

            const tier = REWARD_TABLE.find(t => rank >= t.rankStart && rank <= t.rankEnd);
            if (!tier) continue;

            // Sayaç artık GERÇEKLEŞENİ sayıyor.
            const verilen = await grantRewardItem(userId, tier);
            if (!verilen) {
                failedUserIds.push(userId);
                continue;
            }
            rewarded++;

            // 🔴 HABER — ve bu satırın YOKLUĞU canlı bir şikâyetti (2026-08-31).
            // Ödül veriliyordu, oyuncuya HİÇBİR ŞEY söylenmiyordu.
            //
            // ⚠ ÜÇ KURAL, üçü de bu deponun kayıtlı dersleri:
            // ① ÖDÜLÜN ADI GEÇER. *"bir ödül aldın"* bir haber değildir —
            //    oyuncu neyi kazandığını bilmeden kazanmış olmaz.
            // ② SIRA GEÇER. Kaçıncı olduğunu bilmek rekabetin kendisidir.
            // ③ VARIŞ NOKTASI GEÇER (`deepLinkOverride`) — haber bir yere
            //    GÖTÜRMELİ; götürmeyen bildirim bir çıkmazdır (alert
            //    sözleşmesinin kardeşi: "en az bir ilerleten aksiyon").
            //
            // ⚠ FIRE-AND-FORGET ve BİLEREK: bildirim kuyruğu düşerse ÖDÜL
            // GERİ ALINMAZ. Haber teslimin şartı değil, sonucudur.
            // ⚠ `titleOverride`/`bodyOverride` BİLEREK KULLANILMIYOR: override
            // şablonun locale render'ını EZER ve bildirimi TEK DİLE hapseder
            // (F3.1: compliance ve anlatım metni [Ç], yani çevrilir). Şablon
            // EN+TR taşıyor; değişkenleri `data` ile besliyoruz.
            void sendNotificationEvent({
                userId,
                topic: NotificationTopic.SYSTEM,
                templateKey: 'leaderboard_reward',
                data: {
                    rank: String(rank),
                    // F25.13: `'Daily'` literali TEK dildi; artık yerel haritası,
                    // teslim cihazın diline göre çözer (TR "GÜNLÜK" / EN "DAILY").
                    period: periyotEtiketi(periodType),
                    itemName: verilen.ad,
                    tierName: verilen.tier,
                },
            }).catch(err => {
                // Haber düşse bile ödül DURUR; yalnız iz bırakılır.
                logger.warn('[LFA Reward] bildirim kuyruğa girmedi (ödül DURUYOR)', {
                    userId,
                    rank,
                    err: String(err).slice(0, 120),
                });
            });
        }

        // ── HİÇBİR ŞEY TESLİM EDİLEMEDİYSE: defteri COMPLETED yazma, anahtarı SİLME.
        // F25.12: `meta` artık KİMİN sıralandığını da sayar (totalUsers · excluded) —
        // 08-28/29 satırları yalnız `{rewarded:0}` taşıdığı için geçmiş ÖLÇÜLEMEZ
        // kalmıştı; ileride "sıralanan var, ödül yok" sorusu defterden okunur.
        const sayim = { totalUsers: rawRankedUserIds.length, excluded: skippedBots };
        if (rewarded === 0 && failedUserIds.length > 0) {
            await yazDefter(periodType, periodStart, 'FAILED', { rewarded, failedUserIds, ...sayim });
            logger.error('[LFA Reward] TEK BİR ödül bile verilemedi — sıralama KORUNDU, dönem FAILED', {
                period,
                denenen: failedUserIds.length,
            });
            return { status: 'FAILED', rewarded: 0, failed: failedUserIds.length, reset: false };
        }

        const durum = failedUserIds.length > 0 ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED';
        // ⚠ DEFTER `del`DEN ÖNCE — sıra tersine çevrilirse "bu dönem işlendi mi"
        // sorusunun cevabı kaybolur ve ertesi gün çift dağıtım riski doğar.
        await yazDefter(periodType, periodStart, durum, { rewarded, failedUserIds, ...sayim });

        // Reset the leaderboard
        let reset = false;
        try {
            await redisClient.del(leaderboardKey);
            reset = true;
        } catch (err) {
            // Defter zaten yazıldı → bu dönem bir daha ödüllendirilmez.
            // Ama zset dünün üyelerini taşımaya devam eder ve SONRAKİ dönem
            // onları yeniden sıralamada gösterir. Sessiz kalmaz.
            logger.error('[LFA Reward] sıralama sıfırlanamadı — SONRAKİ dönem bayat üye taşıyabilir', {
                period,
                leaderboardKey,
                err,
            });
            await yazDefter(periodType, periodStart, durum, { rewarded, failedUserIds, ...sayim, resetFailed: true });
        }

        logger.info(
            `[LFA Reward] ${period}: ${rewarded} verildi, ${failedUserIds.length} başarısız, reset=${reset}`,
        );
        return { status: durum, rewarded, failed: failedUserIds.length, reset };
    } catch (err) {
        // 🔴 ÜÇÜNCÜ SESSİZ ÇIKIŞ — en tehlikelisi bu.
        // Kritik hata dalı da deftere HİÇBİR ŞEY yazmıyordu. Yani bir dönem
        // ÇÖKEREK geçtiğinde bıraktığı iz, boş bir tahtanın bıraktığı izle
        // (hiçbiri) AYNIYDI. Üstelik dağıtım YARIDA kalmış olabilir: bazı
        // oyuncular ödülünü almış, defter susmuş ⇒ ertesi gün devralma
        // yolu bunu göremez.
        //
        // ⚠ `FAILED` yazılır, `SKIPPED_NO_DATA` değil — çünkü idempotency
        // çapası (`defter.status !== 'FAILED'`) tam olarak bu satırı yeniden
        // denenebilir sayar. Sıralama anahtarı SİLİNMEZ: kanıt korunur.
        await yazDefter(periodType, periodStart, 'FAILED', {
            rewarded: 0,
            failedUserIds: [],
            reason: 'critical_error',
            err: String(err).slice(0, 200),
        }).catch(() => {
            // Defter de yazılamıyorsa log son savunma hattıdır.
            logger.error('[LFA Reward] defter yazılamadı — dönem İZSİZ kaldı', { period });
        });
        logger.error(`[LFA Reward] Critical error processing ${period} leaderboard`, err);
        return { status: 'FAILED', rewarded: 0, failed: 0, reset: false };
    }
}

/** Dağıtım defteri — DB tabanlı yolla AYNI tablo, aynı sözleşme. */
async function yazDefter(
    periodType: string,
    periodStart: Date,
    status: string,
    meta: Record<string, unknown>,
): Promise<void> {
    try {
        await prisma.leaderboardRewardDistribution.upsert({
            where: {
                leaderboardId_periodType_periodStart: {
                    leaderboardId: LFA_BOARD_ID,
                    periodType: periodType as LeaderboardPeriodType,
                    periodStart,
                },
            },
            update: { status, meta: meta as never, processedAt: new Date() },
            create: {
                leaderboardId: LFA_BOARD_ID,
                periodType: periodType as LeaderboardPeriodType,
                periodStart,
                status,
                meta: meta as never,
            },
        });
    } catch (err) {
        // Defter yazılamazsa idempotency çapası YOK demektir — bu sessiz
        // kalamaz, çünkü bir sonraki koşu çift dağıtım yapabilir.
        logger.error('[LFA Reward] DEFTER YAZILAMADI — çift dağıtım koruması bu dönem için YOK', {
            periodType,
            periodStart: periodStart.toISOString(),
            err,
        });
    }
}

export const __processLeaderboardRewardsForTest = processLeaderboardRewards;

/**
 * Starts the LFA Leaderboard Reward cron jobs.
 * Must be called from run-worker.ts during bootstrap.
 */
export const startLFALeaderboardRewardWorker = () => {
    logger.info("⚡ LFA Leaderboard Reward Worker Started");

    // Daily: Every day at 00:00 UTC
    cron.schedule('0 0 * * *', async () => {
        logger.info('[LFA Reward] Daily reset triggered');
        await processLeaderboardRewards('lfa:leaderboard:daily', 'Daily', 'DAILY');
    }, { timezone: 'UTC' });

    // Weekly: Every Monday at 00:00 UTC
    cron.schedule('0 0 * * 1', async () => {
        logger.info('[LFA Reward] Weekly reset triggered');
        await processLeaderboardRewards('lfa:leaderboard:weekly', 'Weekly', 'WEEKLY');
    }, { timezone: 'UTC' });

    // Monthly: 1st of each month at 00:00 UTC
    cron.schedule('0 0 1 * *', async () => {
        logger.info('[LFA Reward] Monthly reset triggered');
        await processLeaderboardRewards('lfa:leaderboard:monthly', 'Monthly', 'MONTHLY');
    }, { timezone: 'UTC' });
};
