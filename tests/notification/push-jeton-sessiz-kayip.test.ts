/**
 * 🔴 PUSH JETONU YALNIZ KESİN ÖLÜMDE SİLİNİR — sessiz kayıp kapısı (2026-12-03).
 *
 * ═══ NEDEN VAR ═══════════════════════════════════════════════════════════
 * `push.service.ts` › `updateDeliveryResults` FCM `messaging/invalid-argument`
 * döndüğünde oyuncunun cihaz jetonunu siliyordu. FCM v1 INVALID_ARGUMENT'i
 * bozuk jeton için de bozuk YÜK için de (ayrılmış veri anahtarı, boyut sınırı
 * …) aynı kodla döndürür; firebase-admin 13.6.0 ikisini ayıran bir alan
 * taşımaz. Yani bozuk bir yük sağlam jetonu sildiriyordu: oyuncu push'tan
 * SESSİZCE kopuyordu — uyarı yok, bildirim yok, oyun jetonu yeniden
 * kaydedene dek tek bir push yok (yeni kayıt öbür jetonları kapattığı için
 * silinen jeton çoğu zaman oyuncunun TEK hattıdır).
 * Bulgu: Doctrine/RAPOR-PUSH-SABLON-2026-12-03.md §8.
 *
 * ═══ NE ÇİVİLER ══════════════════════════════════════════════════════════
 *  ⓪ SDK gerçeği: yük hatası da jeton hatası da AYNI kodla gelir; hata
 *     nesnesi ayrım taşıyan alan içermez (code + message, başka hiçbir şey).
 *     Kesin ölü kodlar SDK'da tam bu adlarla doğar. SDK bir gün ayrım alanı
 *     eklerse bu test kırmızı olur → "varsa onu kullan" kararı yeniden açılır.
 *  ① invalid-argument → jeton SİLİNMEZ; kayıt hata kodunu + mesajını taşır
 *     ama oyuncunun kutusunda kalır (SENT); `push.invalid_argument` uyarısı
 *     TAM bir kez, yalnız şablon anahtarı + kod (jeton / oyuncu kimliği yok,
 *     logger redaksiyonu silmez); SONRAKİ push aynı jetona gider. Mesaj metni
 *     "jeton bozuk" dese bile korunur (metin bir alan değildir). Şablonsuz
 *     (kampanya) satır partiyi düşürmez, sayaç anahtarı null taşır.
 *  ② registration-token-not-registered (FCM v1 UNREGISTERED · yalın
 *     NOT_FOUND) → jeton silinir; ölüm satırı parmak iziyle (ham jeton yok);
 *     sonraki bildirim push'suz (cihazsız) doğar.
 *  ③ invalid-registration-token (eski InvalidRegistration) → jeton silinir.
 *  ④ bilinmeyen / belirsiz kodlar (SDK'nın öbür kodları · istemci
 *     doğrulaması · gelecekte doğacak bir kod · kodsuz hata · parti
 *     istisnası) → jeton SİLİNMEZ; kayıt kendi hata kodunu taşır.
 *  ⑤ karışık parti: karar MESAJ BAŞINA — tek partide yalnız ölü jeton gider,
 *     her kayıt kendi cevabının kodunu taşır.
 *
 * Gerçek yol koşar: tohumun GERÇEK yazıcısı · `sendNotification` ·
 * `processPushBatch` · `sendPushNotificationBatch`'in ÜRETİM dalı; yalnız
 * Firebase'in `sendEach`i yakalanır. Hatalar elle yazılmaz: SDK'nın KENDİ
 * çevirmeni (`createFirebaseError`, FCM v1 sunucu cevabından) ve KENDİ
 * istemci doğrulayıcısı (`validateMessage`) üretir. Sunucu mesaj metinleri
 * TEMSİLÎDİR (FCM'den harfiyen alınmadı); kararı mesaj değil KOD verir.
 *
 * Mutasyon karnesi: tools/plan/kanit/push-jeton-mutasyon-2026-12-03.txt
 * (koşucu: tools/plan/kanit/mutasyon_push_jeton.py).
 */

import path from 'path';
import { DeliveryStatus, NotificationTopic } from '@prisma/client';
import prisma from '../../src/core/config/db';
import admin from '../../src/core/config/firebase';
import logger, { maskSecret, redactSensitive } from '../../src/core/config/logger';
import { setSecureContext } from '../../src/core/config/context';
import { listItemRequestSchema } from '../../src/core/types/schema';
import { resetDatabase } from '../utils/resetDatabase';
import { seedNotificationTemplates } from '../../src/seed/notification-template.seed';
import { sendNotification } from '../../src/features/notification/notification.service';
import { processPushBatch } from '../../src/features/notification/push/push.service';
import { getNotificationsDeliveryList } from '../../src/features/notification/delivery/delivery.service';

// ─── SDK'nın KENDİ hata üreticileri (firebase-admin, node_modules) ──────────
// Alt yollar paketin `exports` haritasında yok; mutlak dosya yoluyla yüklenir.
type SdkHatasi = Error & {
  code: string;
  message: string;
  errorInfo: { code: string; message: string };
  toJSON(): object;
};
type SunucuCevabi = { isJson(): boolean; data: unknown; status: number; text: string };
const SDK_LIB = path.dirname(require.resolve('firebase-admin')); // …/firebase-admin/lib
const { createFirebaseError } = require(path.join(SDK_LIB, 'messaging', 'messaging-errors-internal.js')) as {
  createFirebaseError: (err: { response: SunucuCevabi }) => SdkHatasi;
};
const { validateMessage } = require(path.join(SDK_LIB, 'messaging', 'messaging-internal.js')) as {
  validateMessage: (message: unknown) => void;
};

const FCM_HATA_TIPI = 'type.googleapis.com/google.firebase.fcm.v1.FcmError';
const ISTEK_HATASI_TIPI = 'type.googleapis.com/google.rpc.BadRequest';

/** FCM v1 `messages:send` hata gövdesi → SDK'nın kendi çevirdiği hata nesnesi. */
function fcmV1(
  http: number,
  durum: string,
  fcmKodu: string | null,
  mesaj: string,
  ekDetay: object[] = [],
): SdkHatasi {
  const details = [...(fcmKodu ? [{ '@type': FCM_HATA_TIPI, errorCode: fcmKodu }] : []), ...ekDetay];
  const govde = { error: { code: http, message: mesaj, status: durum, details } };
  return createFirebaseError({
    response: { isJson: () => true, data: govde, status: http, text: JSON.stringify(govde) },
  });
}

/** Eski (FCM v1 öncesi) sunucu kodu → SDK çevirisi. */
function eskiSunucu(kod: string): SdkHatasi {
  const govde = { error: kod };
  return createFirebaseError({
    response: { isJson: () => true, data: govde, status: 400, text: JSON.stringify(govde) },
  });
}

/** SDK'nın istemci doğrulaması: `data`da metin-dışı değer (sendEach mesaj başına düşürür). */
function istemciDogrulamasi(): SdkHatasi {
  try {
    validateMessage({ token: 'x', data: { sayi: 1 } });
  } catch (e) {
    return e as SdkHatasi;
  }
  throw new Error('SDK doğrulaması metin-dışı değeri geçirdi — ölçüm bayat');
}

const HATA = {
  // Yük hatası (ör. ayrılmış veri anahtarı) — 400 INVALID_ARGUMENT.
  yukBozuk: () =>
    fcmV1(400, 'INVALID_ARGUMENT', 'INVALID_ARGUMENT', 'Request contains an invalid argument.', [
      { '@type': ISTEK_HATASI_TIPI, fieldViolations: [{ field: 'message.data', description: 'reserved key' }] },
    ]),
  // Jeton hatası (biçimi bozuk jeton) — 400 INVALID_ARGUMENT: AYNI kod.
  jetonBicimiBozuk: () =>
    fcmV1(400, 'INVALID_ARGUMENT', 'INVALID_ARGUMENT', 'The registration token is not a valid FCM registration token', [
      { '@type': ISTEK_HATASI_TIPI, fieldViolations: [{ field: 'message.token', description: 'invalid token' }] },
    ]),
  kayitsiz: () => fcmV1(404, 'NOT_FOUND', 'UNREGISTERED', 'Requested entity was not found.'),
  bulunamadi: () => fcmV1(404, 'NOT_FOUND', null, 'Requested entity was not found.'),
  eskiBicimBozuk: () => eskiSunucu('InvalidRegistration'),
  apnsYetki: () => fcmV1(401, 'UNAUTHENTICATED', 'THIRD_PARTY_AUTH_ERROR', 'Auth error from APNS or Web Push Service'),
  gondericiUyusmaz: () => fcmV1(403, 'PERMISSION_DENIED', 'SENDER_ID_MISMATCH', 'SenderId mismatch'),
  kota: () => fcmV1(429, 'RESOURCE_EXHAUSTED', 'QUOTA_EXCEEDED', 'Quota exceeded.'),
  servisYok: () => fcmV1(503, 'UNAVAILABLE', 'UNAVAILABLE', 'The service is currently unavailable.'),
  icHata: () => fcmV1(500, 'INTERNAL', 'INTERNAL', 'Internal error encountered.'),
  belirtilmemis: () => fcmV1(400, 'UNKNOWN', 'UNSPECIFIED_ERROR', 'Unspecified error.'),
  istemci: istemciDogrulamasi,
  gelecek: () => ({ code: 'messaging/gelecekte-dogacak-kod', message: 'SDK sonraki sürümde yeni bir kod' }),
  kodsuz: () => ({}),
};

const BELIRSIZ = 'messaging/invalid-argument';
const KAYITSIZ = 'messaging/registration-token-not-registered';
const ESKI_BICIM = 'messaging/invalid-registration-token';
const SAYAC = 'push.invalid_argument';
const OLUM = '[PushService] Removing dead token';

// ─── Firebase'in kapısı: yalnız `sendEach` yakalanır ─────────────────────────
type FcmGiden = {
  token: string;
  notification: { title: string; body: string };
  data: Record<string, unknown>;
};
/** jeton → hata üreticisi; planda olmayan jetona FCM "başarılı" der. */
const plan = new Map<string, () => unknown>();
let partiIstisnasi = false;
const sendEach = jest.fn(async (mesajlar: FcmGiden[]) => {
  if (partiIstisnasi) throw new Error('sahte ağ kopması — parti hiç gönderilemedi');
  const responses = mesajlar.map((m, i) => {
    const uret = plan.get(m.token);
    return uret ? { success: false, error: uret() } : { success: true, messageId: `fcm-${i}` };
  });
  const successCount = responses.filter(r => r.success).length;
  return { responses, successCount, failureCount: responses.length - successCount };
});

/**
 * Kuyruktaki teslim kayıtlarını GERÇEK push yolundan geçirir ve FCM'e giden
 * mesajları döndürür. `sendPushNotificationBatch` 'test'/'development'ta
 * FCM'e hiç gitmez (sahte başarı) — üretim dalını koşturmak için ortam YALNIZ
 * bu çağrının süresince 'production'dır ve `finally` geri koyar.
 */
async function fcmyeGiden(): Promise<FcmGiden[]> {
  sendEach.mockClear();
  const onceki = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    let tur = 0;
    while ((await processPushBatch()) > 0) {
      if (++tur > 20) throw new Error('kuyruk boşalmadı');
    }
  } finally {
    process.env.NODE_ENV = onceki;
  }
  return sendEach.mock.calls.flatMap(c => c[0]);
}

// ─── Fikstür ─────────────────────────────────────────────────────────────────
const EN = 'en-US';
const SABLON = 'trade_order_filled';

type Oyuncu = { userId: string; token: string; cihazId: string };
let seq = 0;
async function oyuncu(etiket: string): Promise<Oyuncu> {
  const userId = `pjt${String(++seq).padStart(3, '0')}${etiket}`.slice(0, 36);
  await prisma.user.create({
    data: {
      id: userId,
      username: userId.toLowerCase(),
      email: `${userId.toLowerCase()}@cryptohighway.test`,
      name: userId,
      identities: {},
      provider: 'password',
      platform: 'IOS',
      isVerified: true,
      status: 'ACTIVE',
    },
  });
  await prisma.userNotificationPreference.create({
    data: {
      userId,
      pushEnabled: true,
      locale: EN,
      timezone: 'Etc/UTC',
      allowedTopics: [NotificationTopic.TRADE],
    },
  });
  // Sahte jeton (gerçek bir cihaza ait değil).
  const token = `sahte-fcm-jetonu-${userId}`;
  const cihaz = await prisma.deviceToken.create({
    data: { userId, token, platform: 'IOS', locale: EN, timezone: 'Etc/UTC' },
  });
  return { userId, token, cihazId: cihaz.id };
}

/** GERÇEK yazıcı: emir dolumu bildirimi (TH-6: kayıt `dataJson.templateKey` taşır). */
const bildir = (userId: string) =>
  sendNotification({
    userId,
    topic: NotificationTopic.TRADE,
    templateKey: SABLON,
    data: { symbol: 'BTC', side: 'LONG', price: '100', orderId: `emir-${userId}` },
  });

const jetonVar = async (token: string) => (await prisma.deviceToken.findUnique({ where: { token } })) !== null;

const kayitlari = (userId: string) =>
  prisma.notificationDelivery.findMany({ where: { userId }, orderBy: { queuedAt: 'asc' } });

/** Oyuncunun GERÇEK kutu ucu (Bildirimler ekranının okuduğu liste). */
async function kutusu(userId: string): Promise<Array<{ id: string }>> {
  const kutu = await setSecureContext({ userId, roles: ['USER'], permissions: [] }, () =>
    getNotificationsDeliveryList(listItemRequestSchema.parse({ query: {} })),
  );
  return kutu.data as Array<{ id: string }>;
}

let uyari: jest.SpyInstance;
const satirlar = (olay: string) => uyari.mock.calls.filter(c => c[0] === olay);

const ozgunMessaging: unknown = (admin as { messaging?: unknown }).messaging;

beforeAll(async () => {
  await resetDatabase();
  // Tohumun GERÇEK yazıcısı — canlıdaki şablon satırlarının aynısı.
  await seedNotificationTemplates(prisma);
  (admin as { messaging?: unknown }).messaging = () => ({ sendEach });
  // Uyarılar argümanlarıyla yakalanır (redaksiyondan ÖNCEKİ hâl — sızıntı
  // varsa burada görünür); konsol/dosya gürültüsü susturulur.
  uyari = jest.spyOn(logger, 'warn').mockImplementation(() => logger);
}, 120000);

beforeEach(async () => {
  plan.clear();
  partiIstisnasi = false;
  // Her test yalnız KENDİ teslim kayıtlarını görür.
  await prisma.notificationDelivery.deleteMany({});
});

afterAll(async () => {
  uyari.mockRestore();
  (admin as { messaging?: unknown }).messaging = ozgunMessaging;
  await prisma.$disconnect();
});

// ─────────────────────────────────────────────────────────────────────────────
describe('⓪ SDK gerçeği — firebase-admin ayrım alanı taşımıyor', () => {
  it('⓪ yük hatası ile jeton hatası AYNI kod, AYNI şekil; kesin ölü kodlar SDK adlarıyla doğar', () => {
    const yuk = HATA.yukBozuk();
    const jeton = HATA.jetonBicimiBozuk();
    expect([yuk.code, jeton.code]).toEqual([BELIRSIZ, BELIRSIZ]);
    // Yapısal olarak ayırt edilemezler: tek fark serbest metin (mesaj).
    expect(Object.getOwnPropertyNames(yuk).sort()).toEqual(Object.getOwnPropertyNames(jeton).sort());
    expect(Object.getOwnPropertyNames(jeton).sort()).toEqual(['codePrefix', 'errorInfo', 'message', 'stack']);
    expect(Object.keys(jeton.errorInfo).sort()).toEqual(['code', 'message']);
    expect(jeton.toJSON()).toEqual({ code: BELIRSIZ, message: jeton.message });
    // İzin listesindeki adlar SDK'nın ÜRETTİĞİ adlar (elle yazılmış ad ölçülür).
    expect([HATA.kayitsiz().code, HATA.bulunamadi().code, HATA.eskiBicimBozuk().code]).toEqual([
      KAYITSIZ,
      KAYITSIZ,
      ESKI_BICIM,
    ]);
  });
});

describe('① invalid-argument — jeton KORUNUR, kayıt hatayı taşır, olay sayılır', () => {
  it('🔴 ① yük hatası jetonu SİLMEZ; kutuda kalır; sayaç bir kez; sonraki push aynı jetona gider', async () => {
    const o = await oyuncu('yuk');
    plan.set(o.token, HATA.yukBozuk);
    await bildir(o.userId);
    const giden = await fcmyeGiden();
    // VAKUM: yol gerçekten koştu — bu oyuncunun jetonuna tam bir FCM mesajı gitti.
    expect(giden.map(m => m.token)).toEqual([o.token]);

    expect(await jetonVar(o.token)).toBe(true);
    expect(satirlar(OLUM)).toEqual([]);

    const [kayit] = await kayitlari(o.userId);
    expect({
      durum: kayit.status,
      kod: kayit.errorCode,
      mesaj: kayit.errorMessage,
      saglayici: kayit.providerMsgId,
      gonderildi: kayit.sentAt instanceof Date,
    }).toEqual({
      durum: DeliveryStatus.SENT,
      kod: BELIRSIZ,
      mesaj: HATA.yukBozuk().message,
      saglayici: null,
      gonderildi: true,
    });
    // Oyuncunun Bildirimler kutusu kaydı GÖSTERİR (push düştü, kutu düşmedi).
    expect((await kutusu(o.userId)).map(k => k.id)).toEqual([kayit.id]);

    // Sayaç: tam bir kez, yalnız şablon anahtarı + kod.
    const sayim = satirlar(SAYAC);
    expect(sayim).toEqual([[SAYAC, { templateKey: SABLON, kod: BELIRSIZ }]]);
    const metin = JSON.stringify(sayim);
    expect(metin).not.toContain(o.token);
    expect(metin).not.toContain(o.userId);
    // Logger'ın kendi redaksiyonu sayacı silmez (alan adları sır kalıbına uymaz).
    expect(redactSensitive(sayim[0][1])).toEqual(sayim[0][1]);

    // Oyuncu KOPMADI: sonraki bildirim aynı jetona push olarak gider.
    plan.delete(o.token);
    await bildir(o.userId);
    expect((await fcmyeGiden()).map(m => m.token)).toEqual([o.token]);
    const [, ikinci] = await kayitlari(o.userId);
    expect({ cihaz: ikinci.deviceTokenId, kod: ikinci.errorCode, saglayici: ikinci.providerMsgId }).toEqual({
      cihaz: o.cihazId,
      kod: null,
      saglayici: 'fcm-0',
    });
  });

  it('🔴 ① jeton biçimi bozuk dese de (SDK ayıramaz) jeton korunur — mesaj metni ayrıştırılmaz', async () => {
    const o = await oyuncu('jbb');
    plan.set(o.token, HATA.jetonBicimiBozuk);
    await bildir(o.userId);
    expect((await fcmyeGiden()).map(m => m.token)).toEqual([o.token]);

    expect(await jetonVar(o.token)).toBe(true);
    expect(satirlar(OLUM)).toEqual([]);
    const [kayit] = await kayitlari(o.userId);
    expect({ durum: kayit.status, kod: kayit.errorCode, mesaj: kayit.errorMessage }).toEqual({
      durum: DeliveryStatus.SENT,
      kod: BELIRSIZ,
      mesaj: HATA.jetonBicimiBozuk().message,
    });
    expect(satirlar(SAYAC)).toEqual([[SAYAC, { templateKey: SABLON, kod: BELIRSIZ }]]);
  });

  it('🔴 ① kampanya satırı (dataJson yok) partiyi düşürmez — sayaç anahtarı null, jeton yerinde', async () => {
    const o = await oyuncu('kmp');
    // Kampanya yolu `templateKey` yazmaz; en kötü hâl: dataJson hiç yok.
    const satir = await prisma.notificationDelivery.create({
      data: {
        userId: o.userId,
        deviceTokenId: o.cihazId,
        topic: NotificationTopic.SYSTEM,
        title: 'Kampanya',
        body: 'Kampanya gövdesi',
        status: DeliveryStatus.QUEUED,
      },
    });
    expect(satir.dataJson).toBeNull();
    plan.set(o.token, HATA.yukBozuk);
    expect((await fcmyeGiden()).map(m => m.token)).toEqual([o.token]);

    const sonra = await prisma.notificationDelivery.findUniqueOrThrow({ where: { id: satir.id } });
    expect({ durum: sonra.status, kod: sonra.errorCode }).toEqual({ durum: DeliveryStatus.SENT, kod: BELIRSIZ });
    expect(await jetonVar(o.token)).toBe(true);
    expect(satirlar(SAYAC)).toEqual([[SAYAC, { templateKey: null, kod: BELIRSIZ }]]);
  });
});

describe('② registration-token-not-registered — kesin ölü, jeton silinir', () => {
  it('🔴 ② kayıtsız jeton (UNREGISTERED · yalın NOT_FOUND) silinir; sonraki bildirim push’suz doğar', async () => {
    const a = await oyuncu('kyt');
    const b = await oyuncu('bln');
    plan.set(a.token, HATA.kayitsiz);
    plan.set(b.token, HATA.bulunamadi);
    await bildir(a.userId);
    await bildir(b.userId);
    expect((await fcmyeGiden()).map(m => m.token).sort()).toEqual([a.token, b.token].sort());

    expect([await jetonVar(a.token), await jetonVar(b.token)]).toEqual([false, false]);
    for (const o of [a, b]) {
      const [kayit] = await kayitlari(o.userId);
      expect({ durum: kayit.status, kod: kayit.errorCode }).toEqual({ durum: DeliveryStatus.SENT, kod: KAYITSIZ });
    }
    // Ölüm satırı jetonun PARMAK İZİNİ taşır, kendisini değil.
    const olum = satirlar(OLUM);
    expect(olum.map(c => (c[1] as { tokenHash: string }).tokenHash).sort()).toEqual(
      [maskSecret(a.token), maskSecret(b.token)].sort(),
    );
    expect(JSON.stringify(olum)).not.toContain(a.token);
    expect(satirlar(SAYAC)).toEqual([]);

    // Ölü jetonlu oyuncunun sonraki bildirimi: kutuya düşer, push'a gitmez.
    await bildir(a.userId);
    expect(await fcmyeGiden()).toEqual([]);
    const [, ikinci] = await kayitlari(a.userId);
    expect({ cihaz: ikinci.deviceTokenId, durum: ikinci.status }).toEqual({ cihaz: null, durum: DeliveryStatus.SENT });
  });
});

describe('③ invalid-registration-token — kesin ölü, jeton silinir', () => {
  it('🔴 ③ eski biçim-bozuk kodu (InvalidRegistration) jetonu siler', async () => {
    const o = await oyuncu('esk');
    plan.set(o.token, HATA.eskiBicimBozuk);
    await bildir(o.userId);
    expect((await fcmyeGiden()).map(m => m.token)).toEqual([o.token]);

    expect(await jetonVar(o.token)).toBe(false);
    const [kayit] = await kayitlari(o.userId);
    expect({ durum: kayit.status, kod: kayit.errorCode }).toEqual({ durum: DeliveryStatus.SENT, kod: ESKI_BICIM });
    expect(satirlar(OLUM)).toHaveLength(1);
    expect(satirlar(SAYAC)).toEqual([]);
  });
});

describe('④ bilinmeyen / belirsiz kodlar — jeton SİLİNMEZ', () => {
  it('🔴 ④ bilinmeyen kodlar jetona dokunmaz; her kayıt kendi kodunu taşır', async () => {
    // [etiket, hata üreticisi, kayda yazılması beklenen kod]
    const durumlar: Array<[string, () => unknown, string]> = [
      // APNs yetkisi bozulunca HER iOS jetonu aynı anda bu kodla düşer —
      // silseydi bütün iOS oyuncuları push'tan bir anda kopardı.
      ['apn', HATA.apnsYetki, 'messaging/third-party-auth-error'],
      ['gnd', HATA.gondericiUyusmaz, 'messaging/mismatched-credential'],
      ['kot', HATA.kota, 'messaging/message-rate-exceeded'],
      ['svy', HATA.servisYok, 'messaging/server-unavailable'],
      ['ich', HATA.icHata, 'messaging/internal-error'],
      ['blt', HATA.belirtilmemis, 'messaging/unknown-error'],
      ['ist', HATA.istemci, 'messaging/invalid-payload'],
      ['gel', HATA.gelecek, 'messaging/gelecekte-dogacak-kod'],
      ['kds', HATA.kodsuz, 'unknown-error'],
    ];
    const oyuncular: Array<[Oyuncu, string]> = [];
    for (const [etiket, uret, kod] of durumlar) {
      const o = await oyuncu(etiket);
      plan.set(o.token, uret);
      await bildir(o.userId);
      oyuncular.push([o, kod]);
    }
    // VAKUM: her oyuncuya tam bir mesaj gitti ve her biri hata döndü.
    expect((await fcmyeGiden()).map(m => m.token).sort()).toEqual(oyuncular.map(([o]) => o.token).sort());

    const sonuc: string[] = [];
    for (const [o, kod] of oyuncular) {
      const [kayit] = await kayitlari(o.userId);
      sonuc.push(`${kod} → jeton:${(await jetonVar(o.token)) ? 'VAR' : 'SİLİNDİ'} kayıt:${kayit.errorCode} ${kayit.status}`);
    }
    expect(sonuc).toEqual(oyuncular.map(([, kod]) => `${kod} → jeton:VAR kayıt:${kod} ${DeliveryStatus.SENT}`));
    expect(satirlar(OLUM)).toEqual([]);
    expect(satirlar(SAYAC)).toEqual([]);
  });

  it('🔴 ④ parti istisnası (sendEach hiç cevap vermedi) jetonları silmez', async () => {
    const a = await oyuncu('pa1');
    const b = await oyuncu('pa2');
    partiIstisnasi = true;
    await bildir(a.userId);
    await bildir(b.userId);
    await fcmyeGiden();
    // VAKUM: FCM kapısı gerçekten çağrıldı (istisna o çağrıda doğdu).
    expect(sendEach).toHaveBeenCalledTimes(1);

    expect([await jetonVar(a.token), await jetonVar(b.token)]).toEqual([true, true]);
    for (const o of [a, b]) {
      const [kayit] = await kayitlari(o.userId);
      expect({ durum: kayit.status, kod: kayit.errorCode }).toEqual({
        durum: DeliveryStatus.SENT,
        kod: 'batch-network-error',
      });
    }
    expect(satirlar(OLUM)).toEqual([]);
  });
});

describe('⑤ karışık parti — karar mesaj başına', () => {
  it('🔴 ⑤ tek partide yalnız ölü jeton gider; her kayıt kendi cevabının kodunu taşır', async () => {
    const basarili = await oyuncu('k-ok');
    const yuk = await oyuncu('k-yuk');
    const olu = await oyuncu('k-olu');
    const bilinmeyen = await oyuncu('k-bil');
    plan.set(yuk.token, HATA.yukBozuk);
    plan.set(olu.token, HATA.kayitsiz);
    plan.set(bilinmeyen.token, HATA.apnsYetki);
    for (const o of [basarili, yuk, olu, bilinmeyen]) await bildir(o.userId);
    const giden = await fcmyeGiden();
    // VAKUM: dördü TEK partide gitti (karar parti içinde mesaj mesaj verildi).
    expect(sendEach).toHaveBeenCalledTimes(1);
    expect(giden).toHaveLength(4);

    const durum: Record<string, string> = {};
    for (const [ad, o] of Object.entries({ basarili, yuk, olu, bilinmeyen })) {
      const [kayit] = await kayitlari(o.userId);
      durum[ad] = `${(await jetonVar(o.token)) ? 'VAR' : 'SİLİNDİ'} · ${kayit.errorCode ?? '-'} · ${kayit.status}`;
    }
    expect(durum).toEqual({
      basarili: `VAR · - · ${DeliveryStatus.SENT}`,
      yuk: `VAR · ${BELIRSIZ} · ${DeliveryStatus.SENT}`,
      olu: `SİLİNDİ · ${KAYITSIZ} · ${DeliveryStatus.SENT}`,
      bilinmeyen: `VAR · messaging/third-party-auth-error · ${DeliveryStatus.SENT}`,
    });
    expect(satirlar(SAYAC)).toEqual([[SAYAC, { templateKey: SABLON, kod: BELIRSIZ }]]);
    expect(satirlar(OLUM)).toHaveLength(1);
  });
});
