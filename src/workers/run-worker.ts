import { ActiveMissionWorker } from './activeMission.worker';
import prisma from '../core/config/db';
import logger from '../core/config/logger';
import { initRedis, publisher, subscriber } from '../core/config/redis';
import { DeploymentWorker } from './deployment.worker';
import { createPosition, publishPositionCreated } from '../features/leverage/activeMission/activeMission.service';
import { initializeJobs } from '../jobs/scheduler';
import { CampaignWorker } from './campaign.worker';
import {
  executeNotificationCampaign,
  getDueCampaignsIds,
} from '../features/notification/campaign/campaign.service';
import { PushWorker } from './push.worker';
import { processPushBatch } from '../features/notification/push/push.service';
import { NotificationEventWorker } from './notification-event.worker';
import { LeaderboardWorker } from './leaderboard.worker';
import { RewardWorker } from './reward.worker';
import { AnalyticsWorker } from './analytics.worker';

import { MarketDeploymentWorker } from './market.deployment.worker';
import { startLFADecayWorker } from './lfa-decay.worker';
import { startLFAFireWorker } from './lfa-fire.worker';
import { startLFALeaderboardRewardWorker } from './lfa-leaderboard-reward.worker';
import { startBotPlayerWorker } from './bot-player.worker';
// Plan §60 PASS 20 — `lfa-cycle.worker.ts` cron'ları kaldırıldı.
// startLFALeaderboardRewardWorker (line 79) ZATEN aynı 3 cron'u kurar
// (daily 0 0 * * * / weekly 0 0 * * 1 / monthly 0 0 1 * * UTC). Eski
// duplicate schedule'lar her iki worker'ı aynı leaderboard key'ine 00:00 UTC'de
// çalıştırıyordu → race window'da top 100 oyuncu 2 reward alabilir + del/grant
// sıralaması belirsiz → reward kaybı. Tek source of truth:
// startLFALeaderboardRewardWorker. lfa-cycle.worker.ts dosyası transform-not-delete
// prensibi ile korundu (manual invoke veya rescue path için import edilebilir).

// Plan §60 PASS 15 (2026-04-27) — Pro tab AKTİF (iOS PASS 5).
// Trading worker'ları her zaman başlatılır; Pro tab user'ı `/processing-queue`
// POST atıyor → deployment.worker job execute eder → pozisyon DB'ye yazılır.
// Eski `LFA_ONLY_LAUNCH` env-gate kaldırıldı (Plan §57 PASS 1 sanitize landed).
(async () => {
  logger.info('[WorkerRunner] bootstrap');
  await initRedis();

  const activeMissionWorker = new ActiveMissionWorker({ prisma, logger, publisher, subscriber });
  const marketDeploymentWorker = new MarketDeploymentWorker();
  const deploymentWorker = new DeploymentWorker({
    prisma,
    logger,
    publisher,
    subscriber,
    createPosition,
    publishPositionCreated,
  });

  await activeMissionWorker.start();
  await deploymentWorker.start();
  await marketDeploymentWorker.start();
  logger.info('[WorkerRunner] trading workers started (activeMission/deployment/marketDeployment)');

  const campaignWorker = new CampaignWorker({
    prisma,
    logger,
    executeCampaign: executeNotificationCampaign,
    getDueCampaignsIds,
  });
  const pushWorker = new PushWorker({
    logger,
    processPushBatch,
  });
  const notificationEventWorker = new NotificationEventWorker();
  const leaderboardWorker = new LeaderboardWorker();
  const rewardWorker = new RewardWorker();
  const analyticsWorker = new AnalyticsWorker(); // FAZ-0

  await campaignWorker.start();
  await pushWorker.start();
  await notificationEventWorker.start();
  await leaderboardWorker.start();
  await rewardWorker.start();
  await analyticsWorker.start();

  // initializeJobs() runs only in the API process (server.ts) — not in worker
  // to avoid duplicate CoinGecko requests and rate limiting
  
  // Start LFA Background Engine
  startLFADecayWorker();
  startLFAFireWorker();
  startLFALeaderboardRewardWorker();
  // Bot oyuncular — BOTS_ENABLED kapalıyken boş döner (kapalı doğar).
  startBotPlayerWorker();
  // Plan §60 PASS 20 — `lfa-cycle.worker.ts` cron schedule'ları kaldırıldı.
  // startLFALeaderboardRewardWorker zaten aynı 3 cron'u (daily/weekly/monthly)
  // kuruyor; duplicate schedule reward distribution race riski yaratıyordu.

  logger.info('[WorkerRunner] LFA reward crons live via startLFALeaderboardRewardWorker (Plan §60 PASS 20)');
})().catch(error => {
  // FAIL-FAST BURADA KALIR (2026-08-05): `initRedis` artık süreci kendisi
  // öldürmüyor, çünkü orası paylaşılan altyapı — kararı çağıran verir. API
  // Redis'siz kısmen iş görebilir (DB okumaları, /health), ama BU süreç
  // göremez: kuyruklar, pub/sub ve likidasyon akışının tamamı Redis üstünde
  // durur. Sessizce yarı ölü bir worker, hiç çalışmayan worker'dan tehlikelidir
  // (pozisyonlar kapanmaz, ödüller dağıtılmaz), o yüzden çıkıp PM2'ye
  // yeniden başlatma şansı veriyoruz.
  logger.error('[WorkerRunner] bootstrap failed', { error });
  process.exit(1);
});
