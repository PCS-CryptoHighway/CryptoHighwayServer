import { Prisma, LeaderboardPeriodType, NotificationTopic } from '@prisma/client';
import prisma from '../../../core/config/db';
import logger from '../../../core/config/logger';
import { HttpError } from '../../../core/types/error';
import { prismaProblems } from '../../../utils/problems';
import { grantReward } from '../../reward/reward.service';
import { resolvePeriodDates } from '../../../utils/time';
import { sendNotificationEvent } from '../../notification/notification.queue';
import { withoutBots } from '../../bots/bot.identity';
import { getExcludedRewardUserIds } from '../../user/account-link.guard';
import { odulOzeti, odulItemKodlari, odulKademesi } from './odul-ozeti';
import { periyotEtiketi } from './periyot-etiketi';

/**
 * 🔴 F25.14 — ödül kodlarını OYUNCU ADINA çevirir (`Item.name`, [K] tek dil).
 *
 * İlk gerçek bildirim (2026-09-04) *"#1-1 · APS_MASTER is in your inventory."*
 * dedi; önizleme de *"1 APS_MASTER"* basıyordu. `odulOzeti` saf kalır; adı
 * BURASI getirir — çağıran kaç kademe varsa kodları toplar, TEK sorgu atar
 * (kademe başına sorgu değil: N+1 dersi).
 *
 * ⚠ Bulunamayan kod SESSİZ DÜŞMEZ: haritada olmaz → `odulOzeti` kodu basar
 * (görünür kalır) ve burada `warn` yazılır. Boş harita hüküm değildir;
 * operasyon "ad yok" ile "sorgu yok"u ayırt edebilsin.
 */
export async function itemAdlari(kodlar: Iterable<string>): Promise<Map<string, string>> {
  const istenen = [...new Set(kodlar)].filter(k => typeof k === 'string' && k.length > 0);
  const harita = new Map<string, string>();
  if (istenen.length === 0) return harita;
  const satirlar = await prisma.item.findMany({
    where: { itemCode: { in: istenen } },
    select: { itemCode: true, name: true },
  });
  for (const s of satirlar) if (s.name && s.name.trim()) harita.set(s.itemCode, s.name);
  const eksik = istenen.filter(k => !harita.has(k));
  if (eksik.length > 0) {
    logger.warn('leaderboard.reward.item_name_missing', { eksik });
  }
  return harita;
}

/**
 * Creates a new Reward Config with validation to prevent duplicates.
 * @param data Config data with Tiers
 */
export const createRewardConfig = async (data: {
  leaderboardId: string;
  periodType: LeaderboardPeriodType;
  isActive?: boolean;
  tiers: {
    minRank: number;
    maxRank: number;
    rewards: Prisma.InputJsonValue; // Checked by Zod
  }[];
}) => {
  try {
    const existing = await prisma.leaderboardRewardConfig.findUnique({
      where: {
        leaderboardId_periodType: {
          leaderboardId: data.leaderboardId,
          periodType: data.periodType,
        },
      },
    });

    if (existing) {
      throw new HttpError(409, 'Config already exists for this leaderboard and period');
    }

    const config = await prisma.leaderboardRewardConfig.create({
      data: {
        leaderboardId: data.leaderboardId,
        periodType: data.periodType,
        isActive: data.isActive ?? true,
        tiers: {
          createMany: {
            data: data.tiers,
          },
        },
      },
      include: { tiers: true },
    });

    return config;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'LeaderboardRewardConfig');
  }
};

/**
 * Updates an existing Reward Config, optionally replacing all tiers.
 * @param id Config ID
 * @param data Update payload
 */
export const updateRewardConfig = async (
  id: string,
  data: {
    isActive?: boolean;
    tiers?: {
      minRank: number;
      maxRank: number;
      rewards: Prisma.InputJsonValue;
    }[];
  },
) => {
  try {
    return await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      await tx.leaderboardRewardConfig.update({
        where: { id },
        data: {
          isActive: data.isActive,
        },
      });

      if (data.tiers) {
        // Replace tiers
        await tx.leaderboardRewardTier.deleteMany({
          where: { configId: id },
        });

        await tx.leaderboardRewardTier.createMany({
          data: data.tiers.map(t => ({
            ...t,
            configId: id,
          })),
        });
      }

      return await tx.leaderboardRewardConfig.findUniqueOrThrow({
        where: { id },
        include: { tiers: true },
      });
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'LeaderboardRewardConfig');
  }
};

/**
 * Fetches config by unique composite key (Leaderboard + Period).
 */
export const getRewardConfig = async (leaderboardId: string, periodType: LeaderboardPeriodType) => {
  try {
    return await prisma.leaderboardRewardConfig.findUnique({
      where: {
        leaderboardId_periodType: {
          leaderboardId,
          periodType,
        },
      },
      include: { tiers: { orderBy: { minRank: 'asc' } } },
    });
  } catch (error) {
    throw prismaProblems(error, 'LeaderboardRewardConfig');
  }
};

/**
 * Fetches all reward configs for all leaderboards and periods.
 */
export const getAllRewardConfigs = async (filters?: {
  leaderboardId?: string;
  isActive?: boolean;
}) => {
  try {
    return await prisma.leaderboardRewardConfig.findMany({
      where: filters,
      include: { tiers: { orderBy: { minRank: 'asc' } } },
      orderBy: [{ leaderboardId: 'asc' }, { periodType: 'asc' }],
    });
  } catch (error) {
    throw prismaProblems(error, 'LeaderboardRewardConfig');
  }
};

/**
 * Lists leaderboard reward distributions with optional filters.
 */
export const listLeaderboardRewardDistributions = async (filters?: {
  leaderboardId?: string;
  periodType?: LeaderboardPeriodType;
  from?: Date;
  to?: Date;
}) => {
  try {
    const where: Prisma.LeaderboardRewardDistributionWhereInput = {};

    if (filters?.leaderboardId) {
      where.leaderboardId = filters.leaderboardId;
    }

    if (filters?.periodType) {
      where.periodType = filters.periodType;
    }

    if (filters?.from || filters?.to) {
      where.periodStart = {};
      if (filters.from) {
        where.periodStart.gte = filters.from;
      }
      if (filters.to) {
        where.periodStart.lte = filters.to;
      }
    }

    return await prisma.leaderboardRewardDistribution.findMany({
      where,
      orderBy: [{ periodStart: 'desc' }, { processedAt: 'desc' }],
    });
  } catch (error) {
    throw prismaProblems(error, 'LeaderboardRewardDistribution');
  }
};

/**
 * Distributes rewards for a specific passed period.
 * @param leaderboardId 'minerift', 'fightarena', etc.
 * @param periodType 'DAILY', 'WEEKLY'
 * @param offsetDays How many days back to look? 1 = Yesterday (completed period)
 */
/**
 * Sahiplenme durumu — `LeaderboardRewardDistribution.status` düz `String`
 * olduğu için migration GEREKMEZ. Mevcut değerler: COMPLETED ·
 * COMPLETED_WITH_ERRORS · FAILED.
 */
const DAGITIM_SURUYOR = 'IN_PROGRESS';

/**
 * Çöken bir koşumun bıraktığı sahiplenme bu süreden sonra DEVRALINIR.
 * ⚠ Sayı uydurulmadı, kadanstan türetildi: dağıtım günde bir kez koşuyor
 * (`scheduler.ts` 00:05) ve tek koşum saniyeler sürüyor. 1 saat, en yavaş
 * koşumun kat kat üstünde ve cron penceresinin 1/24'ü — devralma canlı bir
 * koşumla çakışamaz.
 */
const BAYAT_SAHIPLENME_MS = 60 * 60 * 1000;

/**
 * 🔴 F25.11 (2026-09-04) — ASILI SAHİPLENMELER: 1 saatten eski `IN_PROGRESS`
 * satırlar. Devralma kuralı (aşağıda) VARDI ama cron yalnız "dünü"
 * hedeflediği için asılı satırın dönemine bir daha uğramıyordu; prod'da
 * 08-31'den kalan altı satır böyle asılıydı (para kaybı yok, defter yalan).
 * Cron her koşuda bu listeyi de hedefler; eşik AYNI sabit — taze sahiplenme
 * canlı bir koşum olabilir, ona dokunulmaz.
 */
export async function asiliDagitimlar(simdi: Date = new Date()) {
  return prisma.leaderboardRewardDistribution.findMany({
    where: {
      status: DAGITIM_SURUYOR,
      processedAt: { lt: new Date(simdi.getTime() - BAYAT_SAHIPLENME_MS) },
    },
    select: { id: true, leaderboardId: true, periodType: true, periodStart: true, processedAt: true },
    orderBy: { processedAt: 'asc' },
  });
}

export const distributeLeaderboardRewards = async (
  leaderboardId: string,
  periodType: LeaderboardPeriodType,
  offsetDays: number = 1,
  /** F25.11: verilirse "dün" yerine BU dönem hedeflenir (asılı satırı kapatmak için). */
  hedefPeriodStart?: Date,
) => {
  const processId = `${leaderboardId}_${periodType}_${Date.now()}`;
  try {
    logger.info('leaderboard.reward.distribute.start', { leaderboardId, periodType, offsetDays });

    // 1. Get Config
    const config = await prisma.leaderboardRewardConfig.findUnique({
      where: {
        leaderboardId_periodType: { leaderboardId, periodType },
        isActive: true,
      },
      include: { tiers: true },
    });

    if (!config) {
      logger.info('leaderboard.reward.distribute.skip_no_config', { leaderboardId, periodType });
      return { status: 'SKIPPED_NO_CONFIG' };
    }

    // 2. Resolve Period Start Date
    // We want the period that *ended* recently.
    // For DAILY: If today is 04-Feb, offset=1 means we want 03-Feb period.
    const now = new Date();
    // Assuming resolvePeriodDates gives us the *current* period for a given date.
    // So we subtract offsetDays from now.
    const targetDate = new Date();
    targetDate.setDate(now.getDate() - offsetDays);

    // This part might need adjustment based on how resolvePeriodDates is implemented
    // But generally periodStart is the anchor.
    const periodStart = hedefPeriodStart ?? resolvePeriodDates(periodType, targetDate).periodStart;

    // ═══ 3. SAHİPLENME — DAĞITIMIN İLK YAZISI (2026-08-29, rapor 08 §9b) ══
    //
    // ESKİ HÂL OKU-SONRA-YAZ İDİ: `findUnique` → (tüm ödüller dağıtılır) →
    // en SONDA `upsert`. Yani defter satırı, ödemeler bittikten sonra
    // yazılıyordu ve arada koca bir pencere vardı.
    //
    // YARIŞ ULAŞILABİLİR — ölçüldü, varsayılmadı:
    //   · cron 00:05'te `scheduler.ts:319` bu fonksiyonu çağırıyor
    //   · `leaderboard.reward.controller.ts:114` AYNI fonksiyonu bir HTTP
    //     ucundan çağırıyor (elle/admin tetik)
    // İkisi aynı ana denk gelirse İKİSİ de `existing === null` görür, İKİSİ
    // de her hak sahibine ödül verir. Çift ödeme sessizdir: hiçbir test
    // kırılmaz, hiçbir log kırmızı yanmaz, defterde tek satır kalır.
    // ⚠ pm2 tek örnek (`instances: 1`) cron'un KENDİ kendiyle örtüşmesini
    //   engeller — ama HTTP ucunu engellemez. Tek örnek bu yarışı KAPATMAZ.
    //
    // ⇒ Çözüm bu depoda kanonik ve bugün üç kez uygulandı (O-2 · O-3 ·
    //   `daily-return.service.ts` başlığı: *"claim insert'i transaction'ın
    //   İLK yazısıdır"*): `createMany({ skipDuplicates })` =
    //   `ON CONFLICT DO NOTHING`. Hata doğmaz, yakalanması gerekmez.
    const sahiplenme = await prisma.leaderboardRewardDistribution.createMany({
      data: [
        {
          leaderboardId,
          periodType,
          periodStart,
          status: DAGITIM_SURUYOR,
          meta: { processId, claimedAt: new Date().toISOString() },
        },
      ],
      skipDuplicates: true,
    });

    let existing =
      sahiplenme.count === 1
        ? null
        : await prisma.leaderboardRewardDistribution.findUnique({
            where: {
              leaderboardId_periodType_periodStart: { leaderboardId, periodType, periodStart },
            },
          });

    if (sahiplenme.count === 0 && !existing) {
      // Sahiplenemedik AMA satır da yok — beklenmedik. Sessizce dağıtmak
      // çift ödeme riski demektir; DURUYORUZ ve bunu SÖYLÜYORUZ.
      logger.error('leaderboard.reward.distribute.claim_lost', { leaderboardId, periodStart });
      return { status: 'FAILED' };
    }

    if (existing && existing.status === 'COMPLETED') {
      logger.info('leaderboard.reward.distribute.skip_exists', { leaderboardId, periodStart });
      return { status: 'SKIPPED_ALREADY_PROCESSED' };
    }

    // ⚠ BAŞKA BİR KOŞUM ŞU AN İÇERİDE — ödeme YAPILMAZ.
    // Ama çöken bir koşum satırı sonsuza dek `IN_PROGRESS` bırakırsa o
    // dönemin ödülü BİR DAHA dağıtılamazdı; bu, çift ödemeden farklı ama
    // eşit derecede sessiz bir kayıp olurdu. O yüzden bayat sahiplenme
    // DEVRALINIR.
    // ⚠ Eşik uydurulmadı, KADANSTAN türetildi: bu iş günde bir kez koşuyor
    // (`scheduler.ts` 00:05) ve tek dağıtım saniyeler sürüyor. Bir saat,
    // en yavaş koşumun kat kat üstünde ve bir sonraki cron penceresinin
    // 1/24'ü — yani devralma asla canlı bir koşumla çakışmaz.
    if (existing && existing.status === DAGITIM_SURUYOR) {
      const yas = Date.now() - existing.processedAt.getTime();
      if (yas < BAYAT_SAHIPLENME_MS) {
        logger.warn('leaderboard.reward.distribute.skip_in_progress', {
          leaderboardId,
          periodStart,
          yasMs: yas,
        });
        return { status: 'SKIPPED_IN_PROGRESS' };
      }
      logger.warn('leaderboard.reward.distribute.stale_claim_taken', {
        leaderboardId,
        periodStart,
        yasMs: yas,
      });
      // Devralındı: bu koşum devam eder, sondaki `upsert` durumu yazar.
      existing = null;
    }

    // ÇİFT-GRANT ONARIMI (2026-08-11 skill denetimi).
    //
    // Atlama kapısı yalnız 'COMPLETED' arıyordu, oysa :340 kısmi başarısızlıkta
    // 'COMPLETED_WITH_ERRORS' YAZIYOR. Sonuç zinciri:
    //   1. tek bir kullanıcının grant'i patlar → satır COMPLETED_WITH_ERRORS
    //   2. cron tekrar koşar → kapı açık → BAŞARILI OLAN HERKESE ÖDÜL YENİDEN VERİLİR
    //   3. sonra `create` (leaderboardId, periodType, periodStart) unique'ine çarpıp
    //      P2002 ile patlar → satır COMPLETED_WITH_ERRORS KALIR
    //   4. bir sonraki koşuda 2-3 tekrar → KALICI, TEKRARLAYAN çift dağıtım.
    // Doğru davranış: kısmi dağıtım YENİDEN dağıtmaz, yalnız DAHA ÖNCE BAŞARISIZ
    // olanları tekrar dener. Aşağıda `retryOnlyUserIds` bunu taşır; kayıt da
    // `create` yerine `upsert` ile yazılır.
    let retryOnlyUserIds: Set<string> | null = null;
    if (existing && existing.status === 'COMPLETED_WITH_ERRORS') {
      const meta = (existing.meta ?? {}) as { failedUserIds?: unknown };
      const failed = Array.isArray(meta.failedUserIds)
        ? meta.failedUserIds.filter((v): v is string => typeof v === 'string')
        : [];
      if (failed.length === 0) {
        // Kim başarısız olduğunu bilmiyoruz → tekrar dağıtmak çift grant demektir.
        logger.warn('leaderboard.reward.distribute.skip_partial_unknown', {
          leaderboardId,
          periodStart,
        });
        return { status: 'SKIPPED_ALREADY_PROCESSED' };
      }
      retryOnlyUserIds = new Set(failed);
      logger.info('leaderboard.reward.distribute.retry_failed_only', {
        leaderboardId,
        periodStart,
        retryCount: failed.length,
      });
    }

    // 4. Fetch Leaderboard Results
    // We need to fetch the leaderboard *as it was* for that period.
    // Our getLeaderboard function usually takes query params.
    // We need to construct a fake request or call internal helpers.
    // Ideally getLeaderboard accepts { periodType, periodStart } directly via query parser.
    // We'll construct a query string for it.

    // Note: getLeaderboard handlers parse query string: "periodType==DAILY" etc.
    // We need to pass the date implicitly or explicitly.
    // Looking at leaderboard.service.ts, it uses `resolveCurrentPeriod(periodType)`.
    // Wait, `resolveCurrentPeriod` usually takes `now`.
    // The current implementation of `getLeaderboard` in `leaderboard.service.ts` heavily relies on `resolveCurrentPeriod` which defaults to NOW.
    // We might need to refactor `getLeaderboard` to accept a specific date/periodStart, OR
    // we use `periodStart` param if implemented.

    // Let's assume for now we can't easily fetch *past* leaderboard via the public `getLeaderboard`
    // because it might not support historical querying depending on how `resolveCurrentPeriod` works.
    // Checking `leaderboard.service.ts`:
    // `const { periodStart } = resolveCurrentPeriod(periodType);` -> This implies it ALWAYS fetches CURRENT period.
    // THIS IS A BLOCKER for historical distribution unless the "Current" period is what we want (e.g. run at 23:59:59).
    // Or we must update `leaderboard.service.ts` to accept `date` or `periodStart` in query.
    // Let's assume we will pass `periodStart` in the query to `getLeaderboard`.
    // Note: `leaderboard.service.ts` -> `const { periodStart } = resolveCurrentPeriod(periodType);`
    // It ignores any date param.
    // FIX: We need to patch `leaderboard.service.ts` or implement direct DB access here.
    // Direct DB access is safer/cleaner here since we know exactly what we want.

    const rawResults = await fetchLeaderboardRankings(leaderboardId, periodType, periodStart);

    // BOT AYRIMI — botlar sıralamada GÖRÜNÜR, ödül dağıtımında YOKTUR.
    // Düşürüp YENİDEN sıralıyoruz (`rank` yeniden yazılır): bir bot 1. sıradaysa
    // 2. sıradaki insan 1. sıranın ödülünü alır. Bot sıra da işgal etmemeli —
    // yoksa insandan gerçek değer çalınmış olur.
    // MİSAFİR S2 — dışlama kümesi artık bot ∪ misafir (aynı null semantiği).
    const botIds = await getExcludedRewardUserIds();
    if (!botIds) {
      logger.warn('leaderboard.reward.bot_identity_unavailable', { leaderboardId });
    }
    const results = withoutBots(rawResults, botIds, r => r.userId).map((r, i) => ({
      ...r,
      rank: i + 1,
    }));
    const skippedBots = rawResults.length - results.length;
    if (skippedBots > 0) {
      logger.info('leaderboard.reward.bots_excluded', { leaderboardId, skippedBots });
    }

    if (results.length === 0) {
      // 🔴 SAHİPLENME BURADA KAPATILMIYORDU — ve defter YALAN SÖYLÜYORDU
      // (2026-08-31, canlı ölçümle bulundu).
      //
      // Zincir: sahiplenme `IN_PROGRESS` yazılır → tahta boş çıkar → `return`.
      // Satır **sonsuza dek `IN_PROGRESS`** kalır. Prod'da altı böyle satır
      // birikmişti ve ben onları *"dağıtım asılı, o günün ödülleri
      // kayboldu"* diye okudum — yani defter beni de yanılttı.
      //
      // ⚠ Gerçek ödül kaybı YOKTU (tahta zaten boştu) ama iki gerçek zarar
      // vardı: **(a)** operasyon bir arıza sanır ve olmayan bir kusuru
      // kovalar; **(b)** o dönem "bitmiş" işaretlenmediği için her koşum
      // bayat-sahiplenme devralma yoluna girer.
      //
      // ⇒ Boş tahta bir BAŞARISIZLIK DEĞİL bir SONUÇTUR ve deftere öyle
      // yazılır. `upsert`: sahiplenmeyi biz açtıysak da başkası açtıysa da
      // kapanır ([[feedback_vakum_basari]]: "boş küme hüküm veremez" —
      // ama boş kümenin KENDİSİ de bir hükümdür ve yazılmalıdır).
      await prisma.leaderboardRewardDistribution.upsert({
        where: {
          leaderboardId_periodType_periodStart: { leaderboardId, periodType, periodStart },
        },
        update: { status: 'SKIPPED_NO_DATA', meta: { reason: 'leaderboard_empty', processId } },
        create: {
          leaderboardId,
          periodType,
          periodStart,
          status: 'SKIPPED_NO_DATA',
          meta: { reason: 'leaderboard_empty', processId },
        },
      });
      logger.info('leaderboard.reward.distribute.skip_no_data', { leaderboardId, periodStart });
      return { status: 'SKIPPED_NO_DATA' };
    }

    // 5. Distribute
    let distributedCount = 0;
    // FIX (audit): başarısız kullanıcı grant'leri yalnız loglanıyor + dağıtım HER ZAMAN
    // COMPLETED işaretleniyordu (partial dağıtım görünmüyordu). Başarısızları say + meta'ya
    // yaz + status'a yansıt (audit/retry için). Per-user ayrı tx tasarımı korunur (bir
    // kullanıcının hatası diğerlerini geri almaz).
    const failedUserIds: string[] = [];

    // F25.14: bildirim gövdesi kod değil AD taşır — tüm kademeler için TEK sorgu.
    const adlar = await itemAdlari(config.tiers.flatMap(t => odulItemKodlari(t.rewards)));

    // 🔴 C-notifications-2 (2026-12-03): `{{tierName}}` LFA worker'ında ödülün
    // KADEMESİ ("Primal"), burada ham sıra aralığıydı ("#1-1") — aynı başlık
    // altında iki anlam. Artık iki gönderici de kademeyi LFA ödül tablosunun
    // sözlüğüyle söyler (`odulKademesi`, verilenden türer). Sınıflanamayan
    // ödülde kademe UYDURULMAZ: eski aralık basılır ve SESSİZ kalmaz (warn).
    const kademeAdi = (t: { minRank: number; maxRank: number; rewards: unknown }): string => {
      const kademe = odulKademesi(t.rewards);
      if (kademe) return kademe;
      logger.warn('leaderboard.reward.kademe_siniflanamadi', {
        leaderboardId,
        minRank: t.minRank,
        maxRank: t.maxRank,
      });
      return `#${t.minRank}-${t.maxRank}`;
    };

    for (const entry of results) {
      // Kısmi dağıtımın tekrarında YALNIZ daha önce başarısız olanlar denenir;
      // başarılı olanlara ikinci kez ödül verilmez.
      if (retryOnlyUserIds && !retryOnlyUserIds.has(entry.userId)) continue;
      const rank = entry.rank;
      // Find matching tier
      const tier = config.tiers.find(t => rank >= t.minRank && rank <= t.maxRank);

      if (tier && tier.rewards) {
        try {
          await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
            await grantReward(tx, entry.userId, tier.rewards);
          });
          distributedCount++;

          // 🔴 BU BİLDİRİM ÖDÜLÜ SÖYLEMİYORDU — canlı şikâyet (2026-08-31):
          // *"ödül geldi diye bildirim geliyor, ne ödül geldiğini
          // göstermiyor."* Ve haklıydı: `tier.rewards` tam burada ELDEYDİ ve
          // gövdeye HİÇ konmuyordu. Üstelik üç kusur daha vardı — `CUSTOM`
          // şablonu (yorumu bile *"Or matching template if one exists"*
          // diyordu), ham EN literal (F3.1 ihlali) ve ham slug (`lfa_daily`
          // gibi bir iç ad oyuncuya gösteriliyordu).
          //
          // ⚠ Ödül `Json` ve BİÇİMİ ÇEŞİTLİ (ITEM/GOLD/USD/PCS) — okunur
          // tek satıra çeviren yer `odulOzeti`, ve bilinmeyen bir tip
          // gelirse ONU DA yazar: sessizce boş bırakmak, bildirimi eski
          // hâline döndürürdü.
          void sendNotificationEvent({
            userId: entry.userId,
            topic: NotificationTopic.SYSTEM,
            templateKey: 'leaderboard_reward',
            data: {
              rank: String(rank),
              // F25.13: yerel haritası — cihaz TR ise "GÜNLÜK", EN ise "DAILY".
              period: periyotEtiketi(periodType),
              // F25.14: `Item.name` (kod değil).
              itemName: odulOzeti(tier.rewards, adlar),
              tierName: kademeAdi(tier),
            },
          });
        } catch (e) {
          failedUserIds.push(entry.userId);
          logger.error('leaderboard.reward.distribute.user_fail', {
            userId: entry.userId,
            error: e,
          });
        }
      }
    }

    // 6. Record Distribution
    const distributionMeta = {
      distributedCount,
      totalUsers: results.length,
      failedCount: failedUserIds.length,
      failedUserIds,
      // Tekrar koşumunda hangi kümenin denendiğini kaydet — denetim izi.
      ...(retryOnlyUserIds ? { retriedUserIds: Array.from(retryOnlyUserIds) } : {}),
    };
    const distributionStatus = failedUserIds.length > 0 ? 'COMPLETED_WITH_ERRORS' : 'COMPLETED';
    // upsert ZORUNLU: kısmi dağıtımın tekrarında satır ZATEN VAR; `create` burada
    // P2002 ile patlıyor ve status'u COMPLETED_WITH_ERRORS'ta dondurup döngüyü
    // kalıcı hâle getiriyordu.
    await prisma.leaderboardRewardDistribution.upsert({
      where: {
        leaderboardId_periodType_periodStart: { leaderboardId, periodType, periodStart },
      },
      update: { status: distributionStatus, meta: distributionMeta },
      create: {
        leaderboardId,
        periodType,
        periodStart,
        status: distributionStatus,
        meta: distributionMeta,
      },
    });

    logger.info('leaderboard.reward.distribute.success', { processId, distributedCount });
    return { status: 'COMPLETED', distributedCount };
  } catch (error) {
    logger.error('leaderboard.reward.distribute.error', { processId, error });
    // Don't throw for background job, but return faulure
    return { status: 'FAILED', error };
  }
};

/**
 * Helper to fetch rankings directly from the correct table based on leaderboardId
 */
async function fetchLeaderboardRankings(
  leaderboardId: string,
  periodType: LeaderboardPeriodType,
  periodStart: Date,
): Promise<{ userId: string; rank: number; score: number }[]> {
  // This logic mimics the "getLeaderboard" service but strictly for a specific historical period
  // Since we don't store "Rank" in the DB for some boards (calculated on fly),
  // and for others (like Leaderboard tables) we store the record.
  // Wait, the Leaderboard tables (e.g. MineriftLeaderboard) store `periodStart`.
  // So we just need to query `periodType` + `periodStart` and sort by Score.

  let items;

  // FIX (audit): reward sıralaması yalnız PRIMARY alanı kullanıyordu; live leaderboard
  // tie-breaker'larla (secondary/tertiary) sıralıyor → eşit-skorlu kullanıcılarda rank farkı
  // = tier sınırında yanlış ödül. orderBy'lar canonical *_LEADERBOARD_SORT_CFG ile birebir
  // hizalandı (deterministik tie-break → reward rank live leaderboard ile aynı).
  switch (leaderboardId) {
    case 'minerift':
      items = await prisma.mineriftLeaderboard.findMany({
        where: { periodType, periodStart },
        orderBy: [{ bestScoreMs: 'asc' }, { bestScoredAt: 'asc' }, { bestRankInRoom: 'asc' }],
      });
      break;
    case 'fightarena':
      items = await prisma.fightArenaLeaderboard.findMany({
        where: { periodType, periodStart },
        orderBy: [{ winRate: 'desc' }, { matches: 'desc' }, { lastMatchAt: 'asc' }],
      });
      break;
    case 'mergefall':
      items = await prisma.mergefallLeaderboard.findMany({
        where: { periodType, periodStart },
        orderBy: [{ bestScore: 'desc' }, { bestFinishedAt: 'asc' }],
      });
      break;
    case 'market':
      items = await prisma.marketLeaderboard.findMany({
        where: { periodType, periodStart },
        orderBy: [
          { avgPnlPercent: 'desc' },
          { positionsCount: 'desc' },
          { lastPositionClosedAt: 'asc' },
        ],
      });
      break;
    case 'lfa':
      items = await prisma.lfaLeaderboard.findMany({
        where: { periodType, periodStart },
        orderBy: [{ bestScore: 'desc' }, { mr: 'desc' }, { bestScoredAt: 'asc' }],
      });
      break;
    default:
      return [];
  }

  type LeaderboardItem = {
    userId: string;
    bestScore?: number;
    bestScoreMs?: number;
    winRate?: number;
    avgPnlPercent?: number;
  };

  // Assign Ranks
  return (items as LeaderboardItem[]).map((item, index) => ({
    userId: item.userId,
    rank: index + 1,
    score: Number(item.bestScore ?? item.bestScoreMs ?? item.winRate ?? item.avgPnlPercent ?? 0),
  }));
}
