/**
 * MİSAFİR S10 — BUDAMA ARACI ÇEKİRDEĞİ (MISAFIR_GIRIS_TASARIM §2.8).
 *
 * FAZ 1'DE KOŞTURULMAZ — yalnız araç. Çalıştırma kapıları scripts/
 * prune-guests.ts'te (ALLOW_PRUNE=1 + --execute).
 *
 * Tasarımın üç tuzağına karşı üç yapısal cevap:
 *  1. lastLoginAt tek başına YALAN söyler (yalnız GET /users/:id + isSelf
 *     yazıyor) → kriter gerçek aktivite tablolarına da bakar: cutoff'tan
 *     yeni ActiveMission / EconomyMutation / LfaLeaderboard izi olan
 *     misafir SESSİZ SAYILMAZ; user.updatedAt de yaşam belirtisidir.
 *  2. 22 model userId taşıyıp FK TAŞIMIYOR → prisma.user.delete onları
 *     temizlemez. FKLESS_USER_TABLES tek kaynaktır: budama silmeden önce
 *     bu tabloları AÇIKÇA temizler; check-user-cascade da AYNI listeden
 *     denetler (liste ikinci kez kopyalanmaz — kopya kör nokta üretir).
 *  3. DB satırı silmek Firebase hesabını SİLMEZ; hayalet UID /users/guest
 *     ile hesabı yeniden açar → admin.auth().deleteUser eşlenir. LFA
 *     leaderboard Redis ZSET+hash'lerinden de üye düşülür.
 */
import prisma from '../../core/config/db';
import logger from '../../core/config/logger';
import admin from '../../core/config/firebase';
import { publisher } from '../../core/config/redis';
import { purgeLfaTrace } from '../lfa/lfa.leaderboard';
import { Prisma } from '@prisma/client';

type Tx = Prisma.TransactionClient;

export interface FklessTable {
  name: string;
  count: (userId: string) => Promise<number>;
  deleteMany: (tx: Tx, userId: string) => Promise<unknown>;
}

/**
 * userId taşıyıp FK/Cascade TAŞIMAYAN tabloların TEK kaynağı (tasarım
 * §2.8 tuzak 2 — 22 tablo, şemaya karşı 2026-08-09 doğrulandı).
 * Yeni FK'sız tablo eklenirse BURAYA da eklenmek zorunda; check-user-cascade
 * bu listeden beslendiği için unutulan tablo denetimde kırmızı görünür.
 */
export const FKLESS_USER_TABLES: readonly FklessTable[] = [
  { name: 'EconomyMutation',       count: u => prisma.economyMutation.count({ where: { userId: u } }),       deleteMany: (tx, u) => tx.economyMutation.deleteMany({ where: { userId: u } }) },
  { name: 'UserSeasonProgress',    count: u => prisma.userSeasonProgress.count({ where: { userId: u } }),    deleteMany: (tx, u) => tx.userSeasonProgress.deleteMany({ where: { userId: u } }) },
  { name: 'UserLiveEventEntry',    count: u => prisma.userLiveEventEntry.count({ where: { userId: u } }),    deleteMany: (tx, u) => tx.userLiveEventEntry.deleteMany({ where: { userId: u } }) },
  { name: 'VipPointsLedger',       count: u => prisma.vipPointsLedger.count({ where: { userId: u } }),       deleteMany: (tx, u) => tx.vipPointsLedger.deleteMany({ where: { userId: u } }) },
  { name: 'UiErrorLog',            count: u => prisma.uiErrorLog.count({ where: { userId: u } }),            deleteMany: (tx, u) => tx.uiErrorLog.deleteMany({ where: { userId: u } }) },
  { name: 'AnalyticsEvent',        count: u => prisma.analyticsEvent.count({ where: { userId: u } }),        deleteMany: (tx, u) => tx.analyticsEvent.deleteMany({ where: { userId: u } }) },
  { name: 'UserExperiment',        count: u => prisma.userExperiment.count({ where: { userId: u } }),        deleteMany: (tx, u) => tx.userExperiment.deleteMany({ where: { userId: u } }) },
  { name: 'UserSegment',           count: u => prisma.userSegment.count({ where: { userId: u } }),           deleteMany: (tx, u) => tx.userSegment.deleteMany({ where: { userId: u } }) },
  { name: 'UserTrialGrant',        count: u => prisma.userTrialGrant.count({ where: { userId: u } }),        deleteMany: (tx, u) => tx.userTrialGrant.deleteMany({ where: { userId: u } }) },
  { name: 'UserOfferState',        count: u => prisma.userOfferState.count({ where: { userId: u } }),        deleteMany: (tx, u) => tx.userOfferState.deleteMany({ where: { userId: u } }) },
  { name: 'OfferEvent',            count: u => prisma.offerEvent.count({ where: { userId: u } }),            deleteMany: (tx, u) => tx.offerEvent.deleteMany({ where: { userId: u } }) },
  { name: 'UserQuestAssignment',   count: u => prisma.userQuestAssignment.count({ where: { userId: u } }),   deleteMany: (tx, u) => tx.userQuestAssignment.deleteMany({ where: { userId: u } }) },
  { name: 'FightArenaRun',         count: u => prisma.fightArenaRun.count({ where: { userId: u } }),         deleteMany: (tx, u) => tx.fightArenaRun.deleteMany({ where: { userId: u } }) },
  { name: 'FightKataProgress',     count: u => prisma.fightKataProgress.count({ where: { userId: u } }),     deleteMany: (tx, u) => tx.fightKataProgress.deleteMany({ where: { userId: u } }) },
  { name: 'UserSeasonRewardClaim', count: u => prisma.userSeasonRewardClaim.count({ where: { userId: u } }), deleteMany: (tx, u) => tx.userSeasonRewardClaim.deleteMany({ where: { userId: u } }) },
  { name: 'SeasonXpEvent',         count: u => prisma.seasonXpEvent.count({ where: { userId: u } }),         deleteMany: (tx, u) => tx.seasonXpEvent.deleteMany({ where: { userId: u } }) },
  { name: 'UserVipStatus',         count: u => prisma.userVipStatus.count({ where: { userId: u } }),         deleteMany: (tx, u) => tx.userVipStatus.deleteMany({ where: { userId: u } }) },
  { name: 'VipPerkGrantLog',       count: u => prisma.vipPerkGrantLog.count({ where: { userId: u } }),       deleteMany: (tx, u) => tx.vipPerkGrantLog.deleteMany({ where: { userId: u } }) },
  { name: 'OrderContribution',     count: u => prisma.orderContribution.count({ where: { userId: u } }),     deleteMany: (tx, u) => tx.orderContribution.deleteMany({ where: { userId: u } }) },
  { name: 'OrderFeedEvent',        count: u => prisma.orderFeedEvent.count({ where: { userId: u } }),        deleteMany: (tx, u) => tx.orderFeedEvent.deleteMany({ where: { userId: u } }) },
  { name: 'UserOrderCrest',        count: u => prisma.userOrderCrest.count({ where: { userId: u } }),        deleteMany: (tx, u) => tx.userOrderCrest.deleteMany({ where: { userId: u } }) },
  { name: 'OrderMembership',       count: u => prisma.orderMembership.count({ where: { userId: u } }),       deleteMany: (tx, u) => tx.orderMembership.deleteMany({ where: { userId: u } }) },
];

/**
 * FK'SIZ SATIRLARI SÜPÜR — İKİ SİLME YOLUNUN TEK GEÇİŞİ (2026-08-29).
 *
 * 🔴 NEDEN FONKSİYON OLDU: liste 2026-08-09'da yazıldı ve döngüsü YALNIZ
 * `pruneGuestUser`ın içine gömüldü. Sonuç ölçüldü ve bir kusurdu: gerçek
 * bir oyuncu hesabını silince (`user.service.deleteUser`) bu 22 tablonun
 * satırları `userId` ile YAŞAMAYA DEVAM ediyordu — misafir yolunda çivili
 * olan kural, ikizinde hiç yoktu ([[feedback_muhur_kapsami_tiptir]]).
 *
 * ⚠ VE NÖBET BUNU GÖREMİYORDU: `tests/user/fksiz-tablo-kapsami.test.ts`
 * "tablo LİSTEDE var mı" diye soruyordu, "SİLME YOLU listeyi kullanıyor mu"
 * diye değil. Var olmak, işlemek değildir
 * ([[feedback_var_olmak_anlamli_degil]]).
 *
 * ⚠ ÇAĞIRAN TRANSACTION SAĞLAR: süpürme, kullanıcı satırının silindiği
 * transaction'ın İÇİNDE koşmalı. Dışında koşarsa "satırlar gitti ama
 * kullanıcı kaldı" ya da tersi bir yarım hâl doğar.
 *
 * @returns tablo → silinen satır sayısı. Sayı DÖNDÜRÜLÜR ki çağıran
 *   loglayabilsin: sessizce 0 dönen bir süpürme, koşmamış bir süpürmeyle
 *   aynı şekle sahiptir ([[feedback_vakum_basari]]).
 */
export async function purgeFklessUserRows(
  tx: Tx,
  userId: string,
): Promise<Record<string, number>> {
  const silinen: Record<string, number> = {};
  for (const t of FKLESS_USER_TABLES) {
    const r = (await t.deleteMany(tx, userId)) as { count?: number };
    if (r?.count) silinen[t.name] = r.count;
  }
  return silinen;
}

/**
 * SİLİNEN HESABIN AÇIK POZİSYONLARI — silme transaction'ının İLK işi (2026-12-03).
 *
 * 1. KİLİTLER. Kapanış "pozisyon → cüzdan" sırasıyla kilitler, Cascade ise cüzdandan başlar: ikisi birbirini bekliyor,
 *    veritabanı birini düşürüyor ve hesap SİLİNMİYORDU (silme × hasat 250 denemede 98, × TP 5, × elle kapatma 9).
 * 2. DUYURUR. Cascade kapanış olayı doğurmaz: duyurulmazsa iki izleyici olmayan pozisyonu bellekte tutar ve her fiyat
 *    tikinde kârını yayınlardı. Dönen fonksiyon COMMIT'TEN SONRA çağrılır. Duyuru düşerse silme düşmez.
 */
export async function silinecekPozisyonlariKilitle(tx: Tx, userId: string): Promise<() => void> {
  const acik = await tx.$queryRaw<{ id: string; userId: string; symbol: string }[]>`
    SELECT "id", "userId", "symbol" FROM "ActiveMission"
    WHERE "userId" = ${userId} AND "status" = 'OPEN' ORDER BY "id" FOR UPDATE`;
  return () =>
    acik.forEach(p => {
      publisher
        .publish(
          'activeMissions:change',
          JSON.stringify({
            version: 'v1',
            type: 'CLOSED',
            payload: { ...p, status: 'CLOSED' },
            meta: { ts: new Date().toISOString(), source: 'account-delete' },
          }),
        )
        .catch(error => logger.warn('user.delete.position_publish_failed', { positionId: p.id, error: String(error) }));
    });
}

/**
 * KİLİTLENMEDE DÜŞEN SİLME BAŞTAN DENENİR — iki silme yolu da buradan geçer (2026-12-03).
 *
 * Cascade onlarca tabloyu kendi sırasıyla kilitler. O an emri dolan, emir açan ya da ödül alan bir işlem aynı satırları
 * ters sırayla isterse veritabanı birini düşürür (silme × limit dolumu: 200 denemede 21 hesap silinmedi). Düşen
 * transaction iz bırakmaz; rakip bittiği için ikinci deneme geçer.
 */
export async function kilitlenmedeBastan<T>(silme: () => Promise<T>): Promise<T> {
  for (let hak = 3; ; hak--) {
    try {
      return await silme();
    } catch (error) {
      if (hak === 1 || !String(error).includes('40P01')) throw error;
      logger.warn('user.delete.deadlock_retry', { kalanHak: hak - 1 });
    }
  }
}

export interface PrunableGuest {
  id: string;
  username: string;
  createdAt: Date;
  lastLoginAt: Date | null;
}

/**
 * Budama adayları — tasarım kriteri BİREBİR + tuzak-1 telafisi:
 *  isGuest VE (lastLoginAt < cutoff YA DA hiç yok + createdAt < cutoff)
 *  VE updatedAt < cutoff (her satır dokunuşu yaşam belirtisidir)
 *  VE Purchase yok VE UserSubscription yok VE EarlyUserReward yok
 *  VE cutoff'tan yeni gerçek aktivite yok (ActiveMission / EconomyMutation
 *  / LfaLeaderboard).
 * Salt-okur: hiçbir şey silmez.
 */
export async function findPrunableGuests(idleDays: number, now: Date = new Date()): Promise<PrunableGuest[]> {
  const cutoff = new Date(now.getTime() - idleDays * 24 * 60 * 60 * 1000);

  const candidates = await prisma.user.findMany({
    where: {
      isGuest: true,
      updatedAt: { lt: cutoff },
      // lastLoginAt NOT NULL (@default(now())) — doğumda now yazılır; "hiç
      // giriş yok" dalı gereksiz. createdAt da eşiğin altında olmalı: taze
      // doğmuş satır asla aday değildir.
      lastLoginAt: { lt: cutoff },
      createdAt: { lt: cutoff },
      purchases: { none: {} },
      userSubscriptions: { none: {} },
      earlyUserReward: null,
    },
    select: { id: true, username: true, createdAt: true, lastLoginAt: true },
    orderBy: { createdAt: 'asc' },
  });

  // Tuzak 1 — FK'sız aktivite tabloları relation filtresine giremez;
  // aday başına açık sorgu (budama nadir koşar, N küçük).
  const alive: PrunableGuest[] = [];
  for (const c of candidates) {
    const [recentMission, recentMutation, recentLb] = await Promise.all([
      prisma.activeMission.count({ where: { userId: c.id, openedAt: { gte: cutoff } } }),
      prisma.economyMutation.count({ where: { userId: c.id, createdAt: { gte: cutoff } } }),
      prisma.lfaLeaderboard.count({ where: { userId: c.id, updatedAt: { gte: cutoff } } }),
    ]);
    if (recentMission === 0 && recentMutation === 0 && recentLb === 0) {
      alive.push(c);
    }
  }
  return alive;
}

/**
 * Tek misafiri KALICI siler — üç katman, sırayla:
 *  1. Tek transaction: 22 FK'sız tablo AÇIKÇA + user satırı (Cascade
 *     gerisini süpürür). Birlikte yaşar ya da birlikte ölür.
 *  2. Firebase hesabı: admin.deleteUser — hayalet UID /users/guest'ten
 *     hesabı yeniden açamasın. user-not-found TOLERE edilir (zaten yok).
 *  3. LFA Redis leaderboard'ları: hash'ten üye anahtarı bulunur, ZSET'ten
 *     düşülür, hash girdisi silinir (DB silme orayı temizlemez).
 *
 * GÜVENLİK: yalnız isGuest=true satırı siler — yarışta bağlanmış (artık
 * kalıcı) bir hesabı silmek yapısal imkânsız (deleteMany where isGuest).
 */
export async function pruneGuestUser(userId: string): Promise<{ deleted: boolean }> {
  const pozisyonlarGitti = await kilitlenmedeBastan(() => prisma.$transaction(async tx => {
    const duyur = await silinecekPozisyonlariKilitle(tx, userId);
    await purgeFklessUserRows(tx, userId);
    // Yarış korkuluğu: son bakışta hâlâ misafir mi? (link transition'ı
    // isGuest=false yazar; count 0 ise HİÇBİR ŞEY silinmemiş sayılır —
    // FK'sız silmeler de geri sarılır çünkü aynı tx içindeyiz.)
    const del = await tx.user.deleteMany({ where: { id: userId, isGuest: true } });
    if (del.count !== 1) {
      throw new Error('PRUNE_ABORT_NOT_GUEST');
    }
    return duyur;
  })).catch((error: unknown) => {
    if (error instanceof Error && error.message === 'PRUNE_ABORT_NOT_GUEST') {
      logger.info('guestPrune.skipped_not_guest', { userId });
      return null;
    }
    throw error;
  });

  if (!pozisyonlarGitti) return { deleted: false };
  pozisyonlarGitti();

  // 2. Firebase — DB dışı; tx'e giremez. Hata non-fatal AMA loglanır:
  // hayalet UID kalırsa /users/guest idempotent ucu 200 ile yeni satır
  // AÇMAZ (satır yok → yeni misafir olarak yeniden doğar — kabul: budanan
  // zaten terk edilmiş hesaptı).
  try {
    await admin.auth().deleteUser(userId);
  } catch (error) {
    logger.warn('guestPrune.firebase_delete_failed', {
      userId,
      error: String((error as Error)?.message ?? error),
    });
  }

  // 3. Redis LFA leaderboard temizliği.
  //
  // 🔴 KOPYA SÖKÜLDÜ (2026-08-22): burada üç dönemin (zset, hash) eşleşmesi
  // HAM DİZE olarak ikinci kez yazılıydı — `lfa.leaderboard.ts` yazarken bir
  // listeye, burası silerken BAŞKA bir listeye bakıyordu. Aynı temizlik hesap
  // silme yolunda ise HİÇ yoktu; yani desen üçüncü kez yazılacaktı. Tek kaynak
  // `purgeLeaderboardTrace`: dönem eklenirse ya da anahtar adı değişirse yazan
  // ve silen taraf AYNI ANDA değişir.
  //
  // Davranış birebir korunur: her dönem kendi try/catch'inde, hata non-fatal
  // (Redis düşse bile budama BAŞARILI sayılır — DB satırı zaten gitti).
  // 2026-09-04: `purgeLfaTrace` = sıralama izi + LFA durum izi; kardeş yol aynı çekirdek.
  await purgeLfaTrace(userId);

  logger.info('guestPrune.deleted', { userId });
  return { deleted: true };
}
