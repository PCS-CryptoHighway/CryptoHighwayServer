/**
 * POZİSYON SATIRININ TEL ŞEKLİ — TEK KAYNAK (2026-12-03).
 *
 * `GET /active-intel` listesinin her satırı ve `POST /active-intel/:id/close`
 * cevabı bu fonksiyondan geçer. `activeMission.controller.ts`'in içindeydi;
 * davranışı DEĞİŞMEDEN buraya taşındı, çünkü ÜÇÜNCÜ bir çıkış da AYNI
 * satırı basıyor: `POST /processing-queue` açılış cevabındaki `position`
 * alanı (TH-4 b — `deployment/acilan-pozisyon.ts`). Kopya şekillendirici
 * YASAK: iki ayrı kopya "aynı satır" sözünü ilk değişiklikte ayrıştırırdı
 * (emsal: `sanitize-side.ts` — "10 ayrı kopya bu hatayı 3,5 ay yaşattı").
 */
import { computeTpSlBand, toWireBand } from './tp-sl.band';
import { withSideFields } from '../sanitize-side';

// Strip internal fields from ActiveMission responses.
//
// `closePrice` BU LİSTEDEN ÇIKARILDI. Bu uçların HEPSİ kullanıcı-kapsamlıdır
// (kendi satırı); oyuncunun KENDİ dolum fiyatını ondan saklamak sessiz
// problemin ta kendisiydi: iOS'ta `TradesCard` "Entry / Close" satırı ve
// ENGRAVE panosu alanı okuyor ama alan hiç gelmediği için her kapanmış trade
// launch'tan beri yalnız "Entry Price" gösteriyordu. TP/SL dolum dürüstlüğü
// (§f "Filled at … — your level was …") tam olarak bu alana dayanır.
//
// `filledPrice` ÖLÜ bir addır (şemada böyle bir kolon yok) — zararsız,
// listede kalması ileride eklenirse sızmasını engeller.
const INTERNAL_FIELDS = [
  'powerMultiplier',
  'deploymentIndex',
  'failureThreshold',
  'filledPrice',
  // Ham kolon adları dışarı çıkmaz; telde `takeProfitPrice`/`stopLossPrice`.
  'takeProfit',
  'stopLoss',
] as const;

export const sanitizeMission = <T extends Record<string, unknown>>(mission: T) => {
  // ÇIKIŞ SINIRI 2/7 — `side` donuk legacy kelime + additive `direction`.
  const result = withSideFields(mission);
  // Map backend fields to iOS-expected field names
  result.entryPrice = String(result.deploymentIndex ?? '0');
  result.marginUsd = String(result.baseEnergy ?? '0');
  result.sizeUsd = String(result.energyP1x ?? result.baseEnergy ?? '0');
  result.pnlUsd = String(result.craftedP1x ?? '0');
  result.leverage = result.powerMultiplier;
  result.signalLocked = result.missionLocked;

  /* TP/SL — saklanan seviyeler + GEÇERLİ BANT.
   *
   * Bant her pozisyonla birlikte iner (yeni uç yok, ekstra istek yok): oyuncu
   * bir şey YAZMADAN ÖNCE sınırları görür, böylece 400 almak istisna olur.
   * `liquidationPrice` bugüne kadar SABİT `null`'dı — iOS alanı okuyordu, hiç
   * dolmuyordu; bant hesabı zaten likidasyon fiyatını ürettiği için aynı
   * hamlede kapanır. Bant fonksiyonları `tp-sl.band.ts`'te durur ve kabul
   * kuralı DA onları çağırır ⇒ gösterilen sınır ile kabul edilen sınır
   * ayrışamaz. */
  result.takeProfitPrice = result.takeProfit == null ? null : String(result.takeProfit);
  result.stopLossPrice = result.stopLoss == null ? null : String(result.stopLoss);
  const band = computeTpSlBand({
    side: mission.side,
    deploymentIndex: (mission.deploymentIndex ?? 0) as never,
    powerMultiplier: (mission.powerMultiplier ?? 1) as never,
  });
  if (band) {
    const wire = toWireBand(band);
    result.tpSlBand = wire;
    result.liquidationPrice = wire.liquidationPrice;
  } else {
    result.tpSlBand = null;
    result.liquidationPrice = null;
  }

  // Strip internal fields
  for (const field of INTERNAL_FIELDS) {
    delete result[field];
  }
  return result;
};

export const sanitizeMissions = <T extends Record<string, unknown>>(missions: T[]) =>
  missions.map(sanitizeMission);
