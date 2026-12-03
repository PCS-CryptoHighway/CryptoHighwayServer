import { DeliveryStatus, NotificationTopic } from '@prisma/client';
import { checkUserNotificationPreference } from './preference/preference.service';
import { getActiveDeviceTokensByUserId } from './device/device.service';
import { getNotificationTemplateByKey, getRenderedTemplateMap } from './template/template.service';
import logger from '../../core/config/logger';
import { createManyDeliveries } from './delivery/delivery.service';
import { renderString, veriyiDuzlestir, type SablonVerisi } from './render-string';

export type SendNotificationPayload = {
  userId: string;
  topic: NotificationTopic;
  templateKey: string;
  /** Dize ya da yerel haritası (`{ 'tr-TR': …, 'en-US': … }`) — bkz. `render-string.ts`. */
  data?: SablonVerisi;
  titleOverride?: string;
  bodyOverride?: string;
  deepLinkOverride?: string;
  imageUrlOverride?: string;
};

/*
 * TH-6 (2026-12-03) — PUSH YÜKÜ ŞABLON ANAHTARINI TAŞIR.
 *
 * iOS `AppDelegate.willPresent` → `OnPlanBildirimSunumu.karar` push `data`sında
 * `templateKey` arar: uygulama önde ve canlı abonelik kanıtlıyken işlem
 * ailesinin (pozisyon açıldı/kapandı · TP/SL · likidasyon · sinyal hedefi)
 * üstten toast'ı gösterilmez — an oyunda zaten karşılanıyor, kayıt
 * Bildirimler kutusunda kalır. Bu alan push'ta YOKKEN süzgeç uyuyordu
 * (alan yok ⇒ toast = eski davranış birebir). Sözleşme: iOS
 * `Doctrine/G1-E0B-RAPOR.md` §2 + §6.1(a).
 *
 * Teslim kaydı push'un TEK taşıyıcısıdır: `push/push.service.ts` FCM
 * `data`sını bu `dataJson`dan kurar (+ deepLink). Bu yüzden anahtar İKİ dalda
 * da (cihazlı · cihazsız) yazılır ve EN SONDA durur: ne şablonun `data`
 * sütunu ne çağıranın değişkenleri onu ezebilir (iOS'a yanlış şablon adı
 * gitmez). Değer metindir — FCM `data` yalnız metin taşır.
 *
 * Oyuncunun kutusu değişmez: kutu ucu (`getNotificationsDeliveryList`)
 * oyuncuya `dataJson` döndürmez; başlık · gövde · deepLink · konu aynen.
 * Eski istemci fazladan anahtarı yok sayar.
 * Nöbet: tests/notification/push-sablon-anahtari.test.ts
 */
export const sendNotification = async (payload: SendNotificationPayload) => {
  const { userId, topic, templateKey, data = {} } = payload;
  try {
    const isAllowed = await checkUserNotificationPreference(userId, topic);
    if (!isAllowed) {
      logger.debug(`[Notification] User ${userId} has disabled topic ${topic}. Skipping.`);
      return;
    }
    const devices = await getActiveDeviceTokensByUserId(userId);
    const template = await getNotificationTemplateByKey(templateKey);
    if (!template) {
      logger.error(`[Notification] Template not found: ${templateKey}`);
      return;
    }
    let deliveriesToCreate: any[] = [];

    if (devices.length > 0) {
      const uniqueLocales = [...new Set(devices.map(d => d.locale))];
      const contentMap = await getRenderedTemplateMap(template.id, uniqueLocales);

      deliveriesToCreate = devices.map(device => {
        const content = contentMap.get(device.locale)!;
        const titleRaw = payload.titleOverride ?? content.title;
        const bodyRaw = payload.bodyOverride ?? content.body;

        return {
          userId,
          deviceTokenId: device.id,
          topic,
          locale: device.locale,
          timezone: device.timezone,
          // F25.13: değişkenler CİHAZIN diline göre çözülür (`{{period}}` yerel haritası).
          title: renderString(titleRaw, data, device.locale),
          body: renderString(bodyRaw, data, device.locale),
          // TH-6: `templateKey` EN SONDA — bkz. `sendNotification` üstündeki not.
          dataJson: { ...(content.dataJson as object), ...veriyiDuzlestir(data, device.locale), templateKey },
          deepLink: payload.deepLinkOverride ?? content.deepLink,
          imageUrl: payload.imageUrlOverride ?? content.imageUrl,
          sound: content.sound,
          status: DeliveryStatus.QUEUED,
        };
      });
    } else {
      const defaultLocale = 'tr-TR';
      const contentMap = await getRenderedTemplateMap(template.id, [defaultLocale]);
      const content = contentMap.get(defaultLocale);

      if (content) {
        const titleRaw = payload.titleOverride ?? content.title;
        const bodyRaw = payload.bodyOverride ?? content.body;

        deliveriesToCreate.push({
          userId,
          deviceTokenId: null,
          topic,
          locale: defaultLocale,
          timezone: 'Europe/Istanbul',
          title: renderString(titleRaw, data, defaultLocale),
          body: renderString(bodyRaw, data, defaultLocale),
          // TH-6: cihazsız dal da aynı anahtarı taşır (ikiz dal ayrışmaz).
          dataJson: { ...(content.dataJson as object), ...veriyiDuzlestir(data, defaultLocale), templateKey },
          deepLink: payload.deepLinkOverride ?? content.deepLink,
          imageUrl: payload.imageUrlOverride ?? content.imageUrl,
          sound: content.sound,
          status: DeliveryStatus.QUEUED,
        });
      }
    }

    if (deliveriesToCreate.length > 0) {
      await createManyDeliveries(deliveriesToCreate);
    }
  } catch (error) {
    logger.error('[Notification] Failed to send event notification', { error, payload });
  }
};

// `renderString` artık `./render-string.ts`te — saf, yerel-duyarlı, testli (F25.13).
