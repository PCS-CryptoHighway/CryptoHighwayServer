import prisma from '../../core/config/db';
import logger from '../../core/config/logger';
import { NetWorthBreakdown, PnLResponse, PnlPeriod, UnifiedPnlStatsResponse } from './p1xelScore.types';
import { getMemoryCoreByUserId } from '../memoryCore/memoryCore.service';
import { getActiveMissionsWithPnl } from '../leverage/activeMission/activeMission.service';
import { ActiveMissionStatus } from '@prisma/client';

/**
 * Calculates the current Net Worth of a user.
 * Formula: Memory Core Balance + Memory Core Reserved + Inventory (Items * Last Price)
 */
export const calculateCurrentNetWorth = async (userId: string): Promise<NetWorthBreakdown> => {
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

  // Total Net Worth logic (FIX audit MEDIUM — birim P1X: sanal oyun-içi bakiye, gerçek para DEĞİL):
  // - P1X Balance: Likit oyun-içi fon
  // - P1X Reserved: Açık emir/pozisyonlardaki fon (hâlâ kullanıcıya ait)
  // - Inventory Value: Sahip olunan item'lar (Adet * Market Fiyatı)
  //
  // Item alımı / pozisyon açma, fonu Balance'tan Inventory/Reserved'a taşır.
  // Bu yüzden Net Worth sabit kalır, PnL düşmez.

  const total = p1xBalance + p1xReserved + inventoryValue;

  return {
    p1xBalance,
    p1xReserved,
    inventoryValue,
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
  const [openPositions, closedPositions] = await Promise.all([
    prisma.activeMission.findMany({
      where: { userId, status: ActiveMissionStatus.OPEN },
    }),
    prisma.activeMission.findMany({
      where: {
        userId,
        status: ActiveMissionStatus.CLOSED,
        closedAt: { gte: since },
      },
    }),
  ]);
  const openPositionsWithPnl = await getActiveMissionsWithPnl(openPositions);
  return { openPositionsWithPnl, closedPositions };
};

/**
 * 24s / 7g PnL — İŞLEM performansı (bkz. `islemPnlHesapla`). Yanıt şekli
 * (`currentNetWorth` · `pnl24h`/`pnl7d` {value, percentage}) iOS
 * `GetPnlStatsResponse` ile sabittir; değişen yalnız sayının anlamıdır.
 */
export const getPnlStats = async (userId: string): Promise<PnLResponse> => {
  const current = await calculateCurrentNetWorth(userId);
  const now = Date.now();

  const { openPositionsWithPnl, closedPositions } = await islemPozisyonlari(
    userId,
    new Date(now - 7 * DAY_MS),
  );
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
