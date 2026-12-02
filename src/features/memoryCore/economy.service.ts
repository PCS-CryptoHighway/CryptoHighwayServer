/**
 * EconomyService — FAZ-0 tek-nokta ekonomi fasadı (Master Plan §1.1).
 *
 * TÜM grant/mutasyon yolları buradan geçer; üç garanti tek yerde toplanır:
 *  1. P1X-SATILMAZ İNVARYANTI: source ∈ {IAP, TOPUP, CARAVAN} bir çağrı
 *     POZİTİF deltaP1x taşıyorsa REDDEDİLİR. P1X yalnız oynanarak kazanılır —
 *     hiçbir satın alma yolu P1X basamaz (kod-invariant + CI testi).
 *  2. IDEMPOTENCY: idempotencyKey @unique (EconomyMutation) — webhook/retry
 *     replay'inde ikinci çağrı iş YAPMAZ, ilk kaydı döner
 *     (SubscriptionGrantLog deseninin genellenmiş hâli).
 *  3. AUDIT: her mutasyon EconomyMutation satırı bırakır (kim/ne/nereden);
 *     P1X tarafı ayrıca mevcut logTransaction zincirinden geçer.
 *
 * Delegasyon: P1X → mevcut depositFunds/withDrawFunds (kilit + pool + tx log
 * davranışı BİREBİR korunur); Gold ve item'lar → addUserItemByCode.
 * Trading rezervasyon yolları (reserve/release) Faz-0'da fasad DIŞI —
 * önce grant'ler (para basan yollar) tek kapıya alınır.
 */

import { Prisma } from '@prisma/client';
import prisma, { TxOnly } from '../../core/config/db';
import logger from '../../core/config/logger';
import { HttpError } from '../../core/types/error';
import { depositFunds, withDrawFunds, TransactionMeta } from './memoryCore.service';
import { addUserItemByCode } from '../user/item/user.item.service';
import type { ItemAcquisition } from '../user/item/kazanim';

/** Mutasyonun iş anlamı (audit + KPI kırılımı için). */
export type EconomyMutationKind =
  | 'DAILY_CHALLENGE_REWARD'
  | 'DAILY_RETURN_REWARD'
  /** Günlük streak P1X ödülü — 2026-08-21'de fasada alındı (bkz. mission.progress.service). */
  | 'STREAK_DAILY_REWARD'
  /**
   * THE ROAD basamak mührü (F04 §5.2, 2026-09-10) — BUGÜN currency YOK, çağrılmaz.
   * Anahtar ŞİMDİDEN sabit: `streak-milestone:${userId}:${day}` (`streakMilestoneIdempotencyKey`).
   * DEFTER B (regalia) doğarsa grant bu kind + source 'GAMEPLAY' ile yazılır.
   */
  | 'STREAK_MILESTONE'
  | 'QUEST_REWARD'
  | 'GENERIC_REWARD'
  | 'IAP_GRANT'
  | 'LFA_HARVEST'
  | 'AD_REWARD'
  | 'MINIGAME_REWARD'
  | 'SEASON_REWARD'
  | 'SEASON_PASS_GRANT'
  | 'EVENT_REWARD'
  | 'VIP_STIPEND'
  | 'ORDER_REWARD'
  | 'TRADE_SETTLEMENT'
  | 'MARKET_FILL'
  | 'SUBSCRIPTION_STIPEND'
  | 'ADMIN_ADJUSTMENT'
  /** REFORGE TRIAL başlangıç kaydı — currency YOK (audit + idempotency + KPI). */
  | 'TRIAL_GRANT'
  /**
   * THE TALLY vuruş izi ve nişan çekimi — currency YOK (audit + idempotency).
   * `deltaGold: 0`, `deltaP1x` HİÇ geçilmez. İz kalıcıdır çünkü kaynağı
   * (UserItem satırı) silinebilir ve çetele DÜŞMEMELİDİR.
   */
  | 'TALLY_MARK'
  /**
   * MİSAFİR S4 — bedelli isim değişikliği audit satırı. Gold düşümü
   * `consumeUserItemByCode` ile aynı transaction'da yapılır (trade-fee
   * deseni; applyMutation negatif Gold'u reddettiği için buradan geçmez);
   * bu kayıt bedelin İZİ + replay korumasıdır.
   */
  | 'IDENTITY_RENAME'
  /**
   * [52] — VİTRİN SLOTU (1.000 Gold) ve İSİM RENGİ (500 Gold).
   * Reader kararı 2026-08-23. İkisi de GOLD SINK; USD SKU YOKTUR
   * ([[feedback-icerik-kazanimla-gelir]]: kazanım kural, satış istisna).
   *
   * `IDENTITY_RENAME` ile AYNI DESEN: Gold düşümü `consumeUserItemByCode`
   * ile aynı transaction'da yapılır (fasad negatif Gold'u reddeder); bu
   * kayıt bedelin İZİ + replay korumasıdır. `deltaGold: 0` geçilir —
   * çünkü para BU fasaddan geçmez, izi buraya düşer.
   */
  | 'SHOWCASE_SLOT_PURCHASE'
  | 'NAME_COLOR_PURCHASE';

/** Paranın GİRİŞ kapısı — P1X-satılmaz invariantının anahtarı. */
export type EconomyMutationSource =
  | 'IAP'
  | 'TOPUP'
  | 'CARAVAN'
  | 'GAMEPLAY'
  | 'AD_SSV'
  | 'SUBSCRIPTION'
  | 'SYSTEM';

/** P1X pozitif delta taşıyamayacak kaynaklar (satın alma yolları). */
const P1X_FORBIDDEN_SOURCES: ReadonlySet<EconomyMutationSource> = new Set([
  'IAP',
  'TOPUP',
  'CARAVAN',
]);

export interface EconomyItemGrant {
  itemCode: string;
  quantity: number;
  level?: number;
}

export interface ApplyMutationCommand {
  userId: string;
  kind: EconomyMutationKind;
  source: EconomyMutationSource;
  /** Pozitif = grant, negatif = harcama. 0 = P1X dokunuşu yok. */
  deltaP1x?: Prisma.Decimal | number;
  /** Pozitif = Gold grant (item olarak). Negatifi Faz-0'da desteklenmez. */
  deltaGold?: number;
  items?: EconomyItemGrant[];
  /**
   * KAZANIM İZİ — ÇAĞIRANDAN TAŞINIR (2026-09-12).
   *
   * 🔴 NİYE BURADA: bu geçit bir KAVŞAKTIR — IAP paketi de, etkinlik ödülü de,
   *   sezon kademesi de buradan akıyor. Geçidin kendisi kazanımın CİNSİNİ
   *   bilemez, o yüzden yıllarca `UNKNOWN` yazdı ve `UNKNOWN` ROZET BASMAZ:
   *   kazanılmış parçalar kanıtsız doğuyordu. Çözüm geçide tahmin ettirmek
   *   değil, BİLENİN söylemesidir.
   *
   * ⚠ VERİLMEZSE `UNKNOWN` KALIR ve bu bilinçli: örtük bir `EARNED_*`
   *   sahip olmadığımız bir kesinliği uydurmak olurdu. Fail-closed.
   */
  acquisition?: ItemAcquisition;
  /**
   * Oyuncuya gösterilen KÖKEN ETİKETİ ("Günün görevi" · "Sezon kademesi").
   *
   * ⚠ İZİN YANINDA DURUR ÇÜNKÜ AYNI SORUNUN İKİ YARISIDIR: iz "hangi
   *   CİNSTEN kazanıldı", etiket "oyuncu bunu NASIL okuyacak". İkisini ayrı
   *   yerlerde tutmak, birinin taşınıp ötekinin kalmasına yol açar.
   */
  acquisitionLabel?: string;
  /** Replay koruması — çağıran taraf deterministik üretir (örn. `iap:<txId>`). */
  idempotencyKey: string;
  /** MemoryCore pool'u (P1X). Default ACTIVITY (ödül havuzu). */
  pool?: 'MAIN' | 'ACTIVITY' | 'TERMINAL' | 'MARKET';
  refId?: string;
  description?: string;
  /** P1X tx log meta'sı — verilmezse kind'den üretilir. */
  txMeta?: TransactionMeta;
}

export interface ApplyMutationResult {
  mutationId: string;
  replayed: boolean;
}

function toDecimal(v: Prisma.Decimal | number | undefined): Prisma.Decimal {
  if (v === undefined) return new Prisma.Decimal(0);
  return v instanceof Prisma.Decimal ? v : new Prisma.Decimal(v);
}

/**
 * Tek-nokta ekonomi mutasyonu. Kendi transaction'ını açar; çağıranın açık
 * tx'i varsa `applyMutationTx` kullanılır.
 */
export async function applyMutation(cmd: ApplyMutationCommand): Promise<ApplyMutationResult> {
  return prisma.$transaction(tx => applyMutationTx(tx, cmd));
}

export async function applyMutationTx(
  tx: TxOnly,
  cmd: ApplyMutationCommand,
): Promise<ApplyMutationResult> {
  const deltaP1x = toDecimal(cmd.deltaP1x);
  const deltaGold = cmd.deltaGold ?? 0;

  // ── İNVARYANT: satın alma yolları P1X BASAMAZ ────────────────────────────
  if (deltaP1x.gt(0) && P1X_FORBIDDEN_SOURCES.has(cmd.source)) {
    logger.error('economy.invariant.p1x_for_sale_rejected', {
      userId: cmd.userId,
      kind: cmd.kind,
      source: cmd.source,
      deltaP1x: deltaP1x.toString(),
      idempotencyKey: cmd.idempotencyKey,
    });
    throw new HttpError(
      422,
      'P1X cannot be granted from purchase sources',
      undefined,
      'P1X_NOT_FOR_SALE',
    );
  }

  if (deltaGold < 0) {
    throw new HttpError(422, 'Negative gold via facade is not supported in FAZ-0');
  }

  // ═══ 🔴 O-2 · IDEMPOTENCY ARTIK ATOMİK SAHİPLENME (2026-08-29) ═════════
  //
  // ESKİ HÂL OKU-SONRA-YAZ İDİ: `findUnique` → (iş) → `create`. Aynı anahtarla
  // gelen iki istek de `null` görüyor, İKİSİ de işi yapıyor ve ikinci `create`
  // P2002 ile patlıyordu.
  //   ✅ Çift grant OLMUYOR — transaction geri sarıldığı için para hareketi de
  //      geri alınıyor. Sessiz kayıp YOK.
  //   🔴 AMA kaybeden isteğe `replayed: true` yerine ham bir Prisma hatası
  //      dönüyordu ⇒ istemciye **500**. Webhook/retry yolunda bu, sağlayıcının
  //      "işlenemedi" sayıp AYNI bildirimi tekrar tekrar göndermesi demek.
  //
  // ⚠ VE BU KATMANDA `try/catch` ÇÖZÜM DEĞİL: `tx` ÇAĞIRANIN transaction'ı.
  // Postgres'te bir hata transaction'ı ZEHİRLER; yakalayıp devam etmek sonraki
  // her sorguyu düşürür. O yüzden çözüm hatayı yakalamak değil, HATAYI HİÇ
  // DOĞURMAMAK: `createMany({ skipDuplicates })` → `ON CONFLICT DO NOTHING`.
  //
  // ⚠ VE SAHİPLENME ARTIK TRANSACTION'IN **İLK YAZISI** — bu depoda kanonik
  // desen (`daily-return.service.ts` başlığı: *"claim insert'i transaction'ın
  // İLK yazısıdır"*, ve o dosya `'idempotencyKey'` hedefini ZATEN bekliyor).
  // Denetim satırı en sona yazıldığında, yarışın kaybedeni önce parayı
  // oynatıp sonra düşüyordu; şimdi hiç oynatmıyor.
  //
  // 🔬 KİLİTLENME DAVRANIŞI ÖLÇÜLDÜ, VARSAYILMADI: kazanan henüz commit
  // etmemişse `ON CONFLICT` kaybedeni O SATIRDA BEKLETİR. Kazanan commit
  // ederse `count === 0` → geri okuma satırı bulur → `replayed`. Kazanan geri
  // sararsa kaybedenin insert'i BAŞARILI olur → işi o yapar. İki dal da doğru.
  const sahiplenme = await tx.economyMutation.createMany({
    data: [
      {
        idempotencyKey: cmd.idempotencyKey,
        userId: cmd.userId,
        kind: cmd.kind,
        source: cmd.source,
        deltaP1x,
        deltaGold,
        itemsJson: cmd.items ? (cmd.items as unknown as Prisma.InputJsonValue) : undefined,
        refId: cmd.refId,
      },
    ],
    skipDuplicates: true,
  });

  if (sahiplenme.count === 0) {
    const existing = await tx.economyMutation.findUnique({
      where: { idempotencyKey: cmd.idempotencyKey },
      select: { id: true },
    });
    // Satır YOKSA bu bir replay değil, beklenmedik bir durumdur — gerçek
    // hatayı `replayed: true` diye gizlemek en pahalı sessiz kayıptır.
    if (!existing) {
      throw new HttpError(
        409,
        'Economy mutation could not be claimed',
        { idempotencyKey: cmd.idempotencyKey },
        'ECONOMY_CLAIM_LOST',
      );
    }
    logger.info('economy.mutation.replayed', {
      idempotencyKey: cmd.idempotencyKey,
      mutationId: existing.id,
    });
    return { mutationId: existing.id, replayed: true };
  }

  // ── P1X delegasyonu (mevcut kilit/log davranışı birebir) ─────────────────
  if (!deltaP1x.isZero()) {
    const meta: TransactionMeta = cmd.txMeta ?? {
      type: 'REWARD',
      referenceType: cmd.kind,
      referenceId: cmd.refId,
      description: cmd.description,
    };
    const money = {
      userId: cmd.userId,
      amount: deltaP1x.abs(),
      pool: cmd.pool ?? 'ACTIVITY',
    } as const;
    if (deltaP1x.gt(0)) {
      await depositFunds(tx, money, meta);
    } else {
      await withDrawFunds(tx, money, meta);
    }
  }

  // ── Gold + item grant'leri ───────────────────────────────────────────────
  if (deltaGold > 0) {
    // Para birimi — rozet anlamsız; `UNKNOWN` AÇIKÇA seçilir.
    await addUserItemByCode(tx, cmd.userId, 'GOLD', deltaGold, 0, 'EARNED', 'UNKNOWN');
  }
  for (const item of cmd.items ?? []) {
    if (item.quantity <= 0) continue;
    // ✅ İZ ARTIK ÇAĞIRANDAN TAŞINIYOR (2026-09-12). Bu katman kazanımın
    // CİNSİNİ hâlâ BİLMİYOR ve bilmeye çalışmıyor — `EconomyCommand` bir
    // GEÇİT: IAP paketi de, etkinlik ödülü de buradan akıyor. Buraya tahmin
    // yazmak sahip olmadığımız bir kesinliği UYDURMAK olurdu.
    //
    // Değişen tek şey: BİLEN taraf artık söyleyebiliyor. Söylemezse `UNKNOWN`
    // kalır ve `UNKNOWN` rozet basmaz — fail-closed, örtük bir `EARNED_*` yok.
    //
    // 🔴 KÖKEN `source`TAN DOĞAR — NAKİT PAKETİ `PURCHASE` (GEREK-1353, 2026-12-02).
    // Bu satır 25 Ağustos'tan beri SABİT `'EARNED'` yazıyordu. Aynı gün bir
    // `kokenden(source)` yardımcısı YAZILDI ama HİÇ ÇAĞRILMADI (ölü doğdu;
    // commit mesajı onu "tek dönüşüm noktası" diye anıyordu). Sonuç: IAP PACK
    // (Starter: ITM_001 Chaos Blade + Boost/Copy scroll) içeriği `EARNED`
    // doğuyor, pazar/takas/hediye kapıları (`origin === 'PURCHASE'`) onu
    // görmüyordu ⇒ nakit→Gold aklama rayı. Tekil ITEM yolu 2026-09-07'de
    // kapatılmıştı; PAKET yolu ikizdi ([[feedback_ikiz_ekran]]).
    //
    // ⚠ YALNIZ `'IAP'` nakit sayılır (yardımcının yazılı niyeti korunur):
    // ödül/oyun-içi her şey `EARNED`. Abonelik item grant'ı bu geçitten
    // geçmez — kendi `PURCHASE` damgası `subscription-grant.service.ts`te.
    // GOLD (yukarıda) bilerek `EARNED` kalır — gerekçe abonelik grant'ında.
    //
    // ⚠ Köken LİTERAL yazılır: `tests/user/koken-acik-yazilir.test.ts` §2
    // her çağrı yerinde `'EARNED'|'PURCHASE'` literali arar; yardımcıya
    // saklanmış bir köken o nöbete görünmez.
    await addUserItemByCode(
      tx, cmd.userId, item.itemCode, item.quantity, item.level ?? 0,
      cmd.source === 'IAP' ? 'PURCHASE' : 'EARNED',
      cmd.acquisition ?? 'UNKNOWN',
      cmd.acquisitionLabel ?? null,
    );
  }

  // ── Audit kaydı ──────────────────────────────────────────────────────────
  // ⚠ SATIR ARTIK BURADA YARATILMIYOR — yukarıda, İŞTEN ÖNCE sahiplenildi.
  // Alanların tamamı `cmd`den geliyordu, yani öne almak hiçbir bilgi
  // kaybettirmiyor; ve aynı transaction içinde olduğu için iş düşerse satır
  // da geri sarılır (yetim denetim satırı doğmaz).
  const mutation = await tx.economyMutation.findUniqueOrThrow({
    where: { idempotencyKey: cmd.idempotencyKey },
    select: { id: true },
  });

  logger.info('economy.mutation.applied', {
    mutationId: mutation.id,
    userId: cmd.userId,
    kind: cmd.kind,
    source: cmd.source,
    deltaP1x: deltaP1x.toString(),
    deltaGold,
  });

  return { mutationId: mutation.id, replayed: false };
}
