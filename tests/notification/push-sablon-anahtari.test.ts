/**
 * 🔴 PUSH YÜKÜ ŞABLON ANAHTARINI TAŞIR — TH-6 sunucu kolu (2026-12-03).
 *
 * ═══ NEDEN VAR ═══════════════════════════════════════════════════════════
 * iOS G1-E0b (TH-6 "tek an, tek geri bildirim"): uygulama önde ve canlı
 * abonelik kanıtlıyken işlem push'larının üstten toast'ı gösterilmez — an
 * oyunda zaten karşılanıyor, kayıt Bildirimler kutusunda kalır. iOS süzgeci
 * (`AppDelegate.swift` › `OnPlanBildirimSunumu.karar`) push `data`sında
 * `templateKey` (metin) arar; limit dolumunda ayrıca `orderId` (metin, boş
 * değil) — yalnız kendi defterinin kutladığı / beklediği emri susturur.
 * Sunucu ikisini de göndermiyordu → süzgeç uykudaydı (alan yok ⇒ toast).
 * Sözleşme: iOS `Doctrine/G1-E0B-RAPOR.md` §2 + §6.1.
 *
 * ═══ NE ÇİVİLER ══════════════════════════════════════════════════════════
 *  ① HER şablon (tohumun tamamı), İKİ dal: cihazlı dalda her cihaz satırı,
 *     cihazsız dalda tek satır `dataJson.templateKey` = şablonun anahtarı.
 *  ② Teslim yolu: kayıttan FCM'e giden mesajın `data`sı anahtarı METİN
 *     taşır — gerçek `processPushBatch` + gerçek `sendPushNotificationBatch`
 *     (üretim dalı); yalnız Firebase'in `sendEach`i yakalanır.
 *  ③ Ezilemez: çağıranın verisi ya da şablonun `data` sütunu `templateKey`
 *     taşısa bile gerçek şablon anahtarı kazanır (iOS'a yanlış ad gitmez).
 *  ④ Eski alanlar aynı: işlem ailesinin yedi şablonu, göndericilerin GERÇEK
 *     veri şekliyle — `dataJson` = eski formül + `templateKey` (başka fark
 *     yok); FCM `data` = o + `deepLink`; başlık · gövde aynı.
 *  ⑤ Kutu kaydı aynı: satır sayısı · cihaz bağı · konu · dil · saat dilimi ·
 *     başlık · gövde · deepLink · görsel · ses · durum eski kodun üreteceği
 *     değer; oyuncunun kutu ucu (`getNotificationsDeliveryList`) `dataJson`
 *     döndürmez — gördüğü kayıt birebir aynı.
 *  ⑥ Limit dolumu uçtan uca: GERÇEK `DeploymentWorker` dolumu → kuyruk yükü
 *     `orderId` (= emrin kimliği = pozisyonun `orderId`si, metin) → GERÇEK
 *     `NotificationEventWorker` işleyicisi → kayıt → FCM `data`.
 *  ⑦ Kapsam kapalı: teslim kaydı yaratan TAM iki çağrı yeri
 *     (`sendNotification` · kampanya), FCM'e giden TAM bir yol — işlem
 *     ailesinin push'u anahtarın yazıldığı yerden geçmek ZORUNDA.
 *  ⑧ Çakışma yok: hiçbir şablon metninde `{{templateKey}}` / `{{orderId}}`
 *     yuvası yok — anahtar oyuncunun okuduğu metne sızmaz.
 *
 * Mutasyon karnesi: tools/plan/kanit/push-sablon-mutasyon-2026-12-03.txt
 * (koşucu: tools/plan/kanit/mutasyon_push_sablon.py).
 */

// `start()` polling kurmadan erken dönsün (timer sızıntısı yok, davranış aynı).
process.env.GRID_STREAM_ENABLED = 'false';

/** `new Worker(ad, işleyici)` ile kurulan her BullMQ işçisinin işleyicisi. */
const mockIsciler: Array<{ islemci: (job: { id: string; data: unknown }) => Promise<void> }> = [];

jest.mock('bullmq', () => ({
  Queue: class {
    add = jest.fn().mockResolvedValue(undefined);
    addBulk = jest.fn().mockResolvedValue(undefined);
    close = jest.fn().mockResolvedValue(undefined);
  },
  Worker: class {
    close = jest.fn().mockResolvedValue(undefined);
    constructor(_ad: string, islemci: (job: { id: string; data: unknown }) => Promise<void>) {
      mockIsciler.push({ islemci });
    }
    on() {
      return this;
    }
  },
}));

jest.mock('../../src/core/config/redis', () => ({
  __esModule: true,
  default: { get: jest.fn(), set: jest.fn(), del: jest.fn(), isOpen: false },
  redisOptions: { url: 'redis://localhost:6379' },
  publisher: { publish: jest.fn().mockResolvedValue(1), setEx: jest.fn().mockResolvedValue('OK') },
  subscriber: { subscribe: jest.fn(), unsubscribe: jest.fn(), isOpen: false },
}));

jest.mock('../../src/features/notification/notification.queue', () => ({
  NOTIFICATION_QUEUE_NAME: 'notification-event-queue',
  notificationQueue: { add: jest.fn().mockResolvedValue(undefined) },
  sendNotificationEvent: jest.fn().mockResolvedValue(undefined),
  sendNotificationEventBulk: jest.fn().mockResolvedValue(undefined),
}));

jest.mock('../../src/features/leaderboard/leaderboard.queue', () => ({
  LEADERBOARD_QUEUE_NAME: 'leaderboard_entry',
  leaderboardQueue: { add: jest.fn().mockResolvedValue(undefined), addBulk: jest.fn() },
}));

jest.mock('../../src/features/leverage/data-provider/grid-feed.service', () => ({
  getCurrentPrice: jest.fn(),
  getQuotedPrice: jest.fn(),
}));

jest.mock('../../src/features/quest/quest.service', () => ({
  tickQuest: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../src/features/season/season.service', () => ({
  tickSeasonXp: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../src/features/events/events.service', () => ({
  tickEventScore: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../src/features/orders/orders.service', () => ({
  tickOrderContribution: jest.fn().mockResolvedValue(undefined),
  recordOrderFeedEvent: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../../src/features/tme/tme.service', () => ({
  tickTme: jest.fn().mockResolvedValue(undefined),
  openStandAttempt: jest.fn().mockResolvedValue(undefined),
  rollTmeDays: jest.fn().mockResolvedValue({ processed: 0, skipped: false }),
  isMovementCloseReason: (r: unknown) => r === 'MANUAL',
}));

import fs from 'fs';
import path from 'path';
import { Decimal } from '@prisma/client/runtime/library';
import { NotificationTopic, type NotificationDelivery } from '@prisma/client';
import prisma from '../../src/core/config/db';
import admin from '../../src/core/config/firebase';
import { setSecureContext } from '../../src/core/config/context';
import { listItemRequestSchema } from '../../src/core/types/schema';
import { resetDatabase } from '../utils/resetDatabase';
import {
  NOTIFICATION_TEMPLATES,
  seedNotificationTemplates,
} from '../../src/seed/notification-template.seed';
import { sendNotification } from '../../src/features/notification/notification.service';
import { processPushBatch } from '../../src/features/notification/push/push.service';
import { getNotificationsDeliveryList } from '../../src/features/notification/delivery/delivery.service';
import {
  renderString,
  veriyiDuzlestir,
  type SablonVerisi,
} from '../../src/features/notification/render-string';
import { fiyatYerel, sembolKisa } from '../../src/features/notification/bildirim-bicimi';
import { sendNotificationEvent } from '../../src/features/notification/notification.queue';
import { NotificationEventWorker } from '../../src/workers/notification-event.worker';
import { DeploymentWorker } from '../../src/workers/deployment.worker';
import {
  createPosition,
  publishPositionCreated,
} from '../../src/features/leverage/activeMission/activeMission.service';
import { createOrder } from '../../src/features/leverage/deployment/deployment.service';
import {
  getCurrentPrice,
  getQuotedPrice,
} from '../../src/features/leverage/data-provider/grid-feed.service';

const mockedPrice = getCurrentPrice as jest.Mock;
const mockedQuoted = getQuotedPrice as jest.Mock;
const kuyrukYuku = sendNotificationEvent as jest.Mock;

const TR = 'tr-TR';
const EN = 'en-US';
const AILE_KONULARI: NotificationTopic[] = [
  NotificationTopic.SYSTEM,
  NotificationTopic.MARKETPLACE,
  NotificationTopic.TRADE,
  NotificationTopic.SOCIAL,
  NotificationTopic.SIGNAL,
];

// ─── Firebase'in kapısı: yalnız `sendEach` yakalanır ─────────────────────────
type FcmGiden = {
  token: string;
  notification: { title: string; body: string };
  data: Record<string, unknown>;
};
const sendEach = jest.fn(async (mesajlar: FcmGiden[]) => ({
  responses: mesajlar.map((_m, i) => ({ success: true, messageId: `fcm-${i}` })),
  successCount: mesajlar.length,
  failureCount: 0,
}));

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
      if (++tur > 50) throw new Error('kuyruk boşalmadı');
    }
  } finally {
    process.env.NODE_ENV = onceki;
  }
  return sendEach.mock.calls.flatMap(c => c[0]);
}

// ─── Fikstür ─────────────────────────────────────────────────────────────────
let seq = 0;
async function oyuncu(etiket: string): Promise<string> {
  const id = `psa${String(++seq).padStart(3, '0')}${etiket}${Date.now()}`.slice(0, 36);
  await prisma.user.create({
    data: {
      id,
      username: id.toLowerCase(),
      email: `${id.toLowerCase()}@cryptohighway.test`,
      name: id,
      identities: {},
      provider: 'password',
      platform: 'IOS',
      isVerified: true,
      status: 'ACTIVE',
    },
  });
  await prisma.userNotificationPreference.create({
    data: {
      userId: id,
      pushEnabled: true,
      locale: EN,
      timezone: 'Etc/UTC',
      allowedTopics: AILE_KONULARI,
    },
  });
  return id;
}

const cihaz = (userId: string, locale: string, timezone: string) =>
  prisma.deviceToken.create({
    data: { userId, token: `tok-${userId}-${locale}`, platform: 'IOS', locale, timezone },
  });

/** `dataJson` düz nesne olmak ZORUNDA (FCM `data` haritası) — değilse gürültülü düş. */
function veri(s: Pick<NotificationDelivery, 'dataJson'>): Record<string, unknown> {
  const d = s.dataJson;
  if (d === null || typeof d !== 'object' || Array.isArray(d)) {
    throw new Error(`dataJson düz nesne değil: ${JSON.stringify(d)}`);
  }
  return d as Record<string, unknown>;
}

const tohum = (key: string) => {
  const t = NOTIFICATION_TEMPLATES.find(x => x.key === key);
  if (!t) throw new Error(`tohumda yok: ${key}`);
  return t;
};
const varyant = (key: string, locale: string) => {
  const v = tohum(key).variants.find(x => x.locale === locale);
  if (!v) throw new Error(`varyant yok: ${key}/${locale}`);
  return v;
};

let U_CIHAZLI: string;
let U_CIHAZSIZ: string;
let CIHAZ_TR: { id: string; token: string; locale: string; timezone: string };
let CIHAZ_EN: { id: string; token: string; locale: string; timezone: string };
const cihazOf = (token: string) => [CIHAZ_TR, CIHAZ_EN].find(c => c.token === token);

const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
const pub = { publish: jest.fn().mockResolvedValue(1), setEx: jest.fn().mockResolvedValue('OK') };
const sub = {
  subscribe: jest.fn().mockResolvedValue(undefined),
  unsubscribe: jest.fn().mockResolvedValue(undefined),
};
const call = (o: unknown, k: string, ...args: unknown[]): Promise<unknown> =>
  (o as Record<string, (...a: unknown[]) => Promise<unknown>>)[k](...args);

const ozgunMessaging: unknown = (admin as { messaging?: unknown }).messaging;

beforeAll(async () => {
  await resetDatabase();
  // Tohumun GERÇEK yazıcısı — canlıdaki şablon satırlarının aynısı.
  await seedNotificationTemplates(prisma);
  U_CIHAZLI = await oyuncu('ckl');
  U_CIHAZSIZ = await oyuncu('csz');
  CIHAZ_TR = await cihaz(U_CIHAZLI, TR, 'Europe/Istanbul');
  CIHAZ_EN = await cihaz(U_CIHAZLI, EN, 'America/New_York');
  (admin as { messaging?: unknown }).messaging = () => ({ sendEach });
}, 120000);

beforeEach(async () => {
  // Her test yalnız KENDİ teslim kayıtlarını görür.
  await prisma.notificationDelivery.deleteMany({});
});

afterAll(async () => {
  delete process.env.GRID_STREAM_ENABLED;
  (admin as { messaging?: unknown }).messaging = ozgunMessaging;
  await prisma.$disconnect();
});

// ─────────────────────────────────────────────────────────────────────────────
describe('① HER şablon, İKİ dal — teslim kaydı templateKey taşır', () => {
  it('🔴 ① cihazlı dal — tohumdaki HER şablonun HER cihaz satırı', async () => {
    // `iz` değişkeni satırın hangi çağrıdan doğduğunu taşır; anahtar ona eşit olmalı.
    for (const t of NOTIFICATION_TEMPLATES) {
      await sendNotification({
        userId: U_CIHAZLI,
        topic: NotificationTopic.TRADE,
        templateKey: t.key,
        data: { iz: t.key },
      });
    }
    const satirlar = await prisma.notificationDelivery.findMany({ where: { userId: U_CIHAZLI } });
    // VAKUM: her şablon iki cihaza iki satır doğurdu (yol gerçekten koştu).
    expect(NOTIFICATION_TEMPLATES.length).toBeGreaterThan(30);
    expect(satirlar).toHaveLength(NOTIFICATION_TEMPLATES.length * 2);

    const hatali = satirlar
      .map(s => ({ iz: veri(s).iz, anahtar: veri(s).templateKey, cihaz: s.deviceTokenId }))
      .filter(x => typeof x.anahtar !== 'string' || x.anahtar !== x.iz)
      .map(x => `${String(x.iz)} → ${JSON.stringify(x.anahtar)}`);
    expect(hatali).toEqual([]);

    const kapsanan = new Set(satirlar.map(s => `${String(veri(s).templateKey)}|${s.deviceTokenId}`));
    for (const t of NOTIFICATION_TEMPLATES) {
      expect(`${t.key}: ${kapsanan.has(`${t.key}|${CIHAZ_TR.id}`)}/${kapsanan.has(`${t.key}|${CIHAZ_EN.id}`)}`).toBe(
        `${t.key}: true/true`,
      );
    }
  }, 60000);

  it('🔴 ① cihazsız dal — tohumdaki HER şablonun tek satırı', async () => {
    for (const t of NOTIFICATION_TEMPLATES) {
      await sendNotification({
        userId: U_CIHAZSIZ,
        topic: NotificationTopic.TRADE,
        templateKey: t.key,
        data: { iz: t.key },
      });
    }
    const satirlar = await prisma.notificationDelivery.findMany({ where: { userId: U_CIHAZSIZ } });
    expect(satirlar).toHaveLength(NOTIFICATION_TEMPLATES.length);
    expect(satirlar.every(s => s.deviceTokenId === null)).toBe(true);

    const hatali = satirlar
      .map(s => ({ iz: veri(s).iz, anahtar: veri(s).templateKey }))
      .filter(x => typeof x.anahtar !== 'string' || x.anahtar !== x.iz)
      .map(x => `${String(x.iz)} → ${JSON.stringify(x.anahtar)}`);
    expect(hatali).toEqual([]);
    expect(new Set(satirlar.map(s => veri(s).templateKey)).size).toBe(NOTIFICATION_TEMPLATES.length);
  }, 60000);
});

// ─────────────────────────────────────────────────────────────────────────────
describe('② teslim yolu — kayıttan FCM data`sına', () => {
  it('🔴 ② teslim yolu — FCM mesajının data`sı HER şablonda templateKey taşır (metin)', async () => {
    for (const t of NOTIFICATION_TEMPLATES) {
      await sendNotification({
        userId: U_CIHAZLI,
        topic: NotificationTopic.TRADE,
        templateKey: t.key,
        data: { iz: t.key },
      });
    }
    const giden = await fcmyeGiden();
    // VAKUM: üretim dalı gerçekten FCM'e vardı — her şablon × iki cihaz.
    expect(giden).toHaveLength(NOTIFICATION_TEMPLATES.length * 2);

    const hatali = giden
      .filter(m => typeof m.data.templateKey !== 'string' || m.data.templateKey !== m.data.iz)
      .map(m => `${String(m.data.iz)} → ${JSON.stringify(m.data.templateKey)}`);
    expect(hatali).toEqual([]);

    // FCM `data` yalnız METİN taşır: tek bir metin-dışı değer bütün partiyi düşürür.
    const metinDisi = giden.flatMap(m =>
      Object.entries(m.data)
        .filter(([, v]) => typeof v !== 'string')
        .map(([k]) => `${String(m.data.iz)}.${k}`),
    );
    expect(metinDisi).toEqual([]);

    const ciftler = new Set(giden.map(m => `${String(m.data.templateKey)}|${m.token}`));
    expect(ciftler.size).toBe(NOTIFICATION_TEMPLATES.length * 2);
    expect(giden.every(m => cihazOf(m.token) !== undefined)).toBe(true);

    // Kayıtlar gönderildi olarak işaretlendi (kutu sayımı `SENT` ister).
    const durumlar = await prisma.notificationDelivery.groupBy({
      by: ['status'],
      where: { userId: U_CIHAZLI },
      _count: true,
    });
    expect(durumlar.map(d => `${d.status}:${d._count}`)).toEqual([
      `SENT:${NOTIFICATION_TEMPLATES.length * 2}`,
    ]);
  }, 60000);
});

// ─────────────────────────────────────────────────────────────────────────────
describe('③ ezilemez — gerçek şablon anahtarı kazanır', () => {
  it('🔴 ③ ezilemez — veri ve şablonun data sütunu templateKey taşısa bile', async () => {
    await prisma.notificationTemplate.create({
      data: {
        key: 'test.push.ezme',
        title: 'Default title',
        body: 'Default body',
        data: { templateKey: 'trade_position_opened', kaynak: 'sablon' },
        variants: {
          create: [
            { locale: TR, title: 'Türkçe başlık', body: 'Türkçe gövde' },
            { locale: EN, title: 'English title', body: 'English body' },
          ],
        },
      },
    });
    for (const userId of [U_CIHAZLI, U_CIHAZSIZ]) {
      await sendNotification({
        userId,
        topic: NotificationTopic.TRADE,
        templateKey: 'test.push.ezme',
        data: { templateKey: 'trade_tp_hit' },
      });
    }
    const satirlar = await prisma.notificationDelivery.findMany({
      where: { userId: { in: [U_CIHAZLI, U_CIHAZSIZ] } },
    });
    expect(satirlar).toHaveLength(3);
    for (const s of satirlar) {
      // şablonun kendi `data` sütunu da korunur (eski alan) — yalnız anahtar ezilmez.
      expect(veri(s)).toEqual({ templateKey: 'test.push.ezme', kaynak: 'sablon' });
    }
    const giden = await fcmyeGiden();
    expect(giden).toHaveLength(2);
    for (const m of giden) expect(m.data.templateKey).toBe('test.push.ezme');
  }, 60000);
});

// ─────────────────────────────────────────────────────────────────────────────
const ORDER_ID = '0b9f2c64-6a3e-4c1e-9d3a-6f1f3c2b8e11';

/** Göndericilerin GERÇEK veri şekli (kaynak: çağrı yerlerindeki `data:` blokları). */
const AILE: Array<{ key: string; topic: NotificationTopic; data: SablonVerisi }> = [
  // deployment.service.ts › createOrder (MARKET)
  {
    key: 'trade_position_opened',
    topic: NotificationTopic.TRADE,
    data: { symbol: sembolKisa('ETHUSD'), side: 'Long', powerMultiplier: String(10) },
  },
  // activeMission.service.ts › elle kapanış + toplu kapanış
  {
    key: 'trade_position_closed',
    topic: NotificationTopic.TRADE,
    data: { symbol: sembolKisa('ETHUSD'), price: fiyatYerel(new Decimal('1646.74')) },
  },
  // activeMission.service.ts › TP / SL kapanışı
  {
    key: 'trade_tp_hit',
    topic: NotificationTopic.TRADE,
    data: {
      symbol: sembolKisa('BTCUSDT'),
      price: fiyatYerel(new Decimal('95000.5')),
      level: fiyatYerel(new Decimal('95000')),
    },
  },
  {
    key: 'trade_sl_hit',
    topic: NotificationTopic.TRADE,
    data: {
      symbol: sembolKisa('SOLUSDT'),
      price: fiyatYerel(new Decimal('142.37')),
      level: fiyatYerel(new Decimal('142.5')),
    },
  },
  // activeMission.service.ts › likidasyon
  {
    key: 'mission_failed',
    topic: NotificationTopic.TRADE,
    data: { symbol: sembolKisa('ETHUSD'), path: 'market' },
  },
  // mission.service.ts › sinyalCalistiBildir
  { key: 'signal_executed', topic: NotificationTopic.SIGNAL, data: { marketTrend: 'BULLISH' } },
  // deployment.worker.ts › fillOrderAndOpenPosition
  {
    key: 'trade_order_filled',
    topic: NotificationTopic.TRADE,
    data: {
      symbol: sembolKisa('ETHUSD'),
      side: 'Short',
      price: fiyatYerel(new Decimal('1646.74')),
      path: 'market',
      orderId: ORDER_ID,
    },
  },
];

describe('④ eski alanlar aynı — işlem ailesi, göndericilerin gerçek veri şekli', () => {
  it('🔴 ④ eski alanlar aynı — dataJson = eski formül + templateKey · FCM data = o + deepLink · metin aynı', async () => {
    for (const a of AILE) {
      await prisma.notificationDelivery.deleteMany({});
      await sendNotification({ userId: U_CIHAZLI, topic: a.topic, templateKey: a.key, data: a.data });

      const satirlar = await prisma.notificationDelivery.findMany({ where: { userId: U_CIHAZLI } });
      expect(`${a.key}: ${satirlar.length}`).toBe(`${a.key}: 2`);
      for (const s of satirlar) {
        const dil = s.locale!;
        const { templateKey, ...eski } = veri(s);
        expect(`${a.key}/${dil}: ${String(templateKey)}`).toBe(`${a.key}/${dil}: ${a.key}`);
        // Anahtarı çıkarınca kalan, eski kodun yazdığının BİREBİR aynısı.
        expect({ [a.key]: eski }).toEqual({ [a.key]: veriyiDuzlestir(a.data, dil) });
        expect(s.title).toBe(renderString(varyant(a.key, dil).title, a.data, dil));
        expect(s.body).toBe(renderString(varyant(a.key, dil).body, a.data, dil));
      }

      const giden = await fcmyeGiden();
      expect(`${a.key}: ${giden.length}`).toBe(`${a.key}: 2`);
      for (const m of giden) {
        const dil = cihazOf(m.token)!.locale;
        expect({ [a.key]: m.data }).toEqual({
          [a.key]: {
            ...veriyiDuzlestir(a.data, dil),
            templateKey: a.key,
            ...(tohum(a.key).deepLink ? { deepLink: tohum(a.key).deepLink } : {}),
          },
        });
        expect(m.notification).toEqual({
          title: renderString(varyant(a.key, dil).title, a.data, dil),
          body: renderString(varyant(a.key, dil).body, a.data, dil),
        });
      }
    }
  }, 60000);

  it('🔴 ④ eski alanlar aynı — iki çapa: kapanış ve dolum, harfiyen', async () => {
    const kapanis = AILE.find(a => a.key === 'trade_position_closed')!;
    const dolum = AILE.find(a => a.key === 'trade_order_filled')!;
    await sendNotification({ userId: U_CIHAZLI, topic: kapanis.topic, templateKey: kapanis.key, data: kapanis.data });
    await sendNotification({ userId: U_CIHAZLI, topic: dolum.topic, templateKey: dolum.key, data: dolum.data });
    const giden = await fcmyeGiden();
    const bul = (key: string, locale: string) =>
      giden.find(m => m.data.templateKey === key && cihazOf(m.token)?.locale === locale);

    expect(bul('trade_position_closed', TR)).toEqual({
      token: CIHAZ_TR.token,
      notification: { title: 'Pozisyon kapandı', body: 'ETH pozisyonun 1.646,74 fiyattan kapandı.' },
      data: { symbol: 'ETH', price: '1.646,74', templateKey: 'trade_position_closed', deepLink: '/pro' },
    });
    expect(bul('trade_order_filled', EN)).toEqual({
      token: CIHAZ_EN.token,
      notification: { title: 'Order filled', body: 'Your ETH Short order filled at 1,646.74.' },
      data: {
        symbol: 'ETH',
        side: 'Short',
        price: '1,646.74',
        path: 'market',
        orderId: ORDER_ID,
        templateKey: 'trade_order_filled',
        deepLink: '/terminal',
      },
    });
  }, 60000);
});

// ─────────────────────────────────────────────────────────────────────────────
describe('⑤ kutu kaydı aynı — DB satırı ve oyuncunun kutu ucu', () => {
  it('🔴 ⑤ kutu kaydı aynı — her sütun eski değerinde, kutu ucu dataJson döndürmez', async () => {
    const tp = AILE.find(a => a.key === 'trade_tp_hit')!;
    await sendNotification({ userId: U_CIHAZLI, topic: tp.topic, templateKey: tp.key, data: tp.data });
    await sendNotification({ userId: U_CIHAZSIZ, topic: tp.topic, templateKey: tp.key, data: tp.data });

    const satirlar = await prisma.notificationDelivery.findMany({
      where: { userId: { in: [U_CIHAZLI, U_CIHAZSIZ] } },
    });
    // Cihaz başına bir satır; cihazsız oyuncuya tek satır (kutu kaydı) — sayı değişmedi.
    expect(satirlar).toHaveLength(3);

    /** Eski kodun bu çağrı için yazacağı satır (dataJson hariç). */
    const eskiSatir = (userId: string, deviceTokenId: string | null, locale: string, timezone: string) => ({
      userId,
      deviceTokenId,
      topic: NotificationTopic.TRADE,
      locale,
      timezone,
      title: renderString(varyant(tp.key, locale).title, tp.data, locale),
      body: renderString(varyant(tp.key, locale).body, tp.data, locale),
      deepLink: '/terminal',
      imageUrl: null,
      sound: null,
      status: 'QUEUED',
      campaignId: null,
      campaignRunId: null,
      dedupeKey: null,
      ttlSeconds: null,
      providerMsgId: null,
      errorCode: null,
      errorMessage: null,
      sendingAt: null,
      sentAt: null,
      deliveredAt: null,
      openedAt: null,
    });
    const beklenen = [
      eskiSatir(U_CIHAZLI, CIHAZ_TR.id, TR, 'Europe/Istanbul'),
      eskiSatir(U_CIHAZLI, CIHAZ_EN.id, EN, 'America/New_York'),
      eskiSatir(U_CIHAZSIZ, null, TR, 'Europe/Istanbul'),
    ];
    const sutunlar = Object.keys(beklenen[0]) as Array<keyof NotificationDelivery>;
    const sirala = <T extends { userId: string | null; locale: string | null }>(xs: T[]) =>
      [...xs].sort((a, b) => `${a.userId}|${a.locale}`.localeCompare(`${b.userId}|${b.locale}`));
    expect(
      sirala(satirlar).map(s => Object.fromEntries(sutunlar.map(k => [k, s[k]]))),
    ).toEqual(sirala(beklenen));

    // dataJson: eski formül + YALNIZ templateKey.
    for (const s of satirlar) {
      const { templateKey, ...eski } = veri(s);
      expect(templateKey).toBe('trade_tp_hit');
      expect(eski).toEqual(veriyiDuzlestir(tp.data, s.locale!));
    }

    // Oyuncunun kutusu: aynı uç, aynı alanlar — dataJson (ve anahtar) yok.
    await fcmyeGiden();
    for (const [userId, adet] of [
      [U_CIHAZLI, 2],
      [U_CIHAZSIZ, 1],
    ] as const) {
      const kutu = await setSecureContext({ userId, roles: ['USER'], permissions: [] }, () =>
        getNotificationsDeliveryList(listItemRequestSchema.parse({ query: {} })),
      );
      expect(kutu.data).toHaveLength(adet);
      for (const kayit of kutu.data) {
        expect(Object.keys(kayit).sort()).toEqual([
          'body',
          'deepLink',
          'id',
          'imageUrl',
          'openedAt',
          'sentAt',
          'title',
          'topic',
        ]);
        expect(JSON.stringify(kayit)).not.toContain('templateKey');
        expect(kayit.deepLink).toBe('/terminal');
      }
    }
  }, 60000);
});

// ─────────────────────────────────────────────────────────────────────────────
describe('⑥ limit dolumu uçtan uca — orderId', () => {
  async function mkCore(userId: string, balance = 10_000) {
    const core = await prisma.memoryCore.create({
      data: { userId, p1xBalance: balance, strategyMode: 'BARBELL' },
    });
    await prisma.memoryCorePoolBalance.create({
      data: { memoryCoreId: core.id, pool: 'MAIN', p1xBalance: balance, p1xReserved: 0 },
    });
  }

  it('🔴 ⑥ limit dolumu uçtan uca — gerçek dolum → kuyruk yükü → gerçek bildirim işçisi → FCM data', async () => {
    const u = await oyuncu('dolum');
    await mkCore(u);
    const cihazEN = await cihaz(u, EN, 'America/New_York');
    mockedPrice.mockResolvedValue(new Decimal(100));
    mockedQuoted.mockResolvedValue({ price: new Decimal(100), source: 'PROXY' });
    const order = await createOrder({
      userId: u,
      symbol: 'T0601USDT',
      side: 'REINFORCE',
      type: 'LIMIT',
      mode: 'MARKET',
      price: '100',
      baseEnergy: '100',
      powerMultiplier: 10,
      source: 'MARKETPLACE',
    });
    expect(order.status).toBe('PENDING');

    // 1) GERÇEK dolum — fiyat seviyeye gelir.
    const worker = new DeploymentWorker({
      prisma,
      logger,
      publisher: pub,
      subscriber: sub,
      createPosition,
      publishPositionCreated,
    });
    await worker.start();
    try {
      mockedPrice.mockResolvedValue(new Decimal(105));
      mockedQuoted.mockResolvedValue({ price: new Decimal(105), source: 'PROXY' });
      await call(worker, 'pollPrices');
    } finally {
      await worker.stop();
    }
    expect((await prisma.deployment.findUniqueOrThrow({ where: { id: order.id } })).status).toBe(
      'FILLED',
    );

    // 2) Kuyruk yükü: emir kimliği METİN, emrin kendisi, pozisyonun orderId'si.
    const yukler = kuyrukYuku.mock.calls
      .map(c => c[0] as { userId: string; templateKey: string; data: Record<string, unknown> })
      .filter(y => y.templateKey === 'trade_order_filled' && y.userId === u);
    expect(yukler).toHaveLength(1);
    const pos = await prisma.activeMission.findFirstOrThrow({ where: { orderId: order.id } });
    expect(typeof yukler[0].data.orderId).toBe('string');
    expect(yukler[0].data.orderId).toBe(order.id);
    expect(yukler[0].data.orderId).toBe(pos.orderId);
    // eski alanlar aynı — yalnız orderId eklendi.
    expect(yukler[0].data).toEqual({
      symbol: 'T0601',
      side: 'Long',
      price: { 'tr-TR': '105,00', 'en-US': '105.00' },
      path: 'market',
      orderId: order.id,
    });

    // 3) GERÇEK bildirim işçisi işleyicisi (kuyruk → sendNotification).
    const isci = new NotificationEventWorker();
    const once = mockIsciler.length;
    await isci.start();
    expect(mockIsciler.length).toBe(once + 1);
    try {
      await mockIsciler[once].islemci({ id: 'dolum-1', data: yukler[0] });
    } finally {
      await isci.stop();
    }
    const satirlar = await prisma.notificationDelivery.findMany({ where: { userId: u } });
    expect(satirlar).toHaveLength(1);
    expect(veri(satirlar[0])).toEqual({
      symbol: 'T0601',
      side: 'Long',
      price: '105.00',
      path: 'market',
      orderId: order.id,
      templateKey: 'trade_order_filled',
    });

    // 4) FCM'e giden — iOS süzgecinin okuduğu iki alan + eski alanlar + deepLink.
    const giden = await fcmyeGiden();
    expect(giden).toHaveLength(1);
    expect(giden[0]).toEqual({
      token: cihazEN.token,
      notification: { title: 'Order filled', body: 'Your T0601 Long order filled at 105.00.' },
      data: {
        symbol: 'T0601',
        side: 'Long',
        price: '105.00',
        path: 'market',
        orderId: order.id,
        templateKey: 'trade_order_filled',
        deepLink: '/terminal',
      },
    });
  }, 60000);
});

// ─────────────────────────────────────────────────────────────────────────────
const KOK = path.resolve(__dirname, '..', '..');

/** Yorumları ayıkla — yorum kusurun metnini alıntılar ve nöbeti kandırır. */
function koduAyikla(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .split('\n')
    .map(l => {
      const i = l.indexOf('//');
      if (i < 0) return l;
      const once = l.slice(0, i);
      return (once.match(/'/g) ?? []).length % 2 === 1 ? l : once;
    })
    .join('\n');
}

function tsDosyalari(dizin: string): string[] {
  const out: string[] = [];
  for (const g of fs.readdirSync(dizin, { withFileTypes: true })) {
    const p = path.join(dizin, g.name);
    if (g.isDirectory()) out.push(...tsDosyalari(p));
    else if (g.name.endsWith('.ts')) out.push(p);
  }
  return out;
}

const KAYNAK = tsDosyalari(path.join(KOK, 'src')).map(p => ({
  dosya: path.relative(KOK, p),
  kod: koduAyikla(fs.readFileSync(p, 'utf-8')),
}));
const cagiranlar = (desen: RegExp) =>
  KAYNAK.filter(k => desen.test(k.kod))
    .map(k => k.dosya)
    .sort();

describe('⑦ kapsam kapalı — anahtarın yazıldığı yer tek geçit', () => {
  it('🔴 ⑦ kapsam kapalı — teslim kaydını TAM iki yer yaratır, FCM`e TAM bir yol gider', () => {
    // VAKUM: tarama gerçekten src/ ağacını okudu.
    expect(KAYNAK.length).toBeGreaterThan(200);
    // Teslim kaydı yaratan çağrılar (tanım satırı `= async (` eşleşmez).
    expect(cagiranlar(/\bcreateManyDeliveries\s*\(/)).toEqual([
      'src/features/notification/campaign/campaign.service.ts',
      'src/features/notification/notification.service.ts',
    ]);
    // Teslim tablosuna doğrudan yazım yalnız teslim servisinde.
    expect(cagiranlar(/\.notificationDelivery\s*\.\s*(?:create|createMany|createManyAndReturn|upsert)\s*\(/)).toEqual([
      'src/features/notification/delivery/delivery.service.ts',
    ]);
    expect(cagiranlar(/INSERT\s+INTO\s+"?NotificationDelivery/i)).toEqual([]);
    // FCM'e tek yol: kayıt partisi → Firebase.
    expect(cagiranlar(/\bsendPushNotificationBatch\s*\(/)).toEqual([
      'src/features/notification/push/push.service.ts',
    ]);
    expect(cagiranlar(/\.sendEach\s*\(/)).toEqual(['src/core/firebase/push.service.ts']);
  });
});

describe('⑧ çakışma yok — anahtar metne sızmaz', () => {
  it('🔒 ⑧ çakışma yok — hiçbir şablon metninde templateKey / orderId yuvası yok', () => {
    const YUVA = /\{\{\s*(?:templateKey|orderId)\s*\}\}/;
    // VAKUM: desen bir yuvayı gerçekten görür.
    expect(YUVA.test('emir {{orderId}} doldu')).toBe(true);
    const yuvali = NOTIFICATION_TEMPLATES.flatMap(t =>
      t.variants.flatMap(v =>
        [v.title, v.body].filter(s => YUVA.test(s)).map(s => `${t.key}/${v.locale}: ${s}`),
      ),
    );
    expect(yuvali).toEqual([]);
  });
});
