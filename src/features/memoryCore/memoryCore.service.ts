import logger from '../../core/config/logger';
import {
  moneyCommandSchema,
  transferOneToOneCommandSchema,
  fundsReservationCommandSchema,
  poolTransferCommandSchema,
} from './memoryCore.schema';
import { HttpError } from '../../core/types/error';
import { prismaProblems } from '../../utils/problems';
import {
  Prisma,
  MemoryCore,
  MemoryCoreTransactionType,
  MemoryCoreTransactionStatus,
  MemoryCorePool,
  MemoryCoreMode,
  MemoryCoreDistributionType,
  MemoryCorePoolBalance,
} from '@prisma/client';
import prisma, { Tx, TxOnly } from '../../core/config/db';
import { ALL_POOLS } from './memoryCore.utils';
import { MemoryCoreOperationCtx } from './memoryCore.rule';
import { rulesService } from '../../core/services/rules.service';
import './memoryCore.rule';
import { LeaderboardListView } from '../leaderboard/leaderboard.types';
import { Decimal } from '@prisma/client/runtime/library';
import {
  MoneyCommand,
  TransferOneToOneCommand,
  FundsReservationCommand,
  PoolTransferCommand,
} from './memoryCore.types';
import { decodeCursor, encodeCursor } from '../../utils/keyset-helpers';

const BASE_BALANCE = '3000';

export interface TransactionMeta {
  type: MemoryCoreTransactionType;
  referenceId?: string;
  referenceType?: string;
  description?: string;
  meta?: any;
}

// ────────────────────────────────────────────────────────────────
// Ortak Yardımcılar
// ────────────────────────────────────────────────────────────────

/**
 * 🔴 P1X TAMSAYIDIR — KOLONUN SÖZLEŞMESİNİ KOLONUN SAHİBİ UYGULAR.
 * (2026-08-21, envanter [463] "Decimal drift")
 *
 * Paranın YAŞADIĞI her kolon ölçek 0'dır:
 *   MemoryCore.p1xBalance · p1xReserved              numeric(36, 0)
 *   MemoryCorePoolBalance.p1xBalance · p1xReserved   numeric(36, 0)
 *   MemoryCoreSnapshot.p1xBalance · MemoryCoreLedger numeric(36, 0)
 *
 * Ama bu fonksiyonlara gelen tutarlar BAŞKA ölçeklerden doğuyor:
 *   MarketDeployment.price      numeric(36, 6)   → price × qty
 *   MarketDeployment.reservedAmount numeric(36, 2)
 *   StoreItemBid.bid            numeric(36, 2)
 *   Deployment.baseEnergy       numeric(36, 2)
 *   MemoryCoreTransaction.amount numeric(36,18)  ← DEFTER, bakiyeden 18 hane derin
 *
 * Postgres kesirli bir değeri ölçek-0 kolona yazarken HATA VERMEZ — SESSİZCE
 * yuvarlar, hem de sıfırdan UZAĞA (yerel ölçüm, 2026-08-21):
 *     bakiye − 0.5 → 99.5  → 100   (hiç düşmedi)
 *     rezerv + 0.5 →  0.5  →   1   (fazla kilitlendi)
 *     bakiye + 0.5 → 100.5 → 101   (+1 YARATILDI)
 *
 * Sonuç ölçüldü (tests/marketplace INV-9): 0.5'lik bir emri açıp iptal etmek
 * bakiyeyi 10.000 → 10.002 yapıyordu; üç tur 1.5×3 ise +6 P1X basıp rezervde
 * 3 P1X'i kalıcı kilitliyordu. Tekrarlanabilir ve sınırsız. Aynı huniden
 * geçen ÜÇ canlı yüzey vardı: marketplace · store teklifleri · Pro kaldıraç.
 *
 * ⚠ VE DEFTER YALAN SÖYLÜYORDU: `MemoryCoreTransaction.amount` 18 ondalık
 * taşıdığı için "0.5 taşındı" diye kaydediyor, bakiye ise 0 oynuyordu —
 * mutabakat imkânsızdı. Bu kapı ikisini İNŞAAT GEREĞİ aynı hizaya getirir.
 *
 * ITEM-quote yolu bu dersi ZATEN almıştı (`Math.ceil` + tamsayı rezerv,
 * tests/marketplace INV-5). Bu, o dersin P1X ikizidir.
 *
 * NEDEN YUVARLAMAK DEĞİL REDDETMEK: yuvarlamak kusuru gizler ve yönü
 * (yukarı/aşağı) bir tarafa para kaydırır. Kesirli bir P1X tutarı, temsil
 * edilemeyen bir değerdir — çağıranın hatasıdır ve söylenmelidir.
 */
function p1xTamsayiOlmali(amount: Decimal, islem: string): void {
  if (amount.isInteger()) return;
  throw new HttpError(
    400,
    `P1X amounts must be whole numbers (${islem} received ${amount.toString()})`,
    undefined,
    'P1X_AMOUNT_NOT_INTEGER',
  );
}

/**
 * ⚠ UZLAŞMA YOLU YUVARLAR, REDDETMEZ — ÇIKMAZ YASAK.
 *
 * TAAHHÜT ↔ UZLAŞMA ayrımı bu dosyanın para sözleşmesidir:
 *   TAAHHÜT (yeni para bağlanır)  → `p1xTamsayiOlmali` REDDEDER
 *      reserve · withdraw(BALANCE) · poolTransfer
 *   UZLAŞMA (açılmış iş kapanır)  → bu fonksiyon YUVARLAR + GÜRÜLTÜLÜ loglar
 *      release · withdraw(RESERVED) · deposit
 *
 * Neden: kapı konmadan ÖNCE açılmış bir emrin `reservedAmount`'u kesirli
 * olabilir (ör. 4.50). Uzlaşma bacaklarında da REDDETSEYDİK üç çıkmaz
 * doğardı — oyuncu emrini İPTAL EDEMEZ (parası kilitli kalır), emir
 * DOLDURULAMAZ (eşleşme o paritede tıkanır), satıcı ALACAĞINI ALAMAZ.
 * Yani kusuru kapatırken üç yeni kusur üretirdik; bu depoda çıkmaz yasaktır
 * (alert sözleşmesi · T0-8'in kök nedeni).
 *
 * Sömürülemez, çünkü YENİ kesirli tutar artık DOĞAMIYOR (taahhüt kapıları
 * kapalı) — maruziyet, kapıdan önce açılmış kayıtların sayısıyla SINIRLI ve
 * sonludur. Ve "sessiz" değildir: her isabet `logger.error` basar.
 *
 * Yuvarlama Postgres'in yaptığıyla AYNI olmalı (ROUND_HALF_UP = sıfırdan
 * uzağa); farklı yuvarlarsak borç ve alacak bacakları bir kez daha ayrışır.
 *
 * 🔴 ÖLÇÜLEMEDİ: prod'da kaç kesirli kayıt olduğu bu turda sorulamadı
 * (ölçüm reddedildi — "bakamadım" ile "temiz" aynı değildir). Bu log satırı
 * o sayıyı SAYILABİLİR kılar; sıfırsa bu dal hiç çalışmaz. Reader'ın tek
 * komutluk sorgusu READER_RUNBOOK'ta.
 */
function p1xIadeTutari(amount: Decimal, baglam: Record<string, unknown>): Decimal {
  if (amount.isInteger()) return amount;
  const yuvarlanan = amount.toDecimalPlaces(0, Decimal.ROUND_HALF_UP);
  logger.error('memoryCore.legacy_fractional', {
    ...baglam,
    ham: amount.toString(),
    yuvarlanan: yuvarlanan.toString(),
    not: 'kapı öncesi kayıt — uzlaşma engellenmedi (çıkmaz yasak)',
  });
  return yuvarlanan;
}

/** Oyuncunun cüzdanını kilitler: para kararı bu kilitten SONRA okunan satırlardan verilir. */
export const cuzdaniKilitle = (db: TxOnly, userId: string) =>
  db.$queryRawUnsafe(`SELECT 1 FROM "MemoryCore" WHERE "userId" = $1 FOR UPDATE`, userId);

async function lockMemoryCoreByUserId(db: TxOnly, userId: string): Promise<MemoryCore> {
  await cuzdaniKilitle(db, userId);
  const memoryCore = await db.memoryCore.findUnique({ where: { userId } });
  if (!memoryCore) throw new HttpError(404, `MemoryCore for user: ${userId} is not found`);
  return memoryCore;
}

async function lockPoolBalance(
  db: TxOnly,
  memoryCoreId: string,
  pool: MemoryCorePool,
): Promise<MemoryCorePoolBalance> {
  await db.$queryRawUnsafe(
    `SELECT 1 FROM "MemoryCorePoolBalance" WHERE "memoryCoreId" = $1 AND "pool" = $2::"MemoryCorePool" FOR UPDATE`,
    memoryCoreId,
    pool,
  );
  const pb = await db.memoryCorePoolBalance.findUnique({
    where: { memoryCoreId_pool: { memoryCoreId, pool } },
  });
  if (!pb) throw new HttpError(404, `Pool balance not found: ${pool}`);
  return pb;
}

function getOperationalPool(memoryCore: MemoryCore, pool: MemoryCorePool): MemoryCorePool {
  return memoryCore.mode === MemoryCoreMode.CROSS ? 'MAIN' : pool;
}

/**
 * 🔴 HAVUZ + TOPLAM TEK HAMLEDE — "dual-write" artık UNUTULAMAZ (2026-08-29).
 *
 * ═══ KUSUR İKİNCİ KEZ DOĞDU ══════════════════════════════════════════════
 * `MemoryCore.p1xBalance/p1xReserved`, havuz satırlarının TOPLAMIDIR. İki
 * yazımı elde tutmanın bedeli bir kez zaten ödendi: `forceWithDrawFunds`ın
 * kendi yorumu *"audit HIGH: YALNIZCA pool balance'ı düşürüyordu →
 * aggregate ile desync"* diyor. O tur kusuru kapattı ama çözümü bir YORUM
 * oldu (*"withdrawFromPool ile aynı dual-write pattern'i"*) — ve desen
 * `reserveFromPool` ile `releaseToPool`da (MAIN yedeği dahil, ÜÇ yazım
 * noktası) tekrarlanmadı.
 *
 * Sonuç sessiz ve kalıcıydı: her rezervasyonda aggregate `p1xBalance`
 * ŞİŞİYOR; rezerv `withDrawFunds(source:'RESERVED')` ile uzlaşınca hiç
 * artmamış olan `p1xReserved` azaltılıyor ⇒ **NEGATİFE düşüyor** ve
 * `p1xBalance` gerçeğin kalıcı olarak ÜZERİNDE kalıyor.
 *
 * Ve bu drift'i OKUYAN yerler var: `v3-exchange` bakiye KONTROLÜ ·
 * `daily-challenge` oyuncuya dönen `newBalance` · `lfa.controller` ·
 * `p1xelScore`. Yani oyuncuya YANLIŞ BAKİYE gösteriliyor (ağırlık-2) ve
 * gate açılırsa yanlış bakiyeyle satın alma onaylanıyor (ağırlık-3).
 *
 * ⇒ Bir kusur ikinci kez olduysa ilk çözüm bir yorumdu
 * ([[feedback_hatirlamak_mekanizma_degil]]). Kural artık YAZILMIYOR,
 * MEKANİZMA: toplamı değiştiren her hareket buradan geçer ve iki satırı
 * BİRLİKTE yazar. Havuzu yazıp toplamı unutmak artık bir dikkatsizlik
 * değil, ayrı bir çağrı gerektiren bir TERCİH olurdu.
 *
 * ⚠ DELTA yazılır, mutlak değer değil: `increment` atomiktir, kilit altında
 * hesaplanmış mutlak değerle aynı sonucu verir, ama iki satırın birbirinden
 * AYRIŞMASI yapısal olarak imkânsız hâle gelir.
 *
 * ⚠ TOPLAMI KORUYAN hareketler buradan GEÇMEZ ve bu bir atlama değil bir
 * AYRIM: havuz→havuz transferi, yüzde dağıtımı ve mod değişimi para
 * YARATMAZ/YOK ETMEZ — toplam sabittir, aggregate'e dokunmak onu BOZARDI.
 */
async function havuzVeToplam(
  db: TxOnly,
  memoryCoreId: string,
  pool: MemoryCorePool,
  delta: { p1xBalance?: Decimal; p1xReserved?: Decimal },
) {
  const data: { p1xBalance?: { increment: Decimal }; p1xReserved?: { increment: Decimal } } = {};
  if (delta.p1xBalance) data.p1xBalance = { increment: delta.p1xBalance };
  if (delta.p1xReserved) data.p1xReserved = { increment: delta.p1xReserved };
  if (!data.p1xBalance && !data.p1xReserved) return;

  await db.memoryCorePoolBalance.update({
    where: { memoryCoreId_pool: { memoryCoreId, pool } },
    data,
  });
  await db.memoryCore.update({ where: { id: memoryCoreId }, data });
}

/** `field` dinamikken tip-güvenli delta kurar (hesaplanmış anahtar yerine). */
function alanDeltasi(
  field: 'p1xBalance' | 'p1xReserved',
  miktar: Decimal,
): { p1xBalance?: Decimal; p1xReserved?: Decimal } {
  return field === 'p1xBalance' ? { p1xBalance: miktar } : { p1xReserved: miktar };
}

async function sumMemoryCorePools(db: TxOnly | Tx, memoryCoreId: string) {
  const poolBalances = await db.memoryCorePoolBalance.findMany({ where: { memoryCoreId } });
  const p1xBalance = poolBalances.reduce((sum, pb) => sum.plus(pb.p1xBalance), new Decimal(0));
  const p1xReserved = poolBalances.reduce((sum, pb) => sum.plus(pb.p1xReserved), new Decimal(0));
  return { p1xBalance, p1xReserved };
}

async function logTransaction(
  db: TxOnly,
  memoryCoreId: string,
  amount: Decimal | number,
  balanceBefore: Decimal,
  balanceAfter: Decimal,
  meta: TransactionMeta,
  pool?: MemoryCorePool,
) {
  await db.memoryCoreTransaction.create({
    data: {
      memoryCoreId,
      currency: 'P1X',
      amount: new Decimal(amount),
      balanceBefore,
      balanceAfter,
      type: meta.type,
      referenceId: meta.referenceId,
      referenceType: meta.referenceType,
      description: meta.description,
      meta: meta.meta ?? {},
      status: MemoryCoreTransactionStatus.COMPLETED,
      pool: pool ?? null,
    },
  });
}

// ────────────────────────────────────────────────────────────────
// Cüzdan Oluşturma & Silme
// ────────────────────────────────────────────────────────────────

/** Cüzdan oluşturma. 4 adet MemoryCorePoolBalance satırı ve varsayılan dağıtımlar oluşturur. */
export const createMemoryCore = async (userId: string, db: Tx = prisma) => {
  try {
    logger.debug('memoryCore.create.start', { userId });
    const existingMemoryCore = await db.memoryCore.findUnique({ where: { userId } });
    if (existingMemoryCore) {
      logger.info('memoryCore.create.exists', { userId });
      return existingMemoryCore;
    }

    const result = await db.memoryCore.create({
      data: {
        userId,
        mode: MemoryCoreMode.CROSS,
        distributionType: MemoryCoreDistributionType.MANUAL,
      },
    });

    // 4 havuz bakiyesi oluştur (hepsi 0 başlangıç)
    await db.memoryCorePoolBalance.createMany({
      data: ALL_POOLS.map(pool => ({
        memoryCoreId: result.id,
        pool,
        p1xBalance: pool === 'MAIN' ? BASE_BALANCE : 0,
        p1xReserved: 0,
      })),
    });

    // Varsayılan dağıtım: MAIN %100, diğerleri %0
    await db.memoryCoreDistribution.createMany({
      data: ALL_POOLS.map(pool => ({
        memoryCoreId: result.id,
        pool,
        percentage: pool === 'MAIN' ? 100 : 0,
      })),
    });

    logger.info('memoryCore.create.success', { memoryCoreId: result.id, userId: result.userId });
    return result;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'MemoryCore');
  }
};

// ────────────────────────────────────────────────────────────────
// Cüzdan Sorgulama
// ────────────────────────────────────────────────────────────────
// FIX (audit LOW): kullanılmayan deleteMemoryCore + getMemoryCore(id) export'ları kaldırıldı
// (sıfır referans). Aktif sorgu: getMemoryCoreByUserId.

/** Kullanıcı ID'si ile cüzdan sorgusu (havuz bakiyeleri + dağıtımlar dahil). */
export const getMemoryCoreByUserId = async (userId: string) => {
  try {
    const memoryCore = await prisma.memoryCore.findUnique({
      where: { userId },
      include: {
        poolBalances: true,
        distributions: true,
      },
    });

    if (!memoryCore) throw new HttpError(404, `MemoryCore for user: ${userId} is not found`);
    const p1xBalance = memoryCore.poolBalances.reduce((sum, pb) => sum.plus(pb.p1xBalance), new Decimal(0));
    const p1xReserved = memoryCore.poolBalances.reduce((sum, pb) => sum.plus(pb.p1xReserved), new Decimal(0));

    // 🔴 İSTEMCİ ARTIK TAHMİN ETMEZ — SUNUCU KENDİ UYGULAYACAĞI SAYIYI SÖYLER
    // (2026-08-22).
    //
    // İstemci CryptoMarket parasını İKİ AYRI biçimde türetiyordu ve ikisi
    // ayrışıyordu: gösterilen bakiye dağıtım YÜZDESİNDEN (`totalBalance *
    // percentage / 100`, barbell kapalıyken koşulsuz 0), harcama tavanı ise
    // MARKET havuz satırından — barbell kapalıyken TÜM bakiye.
    //
    // Ölçüm gösterdi ki İKİSİ DE yanlış kaynağa bakıyordu. Sunucunun fiilen
    // uyguladığı kural (`memoryCore.strategy.ts#getAvailableMarketMargin`,
    // `deployment.service.ts`te tx İÇİNDE zorlanıyor):
    //     floor(Σ TÜM havuzlar × %10) − açık market marjı
    // ve barbell KAPALIYKEN manuel emir tamamen reddediliyor (403 BARBELL_OFF).
    //
    // İstemci bunu HESAPLAYAMAZ: açık pozisyon marjları cüzdan payload'ında
    // yok. Yani doğru çözüm istemcinin formülünü düzeltmek değil, TAHMİNİ
    // ORTADAN KALDIRMAK. Bu alan, oyuncunun o an gerçekten riske atabileceği
    // tutardır; barbell kapalıyken "0"dır çünkü hiçbir emir kabul edilmez.
    //
    // ⚠ Hata NON-FATAL: hesap düşerse alan `null` gider ("bilinmiyor"), cüzdan
    // yine açılır. `null` ile `0` AYNI ŞEY DEĞİLDİR ve istemci onları ayırır.
    let marketAvailableP1x: string | null = null;
    try {
      const { getAvailableMarketMargin } = await import('./memoryCore.strategy');
      marketAvailableP1x =
        memoryCore.strategyMode === 'BARBELL'
          ? (await getAvailableMarketMargin(userId)).toString()
          : '0';
    } catch (error) {
      logger.warn('memoryCore.marketAvailable.failed', { userId, error: String(error) });
    }

    return {
      ...memoryCore,
      p1xBalance,
      p1xReserved,
      marketAvailableP1x,
    };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'MemoryCore');
  }
};

// ────────────────────────────────────────────────────────────────
// Para Çekme (Withdraw)
// ────────────────────────────────────────────────────────────────

/**
 * Para çekme.
 * CROSS modda: MemoryCore.p1xBalance üzerinden çalışır (pool yok sayılır).
 * ISOLATED modda: Belirtilen pool'un MemoryCorePoolBalance satırından çeker.
 */
/**
 * 🔴 `meta` ZORUNLUDUR — DEFTERSİZ PARA HAREKETİ DERLENMEZ (2026-08-29).
 *
 * `logTransaction` yalnız `if (meta)` dalında çağrılır. Yani `meta`
 * geçilmediğinde para HAREKET EDER ama `MemoryCoreLedger`da satır DOĞMAZ —
 * ve hiçbir şey kırılmaz, hiçbir log kırmızı yanmaz.
 *
 * ÖLÇÜLDÜ (2026-08-29, yorumlar düşürülerek): 34 çağrının **18'i** meta
 * geçmiyordu. Rapor 08 §K-16 bunu **5** sanıyordu — gerçek kapsam 3,6 katı
 * ve `leverage` · `marketplace` · `reward` · `photon` · `p2p` · `store` ·
 * `user` hatlarına yayılmıştı.
 *
 * Bugün bilinen bir çift-mint YOK. Kusur şu: bir gün olursa **defterde izi
 * kalmaz** — mutabakat yapılamaz, geri alınamaz, olay incelenemez. Yani bu
 * bir ÖNLEYİCİ kontrol açığı değil, bir TESPİT EDİCİ kontrol açığı; ve
 * tespit edilemeyen kayıp, olmamış kayıp gibi görünür.
 *
 * ⇒ `meta?` → `meta`. Kural artık bir nöbetle DEĞİL, tip sistemiyle
 * çivili: defter satırı bırakmayan bir para çağrısı **derlenmez**. Nöbet
 * bayatlayabilir, `tsc` bayatlamaz.
 */
export async function withDrawFunds(db: TxOnly, cmd: MoneyCommand, meta: TransactionMeta) {
  try {
    const { amount, userId, source, pool } = moneyCommandSchema.parse(cmd);
    logger.debug('memoryCore.withdraw.start', { amount, userId, pool });
    const memoryCore = await lockMemoryCoreByUserId(db, userId);
    const operationalPool = getOperationalPool(memoryCore, pool);
    return await withdrawFromPool(db, memoryCore, operationalPool, source, amount, meta);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'MemoryCore');
  }
}

async function withdrawFromPool(
  db: TxOnly,
  memoryCore: MemoryCore,
  pool: MemoryCorePool,
  source: 'BALANCE' | 'RESERVED',
  amount: Decimal,
  meta: TransactionMeta,
) {
  // TAAHHÜT/UZLAŞMA AYRIMI: bakiyeden harcamak YENİ bir taahhüttür → reddedilir.
  // Rezervden harcamak, ZATEN açılmış (belki kapı öncesi, kesirli) bir emrin
  // uzlaşmasıdır → reddetmek eşleşmeyi tıkar ve emri doldurulamaz kılardı.
  if (source === 'BALANCE') {
    p1xTamsayiOlmali(amount, 'withdraw');
  } else {
    amount = p1xIadeTutari(amount, { userId: memoryCore.userId, pool, islem: 'withdrawReserved' });
  }
  const pb = await lockPoolBalance(db, memoryCore.id, pool);
  const field = source === 'BALANCE' ? 'p1xBalance' : 'p1xReserved';
  let actualPool = pool;
  let currentBalance = pb[field];

  if (source === 'RESERVED' && currentBalance.lt(amount) && pool !== 'MAIN') {
    logger.warn('memoryCore.withdraw.reserved_fallback', {
      userId: memoryCore.userId,
      requestedPool: pool,
      amount: amount.toString(),
      poolReserved: currentBalance.toString(),
    });
    const mainPb = await lockPoolBalance(db, memoryCore.id, 'MAIN');
    if (mainPb.p1xReserved.gte(amount)) {
      actualPool = 'MAIN';
      currentBalance = mainPb.p1xReserved;
    }
  }

  const [ok, ruleErr] = await rulesService.runRules<MemoryCoreOperationCtx>('memoryCore.withdraw', {
    currentBalance,
    amount,
  });
  if (!ok) throw ruleErr;
  const newBalance = currentBalance.minus(amount);
  await havuzVeToplam(db, memoryCore.id, actualPool, alanDeltasi(field, amount.negated()));
  if (meta) {
    await logTransaction(db, memoryCore.id, amount, currentBalance, newBalance, meta, actualPool);
  }
  if (memoryCore.mode === MemoryCoreMode.ISOLATED && memoryCore.distributionType === MemoryCoreDistributionType.AUTOMATIC) {
    await distributePoolBalances(db, memoryCore.id);
  }
  logger.info('memoryCore.withdraw.pool.success', {
    userId: memoryCore.userId,
    pool: actualPool,
    amount: amount.toString(),
  });
  return memoryCore;
}

export async function depositFunds(db: TxOnly, cmd: MoneyCommand, meta: TransactionMeta) {
  try {
    const { amount, userId, source, pool } = moneyCommandSchema.parse(cmd);
    logger.debug('memoryCore.deposit.start', {
      amount: amount.toString(),
      userId,
      pool,
    });
    const memoryCore = await lockMemoryCoreByUserId(db, userId);
    const operationalPool = getOperationalPool(memoryCore, pool);
    return await depositToPool(db, memoryCore, operationalPool, source, amount, meta);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'MemoryCore');
  }
}

async function depositToPool(
  db: TxOnly,
  memoryCore: MemoryCore,
  pool: MemoryCorePool,
  source: 'BALANCE' | 'RESERVED',
  amount: Decimal,
  meta: TransactionMeta,
) {
  // Uzlaşmanın KARŞI bacağı (satıcının alacağı, ödül alacağı). Reddetmek
  // alacaklıyı çıkmazda bırakırdı; yuvarlanır ama GÜRÜLTÜLÜ loglanır — yani
  // sessiz değil, SAYILABİLİR. (Borç bacağıyla aynı yuvarlama kullanılır ki
  // iki taraf ayrışmasın.)
  amount = p1xIadeTutari(amount, { userId: memoryCore.userId, pool, islem: 'deposit' });
  const pb = await lockPoolBalance(db, memoryCore.id, pool);
  const field = source === 'BALANCE' ? 'p1xBalance' : 'p1xReserved';
  const currentBalance = pb[field];
  const newBalance = currentBalance.plus(amount);
  await havuzVeToplam(db, memoryCore.id, pool, alanDeltasi(field, amount));
  if (meta) {
    await logTransaction(db, memoryCore.id, amount, currentBalance, newBalance, meta, pool);
  }
  if (memoryCore.mode === MemoryCoreMode.ISOLATED && memoryCore.distributionType === MemoryCoreDistributionType.AUTOMATIC) {
    await distributePoolBalances(db, memoryCore.id);
  }
  logger.info('memoryCore.deposit.pool.success', {
    userId: memoryCore.userId,
    pool,
    amount: amount.toString(),
  });
  return memoryCore;
}

export const transferOneToOneFunds = async (
  db: TxOnly,
  cmd: TransferOneToOneCommand,
  // Zincirin başı da zorunlu: alt çağrılar `meta.from`/`meta.to` bekliyor;
  // burada opsiyonel bırakmak, tip kapısını tek satırda delerdi.
  meta: { from: TransactionMeta; to: TransactionMeta },
) => {
  try {
    const { amount, fromUserId, toUserId, source } = transferOneToOneCommandSchema.parse(cmd);
    logger.debug('memoryCore.transfer.start', {
      amount: amount.toString(),
      fromUserId,
      toUserId,
      source,
    });
    if (fromUserId === toUserId) {
      const w = await lockMemoryCoreByUserId(db, fromUserId);
      logger.info('memoryCore.transfer.noop.self', {
        userId: fromUserId,
        amount: amount.toString(),
      });
      return { from: w, to: w };
    }

    const from = await withDrawFunds(db, { userId: fromUserId, amount, source }, meta.from);
    const to = await depositFunds(db, { userId: toUserId, amount }, meta.to);

    logger.info('memoryCore.transfer.success', {
      amount: amount.toString(),
      fromUserId,
      toUserId,
      fromMemoryCoreId: from.id,
      toMemoryCoreId: to.id,
    });

    return { from, to };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'MemoryCore');
  }
};

// ────────────────────────────────────────────────────────────────
// Fon Rezervasyon & Serbest Bırakma
// ────────────────────────────────────────────────────────────────

/**
 * Aktif bakiyeden rezerv alanına aktarır.
 * CROSS modda: MemoryCore alanları üzerinden çalışır.
 * ISOLATED modda: Belirtilen pool'un MemoryCorePoolBalance satırını kullanır.
 */
export const reserveFunds = async (
  db: TxOnly,
  cmd: FundsReservationCommand,
  meta: TransactionMeta,
) => {
  try {
    const { userId, amount, pool } = fundsReservationCommandSchema.parse(cmd);
    logger.debug('memoryCore.reserveFunds.start', { userId, amount, pool });
    const memoryCore = await lockMemoryCoreByUserId(db, userId);
    const operationalPool = getOperationalPool(memoryCore, pool);
    return await reserveFromPool(db, memoryCore, operationalPool, amount, meta);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'MemoryCore.reserveFunds');
  }
};

async function reserveFromPool(
  db: TxOnly,
  memoryCore: MemoryCore,
  pool: MemoryCorePool,
  amount: Decimal,
  meta: TransactionMeta,
) {
  p1xTamsayiOlmali(amount, 'reserve');
  const pb = await lockPoolBalance(db, memoryCore.id, pool);
  const currentBalance = pb.p1xBalance;
  const currentReserved = pb.p1xReserved;
  if (currentBalance.lt(amount)) {
    throw new HttpError(409, 'Insufficient funds', undefined, 'INSUFFICIENT_USD');
  }
  const newBalance = currentBalance.minus(amount);
  const newReserved = currentReserved.plus(amount);
  // 🔴 EKSİK OLAN BUYDU: rezervasyon havuzu yazıyor, toplamı yazmıyordu.
  await havuzVeToplam(db, memoryCore.id, pool, {
    p1xBalance: amount.negated(),
    p1xReserved: amount,
  });
  if (meta) {
    await logTransaction(db, memoryCore.id, amount, currentBalance, newBalance, meta, pool);
  }

  if (memoryCore.mode === MemoryCoreMode.ISOLATED && memoryCore.distributionType === MemoryCoreDistributionType.AUTOMATIC) {
    await distributePoolBalances(db, memoryCore.id);
  }
  logger.debug('memoryCore.reserveFunds.pool.success', {
    userId: memoryCore.userId,
    pool,
    amount: amount.toString(),
  });
  return memoryCore;
}

export const releaseFunds = async (
  db: TxOnly,
  cmd: FundsReservationCommand,
  meta: TransactionMeta,
) => {
  try {
    const { userId, amount, pool } = fundsReservationCommandSchema.parse(cmd);
    const memoryCore = await lockMemoryCoreByUserId(db, userId);
    const operationalPool = getOperationalPool(memoryCore, pool);
    return await releaseToPool(db, memoryCore, operationalPool, amount, meta);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'MemoryCore.releaseFunds');
  }
};

async function releaseToPool(
  db: TxOnly,
  memoryCore: MemoryCore,
  pool: MemoryCorePool,
  amount: Decimal,
  meta: TransactionMeta,
) {
  // ⚠ UZLAŞMA bacağı: reddetmez, yuvarlar — gerekçe `p1xIadeTutari` başlığında.
  amount = p1xIadeTutari(amount, { userId: memoryCore.userId, pool, islem: 'release' });
  const pb = await lockPoolBalance(db, memoryCore.id, pool);

  if (pb.p1xReserved.lt(amount) && pool !== 'MAIN') {
    logger.warn('memoryCore.release.pool_fallback', {
      userId: memoryCore.userId,
      requestedPool: pool,
      amount: amount.toString(),
      poolReserved: pb.p1xReserved.toString(),
    });
    const mainPb = await lockPoolBalance(db, memoryCore.id, 'MAIN');
    if (mainPb.p1xReserved.gte(amount)) {
      const newBalance = mainPb.p1xBalance.plus(amount);
      const newReserved = mainPb.p1xReserved.minus(amount);
      await havuzVeToplam(db, memoryCore.id, 'MAIN', {
        p1xBalance: amount,
        p1xReserved: amount.negated(),
      });
      if (meta) {
        await logTransaction(db, memoryCore.id, amount, mainPb.p1xBalance, newBalance, meta, 'MAIN');
      }
      if (memoryCore.mode === MemoryCoreMode.ISOLATED && memoryCore.distributionType === MemoryCoreDistributionType.AUTOMATIC) {
        await distributePoolBalances(db, memoryCore.id);
      }
      return memoryCore;
    }
    throw new HttpError(400, 'INVALID_RELEASE');
  }

  if (pb.p1xReserved.lt(amount)) {
    throw new HttpError(400, 'INVALID_RELEASE');
  }

  const newBalance = pb.p1xBalance.plus(amount);
  const newReserved = pb.p1xReserved.minus(amount);

  await havuzVeToplam(db, memoryCore.id, pool, {
    p1xBalance: amount,
    p1xReserved: amount.negated(),
  });

  if (meta) {
    await logTransaction(db, memoryCore.id, amount, pb.p1xBalance, newBalance, meta, pool);
  }

  if (memoryCore.mode === MemoryCoreMode.ISOLATED && memoryCore.distributionType === MemoryCoreDistributionType.AUTOMATIC) {
    await distributePoolBalances(db, memoryCore.id);
  }

  return memoryCore;
}

/**
 * Sistem operasyonları için kural kontrolü yapmadan zorla bakiye düşer.
 * Negatif bakiyeye izin verir (ör: refund chargeback).
 */
export async function forceWithDrawFunds(
  db: TxOnly,
  cmd: {
    userId: string;
    amount: Decimal | number | string;
    source?: 'BALANCE' | 'RESERVED';
    pool?: MemoryCorePool;
  },
  meta: TransactionMeta,
) {
  const amount = new Decimal(cmd.amount);
  if (amount.lte(0)) {
    throw new HttpError(400, 'Amount must be greater than 0');
  }

  const source = cmd.source ?? 'BALANCE';
  const pool = cmd.pool ?? 'MAIN';
  const memoryCore = await lockMemoryCoreByUserId(db, cmd.userId);
  const operationalPool = getOperationalPool(memoryCore, pool);
  const pb = await lockPoolBalance(db, memoryCore.id, operationalPool);
  const field = source === 'BALANCE' ? 'p1xBalance' : 'p1xReserved';
  const currentBalance = pb[field];
  const newBalance = currentBalance.minus(amount);

  await havuzVeToplam(db, memoryCore.id, operationalPool, alanDeltasi(field, amount.negated()));

  if (meta) {
    await logTransaction(db, memoryCore.id, amount, currentBalance, newBalance, meta, operationalPool);
  }

  logger.info('memoryCore.forceWithdraw.pool.success', {
    userId: memoryCore.userId,
    pool: operationalPool,
    source,
    amount: amount.toString(),
    previous: currentBalance.toString(),
    next: newBalance.toString(),
  });

  return memoryCore;
}
// ────────────────────────────────────────────────────────────────
// Havuzlar Arası Transfer (Sadece ISOLATED mod)
// ────────────────────────────────────────────────────────────────

/**
 * Havuzlar arası fon transferi (ISOLATED + MANUAL modda kullanılır).
 * fromPool'dan toPool'a belirtilen miktarı aktarır.
 */
export const transferBetweenPools = async (db: TxOnly, cmd: PoolTransferCommand) => {
  try {
    const { userId, amount, fromPool, toPool } = poolTransferCommandSchema.parse(cmd);
    p1xTamsayiOlmali(amount, 'poolTransfer');
    logger.debug('memoryCore.poolTransfer.start', { userId, amount, fromPool, toPool });

    if (fromPool === toPool) {
      throw new HttpError(400, 'Cannot transfer to the same pool', undefined, 'SAME_POOL');
    }

    const memoryCore = await lockMemoryCoreByUserId(db, userId);

    if (memoryCore.mode !== MemoryCoreMode.ISOLATED) {
      throw new HttpError(
        400,
        'Pool transfer only available in ISOLATED mode',
        undefined,
        'NOT_ISOLATED',
      );
    }

    if (memoryCore.distributionType === MemoryCoreDistributionType.AUTOMATIC) {
      throw new HttpError(
        400,
        'Pool transfer is not allowed in AUTOMATIC distribution mode',
        undefined,
        'AUTO_MODE_POOL_TRANSFER_FORBIDDEN',
      );
    }

    // Kaynak havuzdan çek
    const sourcePb = await lockPoolBalance(db, memoryCore.id, fromPool);
    const sourceBalance = sourcePb.p1xBalance;

    if (sourceBalance.lt(amount)) {
      throw new HttpError(409, 'Insufficient pool balance', undefined, 'INSUFFICIENT_USD');
    }

    await db.memoryCorePoolBalance.update({
      where: { memoryCoreId_pool: { memoryCoreId: memoryCore.id, pool: fromPool } },
      data: { p1xBalance: sourceBalance.minus(amount) },
    });

    // Hedef havuza ekle
    const targetPb = await lockPoolBalance(db, memoryCore.id, toPool);
    const targetBalance = targetPb.p1xBalance;

    await db.memoryCorePoolBalance.update({
      where: { memoryCoreId_pool: { memoryCoreId: memoryCore.id, pool: toPool } },
      data: { p1xBalance: targetBalance.plus(amount) },
    });

    // Transaction log
    await logTransaction(
      db,
      memoryCore.id,
      amount,
      sourceBalance,
      sourceBalance.minus(amount),
      {
        type: MemoryCoreTransactionType.POOL_TRANSFER,
        description: `Pool transfer: ${fromPool} → ${toPool}`,
        meta: { fromPool, toPool },
      },
      fromPool,
    );

    logger.info('memoryCore.poolTransfer.success', {
      userId,
      amount: amount.toString(),
      fromPool,
      toPool,
    });

    return { fromPool, toPool, amount: amount.toString() };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'MemoryCore.poolTransfer');
  }
};

// ────────────────────────────────────────────────────────────────
// Otomatik Dağıtım Motoru
// ────────────────────────────────────────────────────────────────

/**
 * Tüm havuzların toplam serbest USD bakiyesini yüzdelere göre yeniden dağıtır.
 * Sadece ISOLATED + AUTOMATIC modda anlamlıdır.
 * Reserved bakiyelere dokunmaz, sadece p1xBalance'ları yeniden bölüştürür.
 */
export async function distributePoolBalances(db: TxOnly, memoryCoreId: string) {
  const distributions = await db.memoryCoreDistribution.findMany({
    where: { memoryCoreId },
  });
  if (!distributions.length) return;

  const poolBalances = await db.memoryCorePoolBalance.findMany({
    where: { memoryCoreId },
  });

  // Toplam serbest bakiyeyi hesapla (tüm havuzların p1xBalance toplamı)
  const totalFreeBalance = poolBalances.reduce(
    (sum, pb) => sum.plus(pb.p1xBalance),
    new Decimal(0),
  );

  // Her havuza hedef bakiyeyi hesapla.
  // FIX (audit LOW/money): floor() her havuzda küsuratı atıyordu → havuzların toplamı <
  // totalFreeBalance, tekrarlı dağıtımda P1X sızıntısı (toplam korunmuyordu). Son havuz
  // kalanı (total - allocated) alır → toplam tam korunur, integer kalır.
  let allocated = new Decimal(0);
  for (let i = 0; i < distributions.length; i++) {
    const dist = distributions[i];
    const isLast = i === distributions.length - 1;
    const targetBalance = isLast
      ? Decimal.max(new Decimal(0), totalFreeBalance.minus(allocated))
      : totalFreeBalance.mul(dist.percentage).div(100).floor();
    allocated = allocated.plus(targetBalance);
    await db.memoryCorePoolBalance.update({
      where: { memoryCoreId_pool: { memoryCoreId, pool: dist.pool } },
      data: { p1xBalance: targetBalance },
    });
  }

  logger.debug('memoryCore.distribute.success', {
    memoryCoreId,
    totalFreeBalance: totalFreeBalance.toString(),
  });
}

// ────────────────────────────────────────────────────────────────
// Cüzdan Modu & Dağıtım Ayarları
// ────────────────────────────────────────────────────────────────

/**
 * Cüzdan modunu değiştirir (CROSS ↔ ISOLATED).
 * ISOLATED'dan CROSS'a geçişte: tüm havuz bakiyeleri konsolide edilir.
 * CROSS'tan ISOLATED'a geçişte: mevcut bakiye MAIN havuzuna taşınır.
 */
export const setMemoryCoreMode = async (
  userId: string,
  mode: MemoryCoreMode,
  distributionType?: MemoryCoreDistributionType,
) => {
  try {
    logger.debug('memoryCore.setMode.start', { userId, mode, distributionType });

    return await prisma.$transaction(async tx => {
      const memoryCore = await lockMemoryCoreByUserId(tx, userId);

      const nextDistributionType =
        mode === MemoryCoreMode.CROSS
          ? MemoryCoreDistributionType.MANUAL
          : (distributionType ?? memoryCore.distributionType);

      if (memoryCore.mode === mode && memoryCore.distributionType === nextDistributionType) {
        return memoryCore;
      }

      const totals = await sumMemoryCorePools(tx, memoryCore.id);

      if (memoryCore.mode === MemoryCoreMode.CROSS && mode === MemoryCoreMode.ISOLATED && totals.p1xReserved.gt(0)) {
        logger.warn('memoryCore.setMode.active_reserves', {
          userId,
          totalReserved: totals.p1xReserved.toString(),
        });
      }

      await tx.memoryCorePoolBalance.update({
        where: { memoryCoreId_pool: { memoryCoreId: memoryCore.id, pool: 'MAIN' } },
        data: {
          p1xBalance: totals.p1xBalance,
          p1xReserved: totals.p1xReserved,
        },
      });

      for (const pool of ['ACTIVITY', 'TERMINAL', 'MARKET'] as MemoryCorePool[]) {
        await tx.memoryCorePoolBalance.update({
          where: { memoryCoreId_pool: { memoryCoreId: memoryCore.id, pool } },
          data: { p1xBalance: 0, p1xReserved: 0 },
        });
      }

      const updated = await tx.memoryCore.update({
        where: { id: memoryCore.id },
        data: {
          mode,
          distributionType: nextDistributionType,
        },
      });

      if (mode === MemoryCoreMode.ISOLATED && nextDistributionType === MemoryCoreDistributionType.AUTOMATIC) {
        await distributePoolBalances(tx, memoryCore.id);
      }

      logger.info('memoryCore.setMode.success', {
        userId,
        mode,
        distributionType: updated.distributionType,
      });

      return updated;
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'MemoryCore.setMode');
  }
};

export const setDistribution = async (
  userId: string,
  distributions: Array<{ pool: MemoryCorePool; percentage: number }>,
) => {
  try {
    logger.debug('memoryCore.setDistribution.start', { userId, distributions });

    const total = distributions.reduce((sum, d) => sum + d.percentage, 0);
    if (total !== 100) {
      throw new HttpError(400, 'Distribution percentages must sum to 100');
    }

    return await prisma.$transaction(async tx => {
      const memoryCore = await lockMemoryCoreByUserId(tx, userId);
      if (memoryCore.mode !== MemoryCoreMode.ISOLATED) {
        throw new HttpError(400, 'Distribution is only available in ISOLATED mode');
      }

      for (const dist of distributions) {
        await tx.memoryCoreDistribution.upsert({
          where: { memoryCoreId_pool: { memoryCoreId: memoryCore.id, pool: dist.pool } },
          update: { percentage: dist.percentage },
          create: { memoryCoreId: memoryCore.id, pool: dist.pool, percentage: dist.percentage },
        });
      }

      // Save distribution aksiyonunda, ISOLATED modda seçilen dağılımı hemen uygula.
      // AUTOMATIC modda bu davranış zaten süreklidir; MANUAL modda ise tek-seferlik uygulama sağlar.
      await distributePoolBalances(tx, memoryCore.id);

      logger.info('memoryCore.setDistribution.success', { userId });

      return { distributions };
    });
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'MemoryCore.setDistribution');
  }
};

// ────────────────────────────────────────────────────────────────
// Leaderboard
// ────────────────────────────────────────────────────────────────

export const getUsdMemoryCoreLeaderboard = async (opts: { cursor?: string; limit?: number }) => {
  const { cursor, limit } = opts;
  try {
    logger.debug('memoryCore.p1xLeaderboard.get.start', { cursor, limit });

    const take = Math.max(1, Math.min(Number(limit ?? 20), 100));

    const decoded = decodeCursor<{ score: string; createdAt: string; id: string }>(cursor);
    let cursorWhere = Prisma.empty;

    if (decoded?.score && decoded?.createdAt && decoded?.id) {
      const score = new Decimal(decoded.score);
      const createdAt = new Date(decoded.createdAt);
      if (!Number.isNaN(createdAt.getTime())) {
        cursorWhere = Prisma.sql`
          AND (
            pb.total_p1x_balance < ${score}
            OR (
              pb.total_p1x_balance = ${score}
              AND (
                w."createdAt" < ${createdAt}
                OR (w."createdAt" = ${createdAt} AND w.id < ${decoded.id})
              )
            )
          )
        `;
      }
    }

    const rows = await prisma.$queryRaw<
      Array<{
        id: string;
        createdAt: Date;
        username: string;
        name: string | null;
        avatarUrl: string | null;
        score: Decimal;
      }>
    >(Prisma.sql`
      WITH pb AS (
        SELECT
          "memoryCoreId",
          COALESCE(SUM("p1xBalance"), 0)::numeric AS total_p1x_balance
        FROM "MemoryCorePoolBalance"
        GROUP BY "memoryCoreId"
      )
      SELECT
        w.id,
        w."createdAt",
        u.username,
        u.name,
        u."avatarUrl" AS "avatarUrl",
        COALESCE(pb.total_p1x_balance, 0)::numeric AS score
      FROM "MemoryCore" w
      JOIN "User" u ON u.id = w."userId"
      LEFT JOIN pb ON pb."memoryCoreId" = w.id
      WHERE 1 = 1
      ${cursorWhere}
      ORDER BY score DESC, w."createdAt" DESC, w.id DESC
      LIMIT ${take}
    `);

    const data: LeaderboardListView[] = rows.map(row => ({
      id: row.id,
      name: row.name ?? null,
      username: row.username,
      avatarUrl: row.avatarUrl ?? '',
      score: row.score.toString(),
    }));

    const last = rows[rows.length - 1];
    const nextCursor = last
      ? encodeCursor({
          score: last.score.toString(),
          createdAt: last.createdAt.toISOString(),
          id: last.id,
        })
      : undefined;

    const result = { data, cursor: nextCursor, limit: take };

    logger.info('memoryCore.p1xLeaderboard.get.success', { count: result.data.length });
    return result;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'MemoryCore.p1xLeaderboard');
  }
};

// ────────────────────────────────────────────────────────────────
// PnL Hesaplamaları
// ────────────────────────────────────────────────────────────────

// ────────────────────────────────────────────────────────────────
// Strategy Mode (Barbell Toggle)
// ────────────────────────────────────────────────────────────────

/**
 * Sets the memoryCore strategy mode (BARBELL or MISSION_FOLLOW).
 *
 * BARBELL (toggle ON): Manual market trading allowed within 10% risk cap.
 * MISSION_FOLLOW (toggle OFF): Manual trading blocked — all non-signal positions auto-closed.
 *
 * @param userId - User ID
 * @param mode - Target strategy mode
 */
export const setStrategyMode = async (
  userId: string,
  mode: 'BARBELL' | 'MISSION_FOLLOW',
) => {
  try {
    logger.info('memoryCore.setStrategyMode.start', { userId, mode });

    const memoryCore = await prisma.memoryCore.findUnique({ where: { userId } });
    if (!memoryCore) throw new HttpError(404, `MemoryCore for user: ${userId} is not found`);

    if (memoryCore.strategyMode === mode) {
      logger.info('memoryCore.setStrategyMode.noop', { userId, mode });
      return memoryCore;
    }

    // When switching to MISSION_FOLLOW (Barbell OFF), close ALL open positions
    // Barbell OFF = crypto market completely disabled, no positions allowed
    if (mode === 'MISSION_FOLLOW') {
      const { closeAllActiveMissions } = await import('../leverage/activeMission/activeMission.service');
      const allOpenPositions = await prisma.activeMission.findMany({
        where: { userId, status: 'OPEN' },
      });

      if (allOpenPositions.length > 0) {
        // Close manual positions (missionLocked: false)
        await closeAllActiveMissions(userId);
        // Close signal positions (missionLocked: true) — pass MISSION source to bypass lock filter
        await closeAllActiveMissions(userId, undefined, 'MISSION' as any);
        logger.info('memoryCore.setStrategyMode.closedAllPositions', {
          userId,
          closed: allOpenPositions.length,
        });
      }
    }

    const updated = await prisma.memoryCore.update({
      where: { userId },
      data: { strategyMode: mode },
    });

    logger.info('memoryCore.setStrategyMode.success', { userId, mode });
    return updated;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'MemoryCore.setStrategyMode');
  }
};


