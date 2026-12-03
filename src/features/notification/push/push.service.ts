import { DeliveryStatus } from '@prisma/client';
import logger, { maskSecret } from '../../../core/config/logger';
import {
  FcmMessage,
  FcmResponse,
  sendPushNotificationBatch,
} from '../../../core/firebase/push.service';
import prisma from '../../../core/config/db';
import { DeliveryWithToken } from './push.type';

const BATCH_SIZE = 100;

/**
 * KESİN ÖLÜ-JETON KODLARI — cihaz jetonu YALNIZ bunlarda silinir (2026-12-03).
 *
 * Silme geri alınamaz ve oyuncuya söylenmez: `createOrRefreshDeviceToken`
 * yeni jeton kaydında oyuncunun öbür jetonlarını kapatır, yani silinen jeton
 * çoğu zaman oyuncunun TEK push hattıdır — oyun jetonu yeniden kaydedene
 * dek ona hiçbir push gitmez. Bu yüzden bu bir İZİN listesidir:
 * yalnız "jetonun kendisi öldü" diyen kod siler; geri kalan HER kod
 * (bilinmeyen, SDK'da ileride doğacak olanlar dahil) jetona dokunmaz.
 *
 * Kod adları firebase-admin 13.6.0'dan okundu (`lib/utils/error.js` ›
 * MESSAGING_SERVER_TO_CLIENT_CODE + MessagingClientErrorCode; `messaging/`
 * ön eki PrefixedFirebaseError'dan):
 *   registration-token-not-registered ← FCM v1 UNREGISTERED · NOT_FOUND (eski NotRegistered)
 *   invalid-registration-token        ← eski InvalidRegistration (jetonun BİÇİMİ bozuk)
 *
 * Geçersiz-argüman kodu BİLEREK yok (aşağıda BELIRSIZ_KOD): FCM v1
 * INVALID_ARGUMENT bozuk jeton için de bozuk YÜK için de (ayrılmış veri
 * anahtarı, boyut sınırı …) aynı kodla döner ve SDK ikisini ayıran bir alan
 * taşımaz — hata nesnesi yalnız code + message; ham sunucu cevabı
 * (`details`) çeviride atılır. Bozuk bir yük sağlam jetonu sildiriyordu →
 * oyuncu push'tan SESSİZCE kopuyordu (Doctrine/RAPOR-PUSH-SABLON-2026-12-03.md §8).
 * Bedeli: biçimi gerçekten bozuk bir jeton artık silinmez, her push'ta
 * yeniden düşer — o jeton zaten hiçbir push taşımıyordu; kayıp yok, boşa
 * bir FCM çağrısı + bir uyarı satırı var.
 * Nöbet: tests/notification/push-jeton-sessiz-kayip.test.ts
 */
const KESIN_OLU_JETON_KODLARI: ReadonlySet<string> = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);

/** Yük mü jeton mu bozuk, SDK'dan anlaşılamayan kod — jeton KORUNUR, olay sayılır. */
const BELIRSIZ_KOD = 'messaging/invalid-argument';

/** Teslim kaydının şablon anahtarı (TH-6: `dataJson.templateKey`); yoksa null. */
const sablonAnahtari = (dataJson: unknown): string | null => {
  if (dataJson === null || typeof dataJson !== 'object' || Array.isArray(dataJson)) return null;
  const anahtar = (dataJson as Record<string, unknown>).templateKey;
  return typeof anahtar === 'string' ? anahtar : null;
};

export const processPushBatch = async (): Promise<number> => {
  let deliveries: DeliveryWithToken[] = [];
  try {
    deliveries = await claimDeliveries();

    if (deliveries.length === 0) {
      return 0;
    }

    const pushableDeliveries = deliveries.filter(d => d.token && d.token.length > 0);
    const inAppOnlyDeliveries = deliveries.filter(d => !d.token || d.token.length === 0);

    logger.info(`[PushService] Claimed ${deliveries.length} deliveries. Preparing to send...`);

    let fcmResults: FcmResponse[] = [];
    if (pushableDeliveries.length > 0) {
      const messages: FcmMessage[] = pushableDeliveries.map(d => ({
        token: d.token,
        title: d.title,
        body: d.body,
        // HÜKÜM SÜPÜRMESİ (2026-08-09): deepLink FCM data'ya HİÇ konmuyordu —
        // şablonların vaat ettiği varış (terminal/pro/store) cihaza ulaşmıyor,
        // her push tap'i app köküne düşüyordu. iOS tarafı PushDeepLinkRouter
        // ile userInfo["deepLink"]'i işler.
        data: {
          ...((d.dataJson as { [key: string]: string }) ?? {}),
          ...(d.deepLink ? { deepLink: d.deepLink } : {}),
        },
      }));

      fcmResults = await sendPushNotificationBatch(messages);

      // 👇 GÜNCELLENEN KISIM BURASI
      await updateDeliveryResults(pushableDeliveries, fcmResults);
    }

    await markInAppDeliveriesAsSent(inAppOnlyDeliveries);
    logger.info(`[PushService] Successfully processed ${deliveries.length} deliveries.`);
    return deliveries.length;
  } catch (error) {
    logger.error('[PushService] Critical error during batch processing', { error });
    if (deliveries.length > 0) {
      await requeueFailedBatch(deliveries.map(d => d.id));
    }
    return 0;
  }
};

/**
 * Atomik olarak 'QUEUED' olan X kaydı bulur, 'SENDING'e çeker.
 */
const claimDeliveries = async (): Promise<DeliveryWithToken[]> => {
  return prisma.$transaction(async tx => {
    const candidates = await tx.notificationDelivery.findMany({
      where: { status: DeliveryStatus.QUEUED },
      take: BATCH_SIZE,
      orderBy: { queuedAt: 'asc' },
      select: { id: true, deviceToken: { select: { token: true } } },
    });

    if (candidates.length === 0) {
      return [];
    }
    const ids = candidates.map(c => c.id);

    await tx.notificationDelivery.updateMany({
      where: {
        id: { in: ids },
        status: DeliveryStatus.QUEUED,
      },
      data: { status: DeliveryStatus.SENDING },
    });

    const deliveries = await tx.notificationDelivery.findMany({
      where: {
        id: { in: ids },
        status: DeliveryStatus.SENDING,
      },
      orderBy: { queuedAt: 'asc' },
      include: {
        deviceToken: { select: { token: true } },
      },
    });
    return deliveries.map(d => ({
      token: d.deviceToken?.token ?? '',
      ...d,
    }));
  });
};

/**
 * FCM'den gelen cevapları veritabanına yazar.
 * Push gitmese bile SENT olarak işaretler (hata kodu kayıtta kalır);
 * jetonu YALNIZ kesin ölü-jeton kodunda siler (KESIN_OLU_JETON_KODLARI).
 */
const updateDeliveryResults = async (
  deliveries: DeliveryWithToken[],
  fcmResults: FcmResponse[],
) => {
  const promises: any[] = [];

  // Toplu silinecek tokenları burada biriktirebiliriz ama
  // transaction bütünlüğü için promise array içine gömmek daha güvenli.

  for (let i = 0; i < deliveries.length; i++) {
    const delivery = deliveries[i];
    const result = fcmResults[i];

    if (result.success) {
      // ✅ BAŞARILI DURUM
      promises.push(
        prisma.notificationDelivery.update({
          where: { id: delivery.id },
          data: {
            status: DeliveryStatus.SENT,
            sentAt: new Date(),
            providerMsgId: result.messageId,
          },
        }),
      );
    } else {
      // ❌ HATA DURUMU (Ama yine de SENT yapıyoruz)

      const errorCode = result.error?.code || 'unknown';

      // Token ölü mü — yalnız KESİN ölü-jeton kodu (izin listesi; bilinmeyen kod silmez).
      const isDeadToken = KESIN_OLU_JETON_KODLARI.has(errorCode);

      // 1. Bildirimi SENT yap — push başarısız olsa da in-app inbox teslimatı geçerli
      //    (NotificationDelivery çift amaçlı: push + uygulama içi bildirim). Bu kasıtlı.
      //    FIX (audit MEDIUM): hata bilgisi providerMsgId hack'i ('PUSH_FAIL:..') yerine
      //    dedicated errorCode/errorMessage kolonlarına yazılıyor.
      promises.push(
        prisma.notificationDelivery.update({
          where: { id: delivery.id },
          data: {
            status: DeliveryStatus.SENT,
            sentAt: new Date(),
            errorCode,
            errorMessage: result.error?.message ?? null,
          },
        }),
      );

      // 2. Belirsiz kod: jeton KORUNUR (silinmez), olay SAYILIR. Kişi verisi ve
      //    jeton değeri basılmaz — yalnız hangi bildirimin yükü (şablon) ve kod.
      if (errorCode === BELIRSIZ_KOD) {
        logger.warn('push.invalid_argument', {
          templateKey: sablonAnahtari(delivery.dataJson),
          kod: errorCode,
        });
      }

      // 3. Eğer token KESİN ölüyse, veritabanından sil (Temizlik)
      if (isDeadToken && delivery.token) {
        // GÜVENLİK (2026-08-22): burada ham FCM cihaz token'ı MESAJ STRING'İNE
        // interpole ediliyordu (`Removing dead token: ${delivery.token}`) ve
        // application-*.log dosyalarına düz metin düşüyordu. Transport'a eklenen
        // anahtar-tabanlı redaksiyon bu sınıfı GÖREMEZ — sır anahtarın değeri
        // değil, mesajın kendisiydi. Çözüm interpolasyonu SÖKMEK: token META'ya,
        // sha256-ilk-8 parmak iziyle geçer (device.service.ts `mask()` emsali).
        // `tokenHash` adı bilerek seçildi: redaksiyonun sonek muafiyetine (`hash$`)
        // takılır, yani parmak izi kendi korumamız tarafından silinmez.
        logger.warn('[PushService] Removing dead token', {
          tokenHash: maskSecret(delivery.token),
          deliveryId: delivery.id,
          errorCode,
        });
        promises.push(
          prisma.deviceToken.deleteMany({
            where: { token: delivery.token },
          }),
        );
      }
    }
  }

  // Tüm işlemleri paralel olarak çalıştır
  await Promise.all(promises);
};

const requeueFailedBatch = async (ids: string[]) => {
  logger.warn(`[PushService] Re-queuing ${ids.length} deliveries due to processing failure.`);
  await prisma.notificationDelivery.updateMany({
    where: {
      id: { in: ids },
      status: DeliveryStatus.SENDING,
    },
    data: { status: DeliveryStatus.QUEUED },
  });
};

const markInAppDeliveriesAsSent = async (deliveries: DeliveryWithToken[]) => {
  if (deliveries.length === 0) return;
  const ids = deliveries.map(d => d.id);
  await prisma.notificationDelivery.updateMany({
    where: { id: { in: ids } },
    data: {
      status: DeliveryStatus.SENT,
      sentAt: new Date(),
      providerMsgId: 'IN_APP_ONLY',
    },
  });
};
