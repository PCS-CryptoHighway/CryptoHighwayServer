/* eslint-disable @typescript-eslint/no-var-requires */

const closeIfOpenRedisClient = async (client: any) => {
  if (!client || !client.isOpen) return;

  try {
    if (typeof client.quit === 'function') {
      await client.quit();
      return;
    }
    if (typeof client.close === 'function') {
      await client.close();
      return;
    }
    if (typeof client.disconnect === 'function') {
      client.disconnect();
    }
  } catch {
    // best-effort cleanup
  }
};

/**
 * KUYRUK KAPATMA — "sessizce yut" KALDIRILDI.
 *
 * Eski hâlde TEK bir `catch {}` her şeyi yutuyordu; `require.resolve` bir
 * YENİDEN ADLANDIRMA yüzünden patlasa bile kimse duymuyordu. Denetimde bu
 * listede İKİ ÖLÜ YOL bulundu:
 *   • `marketplace/order/market.order.queue`  → gerçek yol
 *     `marketplace/deployment/market.deployment.queue`
 *   • `bot/bot.queue`                         → `src/features/bot/` KLASÖRÜ YOK
 * Yani BullMQ kuyruğu test sonunda HİÇ kapanmıyordu.
 *
 * Artık iki durum AYRIŞTIRILIR:
 *   • modül çözülemedi (yol bayat)  → GÜRÜLTÜLÜ uyarı; sessizce geçmez
 *   • modül çözüldü ama bu koşumda yüklenmedi → normal, sessiz
 */
const closeQueueIfLoaded = async (modulePath: string, exportName: string) => {
  let resolved: string;
  try {
    resolved = require.resolve(modulePath);
  } catch {
    // eslint-disable-next-line no-console
    console.warn(
      `[test-teardown] BAYAT KUYRUK YOLU: '${modulePath}' çözülemedi — ` +
        'modül taşınmış/silinmiş olabilir. Kuyruk KAPATILAMIYOR; jest süreci ' +
        'açık handle yüzünden çıkmayabilir. Yolu güncelleyin veya satırı silin.',
    );
    return;
  }

  if (!require.cache[resolved]) return;

  try {
    const mod = require(modulePath);
    const queue = mod?.[exportName];
    if (queue && typeof queue.close === 'function') {
      // 🔴 GEÇ 'error' OLAYI SUSTURULUR (2026-08-16) — SÜİTİ KARARSIZ YAPIYORDU.
      //
      // Ölçüm: tam süit üst üste koşuldu ve kırmızı sayısı 11 · 15 · 31 · 11
      // arasında oynadı; KURBAN HER KOŞUDA DEĞİŞTİ (bir koşuda
      // storefront-guard, diğerinde store.search-order). Hata mesajı hep
      // aynıydı: `Unhandled error. ([Error: Connection is closed.])` →
      // bullmq/redis-connection.
      //
      // Mekanizma: bu `afterAll` HER SÜİTTEN SONRA koşar (setupFilesAfterEnv)
      // ve kuyrukları kapatır. BullMQ kapanmış bağlantı üzerinde yeniden
      // bağlanmayı dener ve ASENKRON bir 'error' yayar; o olay bir SONRAKİ
      // süit koşarken düşer ve jest onu O SÜİTE yazar. Yani suçsuz bir test
      // rastgele kırmızıya döner.
      //
      // ⚠ Bu bir maskeleme DEĞİLDİR: susturulan tek şey, KAPATILMAKTA OLAN
      // bir kuyruğun kendi teardown gürültüsüdür. Gerçek test hataları
      // etkilenmez — ve kararsız bir kapı, kapı olmamaktan kötüdür
      // ("11 kırmızı artmamalı" ölçütü ancak sayı KARARLIYSA anlam taşır).
      // ⚠ DOĞRU KATMAN: olayı yayan `Queue` DEĞİL, altındaki
      // `RedisConnection`dır (yığın izi: `RedisConnection.emit`). İlk denemede
      // handler Queue'ya bağlandı ve kararsızlık DEVAM ETTİ — ölçüldü.
      if (typeof queue.on === 'function') {
        queue.on('error', () => undefined);
      }
      const conn = (queue as unknown as { connection?: { on?: Function } }).connection;
      if (conn && typeof conn.on === 'function') {
        conn.on('error', () => undefined);
      }
      // ioredis istemcisinin kendisi de susturulur (close sırasında yeniden
      // bağlanma denemesi buradan da yayılabiliyor).
      try {
        const client = await (queue as unknown as { client?: Promise<any> }).client;
        if (client && typeof client.on === 'function') {
          client.on('error', () => undefined);
        }
      } catch {
        // istemci zaten kapalıysa sorun değil
      }
      await queue.close();
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.warn(`[test-teardown] '${modulePath}' kapatılamadı: ${String(err)}`);
  }
};

afterAll(async () => {
  // Close Prisma singleton when used by tests.
  try {
    const prisma = require('../../src/core/config/db').default;
    if (prisma && typeof prisma.$disconnect === 'function') {
      await prisma.$disconnect();
    }
  } catch {
    // best-effort cleanup
  }

  // LFA İZOLE BAĞLANTI HAVUZU (20.41) — redis istemcilerinden ÖNCE boşalır.
  // ⚠ Bu satır olmadan havuz jest sürecini ayakta tutar: ilk denemede test
  // koşumu 6,5 s'den 600 s+'ye çıktı ve değişiklik geri alındı. Bu dosyanın
  // kendi başlığı zaten yazıyordu: "kapatılmayan her soket jest sürecini
  // sonsuza dek ayakta tutar."
  try {
    const lfaRedis = require('../../src/features/lfa/lfa.redis');
    if (typeof lfaRedis?.izoleHavuzuBosalt === 'function') {
      await lfaRedis.izoleHavuzuBosalt();
    }
  } catch {
    // modül bu koşumda yüklenmediyse sorun değil
  }

  // Close Redis clients when opened in tests.
  try {
    const redisModule = require('../../src/core/config/redis');
    await closeIfOpenRedisClient(redisModule.default);
    await closeIfOpenRedisClient(redisModule.subscriber);
    await closeIfOpenRedisClient(redisModule.publisher);
  } catch {
    // best-effort cleanup
  }

  /* Close BullMQ queues only if they were already loaded in the current runtime.
   *
   * BU LİSTE TAM OLMALI. `src/app` import edildiği anda her kuyruk modülü
   * module-scope'ta `new Queue(...)` çalıştırır ve BİR ioredis soketi açar;
   * kapatılmayan her soket jest sürecini sonsuza dek ayakta tutar.
   * Doğrulama komutu (beş modül → beş soket):
   *   grep -rn "new Queue(" src --include='*.ts'
   */
  await closeQueueIfLoaded('../../src/features/leaderboard/leaderboard.queue', 'leaderboardQueue');
  await closeQueueIfLoaded('../../src/features/notification/notification.queue', 'notificationQueue');
  await closeQueueIfLoaded('../../src/features/reward/reward.queue', 'rewardQueue');
  // DÜZELTİLDİ: eski yol `marketplace/order/market.order.queue` idi; yeniden
  // adlandırma sonrası ÇÖZÜLMÜYORDU ve `catch {}` bunu yutuyordu.
  await closeQueueIfLoaded(
    '../../src/features/marketplace/deployment/market.deployment.queue',
    'marketOrderQueue',
  );
  // EKLENDİ: listede HİÇ YOKTU — soketi hiç kapanmıyordu.
  await closeQueueIfLoaded('../../src/features/analytics/analytics.queue', 'analyticsQueue');

  // KALDIRILDI: `src/features/bot/` klasörü artık YOK. Bloğun tamamı ölü koddu
  // ve `catch {}` bunu gizliyordu.
});

/**
 * SUPERTEST YALNIZ 127.0.0.1'DE AÇAR (2026-12-03) — sahte kırmızının kökü.
 *
 * `request(app)` her istekte `app.listen(0)` ile IPv6 `::` üstünde rastgele kapı açar, sonra `127.0.0.1:<kapı>`ya gider.
 * O kapıyı 127.0.0.1'de tutan BAŞKA bir yerel süreç varsa (paralel ajan koşusu, önizleme sunucusu) istek ONA düşer:
 * sahte 401 ya da boş gövde. Ölçüldü: ~300 koşuda 4; aynı gün yayın kapısını da bir kez kapattı (kpi-endpoint).
 * `_listen2` IP'yi DNS'siz ve eşzamanlı bağlar (`listen(0, '127.0.0.1')` eşzamansızdır, `address()` null döner).
 */
const buTest = expect.getState().testPath;
// Yalnız supertest kullanan süitte yüklenir: 500 süitin her birine ~0,1 sn eklemesin.
if (buTest && require('fs').readFileSync(buTest, 'utf8').includes('supertest')) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const SupertestIstek: any = require('supertest/lib/test');
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  SupertestIstek.prototype.serverAddress = function (app: any, yol: string) {
    if (!app.address()) {
      app._listen2('127.0.0.1', 0, 4, 511);
      this._server = app;
    }
    const protokol = app instanceof require('https').Server ? 'https' : 'http';
    return `${protokol}://127.0.0.1:${app.address().port}${yol}`;
  };
}
