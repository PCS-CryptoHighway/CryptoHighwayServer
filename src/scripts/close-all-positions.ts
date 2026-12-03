/**
 * OPERATÖR ARACI — tüm açık pozisyonları kapatır, bekleyen emirleri iptal eder.
 *
 *   npx ts-node src/scripts/close-all-positions.ts
 *
 * 🔴 NEDEN YENİDEN YAZILDI (2026-12-03): betik kapanışı KENDİ hesaplıyordu. Hasatla ödenmiş kârı ikinci kez ödüyor,
 * satırı koşulsuz yazıyor, başlığının aksine yayın yapmıyor, Redis'e bağlanmadığı için pozisyonu GİRİŞ fiyatından
 * kapatıyor ve iptal ettiği emrin ayırdığı P1X'i geri vermiyordu. Artık oyuncunun geçtiği aynı iki servisi çağırır.
 *
 * `SIGNAL_CLOSE`: kapanış oyuncunun o an verdiği karar değildir (seri ve TME işlemez), kilitli sinyal pozisyonu da
 * kapanır. Canlı fiyat yoksa pozisyona dokunulmaz (`PRICE_FEED_UNAVAILABLE`); kalan varsa çıkış kodu 1'dir.
 */
import prisma from '../core/config/db';
import redisClient, { initRedis, subscriber } from '../core/config/redis';
import { closeActiveMission } from '../features/leverage/activeMission/activeMission.service';
import { closeOrder } from '../features/leverage/deployment/deployment.service';

type Satir = { id: string; userId: string };

async function hepsi(ad: string, satirlar: Satir[], is: (s: Satir) => Promise<unknown>) {
  let tamam = 0;
  for (const s of satirlar) {
    try {
      await is(s);
      tamam++;
    } catch (err) {
      console.log(`  ❌ ${ad} ${s.id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  console.log(`${ad}: ${tamam}/${satirlar.length}`);
  if (tamam < satirlar.length) process.exitCode = 1;
}

async function main() {
  await initRedis();
  const select = { id: true, userId: true };
  const pozisyonlar = await prisma.activeMission.findMany({ where: { status: 'OPEN' }, select });
  await hepsi('kapanan pozisyon', pozisyonlar, s =>
    closeActiveMission({ positionId: s.id, userId: s.userId, closeReason: 'SIGNAL_CLOSE' }),
  );
  const emirler = await prisma.deployment.findMany({ where: { status: 'PENDING' }, select });
  await hepsi('iptal edilen emir', emirler, s => closeOrder(s.id, s.userId));
}

main()
  .catch(err => {
    console.error('❌ Script failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
    await Promise.allSettled([subscriber.quit(), redisClient.quit()]);
    process.exit();
  });
