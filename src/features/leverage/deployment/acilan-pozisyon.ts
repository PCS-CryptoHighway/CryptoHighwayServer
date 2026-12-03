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
 *   · okuma düştü (DB / fiyat künyesi).
 *
 * ═══ NEDEN SESSİZ DÜŞER (ama loglar) ═══════════════════════════════════════
 * Buraya gelindiğinde para hareketi BİTMİŞ ve commit edilmiştir. Cevabın bu
 * ek alanı yüzünden başarılı bir emri 500'e çevirmek, oyuncuya "açılmadı"
 * deyip pozisyonu arkada açık bırakmak olurdu — yeni bir yalan.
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
