import { createPurhaseCommandSchema } from './purchase.schema';
import { validate } from '../../utils/validate';
import logger from '../../core/config/logger';
import { ErrorCode, HttpError } from '../../core/types/error';
import { prismaProblems } from '../../utils/problems';
import storeProviderService from '../store-provider';
import { jetonBuHesabinMi } from '../store-provider/hesap-jetonu';
import prisma from '../../core/config/db';
import { PaymentProvider, Prisma, PurchaseStatus, PurchaseType } from '@prisma/client';
import { addItemToUser, addItemToUserWithQuantity } from '../item/item.service';
import { applyMutationTx } from '../memoryCore/economy.service';
import { depositFunds } from '../memoryCore/memoryCore.service';
import { grantSeasonPremiumByPackKey } from '../season/season.service';
import { accrueVipPoints } from '../vip/vip.service';
import { getTopUp } from '../caravan/topup/caravan.topup.service';
import { isProductBlocked, isCaravanItemBlocked, isTopupBlocked } from './storefront-guard';
import { founderPenceresiKapandiMi } from './founder-window';
import { getCaravanItem } from '../caravan/item/caravan.item.service';
import { SubscriptionStatus } from '@prisma/client';
import { assignRole } from '../role/role.service';
import { PurchaseCommand } from './purchase.schema';
import { Decimal } from '@prisma/client/runtime/library';
import { ensurePermission, hasRole } from '../../core/services/permission.service';
import { ListItemRequest } from '../../core/types/schema';
import { buildOrderBy } from '../../utils/deployment-by';
import { buildWhere } from '../../utils/filter-parser';
import { PURCHASE_CURSOR_DEFAULTS, PURCHASE_SORT_CFG } from './purchase.config';
import { listWithCursorKeyset } from '../../utils/cursor-helper';
import { getSecureContext } from '../../core/config/context';

/** Union üyelerini tek tek Omit'ler (düz Omit union'ı ortak anahtarlara indirger). */
type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;

/**
 * Prisma create'ine spread edilen veri — packProductId KOLON DEĞİLDİR,
 * burada tipten de düşürülür (PACK'te yerine packId köprüsü girer).
 */
export type FullPurchaseData = DistributiveOmit<PurchaseCommand, 'packProductId'> & {
  transactionId: string;
  /// 🔴 NULLABLE, VE BU ŞEMANIN GERÇEĞİ (2026-08-29, §O-6).
  /// `Purchase.originalTransactionId` şemada `String?`. Tip onu `string`e
  /// daraltınca çağıranlar boş dize sentinel'i yazmak ZORUNDA kaldı — kusur
  /// buradan doğdu. Aynı dosyadaki `PurchaseIncident` yazımı zaten `?? null`
  /// kullanıyordu; doğru biçim dosyanın İÇİNDE duruyordu, tip onu yasaklıyordu.
  originalTransactionId: string | null;
  packId?: string;
  /// Ö-2 (2026-08-12) — satın alma anındaki katalog USD fiyatı, DONDURULMUŞ.
  priceUsd?: Decimal | null;
  /// SANDBOX mı CANLI mı — GEREK-0880 (bkz. `schema.prisma` Purchase.isTest).
  /// Üç adaptör de bunu ZATEN hesaplıyordu; buraya kadar taşınmıyordu.
  isTest?: boolean | null;
};

/**
 * Ö-2 — SATIN ALMANIN USD FİYATINI ÇÖZ (gelirin otoritesi).
 *
 * Neden var: `Purchase` tablosunda tutar kolonu yoktu; "9 satın alma ne kadar
 * getirdi" sorusu ancak `defaultPrice` JOIN'iyle TAHMİN edilebiliyordu ve o
 * tahmin prod'da bilinen şekilde eksikti. Artık fiyat satın alma ANINDA
 * yazılır — sonradan katalog fiyatı değişirse geçmiş bozulmaz.
 *
 * Tek giriş noktası `providerProductId`: her satın alma dalı (ITEM · TOPUP ·
 * PACK · TOPUP-kurtarma) onu zaten çözüyor. Fiyatı dal dal dağıtmak yerine
 * buradan türetmek, dalların zamanla birbirinden ayrışmasını imkânsız kılar.
 *
 * DÜRÜSTLÜK KURALI: bulunamazsa ya da para birimi USD değilse **null döner**.
 * Tahmin üretmez, sıfır yazmaz — bilinmeyen fiyat, yanlış fiyattan iyidir.
 * (Prod'da `defaultPrice = 0` olan aktif bir SKU var; onu 0 USD gelir diye
 * kaydetmek, olmayan bir veriyi varmış gibi göstermek olurdu.)
 */
const resolvePurchasePriceUsd = async (providerProductId: string): Promise<Decimal | null> => {
  if (!providerProductId) return null;

  const sp = await prisma.storeProduct.findFirst({
    where: {
      OR: [{ appleProductId: providerProductId }, { googleProductId: providerProductId }],
    },
    select: { defaultPrice: true, defaultPriceCurrency: true },
  });
  // NOT: kaynak kolonlar `Float` (para için yanlış tip — mevcut şema borcu).
  // Yeni `Purchase.priceUsd` BİLEREK `Decimal(10,2)`: gelirin otoritesi olacak
  // kolonun kayan nokta hatası taşıması kabul edilemez. Dönüşüm burada, açıkça.
  if (sp && sp.defaultPriceCurrency === 'USD' && sp.defaultPrice > 0) {
    return new Decimal(sp.defaultPrice.toFixed(2));
  }

  // PACK'ler `StoreProduct`ta yaşamaz — kendi tanımlarında fiyat taşırlar.
  const pack = await prisma.packDefinition.findFirst({
    where: {
      OR: [{ appleProductId: providerProductId }, { googleProductId: providerProductId }],
    },
    select: { priceUsd: true },
  });
  if (pack && pack.priceUsd > 0) return new Decimal(pack.priceUsd.toFixed(2));

  logger.warn('purchase.priceUsd.unresolved', { providerProductId });
  return null;
};

type ItemTransactionPayload = {
  type: 'ITEM';
  itemId: string;
};

type TopupTransactionPayload = {
  type: 'TOPUP';
  amount: Decimal;
  currency: string;
  itemId?: string; // GOLD currency için item ID
};

type PackTransactionPayload = {
  type: 'PACK';
  packId: string;
  packKey: string;
  gold: number;
  items: Array<{ itemCode: string; quantity: number; level?: number }>;
};

/**
 * 🔴 TESLİM TARAFININ TİP KAPISI (2026-08-29) — girişin ikizi.
 *
 * `purchase.schema.ts § REQUEST_SHAPES` yeni bir `PurchaseType`in HTTP
 * kapısından sessizce geçmesini engelliyor. Ama giriş kapısı TESLİMİ
 * çivilemez: bir tip şemaya eklenip gövdesi yazılmazsa istek İÇERİ GİRER ve
 * teslim zinciri hiçbir dala uymadan sessizce düşer — **para alınır, teslim
 * edilecek şey belirlenmez.** Kural, geçtiği HER yere çakılır; tek yüzeyde
 * çivilenen kural ikizinde yaşamaya devam eder
 * ([[feedback_muhur_kapsami_tiptir]]).
 *
 * Bu harita o ikinci çividir: `_TumTeslimTipleriKapsandi` yalnız harita
 * enum'ın TAMAMINI taşıdığında `true`ya çözülür; bir tip eksikse `never`
 * olur ve altındaki atama DERLEME HATASI verir.
 */
type TransactionPayloadByType = {
  [PurchaseType.ITEM]: ItemTransactionPayload;
  [PurchaseType.TOPUP]: TopupTransactionPayload;
  [PurchaseType.PACK]: PackTransactionPayload;
};

type _TumTeslimTipleriKapsandi =
  TransactionPayloadByType extends Record<PurchaseType, unknown> ? true : never;
const _teslimKapsamKaniti: _TumTeslimTipleriKapsandi = true;
void _teslimKapsamKaniti;

export type TransactionPayload = TransactionPayloadByType[PurchaseType];

export const purchase = async (data: unknown) => {
  try {
    ensurePermission('purchase/CREATE', { allowRoles: ['USER'] });
    const command = validate(createPurhaseCommandSchema, data);
    // MİSAFİR B1: burada KAPI YOK — bu fonksiyon aynı zamanda TESLİM yoludur
    // (IAPManager.handleIncoming → notifyBackend → bu uç; para ÇOKTAN alınmış).
    // Satın alma kapısı İSTEMCİDE, StoreKit akışı başlamadan durur (S7);
    // geçerli bir Apple işlemi burada asla 403 yemez.
    logger.debug('purchase.start', { command });
    // Kesin-atama iddiası: her dal ya atar ya throw eder (TOPUP kurtarma
    // dalı eklenince TS akış kanıtını izleyemez oldu).
    let providerProductId!: string;
    let transactionPayload!: TransactionPayload;

    // T0-5 (2026-08-08): ITEM yolunda istemci `caravanItemId` alanında Apple/
    // Google ÜRÜN DİZESİ de gönderebiliyor (aşağıdaki fallback tam bunun için
    // var). Doğrulama o diziyle gerçek CaravanItem'ı bulur ama Purchase yazımı
    // komuttaki HAM değeri spread'liyordu: `Purchase.caravanItemId` UUID FK →
    // Apple parayı KABUL ETTİKTEN SONRA P2003 patlar (abonelikte kapatılan
    // H3'ün item yolundaki ikizi). Çözülen kaydın UUID'si burada yakalanır ve
    // yazımda ham değeri EZER.
    let resolvedCaravanItemId: string | undefined;
    // BUG-AVI 1 (2026-08-09) — TOPUP KURTARMASI: reinstall'da iOS route
    // haritası (UserDefaults) silinir; Transaction.unfinished kurtarması
    // TOPUP'ı ITEM tipi + Apple ürün diziyle gönderir. ITEM fallback'i
    // TopUp ürününü çözemeyince 404 atıyordu → istemci finish etmez, her
    // açılış aynı 404: paid-not-delivered KALICI döngü. Tip iddiasına değil
    // ürünün GERÇEĞİNE bakılır; bu dize bir TopUp ise istek TOPUP işlenir.
    let recoveredTopupId: string | undefined;
    /** TOPUP dalında çözülen TopUp UUID'si — D1 kapısı bunu okur. */
    let resolvedTopupId: string | undefined;
    // PACK satılıktan kalkmışsa: restore (mevcut Purchase) geçer, YENİ satış
    // geçmez. Karar idempotency kontrolünden sonra verilir — aşağıya bak.
    let packInactive = false;
    // FOUNDER PENCERESİ (2026-09-17 · 21.278): pencere DOLMUŞSA yeni satış
    // geçmez — restore yine geçer. Aynı sıralama disiplini: karar idempotency
    // kontrolünden SONRA verilir, yoksa ödemiş oyuncunun hakkı buharlaşır
    // (2026-08-10 dersi). Pencere bugüne dek YALNIZ teklif rayında vardı;
    // ödeme kapısı sormuyordu.
    let packWindowClosed = false;
    if (command.type === PurchaseType.ITEM) {
      let item;
      try {
        item = await getCaravanItem(command.caravanItemId);
      } catch {
        // caravanItemId UUID ile bulunamadıysa Apple/Google product ID ile dene
        const caravanItemByProductId = await prisma.caravanItem.findFirst({
          where: {
            storeProduct: {
              OR: [
                { appleProductId: command.caravanItemId },
                { googleProductId: command.caravanItemId },
              ],
            },
            status: 'ACTIVE',
            startsAt: { lte: new Date() },
            endsAt: { gt: new Date() },
          },
          include: {
            storeProduct: true,
            item: true,
          },
        });
        if (!caravanItemByProductId) {
          // Ürün gerçeği: aynı dize bir TOPUP ürünü mü? (kurtarma yolu)
          const topupRecovery = await prisma.topUp.findFirst({
            where: {
              storeProduct: {
                OR: [
                  { appleProductId: command.caravanItemId },
                  { googleProductId: command.caravanItemId },
                ],
              },
            },
            include: {
              storeProduct: { select: { appleProductId: true, googleProductId: true } },
            },
          });
          if (!topupRecovery) {
            throw new HttpError(404, 'Caravan item not found');
          }
          providerProductId =
            command.provider === PaymentProvider.APPLE
              ? topupRecovery.storeProduct.appleProductId
              : topupRecovery.storeProduct.googleProductId;
          let goldItemId: string | undefined;
          if (topupRecovery.currency === 'GOLD') {
            const goldItem = await prisma.item.findUnique({
              where: { itemCode: 'GOLD' },
              select: { id: true },
            });
            if (!goldItem) {
              throw new HttpError(500, 'GOLD item not found in database');
            }
            goldItemId = goldItem.id;
          }
          transactionPayload = {
            type: PurchaseType.TOPUP,
            amount: topupRecovery.amount,
            currency: topupRecovery.currency,
            itemId: goldItemId,
          };
          recoveredTopupId = topupRecovery.id;
          logger.info('purchase.item_to_topup_recovery', {
            productId: command.caravanItemId,
            topupId: topupRecovery.id,
          });
        } else {
          item = {
            ...caravanItemByProductId,
            itemId: caravanItemByProductId.item.id,
            appleProductId: caravanItemByProductId.storeProduct.appleProductId,
            googleProductId: caravanItemByProductId.storeProduct.googleProductId,
          };
        }
      }
      if (!recoveredTopupId) {
        // Akış kanıtı: kurtarma yoksa item'i ya doğrudan yol ya fallback
        // else'i kurdu (aksi hâlde 404 fırladı) — TS akışı izleyemiyor.
        providerProductId =
          command.provider === PaymentProvider.APPLE ? item!.appleProductId : item!.googleProductId;
        transactionPayload = { type: PurchaseType.ITEM, itemId: item!.itemId };
        // Her iki çözüm yolunda da `item.id` = CaravanItem'ın GERÇEK UUID'si
        // (doğrudan yol UUID ile buldu; fallback yolu kaydın kendisini döndürdü).
        resolvedCaravanItemId = item!.id;
      }
    } else if (command.type === PurchaseType.PACK) {
      // FAZ-1 — paket tanımı product id ile bulunur.
      //
      // SIRALAMA DERSİ (2026-08-10 denetimi): burada `active: true` filtresi
      // vardı ve ÖDEMİŞ kullanıcının restore'unu 404'e düşürüyordu — çözüm
      // idempotency kontrolünden (aşağıda) ÖNCE geldiği için mevcut Purchase
      // satırına hiç ulaşılamıyordu. Paket satıştan kalktığında (sezon bitişi,
      // pencere kapanışı) parasını ödemiş oyuncunun hakkı buharlaşıyordu.
      // Artık: çözüm aktiflikten bağımsız, satılabilirlik kararı idempotency
      // SONRASINA taşındı (packInactive).
      const pack = await prisma.packDefinition.findFirst({
        where: {
          OR: [
            { appleProductId: command.packProductId },
            { googleProductId: command.packProductId },
          ],
        },
      });
      if (!pack) throw new HttpError(404, 'Pack not found');
      packInactive = !pack.active;
      // Pencere yalnız pencereli paketlerde sorulur: diğerlerinde tek bir
      // fazladan sorgu bile doğmaz.
      if (pack.founderWindowHours != null) {
        const alici = await prisma.user.findUnique({
          where: { id: command.userId },
          select: { createdAt: true },
        });
        packWindowClosed = alici
          ? founderPenceresiKapandiMi(pack.founderWindowHours, alici.createdAt, new Date())
          : false;
      }
      providerProductId =
        command.provider === PaymentProvider.APPLE ? pack.appleProductId : pack.googleProductId;
      transactionPayload = {
        type: PurchaseType.PACK,
        packId: pack.id,
        packKey: pack.key,
        gold: pack.gold,
        items: (pack.itemsJson as PackTransactionPayload['items'] | null) ?? [],
      };
    } else {
      const topup = await getTopUp(command.topupId);
      resolvedTopupId = topup.id;
      providerProductId =
        command.provider === PaymentProvider.APPLE ? topup.appleProductId : topup.googleProductId;

      // GOLD currency ise item ID'sini bul
      let goldItemId: string | undefined;
      if (topup.currency === 'GOLD') {
        const goldItem = await prisma.item.findUnique({
          where: { itemCode: 'GOLD' },
          select: { id: true },
        });
        if (!goldItem) {
          throw new HttpError(500, 'GOLD item not found in database');
        }
        goldItemId = goldItem.id;
      }

      transactionPayload = {
        type: PurchaseType.TOPUP,
        amount: topup.amount,
        currency: topup.currency,
        itemId: goldItemId,
      };
    }
    // D1 — ÖDEME ÖNCESİ TESLİM EDİLEBİLİRLİK KAPISI (PARA_YOLU_KALKANI §3d):
    // ihlal kümesindeki ürün için Apple/Google doğrulaması HİÇ ÇAĞRILMAZ.
    // H4 senaryosu "para alındı, sonra 404" değil "hiç teklif edilmedi" olur.
    // 410 BİLEREK (409 DEĞİL): istemci 409'u "zaten işlendi" sayıp
    // transaction'ı finish ediyor — 410'da işlem kuyrukta YAŞAR, katalog
    // düzelince aynı kuyruk teslimi tamamlar (parası alınmış ürün kaybolmaz).
    //
    // 🔴 KAPI ÜRÜNE BAKIYORDU, YÜZEYE BAKMIYORDU (2026-08-20).
    // Kalkan DÖRT engel kümesi üretiyor ama bu kapı yalnız `blockedProductIds`i
    // okuyordu; `isCaravanItemBlocked` ve `isTopupBlocked` **tüm kod tabanında
    // SIFIR çağrıya** sahipti (src + tests). Yani kalkan bir yüzeyi "satılamaz"
    // diye işaretliyor, dışa bir kapı da açıyor ve o kapıyı kimse çalmıyordu.
    //
    // Boşluk teorik değil — kalkanın kendi kurallarından biri tam buraya
    // düşüyor: caravan item'ın ÜRÜNÜ ACTIVE olabilir ama TESLİM EDİLECEK ITEM
    // aktif olmayabilir (`c.item.status !== 'ACTIVE'` → ÖLÜ_BUTON). O vaka
    // `blockedCaravanItemIds`e yazılır, `blockedProductIds`e YAZILMAZ →
    // `isProductBlocked` false döner → **para alınır, teslim edilecek şey
    // yoktur.** Kalkanın gördüğü ama durduramadığı vaka tam olarak budur.
    //
    // ⚠ Aynı 410 sözleşmesi: işlem kuyrukta YAŞAR (409 değil), katalog
    // düzelince aynı kuyruk teslimi tamamlar.
    const bloklananYuzey =
      (resolvedCaravanItemId && isCaravanItemBlocked(resolvedCaravanItemId) && 'caravanItem') ||
      (recoveredTopupId && isTopupBlocked(recoveredTopupId) && 'topUp') ||
      (resolvedTopupId && isTopupBlocked(resolvedTopupId) && 'topUp') ||
      null;
    if ((providerProductId && isProductBlocked(providerProductId)) || bloklananYuzey) {
      logger.warn('purchase.blocked.pre_payment', {
        providerProductId,
        surface: bloklananYuzey ?? 'product',
        caravanItemId: resolvedCaravanItemId,
        topupId: recoveredTopupId ?? resolvedTopupId,
      });
      throw new HttpError(
        410,
        'Product is not deliverable right now',
        undefined,
        'PRODUCT_NOT_DELIVERABLE',
      );
    }
    const validationResult = await storeProviderService.validate({
      provider: command.provider,
      token: command.receipt,
      productId: providerProductId,
    });
    if (!validationResult.success || !validationResult.isValid) {
      // Server-side full detay log, client'a sadece kısa mesaj.
      logger.warn('purchase.validation.failed', {
        provider: command.provider,
        transactionId: validationResult.transactionId,
        validationError: validationResult.error,
      });
      throw new HttpError(
        400,
        'Purchase validation failed',
        {
          provider: command.provider,
          transactionId: validationResult.transactionId,
        },
        'PURCHASE_VALIDATION_ERROR',
      );
    }

    // ---- Integrity: doğrulanmış productId, iddia edilen ürünle eşleşmeli ----
    // Apple/Google'ın imzalı transaction'ından dönen gerçek productId, client'ın
    // satın aldığını iddia ettiği ürünle (providerProductId) AYNI olmalı. Yoksa
    // ucuz bir gerçek makbuzla pahalı ürün talep edilebilir (fraud grant).
    // productId boşsa (adapter sağlayamadıysa) atlanır — Apple imzalı payload'da hep dolu.
    if (validationResult.productId && validationResult.productId !== providerProductId) {
      logger.error('purchase.integrity.productMismatch', {
        expected: providerProductId,
        received: validationResult.productId,
        transactionId: validationResult.transactionId,
      });
      throw new HttpError(
        400,
        'Purchase validation failed',
        {
          provider: command.provider,
          transactionId: validationResult.transactionId,
        },
        'PURCHASE_VALIDATION_ERROR',
      );
    }

    // ---- Integrity: işlem GERÇEKTEN bu hesabın mı (G-2) ----
    //
    // 🔴 KUSUR: `appAccountToken` hiç okunmuyordu. İstemci StoreKit'te bunu
    // satın alma anında kendi kimliğine set eder ve Apple İMZALI yükte geri
    // verir; sunucu ise satın almayı ÇAĞIRANIN hesabına bağlıyordu. Geçerli
    // bir `transactionId` ele geçiren biri (paylaşılmış cihaz · sızmış makbuz)
    // onu kendi hesabından bildirip ürünü sahipleniyordu.
    // `@@unique(provider, transactionId)` yalnız İKİNCİ talebi durdurur —
    // yani hırsız önce davranırsa KAZANIR.
    //
    // ⚠ VE ZORUNLU KILINMADI, ÇÜNKÜ İSTEMCİ HENÜZ GÖNDERMİYOR: alan boşsa
    // kapı REDDETMEZ, ayırt edici bir satırla ÖLÇER. Zorunlu kılmak bugünkü
    // her satın almayı kırardı (T9: iOS bozulmaz). Sayı, iOS yarısı indikten
    // sonra kapının sıkılaştırılabileceği ANI verir — tahminle değil ölçümle.
    if (validationResult.appAccountToken) {
      // 21.301: jeton Firebase uid'nin KENDİSİ değil, ondan türetilen UUID'dir
      // (Apple UUID ister). Ham karşılaştırma iOS alanı gönderdiği an HER
      // satın almayı 403'lerdi.
      if (!jetonBuHesabinMi(validationResult.appAccountToken, command.userId)) {
        logger.error('purchase.integrity.ownerMismatch', {
          transactionId: validationResult.transactionId,
          claimedBy: command.userId,
          // ⚠ Gerçek sahip kimliği loglanmaz — başka bir oyuncunun kimliğidir.
          tokenPresent: true,
        });
        throw new HttpError(
          403,
          'Purchase does not belong to this account',
          { transactionId: validationResult.transactionId },
          'PURCHASE_OWNER_MISMATCH',
        );
      }
    } else {
      // Ölçüm: kaç satın alma BAĞSIZ geliyor. Sıfıra indiği gün kapı
      // zorunlu kılınabilir.
      logger.warn('purchase.integrity.ownerUnbound', {
        provider: command.provider,
        transactionId: validationResult.transactionId,
      });
    }

    // ---- Idempotency + integrity check ----
    // (provider, transactionId) Purchase tablosunda @@unique — aynı transaction iki kez credit olmasın.
    // Schema constraint DB seviyesinde koruma, bu katman hatasız UX + consume retry sağlıyor.
    const existingPurchase = await prisma.purchase.findUnique({
      where: {
        provider_transactionId: {
          provider: command.provider,
          transactionId: validationResult.transactionId,
        },
      },
    });

    if (existingPurchase) {
      if (existingPurchase.userId !== command.userId) {
        // Aynı Apple/Google transactionId başka bir kullanıcı hesabı altında zaten işlenmiş.
        // Hak sahipliği çakışması — integrity hatası, 409.
        logger.error('purchase.integrity.userMismatch', {
          transactionId: validationResult.transactionId,
          existingUserId: existingPurchase.userId,
          attemptedUserId: command.userId,
        });
        throw new HttpError(
          409,
          'This transaction has already been processed under a different account',
          {
            provider: command.provider,
            transactionId: validationResult.transactionId,
          },
          'TRANSACTION_ALREADY_CLAIMED',
        );
      }

      // ═══ 🔴 O-4 · GERİ ALINMIŞ SATIN ALMA "ZATEN SENİN" DEĞİLDİR ═════════
      //
      // Bu dal `existingPurchase.status`u HİÇ okumadan `delivered: false`
      // dönüyordu. İstemci tarafındaki eşleme (`PurchaseService.swift`:
      // `delivered ? .delivered : .alreadyOwned`) bunu **sahiplik** sayıyor
      // ve oyuncuya yeşil onaylı bir tost basıyor:
      //     "Already yours — This pack is on your account, nothing was charged."
      // Satır **REFUNDED** ise o cümlenin İKİ yarısı da yalan: paket hesapta
      // DEĞİL (clawback geri aldı) ve ücret alınıp iade EDİLDİ.
      //
      // ⚠ Çözüm hata FIRLATMAK DEĞİL: istemci transaction'ı finish etmezse
      // Apple sonsuza dek yeniden dener (O-3'ün birebir kusuru). Yanıt 200
      // kalır, `delivered` false kalır — değişen şey, gerçeğin ARTIK TEK
      // ALANDAN okunabilir olması ve sunucunun bunu ayrı loglaması.
      const geriAlinmis =
        existingPurchase.status === PurchaseStatus.REFUNDED ||
        existingPurchase.status === PurchaseStatus.CANCELED;

      logger.info(geriAlinmis ? 'purchase.idempotent.reversed' : 'purchase.idempotent.hit', {
        transactionId: validationResult.transactionId,
        existingPurchaseId: existingPurchase.id,
        userId: existingPurchase.userId,
        status: existingPurchase.status,
      });

      if (geriAlinmis) {
        // Consume TEKRARI YAPILMAZ: geri alınmış bir satın almayı provider'da
        // "tüketmek" hiçbir hakkı geri getirmez, yalnız durumu bulanıklaştırır.
        return { ...existingPurchase, delivered: false };
      }

      // Önceki seansta consume başarısız olmuş olabilir — tekrar dener (provider'lar idempotent).
      try {
        await storeProviderService.consume(command.provider, command.receipt, providerProductId);
        logger.info('purchase.consume.retry.success', {
          transactionId: validationResult.transactionId,
        });
      } catch (consumeError) {
        logger.error('purchase.consume.retry.failed', {
          error: consumeError,
          transactionId: validationResult.transactionId,
        });
      }

      // TESLİM BAYRAĞI (2026-08-12): bu dal HİÇBİR ŞEY VERMEZ — grant zaten
      // uygulanmıştı. İstemci bunu bilmeden koşulsuz "PACK SECURED" töreni
      // oynatıyor ve içerik listesini yeniden basıyordu; yani oyuncuya
      // verilmemiş bir şey verilmiş gibi gösteriliyordu. Abonelik yolu bu
      // ayrımı ZATEN doğru yapıyor (`SubscriptionGrantOutcome.nothingGranted`).
      return { ...existingPurchase, delivered: false };
    }

    // ═══ 🔴 TEK SEFERLİK PAKET TEKRAR İNDİRİLİNCE İKİNCİ KEZ VERİLMEZ ════════
    //     (2026-09-18 · 21.300 · Reader, TestFlight 393)
    //
    // Reader: *"starter pack aldım … owned olmadı … tekrar aldım … sürekli
    // alabiliyorum."* Canlı ölçüm (salt okur, tools/prod-yaz/tek-seferlik-oku.js):
    // starter_499 iki kez COMPLETED + teslim edildi — iki satır da AYNI
    // originalTransactionId'ye bağlı. Tek seferlik (NON_CONSUMABLE) bir ürünü
    // yeniden "alınca" Apple PARA ALMAZ, eski hakkı YENİ bir transactionId ile
    // yeniden verir. Yukarıdaki kapı yalnız transactionId'ye bakıyordu ⇒ her
    // tekrar indirme YENİ SATIŞ sayılıp paket yeniden grant ediliyordu: tek
    // seferlik paketi bir kez ödeyip sınırsız kez doldurmak.
    // ([[feedback_idempotency_kapsami]]: anahtar SATIR başınaydı, korunması
    //  gereken KULLANICI başına hak.)
    //
    // KURAL: ilk işlem ≠ bu işlem (yani bu bir tekrar/geri yükleme) VE bu
    // oyuncu o ilk işlemi ZATEN teslim almış ⇒ hiçbir şey verilmez, mevcut
    // satır `delivered: false` ile döner (istemci "zaten senin" der ve işlemi
    // kapatır — Apple sonsuza dek yeniden denemez).
    //
    // ⚠ NEDEN YALNIZ PACK: tekrar alınabilir üründe her alımın kendi ilk işlemi
    //   vardır (ilk = işlem), yani bu dal oraya zaten düşmez. Ama abonelik
    //   YENİLEMESİ de "ilk ≠ işlem" şeklindedir ve HER ay verilmelidir — kural
    //   genelleşseydi yenilemeler sessizce kesilirdi. Paketler bu oyunda
    //   tek seferliktir (ASC: 7/7 paket NON_CONSUMABLE, kapi:asc 2026-09-18).
    //
    // ⚠ NEDEN userId FİLTRESİ: aynı Apple ID'nin hakkı BAŞKA bir oyun hesabına
    //   ilk kez geri yüklenebilir (hesap değiştiren oyuncu) — o hak burada
    //   KESİLMEZ; hesaplar arası sahiplik yukarıdaki appAccountToken kapısının
    //   işidir.
    const ilkIslem = validationResult.originalTransactionId;
    if (
      transactionPayload.type === PurchaseType.PACK &&
      ilkIslem &&
      ilkIslem !== validationResult.transactionId
    ) {
      const oncekiHak = await prisma.purchase.findFirst({
        where: {
          provider: command.provider,
          originalTransactionId: ilkIslem,
          userId: command.userId,
        },
        orderBy: { createdAt: 'asc' },
      });
      if (oncekiHak) {
        logger.info('purchase.pack.redownload.noRegrant', {
          transactionId: validationResult.transactionId,
          originalTransactionId: ilkIslem,
          existingPurchaseId: oncekiHak.id,
          status: oncekiHak.status,
        });
        return { ...oncekiHak, delivered: false };
      }
    }

    // Paket satıştan kalkmışsa YENİ satış kabul edilmez. Buraya ancak mevcut
    // Purchase satırı OLMAYAN bir istek düşer (restore yukarıda döndü).
    // 410 bilinçli — D1 kapısıyla aynı sözleşme: istemci transaction'ı
    // finish etmez, katalog düzelirse aynı kuyruk teslimi tamamlar.
    if (packInactive) {
      throw new HttpError(
        410,
        'Product is not deliverable right now',
        undefined,
        'PRODUCT_NOT_DELIVERABLE',
      );
    }

    // Pencere kapandıysa YENİ satış kabul edilmez. Buraya da ancak mevcut
    // Purchase satırı OLMAYAN bir istek düşer (restore yukarıda döndü).
    //
    // ⚠ YENİ HATA KODU İCAT EDİLMEDİ: `ErrorCode` birleşimine bir üye eklemek
    //   ve iOS'un bilmediği bir kodu göndermek, bu turda ölçülmemiş bir risk.
    //   Sözleşme aynı (410 · PRODUCT_NOT_DELIVERABLE); ayrım LOG'da yaşıyor ve
    //   ölçülebilir. Kod ayrımı iOS yarısı ölçüldükten sonra açılır.
    if (packWindowClosed) {
      logger.warn('purchase.founderWindow.closed', {
        userId: command.userId,
        productId: providerProductId,
      });
      throw new HttpError(
        410,
        'Product is not deliverable right now',
        undefined,
        'PRODUCT_NOT_DELIVERABLE',
      );
    }

    // KRİTİK FIX (denetim 2026-07-19): PACK komutundaki `packProductId`
    // Purchase modelinde kolon DEĞİL — spread ile Prisma create'ine sızınca
    // PrismaClientValidationError fırlıyor ve founder/pack satın alması
    // uçtan uca KIRILIYORDU (faz1 testi yalnız fasadı test ediyordu).
    // packProductId düşürülür; yerine PackDefinition köprüsü packId yazılır
    // (velocity hesabı + pack-spesifik non-consumable kontrolü de buna dayanır).
    const { packProductId: _packProductId, ...commandForCreate } = command as PurchaseCommand & {
      packProductId?: string;
    };
    const fullPurchaseData = {
      ...commandForCreate,
      ...(transactionPayload.type === PurchaseType.PACK
        ? { packId: transactionPayload.packId }
        : {}),
      // T0-5 — ITEM yolunda FK'ya HAM istek değeri değil, doğrulamanın
      // ÇÖZDÜĞÜ CaravanItem UUID'si yazılır. İstemci Apple ürün dizesi
      // gönderdiyse (fallback yolu) ham değer FK'yı P2003 ile patlatır —
      // hem de ödeme kabul edildikten sonra. Gerçeği istek değil, çözüm söyler.
      ...(transactionPayload.type === PurchaseType.ITEM && resolvedCaravanItemId
        ? { caravanItemId: resolvedCaravanItemId }
        : {}),

      transactionId: validationResult.transactionId,
      originalTransactionId: validationResult.originalTransactionId ?? null,
    };

    // TOPUP kurtarması: satır GERÇEĞİ söyler — type TOPUP + topupId UUID;
    // ham Apple dizesi (caravanItemId alanında geldi) FK'ya SIZMAZ (alan hiç
    // kurulmaz; T0-5 ile aynı ilke). Union'ı bozmamak için AÇIK kurulum.
    const purchaseData = recoveredTopupId
      ? {
          userId: command.userId,
          provider: command.provider,
          receipt: command.receipt,
          type: 'TOPUP' as const,
          topupId: recoveredTopupId,
          transactionId: validationResult.transactionId,
          originalTransactionId: validationResult.originalTransactionId ?? null,
        }
      : fullPurchaseData;

    // 🔴 BOŞ DİZE SENTINEL'İ SÖKÜLDÜ — `?? ''` → `?? null` (2026-08-29, §O-6).
    //
    // Apple/Google bir "original" vermezse eskiden BOŞ DİZE yazılıyordu.
    // Kolon zaten nullable; boş dize bir DEĞER gibi davranır ve eşleşir:
    // `where: { originalTransactionId: '' }` sorgusu, sentinel taşıyan TÜM
    // satırları tek kovaya toplar. `null` ise hiçbir eşitlikle eşleşmez —
    // "bilinmiyor"un doğru gösterimi budur.
    //
    // ⚠ GEÇMİŞ SATIRLAR: bugüne kadar yazılmış `''` değerleri DURUYOR. Bu bir
    // PROD VERİ göçüdür ve Reader onayı ister; okuma tarafı o yüzden ayrıca
    // savunuluyor (`satinAlmaBul` boş adayı hiç sormaz).

    // Ö-2 — fiyat, yazımdan HEMEN ÖNCE ve transaction'ın DIŞINDA çözülür:
    // gelir kaydı için gerekli ama TESLİMAT için değil. İçeride çözülseydi
    // katalogda çözülemeyen bir fiyat, parası çoktan alınmış bir teslimatı
    // geri alabilirdi — fiyat bilinmemesi teslimatı asla engellememeli.
    const priceUsd = await resolvePurchasePriceUsd(providerProductId);

    let purchase;
    try {
      purchase = await _processPurchaseTransaction(
        { ...purchaseData, priceUsd, isTest: validationResult.isTest ?? null },
        transactionPayload,
      );
    } catch (createError) {
      // Race condition: pre-check'ten sonra paralel bir istek aynı transaction için kayıt oluşturdu.
      // @@unique([provider, transactionId]) sayesinde P2002 geldi, prismaProblems 409'a çevirdi.
      const isAlreadyExists =
        createError instanceof HttpError && createError.code === ErrorCode.ENTITY_ALREADY_EXISTS;

      if (isAlreadyExists) {
        const winner = await prisma.purchase.findUnique({
          where: {
            provider_transactionId: {
              provider: command.provider,
              transactionId: validationResult.transactionId,
            },
          },
        });
        if (winner && winner.userId === command.userId) {
          // 🪞 İKİZ DAL — O-4 kuralı BURADA DA geçerli ([[feedback_ikiz_ekran]]).
          // Tek yerde kapatılan kusur ikizinde yaşar: yarışı kaybeden istek
          // de aynı satırı okur ve o satır REFUNDED olabilir.
          const kazananGeriAlinmis =
            winner.status === PurchaseStatus.REFUNDED ||
            winner.status === PurchaseStatus.CANCELED;
          logger.info(
            kazananGeriAlinmis ? 'purchase.idempotent.race_reversed' : 'purchase.idempotent.race',
            {
              transactionId: validationResult.transactionId,
              winnerPurchaseId: winner.id,
              status: winner.status,
            },
          );
          // Yarışı KARŞI istek kazandı ve grant'ı O uyguladı — bu istek
          // hiçbir şey teslim etmedi. İki tören oynamaz.
          return { ...winner, delivered: false };
        }
      }
      // 🔴 "PARA ALINDI, ÜRÜN YOK" ANI — TEK İZ BURADA DOĞAR (2026-08-21).
      //
      // Buraya gelindiyse Apple doğrulaması BAŞARILI olmuştur (yukarıda
      // kontrol edildi), yani PARA ALINMIŞTIR. Ama `$transaction` geri
      // alındığı için `Purchase` satırı YAZILMADI: destek talebi geldiğinde
      // eşleştirilecek bir kayıt yok, iade kararı verilemez, kaç kişinin
      // başına geldiği SAYILAMAZ.
      //
      // Kayıt BİLEREK transaction DIŞINDA: içinde olsaydı aynı geri alma onu
      // da silerdi ve iz yine kalmazdı.
      //
      // ⚠ İNCIDENT YAZIMI ASIL HATAYI GÖLGELEMEZ: kendi hatası yutulur ve
      // ayrıca loglanır. Bir kayıt tutma girişiminin başarısızlığı, oyuncuya
      // dönecek olan gerçek hatanın yerine geçemez.
      await prisma.purchaseIncident
        .create({
          data: {
            userId: command.userId,
            provider: command.provider,
            transactionId: validationResult.transactionId,
            originalTransactionId: validationResult.originalTransactionId ?? null,
            productRef: providerProductId,
            stage: 'grant_failed',
            errorCode:
              createError instanceof HttpError ? String(createError.code ?? '') : null,
            errorMessage:
              createError instanceof Error ? createError.message.slice(0, 2000) : String(createError),
            // Ne verilecekti — telafi bu alandan okunur.
            payloadJson: transactionPayload as unknown as Prisma.InputJsonValue,
          },
        })
        .catch(incidentError => {
          logger.error('purchase.incident.write_failed', {
            transactionId: validationResult.transactionId,
            userId: command.userId,
            why: 'Olay kaydı yazılamadı — asıl hata yine de fırlatılıyor.',
            error: incidentError instanceof Error ? incidentError.message : String(incidentError),
          });
        });

      logger.error('purchase.grant.failed_after_payment', {
        transactionId: validationResult.transactionId,
        userId: command.userId,
        productId: providerProductId,
        stage: 'grant_failed',
      });

      throw createError;
    }

    try {
      await storeProviderService.consume(command.provider, command.receipt, providerProductId);
      logger.info('purchase.consume.success', { transactionId: validationResult.transactionId });
    } catch (consumeError) {
      logger.error('purchase.consume.failed', {
        error: consumeError,
        receipt: command.receipt,
      });
    }
    // Tek GERÇEK teslim dalı — tören yalnız burada hak edilir.
    return { ...purchase, delivered: true };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'Purchase');
  }
};

const _processPurchaseTransaction = async (
  data: FullPurchaseData,
  payload: TransactionPayload,
) => {
  try {
    const result = await prisma.$transaction(async tx => {
      const purchase = await tx.purchase.create({
        data: {
          ...data,
          status: PurchaseStatus.COMPLETED,
          processedAt: new Date(),
          validatedAt: new Date(),
        },
      });

      if (payload.type === PurchaseType.ITEM) {
        // 🔴 GERÇEK PARA — köken AÇIKÇA `PURCHASE`. Bu satır kökeni hiç
        // yazmıyordu ve şema varsayılanı `EARNED`di: nakitle alınan nesne
        // Gold rayında SATILABİLİYORDU (2026-09-07 ölçümü).
        await addItemToUser(tx, data.userId, payload.itemId, 0, 'PURCHASE', 'PURCHASED_CASH');
      } else if (payload.type === PurchaseType.PACK) {
        // FAZ-1 — çok-içerik grant tek kapıdan: EconomyService fasadı
        // (EconomyMutation idempotency + audit; kind/source KPI kırılımı).
        await applyMutationTx(tx, {
          userId: data.userId,
          kind: 'IAP_GRANT',
          source: 'IAP',
          deltaGold: payload.gold,
          items: payload.items,
          // Köken (`PURCHASE`) fasadda `source: 'IAP'`tan doğar; kazanım izi
          // BİLENDEN gelir — tekil ITEM dalıyla aynı: gerçek para.
          acquisition: 'PURCHASED_CASH',
          idempotencyKey: `iap:${data.provider}:${data.transactionId}`,
          refId: purchase.id,
          description: `Pack grant: ${payload.packKey}`,
        });
        logger.info('purchase.pack.granted', {
          userId: data.userId,
          packKey: payload.packKey,
          gold: payload.gold,
          items: payload.items.length,
        });
        // FAZ-3 köprüsü: paket bir sezon premium-pass'i ise premium şeridi aç
        // (idempotent; sezon paketi değilse sessiz no-op — normal paketler
        // etkilenmez). P1X vermez; yalnız premium erişimini açar.
        await grantSeasonPremiumByPackKey(tx, data.userId, payload.packKey, data.transactionId);
      } else if (payload.type === PurchaseType.TOPUP) {
        // GOLD currency ise UserItem olarak ekle, değilse memoryCore'a deposit et
        if (payload.currency === 'GOLD' && payload.itemId) {
          // GOLD topup — nakitle gelir AMA `store.item.service.ts` GOLD'un
          // listelenmesini ZATEN mutlak yasaklıyor, yani ray oradan geçmiyor.
          // Yine de köken DOĞRU yazılır: alan ileride başka bir kural
          // tarafından okunacak ve o zaman yalan söylememeli.
          await addItemToUserWithQuantity(
            tx,
            data.userId,
            payload.itemId,
            payload.amount.toNumber(),
            0,
            'PURCHASE',
            'UNKNOWN',
          );
          logger.info('purchase.gold.added', {
            userId: data.userId,
            amount: payload.amount.toString(),
          });
        } else {
          // 🔴 P1X SIZINTI KAPISI (2026-08-16) — bu dal ESKİDEN sessizce
          // `depositFunds` çağırıyordu: yani GOLD olmayan (ya da itemId'si
          // eksik, yanlış yapılandırılmış) bir TOPUP, GERÇEK PARAYLA P1X
          // yatırıyordu. Bu, oyunun kanonik hükmünü ("P1X is earned
          // exclusively through gameplay — cannot be purchased") ve App
          // Store disclaimer'ını doğrudan çiğner; satılamaz para birimini
          // satılabilir yapar.
          //
          // Canlı katalog bugün temiz (3 TOPUP, üçü de GOLD — 2026-08-16
          // prod sorgusuyla doğrulandı), yani bu dal fiilen ölüydü; ama tek
          // bir yanlış seed satırı onu canlandırırdı ve kimse fark etmezdi.
          // Sessiz sızıntı yerine GÜRÜLTÜLÜ RET: yanlış yapılandırma
          // ödemeyi durdurur, para alınmaz, log ile görünür olur.
          logger.error('purchase.topup.rejected.nonGold', {
            userId: data.userId,
            currency: payload.currency,
            hasItemId: Boolean(payload.itemId),
          });
          throw new HttpError(
            410,
            'Product is not deliverable right now',
            undefined,
            'PRODUCT_NOT_DELIVERABLE',
          );
        }
      } else {
        // 🔴 TÜKENMİŞLİK DALI — burası DERLEME ZAMANI bir iddiadır.
        //
        // Yukarıdaki zincir `if/else if` ile yazılı ve bu dosyada HİÇ `switch`
        // yok; yani dördüncü bir `PurchaseType` eklendiğinde zincir hiçbir
        // dala uymaz, `else` de olmadığı için **sessizce hiçbir şey yapmazdı**:
        // `purchase` COMPLETED yazılır, hiçbir şey teslim edilmez. Yanlışın
        // şekli doğrununkiyle aynı olurdu — ne test kırılır ne log yanar
        // ([[feedback_vakum_basari]]).
        //
        // `never` ataması bunu imkânsız kılar: yeni bir tip eklenip burada
        // ele alınmazsa `payload` artık `never` değildir ve TS2322 verir.
        // Aşağıdaki throw ise o dalın RUNTIME güvenlik ağı — ulaşılamaz
        // olduğu derleyiciyle kanıtlı, ama sessiz kalmaktansa gürültülü
        // reddeder ve transaction'ı geri sarar (COMPLETED satırı doğmaz).
        const _tukenmemisTeslimTipi: never = payload;
        logger.error('purchase.deliver.unhandledType', {
          userId: data.userId,
          type: (_tukenmemisTeslimTipi as { type?: string })?.type,
        });
        throw new HttpError(
          410,
          'Product is not deliverable right now',
          undefined,
          'PRODUCT_NOT_DELIVERABLE',
        );
      }

      return purchase;
    });
    logger.info('processPurchase.success', { data });

    // FAZ-5 (VIP) — VipPoints birikimi: TX DIŞI fire-and-forget (purchase
    // atomikliğine sıfır risk; idempotent VipPointsLedger[source,refId]).
    // points ≈ harcama (Gold proxy). VipPoints prestij — harcanamaz.
    let vipPoints = 0;
    let vipSource = '';
    if (payload.type === PurchaseType.PACK) {
      vipPoints = payload.gold;
      vipSource = 'PACK';
    } else if (payload.type === PurchaseType.TOPUP && payload.currency === 'GOLD') {
      vipPoints = payload.amount.toNumber();
      vipSource = 'TOPUP';
    }
    if (vipPoints > 0) {
      void accrueVipPoints(data.userId, vipPoints, vipSource, `${data.provider}:${data.transactionId}`);
    }

    return result;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'Purchase');
  }
};

export const getAllPurchases = async (req: ListItemRequest) => {
  try {
    ensurePermission('purchase/QUERY', { allowRoles: ['ADMIN', 'USER'] });
    const { query, cursor, limit, sort } = req.query;
    const isAdmin = hasRole('ADMIN');
    logger.debug('purchase.getAll.start', { query, cursor, limit, sort });
    const where = {
      ...(isAdmin ? buildWhere({ query }) : { userId: getSecureContext()?.userId }),
    };
    const orderBy = buildOrderBy(sort, PURCHASE_SORT_CFG, PURCHASE_CURSOR_DEFAULTS);
    const take = Math.max(1, Math.min(Number(limit ?? 20), 100));
    const result = await listWithCursorKeyset({
      prismaFindMany: prisma.purchase.findMany,
      sortCfg: PURCHASE_SORT_CFG,
      cursorDefaults: PURCHASE_CURSOR_DEFAULTS,
      where,
      orderByRaw: orderBy,
      cursor: cursor ? String(cursor) : undefined,
      limit: take,
    });
    logger.info('purchase.getAll.success.cursor', { result });
    return result;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'Purchase');
  }
};
