/**
 * One-time script: Close ALL open positions.
 *
 * Usage: npx ts-node src/scripts/close-all-positions.ts
 *
 * This script sets every OPEN ActiveMission to CLOSED with
 * closeReason = MANUAL, refunds baseEnergy to each user's balance,
 * and publishes Redis events.
 */
import prisma from '../core/config/db';
import { ActiveMissionStatus, ActiveMissionCloseReason, MemoryCoreTransactionType } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import logger from '../core/config/logger';
import { depositFunds } from '../features/memoryCore/memoryCore.service';
import { getPoolByDeploymentSource } from '../features/memoryCore/memoryCore.pool-map';
import { getQuotedPrice } from '../features/leverage/data-provider/grid-feed.service';
import { calculatePnL } from '../utils/p1xelScore';

async function main() {
  console.log('🔒 Closing ALL open positions...\n');

  const openPositions = await prisma.activeMission.findMany({
    where: { status: ActiveMissionStatus.OPEN },
  });

  console.log(`Found ${openPositions.length} open position(s).\n`);

  if (openPositions.length === 0) {
    console.log('✅ No open positions. Nothing to do.');
    return;
  }

  // Fetch current prices for all symbols
  const symbols = Array.from(new Set(openPositions.map(p => p.symbol)));
  const priceMap = new Map<string, Decimal>();

  for (const symbol of symbols) {
    // 🔴 (2026-12-03, denetim V1) `getCurrentPrice` Redis boşken yer tutucu
    // (BTC 50.000) dönüyordu ve bu betik onunla PARA İADE EDİYORDU. Künye
    // FALLBACK ise betik hiçbir şeye dokunmadan durur — besleme dönünce koşulur.
    let quoted: Awaited<ReturnType<typeof getQuotedPrice>>;
    try {
      quoted = await getQuotedPrice(symbol);
    } catch (err: any) {
      console.log(`  ⚠️  ${symbol}: price unavailable, using entry price as fallback`);
      continue;
    }
    if (quoted.source === 'FALLBACK') {
      throw new Error(`PRICE_FEED_UNAVAILABLE: ${symbol} için canlı fiyat yok — hiçbir pozisyon kapatılmadı.`);
    }
    priceMap.set(symbol, quoted.price);
    console.log(`  📊 ${symbol}: $${quoted.price.toFixed(2)}`);
  }

  let closed = 0;
  let totalRefunded = new Decimal(0);

  await prisma.$transaction(async tx => {
    for (const pos of openPositions) {
      const currentPrice = priceMap.get(pos.symbol) ?? pos.deploymentIndex;
      const pnl = calculatePnL(pos, currentPrice);
      const refund = Decimal.max(new Decimal(0), pos.baseEnergy.plus(pnl));

      if (refund.gt(0)) {
        await depositFunds(
          tx,
          {
            userId: pos.userId,
            amount: refund,
            source: 'BALANCE',
            pool: getPoolByDeploymentSource(pos.source),
          },
          {
            type: MemoryCoreTransactionType.DEPOSIT,
            referenceType: 'OPS_CLOSE_ALL_POSITIONS',
            referenceId: pos.id,
            description: 'Operational bulk close — base energy + PnL refunded',
          },
        );
        totalRefunded = totalRefunded.plus(refund);
      }

      await tx.activeMission.update({
        where: { id: pos.id },
        data: {
          status: ActiveMissionStatus.CLOSED,
          closePrice: currentPrice,
          craftedP1x: pnl,
          closedAt: new Date(),
          closeReason: ActiveMissionCloseReason.MANUAL,
        },
      });

      closed++;
      console.log(`  ✅ ${pos.id} | ${pos.symbol} ${pos.side} ${pos.powerMultiplier}x | PnL: $${pnl.toFixed(2)} | Refund: $${refund.toFixed(2)}`);
    }
  });

  // Also cancel all PENDING orders
  const pendingOrders = await prisma.deployment.updateMany({
    where: { status: 'PENDING' },
    data: { status: 'CANCELED', canceledAt: new Date() },
  });

  console.log(`\n📋 Summary:`);
  console.log(`  Positions closed: ${closed}`);
  console.log(`  Total refunded:   $${totalRefunded.toFixed(2)}`);
  console.log(`  Pending orders canceled: ${pendingOrders.count}`);
  console.log('\n✅ Done.');
}

main()
  .catch(err => {
    console.error('❌ Script failed:', err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
