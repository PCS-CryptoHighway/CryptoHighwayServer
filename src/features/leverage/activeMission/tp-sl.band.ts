/**
 * TP/SL GEÇERLİ BANT — TEK KAYNAK.
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * NEDEN TEK MODÜL
 *
 * Bandı HEM `sanitizeMission` (oyuncuya gösterilen sınırlar) HEM `addOrder`
 * (kabul kuralı) çağırır. İkisi ayrı yerde hesaplansaydı er geç ayrışırlardı:
 * ekranda "şu aralık" yazarken sunucu o aralığın ucunu reddederdi. Ayrışma
 * `tests/tpsl/tpsl.band.test.ts` T7'de kapanır (bandın uçlarında üretilen
 * değerler doğrulamadan İSTİSNASIZ geçer).
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * BANT NEREDEN TÜRÜYOR — UYDURMA SABİT YOK
 *
 * `calculatePnL` (src/utils/p1xelScore.ts):
 *     size = baseEnergy × L / E
 *     REINFORCE: pnl = (P − E) × size      ATTACK: pnl = (E − P) × size
 * `isPastLiquidationThreshold` (liquidation.safety.ts, oran 1, `gte`):
 *     |pnl| ≥ baseEnergy
 * İkisi birlikte:
 *     |P − E| ≥ E / L      ⇒  LONG:  liq = E × (1 − 1/L)
 *                             SHORT: liq = E × (1 + 1/L)
 * Yani "stop odası" tam olarak E/L'dir; yüzde olarak 100/L.
 *
 * DİKKAT — bu ders BU SİMÜLASYONUN dersidir, piyasa gerçeği değil: burada
 * komisyon yok (`calculateFee` → 0), funding yok, maintenance margin yok,
 * likidasyon teminatın TAM %100'ünde ve kaldıraç 11011x'e çıkabiliyor.
 * Oyuncuya giden metinler eskiden bu yüzden "in this simulation" ile
 * künyelenirdi; 2026-12-03 Reader hükmüyle (HUKUM DOKUNULMAZ 7, a4f27c0)
 * künye SÖKÜLDÜ — oyun yüzeyinde damga yok. Cümleler zaten "this LONG/SHORT",
 * "your liquidation" diye BU pozisyonu anlatır; genel piyasa iddiası kurmaz.
 * Nöbet: tests/notification/oyuncu-metni-damga-yok.test.ts
 *
 * ─────────────────────────────────────────────────────────────────────────────
 * YÖN — `directionOf()` TEK KAYNAK
 *
 * Ham enum yorumu (`side === 'ATTACK'`) burada TEKRARLANMAZ. Ayrıca telde
 * duran legacy `side` kelimesi matematiğin TERSİDİR (ATTACK → "LONG", bkz.
 * sanitize-side.ts). Bu yüzden **`tpSlBand.direction` otoritedir**: sunucunun
 * hata cümlesindeki "LONG/SHORT" kelimesi `direction` ile tutarlıdır, donuk
 * `side` alanıyla DEĞİL. Yalnız `side` okuyan eski bir kurulum, ATTACK satırı
 * için "Long" gösterirken sunucu mesajı "for this SHORT" diyebilir — istemci
 * tarafı ön-doğrulama bu yüzden KELİMEYE değil, sunucunun gönderdiği SAYISAL
 * sınırlara (stopLossMin/Max, takeProfitMin/Max) bakmak zorundadır.
 */
import { Decimal } from '@prisma/client/runtime/library';
import { directionOf, TradeDirection } from '../sanitize-side';

/** Şema precision'ı — `@db.Decimal(36, 6)`. Bant ızgarası budur. */
export const TP_SL_SCALE = 6;
/** Bir ızgara adımı (`g`). Bandın uçları buna göre İÇERİ yuvarlanır. */
export const TP_SL_GRID = new Decimal('0.000001');

const ceilGrid = (v: Decimal) => v.toDecimalPlaces(TP_SL_SCALE, Decimal.ROUND_CEIL);
const floorGrid = (v: Decimal) => v.toDecimalPlaces(TP_SL_SCALE, Decimal.ROUND_FLOOR);

export type TpSlBandNumbers = {
  direction: TradeDirection;
  entry: Decimal;
  /** Likidasyon fiyatı — TAM değer (yuvarlanmamış). */
  liquidation: Decimal;
  /** Kapsayıcı alt sınır; bant boşsa null. */
  stopLossMin: Decimal | null;
  /** Kapsayıcı üst sınır; bant boşsa null. */
  stopLossMax: Decimal | null;
  stopLossAvailable: boolean;
  /** Stop odası = 100 / kaldıraç. TAM (yuvarlanmamış). */
  stopLossRoomPct: Decimal;
  takeProfitMin: Decimal;
  /** LONG'da üst sınır yok. */
  takeProfitMax: Decimal | null;
  leverage: number;
};

export type PositionBandInput = {
  side: unknown;
  deploymentIndex: Decimal | string | number;
  powerMultiplier: Decimal | number | string;
};

const dec = (v: Decimal | string | number): Decimal =>
  v instanceof Decimal ? v : new Decimal(String(v));

/**
 * Likidasyon fiyatı. `isPastLiquidationThreshold` + `calculatePnL`'den
 * TÜRETİLİR; ayrı bir formül uydurulmaz.
 *   LONG  → E × (1 − 1/L)      (L = 1 ⇒ 0: fiyat sıfırlanmadan likide olmaz)
 *   SHORT → E × (1 + 1/L)
 * Yön çözülemezse `null` (belirsiz yönle fiyat uydurulmaz).
 */
export const liquidationPriceOf = (pos: PositionBandInput): Decimal | null => {
  const direction = directionOf(pos.side);
  if (!direction) return null;
  const entry = dec(pos.deploymentIndex);
  const leverage = dec(pos.powerMultiplier);
  if (leverage.lte(0)) return null;
  const room = entry.div(leverage);
  return direction === 'LONG' ? entry.minus(room) : entry.plus(room);
};

/**
 * Geçerli TP/SL bandı. Yön çözülemezse `null` — çağıran 500 üretir, tahmin
 * etmez (bkz. §b kural 5).
 */
export const computeTpSlBand = (pos: PositionBandInput): TpSlBandNumbers | null => {
  const direction = directionOf(pos.side);
  if (!direction) return null;
  const entry = dec(pos.deploymentIndex);
  const leverage = dec(pos.powerMultiplier);
  if (leverage.lte(0) || entry.lte(0)) return null;

  const liquidation = direction === 'LONG'
    ? entry.minus(entry.div(leverage))
    : entry.plus(entry.div(leverage));

  let stopLossMin: Decimal | null;
  let stopLossMax: Decimal | null;
  let takeProfitMin: Decimal;
  let takeProfitMax: Decimal | null;

  if (direction === 'LONG') {
    // Stop girişin ALTINDA ve likidasyonun İÇİNDE.
    stopLossMin = ceilGrid(liquidation.plus(TP_SL_GRID));
    stopLossMax = floorGrid(entry.minus(TP_SL_GRID));
    takeProfitMin = ceilGrid(entry.plus(TP_SL_GRID));
    takeProfitMax = null;
  } else {
    stopLossMin = ceilGrid(entry.plus(TP_SL_GRID));
    stopLossMax = floorGrid(liquidation.minus(TP_SL_GRID));
    takeProfitMin = TP_SL_GRID;
    takeProfitMax = floorGrid(entry.minus(TP_SL_GRID));
  }

  const stopLossAvailable =
    stopLossMin != null && stopLossMax != null && stopLossMin.lte(stopLossMax);
  if (!stopLossAvailable) {
    stopLossMin = null;
    stopLossMax = null;
  }

  return {
    direction,
    entry,
    liquidation,
    stopLossMin,
    stopLossMax,
    stopLossAvailable,
    stopLossRoomPct: new Decimal(100).div(leverage),
    takeProfitMin,
    takeProfitMax,
    leverage: Number(leverage.toString()),
  };
};

/** Kapsayıcı (inclusive) sınır kontrolü — kabul kuralı da bunu çağırır. */
export const isWithinStopLossBand = (band: TpSlBandNumbers, value: Decimal): boolean => {
  if (!band.stopLossAvailable || !band.stopLossMin || !band.stopLossMax) return false;
  return value.gte(band.stopLossMin) && value.lte(band.stopLossMax);
};

export const isWithinTakeProfitBand = (band: TpSlBandNumbers, value: Decimal): boolean => {
  if (value.lt(band.takeProfitMin)) return false;
  if (band.takeProfitMax && value.gt(band.takeProfitMax)) return false;
  return true;
};

/**
 * Bant sınırını METNE çevirir — **YUVARLAMA YOK.**
 *
 * Sınırlar zaten 6 basamaklık ızgarada durduğu için tam basılabilirler. Bu
 * kritik: 2 basamağa yuvarlanmış bir sınır (örn. `109999.999999` → "110,000.00")
 * bandın DIŞINDA bir sayı basar ve oyuncu onu geri yazdığında 400 alır —
 * "sunucunun kabul ettiği her değer saklanabilir ve mesaj doğruyu söyler"
 * iddiası tam da en çok savunulduğu yerde çökerdi.
 */
export const formatLevel = (v: Decimal): string => {
  const fixed = v.toFixed(TP_SL_SCALE);
  const [intPart, fracRaw = ''] = fixed.split('.');
  const grouped = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = fracRaw.replace(/0+$/, '');
  if (!frac) return `${grouped}.00`;
  return `${grouped}.${frac.length === 1 ? `${frac}0` : frac}`;
};

/** Stop odası yüzdesi — metin (mesaj + log). En fazla 4 anlamlı basamak. */
export const formatRoomPct = (pct: Decimal): string => {
  const s = pct.toSignificantDigits(4, Decimal.ROUND_HALF_UP).toFixed();
  return s;
};

/** Likidasyon fiyatının GÖSTERİM değeri — bandın DIŞINA yuvarlanır. */
export const displayLiquidation = (band: TpSlBandNumbers): Decimal =>
  band.direction === 'LONG' ? floorGrid(band.liquidation) : ceilGrid(band.liquidation);

export type TpSlBandWire = {
  direction: TradeDirection;
  entryPrice: string;
  liquidationPrice: string;
  stopLossMin: string | null;
  stopLossMax: string | null;
  stopLossAvailable: boolean;
  stopLossRoomPct: number;
  takeProfitMin: string;
  takeProfitMax: string | null;
  /** §f — dolum, seviye değil TETİKLEYEN TICK fiyatıdır. Dürüstlük bayrağı. */
  fillIsTickPrice: true;
};

export const toWireBand = (band: TpSlBandNumbers): TpSlBandWire => ({
  direction: band.direction,
  entryPrice: band.entry.toFixed(TP_SL_SCALE),
  liquidationPrice: displayLiquidation(band).toFixed(TP_SL_SCALE),
  stopLossMin: band.stopLossMin ? band.stopLossMin.toFixed(TP_SL_SCALE) : null,
  stopLossMax: band.stopLossMax ? band.stopLossMax.toFixed(TP_SL_SCALE) : null,
  stopLossAvailable: band.stopLossAvailable,
  stopLossRoomPct: Number(band.stopLossRoomPct.toSignificantDigits(6).toFixed()),
  takeProfitMin: band.takeProfitMin.toFixed(TP_SL_SCALE),
  takeProfitMax: band.takeProfitMax ? band.takeProfitMax.toFixed(TP_SL_SCALE) : null,
  fillIsTickPrice: true,
});

/* ══════════════════════════════════════════════════════════════════════════ *
 * HATA CÜMLELERİ — RAKAMLI, SESSİZ DEĞİL
 *
 * `errorMiddleware` yanıt gövdesine yalnız status/message/code koyar;
 * `details` YALNIZ log'a düşer. Dolayısıyla bant MESAJIN İÇİNDE olmak
 * zorundadır — iOS bu cümleyi `dynamicMessage` olarak taşır ve hata
 * sheet'inde AYNEN gösterir.
 * ══════════════════════════════════════════════════════════════════════════ */

export const stopLossOutOfBandMessage = (band: TpSlBandNumbers): string =>
  `Stop loss must be between ${formatLevel(band.stopLossMin!)} and ${formatLevel(
    band.stopLossMax!,
  )} for this ${band.direction}. Beyond that, liquidation happens first — the stop could never fire.`;

export const takeProfitOutOfBandMessage = (band: TpSlBandNumbers): string =>
  band.direction === 'LONG'
    ? `Take profit must be above ${formatLevel(band.entry)} for this LONG.`
    : `Take profit must be below ${formatLevel(band.entry)} for this SHORT.`;

export const stopLossUnavailableMessage = (band: TpSlBandNumbers): string =>
  `At ${band.leverage}x, your liquidation sits ${formatRoomPct(
    band.stopLossRoomPct,
  )}% from entry. There is no room for a stop inside it — at this leverage, liquidation IS your stop.`;
