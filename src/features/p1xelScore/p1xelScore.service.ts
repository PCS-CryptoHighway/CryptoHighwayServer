import prisma from '../../core/config/db';
import logger from '../../core/config/logger';
import { NetWorthBreakdown, PnLResponse, PnlPeriod, UnifiedPnlStatsResponse } from './p1xelScore.types';
import { getMemoryCoreByUserId } from '../memoryCore/memoryCore.service';
import { getActiveMissionsWithPnl } from '../leverage/activeMission/activeMission.service';
import { ActiveMission, ActiveMissionStatus } from '@prisma/client';

/** Açık pozisyonlar, ödenecek uPnL'leriyle (`craftedP1x` = pozisyon kartının bastığı sayı). */
const acikPozisyonlariOku = async (userId: string): Promise<ActiveMission[]> =>
  getActiveMissionsWithPnl(
    await prisma.activeMission.findMany({
      where: { userId, status: ActiveMissionStatus.OPEN },
    }),
  );

/**
 * Açık pozisyonların servetteki değeri = kapanışta İADE edilecek tutarların toplamı.
 * Pozisyon başına `max(0, baseEnergy + craftedP1x)`; `craftedP1x` burada
 * `getActiveMissionsWithPnl` çıktısıdır (hasat düşülmüş ödenecek uPnL).
 * Kural kaynağı `activeMission.service#closeActiveMission`: iade = max(0, teminat + ödenecek PnL).
 */
export const acikPozisyonDegeri = (
  acikPozisyonlarPnlIle: Array<{ baseEnergy: unknown; craftedP1x: unknown }>,
): number =>
  acikPozisyonlarPnlIle.reduce(
    (toplam, pos) =>
      toplam + Math.max(0, Number(pos.baseEnergy || 0) + Number(pos.craftedP1x || 0)),
    0,
  );

/**
 * NET SERVET — oyuncunun ŞU AN sahip olduğu her şey (P1X).
 *
 *   total = Σ havuz p1xBalance                        (likit bakiye)
 *         + Σ havuz p1xReserved                       (DOLMAMIŞ emirlerin rezervi)
 *         + envanter                                  (adet × son fiyat)
 *         + Σ AÇIK pozisyon max(0, teminat + ödenecek uPnL)   (`acikPozisyonDegeri`)
 *
 * ═══ KAPATILAN KUSUR (2026-12-03, canlı veri kolu V2) ═══════════════════
 * Açık pozisyonun teminatı SAYILMIYORDU. Eski yorum "pozisyon açma fonu
 * Balance'tan Reserved'a taşır" diyordu — YANLIŞTI. Ölçülen para yolu:
 *   · emir açılırken teminat bakiyeden rezerve geçer (`reserveFunds`,
 *     LEVERAGE_ORDER_CREATE) ama pozisyon AÇILDIĞI AN rezervden de düşer
 *     (`createPosition`, RESERVED çekimi, ACTIVE_MISSION_OPEN);
 *   · sinyal büyütmesi doğrudan BAKİYEDEN çeker (`increaseMissionEnergy`, MISSION_SCALE).
 * Teminat yalnız `ActiveMission.baseEnergy`de yaşar. Canlı kanıt (salt-okur,
 * 2026-12-02 23:54:34Z): ikinci Uygula bakiyeden 4,56 trilyonu pozisyona taşıdı
 * (teminat 0,27 → 4,83 trilyon); prod'da p1xReserved = 0 ⇒ net servet ve saatlik
 * anlık görüntü (`processDailyMemoryCoreSnapshots`) bu 4,83 trilyonu GÖRMÜYORDU.
 *
 * ═══ KARAR: gerçekleşmemiş kâr/zarar DAHİL (piyasa değeri) ═══════════════
 * 1. PnL (`islemPnlHesapla`, ea491b0) açık pozisyonun ödenecek uPnL'ini sayar.
 *    Servet yalnız teminatı saysaydı fiyat oynarken PnL "+X" der, servet
 *    kıpırdamaz, kapanışta bir anda zıplardı. uPnL dahil ⇒ her an
 *    Δservet = işlem PnL'i + giriş/çıkış akışları; ikisi AYNI kaynaktan
 *    (`getActiveMissionsWithPnl`). Açılış, büyütme, hasat ve kapanış serveti
 *    DEĞİŞTİRMEZ (para cepten cebe geçer); yalnız fiyat ve akışlar değiştirir.
 * 2. Envanter zaten piyasa fiyatıyla sayılıyor; pozisyonun karşılığı kapanışta
 *    iade edilecek tutardır.
 * 3. Hasat (`settledP1x`) bakiyeye çoktan yattı ve ödenecek uPnL'den düşülü ⇒ çift sayım yok.
 * 4. Taban 0: teminatın ötesindeki kayıp bakiyeden alınmaz (iade 0'ın altına inmez).
 * 5. Teminat `baseEnergy`dir; `energyP1x` = teminat × kaldıraç (pozisyonun BÜYÜKLÜĞÜ, para değil).
 * 6. Fiyat ölçülemezse (`FALLBACK`) satır olduğu gibi döner; açık pozisyonun kayıtlı
 *    `craftedP1x`i 0'dır (yalnız kapanışta yazılır) ⇒ servet teminatı sayar,
 *    uydurma fiyattan kâr/zarar YAZMAZ.
 *
 * Dönüş (`NetWorthBreakdown`) İÇ tiptir — istemciye `getPnlStats` yalnız
 * `currentNetWorth` (= total) gönderir; yanıt şekli değişmedi.
 *
 * @param acikPozisyonlarPnlIle aynı yanıtta PnL de hesaplanıyorsa (`getPnlStats`)
 *   servet AYNI uPnL anlık görüntüsünü kullansın diye verilir; yoksa burada okunur.
 */
export const calculateCurrentNetWorth = async (
  userId: string,
  acikPozisyonlarPnlIle?: ActiveMission[],
): Promise<NetWorthBreakdown> => {
  // 1. Get Memory Core Balance
  const memoryCore = await prisma.memoryCore.findUnique({
    where: { userId },
    include: { poolBalances: true },
  });

  if (!memoryCore) {
    throw new Error('MemoryCore not found');
  }

  // 2. Calculate Inventory Value
  // We need to fetch all user items and their corresponding TradePair lastPrice
  // Also include reserved quantities (Store Service, Market V2 Orders etc.)
  const userItems = await prisma.userItem.findMany({
    where: { userId, quantity: { gt: 0 } },
    include: {
      item: {
        include: {
          techNetworksAsBase: {
            where: { quoteAsset: 'P1X', status: 'ACTIVE' }, // Only consider USD pairs
            take: 1, // Assume one primary USD pair
            select: { lastPrice: true },
          },
        },
      },
      userItemReservations: {
        where: { status: 'ACTIVE' },
        select: { quantity: true, consumedQuantity: true },
      },
      marketItemReservations: {
        where: { status: 'ACTIVE' },
        select: { quantity: true, consumedQuantity: true },
      },
      // Note: StoreItems usually use UserItemReservation, so we check that table.
      // If storeItems relation was needed directly, we'd check it, but reservation table is central.
    },
  });

  let inventoryValue = 0;

  for (const userItem of userItems) {
    const tradePair = userItem.item.techNetworksAsBase[0];
    const price = tradePair?.lastPrice ? Number(tradePair.lastPrice) : 0;

    // Calculate Total Quantity = Available + Reserved (UserItemRes) + Reserved (MarketItemRes)
    const reservedQty = userItem.userItemReservations.reduce(
      (acc, r) => acc + (r.quantity - r.consumedQuantity),
      0,
    );
    const marketReservedQty = userItem.marketItemReservations.reduce(
      (acc, r) => acc + (r.quantity - r.consumedQuantity),
      0,
    );
    const totalQuantity = userItem.quantity + reservedQty + marketReservedQty;

    inventoryValue += price * totalQuantity;
  }

  const p1xBalance = memoryCore.poolBalances.reduce((sum, pb) => sum + Number(pb.p1xBalance), 0);
  const p1xReserved = memoryCore.poolBalances.reduce((sum, pb) => sum + Number(pb.p1xReserved), 0);
  // const pcsBalance = Number(memoryCore.pcsBalance); // Not directly used in Net Worth calculation for now
  // const goldBalance = 0; // MemoryCore model does not have goldBalance, assuming it's an Item or not tracked here.

  // Net servetin parçaları (birim P1X, oyun-içi bakiye):
  // - P1X Balance: likit fon
  // - P1X Reserved: yalnız DOLMAMIŞ emirlerin rezervi (dolan emrin teminatı
  //   pozisyon açıldığı an rezervden düşer — aşağıdaki pozisyon değerinde sayılır)
  // - Inventory Value: sahip olunan item'lar (adet × son fiyat)
  // - Position Value: açık pozisyonlar, kapanışta iade edilecek tutar (`acikPozisyonDegeri`)
  //
  // Pozisyon açma/büyütme fonu Balance'tan pozisyon teminatına taşır ⇒ net servet
  // sabit kalır (fiyat oynayana dek). Item alımında servet ancak item'ın P1X
  // paritesinin son fiyatı alış fiyatına eşitse sabit kalır (paritesi yoksa item 0 sayılır).
  const acikPozisyonlar = acikPozisyonlarPnlIle ?? (await acikPozisyonlariOku(userId));
  const positionValue = acikPozisyonDegeri(acikPozisyonlar);

  const total = p1xBalance + p1xReserved + inventoryValue + positionValue;

  return {
    p1xBalance,
    p1xReserved,
    inventoryValue,
    positionValue,
    total,
  };
};

/**
 * İŞLEM PnL'İ — oyuncuya "PnL" diye gösterilen yüzdenin TEK kaynağı (2026-12-03).
 *
 * ═══ KAPATILAN KUSUR (telefon karesi: "24sa +%6.385.858,5") ═════════════
 * Eskiden yüzde `(şimdiki servet − eski servet anlık görüntüsü) / eski servet`
 * idi. Servete GİRİŞ akışları (satın alma · hibe · ödül · LFA kazancı) da
 * girdiği için 1.000 P1X'lik bir hesaba 1.000.000 P1X hibe "+%99.900 kâr"
 * olarak görünüyordu. Bu işlem performansı DEĞİL, servet değişimidir.
 *
 * ═══ KURAL ══════════════════════════════════════════════════════════════
 *   pay   = Σ dönemde KAPANAN pozisyon (craftedP1x + settledP1x)
 *         + Σ AÇIK pozisyon (şimdiki ödenecek uPnL + settledP1x)
 *   payda = Σ o pozisyonların teminatı (baseEnergy)
 *   yüzde = pay / payda × 100   (payda 0 ⇒ 0; işlem yoksa kâr da yok)
 *
 * `craftedP1x` kapanışta ÖDENEN tutardır ve harvest ile önceden ödenmiş kârı
 * (`settledP1x`) DÜŞER (`activeMission.service#payablePnl`); pozisyonun tam
 * işlem sonucu ikisinin toplamıdır. Açık pozisyonda `getActiveMissionsWithPnl`
 * aynı ödenecek tutarı verir (kartın bastığı sayı); hasat edilmiş kısım
 * `settledP1x` ile geri eklenir. ⚠ Hasat ANI kayıtlı değil ⇒ açık pozisyonun
 * hasadı pozisyonun ömrüne sayılır (dönem penceresine bölünemez).
 *
 * Giriş akışları hiçbir `ActiveMission` satırı üretmez ⇒ yapısal olarak PnL
 * sayılamaz. `currentNetWorth` servettir ve öyle kalır (alan adı söylüyor).
 */
type IslemPnl = {
  realizedValue: number;
  realizedEnergy: number;
  unrealizedValue: number;
  unrealizedEnergy: number;
  /** Açık pozisyonlardan hasatla önceden ödenmiş kâr. */
  harvestedOpenValue: number;
  value: number;
  percentage: number;
};

const islemPnlHesapla = (
  closedPositions: Array<{ craftedP1x: unknown; settledP1x: unknown; baseEnergy: unknown }>,
  openPositionsWithPnl: Array<{ craftedP1x: unknown; settledP1x: unknown; baseEnergy: unknown }>,
): IslemPnl => {
  let realizedValue = 0;
  let realizedEnergy = 0;
  let unrealizedValue = 0;
  let unrealizedEnergy = 0;
  let harvestedOpenValue = 0;

  for (const pos of closedPositions) {
    realizedValue += Number(pos.craftedP1x || 0) + Number(pos.settledP1x || 0);
    realizedEnergy += Number(pos.baseEnergy || 0);
  }
  for (const pos of openPositionsWithPnl) {
    unrealizedValue += Number(pos.craftedP1x || 0);
    harvestedOpenValue += Number(pos.settledP1x || 0);
    unrealizedEnergy += Number(pos.baseEnergy || 0);
  }

  const value = realizedValue + unrealizedValue + harvestedOpenValue;
  const energy = realizedEnergy + unrealizedEnergy;
  return {
    realizedValue,
    realizedEnergy,
    unrealizedValue,
    unrealizedEnergy,
    harvestedOpenValue,
    value,
    percentage: energy > 0 ? (value / energy) * 100 : 0,
  };
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** Açık pozisyonlar (şimdiki uPnL ile) + `since` sonrası kapananlar. */
const islemPozisyonlari = async (userId: string, since: Date) => {
  const [openPositionsWithPnl, closedPositions] = await Promise.all([
    acikPozisyonlariOku(userId),
    prisma.activeMission.findMany({
      where: {
        userId,
        status: ActiveMissionStatus.CLOSED,
        closedAt: { gte: since },
      },
    }),
  ]);
  return { openPositionsWithPnl, closedPositions };
};

/**
 * 24s / 7g PnL — İŞLEM performansı (bkz. `islemPnlHesapla`). Yanıt şekli
 * (`currentNetWorth` · `pnl24h`/`pnl7d` {value, percentage}) iOS
 * `GetPnlStatsResponse` ile sabittir; değişen yalnız sayının anlamıdır.
 */
export const getPnlStats = async (userId: string): Promise<PnLResponse> => {
  const now = Date.now();

  const { openPositionsWithPnl, closedPositions } = await islemPozisyonlari(
    userId,
    new Date(now - 7 * DAY_MS),
  );
  // Servet ve PnL AYNI uPnL anlık görüntüsünden (`calculateCurrentNetWorth` karar 1).
  const current = await calculateCurrentNetWorth(userId, openPositionsWithPnl);
  const since24h = now - DAY_MS;
  const closed24h = closedPositions.filter(p => p.closedAt && p.closedAt.getTime() >= since24h);

  const t24 = islemPnlHesapla(closed24h, openPositionsWithPnl);
  const t7 = islemPnlHesapla(closedPositions, openPositionsWithPnl);

  return {
    currentNetWorth: current.total,
    pnl24h: { value: t24.value, percentage: t24.percentage },
    pnl7d: { value: t7.value, percentage: t7.percentage },
  };
};

export const getUnifiedPnlStats = async (
  userId: string,
  period: PnlPeriod = '7d',
): Promise<UnifiedPnlStatsResponse> => {
  const now = new Date();

  // Balance and Gold Equivalent Calculation
  let balanceValue = 0;
  let goldValue = 0;
  try {
    const memoryCoreData = await getMemoryCoreByUserId(userId);
    balanceValue = Number(memoryCoreData.p1xBalance || 0);

    // Fetch GOLD/USD trade pair to calculate equivalent gold value of the USD balance
    const goldTradePair = await prisma.techNetwork.findFirst({
      where: {
        baseItem: {
          itemCode: 'GOLD',
        },
        quoteAsset: 'P1X',
        status: 'ACTIVE',
      },
      select: { lastPrice: true },
    });

    const goldPrice = goldTradePair?.lastPrice ? Number(goldTradePair.lastPrice) : 0;
    if (goldPrice > 0) {
      goldValue = balanceValue / goldPrice;
    }
  } catch (error) {
    logger.error('getUnifiedPnlStats: Error fetching memoryCore balance or gold price', { error });
  }

  // Determine lookback date based on period
  let lookbackMs = 7 * DAY_MS;
  if (period === '24h') lookbackMs = DAY_MS;
  if (period === '30d') lookbackMs = 30 * DAY_MS;
  if (period === 'all') lookbackMs = 3650 * DAY_MS; // ~10 years fallback

  // Toplam PnL = İŞLEM PnL'i (bkz. `islemPnlHesapla`) — servet anlık görüntüsü
  // farkı DEĞİL. Hata yutulmaz: sessiz "0" yüzde, olmayan bir sonucu söylerdi.
  const { openPositionsWithPnl, closedPositions } = await islemPozisyonlari(
    userId,
    new Date(now.getTime() - lookbackMs),
  );
  const islem = islemPnlHesapla(closedPositions, openPositionsWithPnl);
  const totalPnlValue = islem.value;
  const totalPnlPercentage = islem.percentage;
  const { unrealizedValue, unrealizedEnergy, realizedValue, realizedEnergy } = islem;

  const getTrend = (val: number): 'positive' | 'negative' | 'neutral' => {
    if (val > 0) return 'positive';
    if (val < 0) return 'negative';
    return 'neutral';
  };

  return {
    balance: {
      value: balanceValue,
      goldValue: goldValue,
    },
    totalPnl: {
      value: totalPnlValue,
      percentage: totalPnlPercentage,
      trend: getTrend(totalPnlValue),
    },
    unrealizedPnl: {
      value: unrealizedValue,
      percentage: unrealizedEnergy > 0 ? (unrealizedValue / unrealizedEnergy) * 100 : 0,
      trend: getTrend(unrealizedValue),
    },
    realizedPnl: {
      value: realizedValue,
      percentage: realizedEnergy > 0 ? (realizedValue / realizedEnergy) * 100 : 0,
      trend: getTrend(realizedValue),
    },
  };
};
