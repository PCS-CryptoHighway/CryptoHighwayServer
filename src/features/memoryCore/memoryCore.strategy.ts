/**
 * @module memoryCore.strategy
 * @description Barbell Strategy risk calculation utilities.
 *
 * BARBELL mode:  Manual trading allowed, max 10% of total memoryCore balance.
 * MISSION_FOLLOW: Manual trading blocked, signals use 100% of balance.
 *
 * Total capital includes: sum(poolBalances.p1xBalance) + sum(poolBalances.p1xReserved) + ALL open position margins.
 */
import { Decimal } from '@prisma/client/runtime/library';
import { ActiveMissionStatus, DeploymentSource } from '@prisma/client';
import prisma, { Tx } from '../../core/config/db';

/** Risk cap for manual market positions in BARBELL mode (10%). */
const BARBELL_RISK_PERCENT = new Decimal(0.10);

/**
 * Calculates total capital: free balance + reserved + all open position margins (including SIGNAL).
 * Uses poolBalances relation since MemoryCore model does not have top-level p1xBalance/p1xReserved.
 */
export const getTotalCapital = async (userId: string, db: Tx = prisma): Promise<Decimal> => {
  const memoryCore = await db.memoryCore.findUnique({
    where: { userId },
    include: { poolBalances: true },
  });
  if (!memoryCore) return new Decimal(0);

  const p1xBalance = memoryCore.poolBalances.reduce(
    (sum, pb) => sum.plus(pb.p1xBalance),
    new Decimal(0),
  );
  const p1xReserved = memoryCore.poolBalances.reduce(
    (sum, pb) => sum.plus(pb.p1xReserved),
    new Decimal(0),
  );

  const allOpenMargin = await db.activeMission.aggregate({
    where: { userId, status: ActiveMissionStatus.OPEN },
    _sum: { baseEnergy: true },
  });

  return p1xBalance
    .plus(p1xReserved)
    .plus(allOpenMargin._sum.baseEnergy ?? 0);
};

/**
 * Calculates the maximum USD that can be allocated to manual market positions.
 * @param totalBalance - Total capital (free + reserved + all open margins)
 * @returns Max USD for market risk
 */
export const getMaxMarketRisk = (totalBalance: Decimal): Decimal => {
  return totalBalance.mul(BARBELL_RISK_PERCENT).floor();
};

/**
 * Returns the total margin currently locked in non-signal open positions.
 * @param userId - User ID
 */
export const getOpenMarketMarginUsed = async (userId: string, db: Tx = prisma): Promise<Decimal> => {
  const openMarketPositions = await db.activeMission.findMany({
    where: {
      userId,
      status: ActiveMissionStatus.OPEN,
      source: { not: DeploymentSource.MISSION },
    },
    select: { baseEnergy: true },
  });

  return openMarketPositions.reduce(
    (sum, p) => sum.plus(p.baseEnergy),
    new Decimal(0),
  );
};

/**
 * Calculates remaining USD a user can allocate to manual market positions.
 * Uses total capital (including signal positions) for the 10% base.
 *
 * 🔴 Transaction içinden çağıran `tx`i GEÇİRİR (2026-12-03): geçirmezse her emir bir bağlantı tutup ikincisini bekler;
 * havuz 5 iken aynı anda gelen 12 emrin 12'si 5 sn'de düşüyordu.
 */
export const getAvailableMarketMargin = async (
  userId: string,
  db: Tx = prisma,
): Promise<Decimal> => {
  const totalCapital = await getTotalCapital(userId, db);
  const usedMargin = await getOpenMarketMarginUsed(userId, db);
  const maxRisk = getMaxMarketRisk(totalCapital);
  return Decimal.max(maxRisk.minus(usedMargin), new Decimal(0));
};
