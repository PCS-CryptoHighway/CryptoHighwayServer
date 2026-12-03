/**
 * TH-4 (b) · POZİSYON ANINDA AÇILIR — açılış cevabındaki pozisyon satırı.
 *
 * ═══ NE ════════════════════════════════════════════════════════════════════
 * `POST /processing-queue` bir MARKET emrini doldurduğunda pozisyon AYNI
 * transaction'da açılır (`deployment.service › createOrder`). Cevap bugüne
 * dek yalnız EMRİ taşıyordu; iOS yeni satırı görmek için `/active-intel`
 * listesini İKİNCİ kez çekmek zorundaydı (`positionsDirty` → yeniden çek).
 * Bu yardımcı, o emrin açtığı pozisyonu listenin KENDİ hattından geçirir:
 *
 *   satır (DB, `getPositions`'ın varsayılan görünürlüğüyle)
 *     → `getActiveMissionsWithPnl`  (listenin canlı PnL katmanı)
 *     → `sanitizeMission`           (listenin tel şekli — TEK kaynak)
 *
 * Yani iOS'un eline geçen nesne, o an listeyi çekseydi göreceği satırın
 * AYNISIDIR. Ayrı bir şekillendirici YOKTUR ve olmamalıdır.
 *
 * ═══ NE ZAMAN DÖNMEZ ═══════════════════════════════════════════════════════
 * `undefined` ⇒ çağıran alanı HİÇ yazmaz (`null` da yazmaz); iOS eski yoldan
 * (liste tazelemesi) devam eder:
 *   · emir dolmadı — LIMIT emri `PENDING` doğar, dolum worker'da SONRA olur
 *     (bu durumda DB'ye hiç gidilmez);
 *   · satır listede görünmüyor — arada kapandı (likidasyon / toplu kapanış),
 *     başkasının ya da sinyal pozisyonu;
 *   · satırın VERİTABANI okuması düştü — ya da ondan sonra şekil/PnL
 *     katmanında beklenmedik bir hata çıktı (bugün bilinen bir yolu yok).
 *
 * ═══ FİYAT OKUNAMAZSA ALAN YİNE GELİR ══════════════════════════════════════
 * Canlı fiyat cevap anında okunamazsa (hata ya da `FALLBACK` yer tutucusu)
 * alan DÜŞMEZ: `getActiveMissionsWithPnl` fiyat sorununu kendi içinde yutar
 * (`measuredPriceMap` — sembol haritaya girmez) ve satırı OLDUĞU GİBİ
 * döndürür. O zaman `pnlUsd` veritabanındaki son değerdir (açılışta "0") —
 * aynı anda çekilen liste de AYNI satırı basar, davranış tutarlı (nöbet P7).
 * Bu başlığın ilk hâli "okuma düştü (DB / fiyat künyesi) ⇒ alan yok" diyordu:
 * fiyat kısmı YANLIŞTI (2026-12-03 onarımı, şüpheci inceleme ölçtü).
 *
 * ═══ NEDEN SESSİZ DÜŞER (ama loglar) ═══════════════════════════════════════
 * Buraya gelindiğinde para hareketi BİTMİŞ ve commit edilmiştir. Cevabın bu
 * ek alanı yüzünden başarılı bir emri 500'e çevirmek, oyuncuya "açılmadı"
 * deyip pozisyonu arkada açık bırakmak olurdu — yeni bir yalan. try/catch'in
 * fiilen koruduğu şey bu yüzden SATIR OKUMASIDIR (`findFirst` try'ın İÇİNDE
 * kalır — nöbet P4b): dışına taşınırsa commit edilmiş emir 500 döner.
 *
 * ═══ HANGİ SATIR ═══════════════════════════════════════════════════════════
 * Elle ticarette aynı anda birden çok açık pozisyon MEŞRUDUR (kademeli giriş —
 * `tests/mission/tek-acik-pozisyon.test.ts`). Bu yüzden satır "oyuncunun açık
 * pozisyonu" ya da "en yeni açık pozisyon" diye DEĞİL, yalnız `orderId` ile —
 * BU emrin açtığı satır olarak — bulunur. Aksi hâlde ikinci emrin cevabı ESKİ
 * satırı taşır; iOS onu `id` ile listeye işlerken yeni satır görünmez —
 * sessiz bir başarı taklidi (nöbet P6).
 *
 * Para/teminat hesabına DOKUNMAZ: yalnız OKUR (tek satır + fiyat künyesi).
 */
import { ActiveMissionStatus, DeploymentSource, DeploymentStatus } from '@prisma/client';
import prisma from '../../../core/config/db';
import logger from '../../../core/config/logger';
import { getActiveMissionsWithPnl } from '../activeMission/activeMission.service';
import { sanitizeMission } from '../activeMission/activeMission.sanitize';

export const acilanPozisyonSatiri = async (
  order: { id: string; status?: unknown },
  userId: string,
): Promise<Record<string, unknown> | undefined> => {
  // Dolmamış emrin pozisyonu yoktur — DB'ye hiç gidilmez.
  if (order.status !== DeploymentStatus.FILLED) return undefined;
  try {
    // `getPositions`'ın varsayılan filtresi: kendi satırı · OPEN · sinyal değil.
    // (`orderId` şemada @@unique — en fazla bir satır.)
    const satir = await prisma.activeMission.findFirst({
      where: {
        orderId: order.id,
        userId,
        status: ActiveMissionStatus.OPEN,
        source: { not: DeploymentSource.MISSION },
      },
    });
    if (!satir) return undefined;
    const [canli] = await getActiveMissionsWithPnl([satir]);
    return sanitizeMission(canli);
  } catch (error) {
    logger.error('createOrder.position_echo_failed', { orderId: order.id, error });
    return undefined;
  }
};
