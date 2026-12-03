import prisma from '../../core/config/db';
import { publisher } from '../../core/config/redis';
import { SIGNAL_UPDATE_CHANNEL } from './signal.channel';
import { HttpError } from '../../core/types/error';
import { aciklamaCeliskileri, celiskiMesaji } from './sinyal-aciklama-tutarlilik';
import { prismaProblems } from '../../utils/problems';
import { validate } from '../../utils/validate';
import logger from '../../core/config/logger';
import { hydrateRows } from '../../core/i18n/content-hydrate';
import { ensurePermission } from '../../core/services/permission.service';
import {
  createSignalCommandSchema,
  getSignalHistoryRequestSchema,
  updateSignalCommandSchema,
} from './mission.schema';
import {
  DeploymentSource,
  DeploymentType,
  ActiveMission,
  MissionMode,
  DeploymentSide,
  ActiveMissionStatus,
  Prisma,
  NotificationTopic, MemoryCoreTransactionType } from '@prisma/client';
import { createOrder } from '../leverage/deployment/deployment.service';
import { getQuotedPrice } from '../leverage/data-provider/grid-feed.service';
import {
  acikPozisyonlariKilitle,
  closeAllActiveMissions,
  getActiveMissionsWithPnl,
  publishPositionUpdated,
} from '../leverage/activeMission/activeMission.service';
import { withDrawFunds } from '../memoryCore/memoryCore.service';
import { sendRewardEvent } from '../reward/reward.queue';
import { sendNotificationEventBulk } from '../notification/notification.queue';
import { Decimal } from '@prisma/client/runtime/library';
import { decodeCursor, encodeCursor } from '../../utils/keyset-helpers';
import {
  ensureSignalCycleForSignal,
  finalizeSession,
  createSession,
  computeTargetForUser,
  OyuncuDagitimi,
  addSnapshot,
  closeCycle,
  normalizeSignalAssets,
} from './mission.cycle.service';
import { nakitYuzdesi } from './sinyal-nakit';
import { getProgress, recordActivity } from './mission.progress.service';
// Streak increment (recordActivity) artık LFA Omegatsu complete'ten tetiklenir (lfa.socket.ts).

type ExecuteRule = {
  label: string;
  cohort: 'BEFORE_CUTOFF' | 'AFTER_CUTOFF' | 'NO_SESSION' | 'ALL';
  cutoffDate?: string;
  action: 'APPLY_DISPLAYED' | 'OVERRIDE_ASSETS' | 'BLOCK';
  overrideAssets?: { symbol: string; percentage: number }[];
  blockMessage?: string;
};

type ApplyResult = {
  symbol: string;
  status: 'OPENED' | 'SCALED' | 'LINKED' | 'FAILED';
  orderId?: string;
  positionId?: string;
  amountP1x?: string;
  error?: unknown;
};

const linkMissionToSession = async (positionId: string, sessionId: string) => {
  await prisma.activeMission.update({
    where: { id: positionId },
    data: { missionSessionId: sessionId },
  });
};

/**
 * SİNYALİN YÖNÜNÜ ETİKETİNDEN TÜRET — tahmin etme, uydurma.
 *
 * 🔴 KAPATILAN KUSUR (2026-08-21): `openSignalOrder` `side`ı SABİT
 * `DeploymentSide.ATTACK` olarak açıyordu. Matematik sabittir ve
 * `sanitize-side.ts`te yazılı: ATTACK = fiyat DÜŞERSE kazanır = SHORT.
 * Yani her sinyal emri, sinyalin yönü ne olursa olsun, SHORT açılıyordu.
 * Prod ölçümü: 39 MISSION emrinin 39'u ATTACK.
 *
 * `Doctrine/LONG_SHORT_INVERSION.md` bulgu F bunu şöyle adlandırıyor:
 * *"the product's 'correct answer' in an uptrend is the position that profits
 * from a fall"* — yani bu bir PnL hatası olmadan önce bir ÖĞRETİ hatasıdır.
 * Prod'daki tek sinyal `BULLISH`/`UPTREND` ile `truePositionLabel: 'ATTACK'`
 * taşıyor; piyasa yükselirken "doğru cevap" düşüşten kazanan pozisyon.
 *
 * ⚠ HAM ENUM TOLERANSI BİLEREK KORUNDU (belgenin reçetesi): bugünkü içerik
 * `'ATTACK'` yazıyor ve bu değer kabul edilir — yoksa bu deploy sinyal yolunu
 * ANINDA durdururdu. İçeriğin `'LONG'`a çevrilmesi AYRI bir adımdır (seed
 * düzeltildi; prod'daki satır bir İÇERİK kararıdır ve raporlanır).
 *
 * ⚠ BİLİNMEYEN DEĞERDE EMİR AÇILMAZ. Emsal `activeMission.service.ts`in
 * "tahmin edilmez" kalıbı: yönü bilinmeyen bir pozisyon açmak, yanlış yönde
 * açmakla aynı sınıftır — ikisi de oyuncunun parasını bilmediği bir bahse yatırır.
 */
const SINYAL_YON_SOZLUGU: Record<string, DeploymentSide> = {
  // Doğru semantik (DIRECTION_TO_DB ile aynı yön):
  LONG: DeploymentSide.REINFORCE,
  SHORT: DeploymentSide.ATTACK,
  // Ham enum toleransı — bugünkü içeriğin dağarcığı:
  ATTACK: DeploymentSide.ATTACK,
  REINFORCE: DeploymentSide.REINFORCE,
};

export const sinyalYonunuTuret = (etiket: string | null | undefined): DeploymentSide => {
  const anahtar = (etiket ?? '').trim().toUpperCase();
  const yon = SINYAL_YON_SOZLUGU[anahtar];
  if (!yon) {
    throw new HttpError(
      422,
      'Signal direction is unknown; order not opened.',
      { truePositionLabel: etiket ?? null },
      'SIGNAL_DIRECTION_UNKNOWN',
    );
  }
  return yon;
};

const openSignalOrder = async (params: {
  userId: string;
  symbol: string;
  baseEnergy: number;
  sessionId: string;
  /** Sinyalin yönü — SABİT DEĞİL, `sinyalYonunuTuret` ile etiketten gelir. */
  side: DeploymentSide;
}) => {
  const order = await createOrder({
    userId: params.userId,
    symbol: params.symbol,
    side: params.side,
    type: DeploymentType.MARKET,
    mode: MissionMode.MARKET,
    powerMultiplier: 1,
    baseEnergy: params.baseEnergy.toString(),
    source: DeploymentSource.MISSION,
  });

  const position = await prisma.activeMission.findUnique({
    where: { orderId: order.id },
  });

  if (position) {
    await linkMissionToSession(position.id, params.sessionId);
  }

  return { order, position };
};

/**
 * SİNYAL BÜYÜTME (SCALED) — yeni ortalama giriş fiyatı GERÇEK fiyattan.
 *
 * 🔴 KAPATILAN KUSUR (2026-12-03, ISLEM-CANLI-VERI-DENETIMI V1): fiyat
 * `getPriceSafe` → `getCurrentPrice` ile okunuyordu. Redis'te canlı fiyat yokken
 * o yol SESSİZCE yer tutucu döner (BTC 50.000 / ETH 3.000 / SOL 140) ve
 * `marketPrice.lte(0)` kapısı onu YAKALAMAZ (50.000 > 0). Sonuç: oyuncunun
 * eklediği teminat düşülüyor, pozisyonun ortalama girişi uydurma fiyatla
 * yeniden yazılıyordu — besleme dönünce pozisyon gerçeğe çarpar.
 *
 * Artık işlemlerin kullandığı künyeli kaynak (`getQuotedPrice`) okunur;
 * `FALLBACK` künyesinde para HAREKET ETMEZ ve eylem diğer para yollarıyla
 * AYNI kodla düşer: 503 `PRICE_FEED_UNAVAILABLE` (iOS `ErrorMapper` bu kodu
 * zaten cümleye çeviriyor).
 *
 * 🔴 YARIŞTA PARA YANIYORDU (2026-12-03): satır kilitsiz okunup yalnız `id` ile yazılıyordu. Arada kapanan pozisyona
 * ekleme 250 denemenin 67–145'inde oyuncunun 1.000 P1X'ini yaktı; aynı anda iki basış 124'ünde bir eklemeyi ezdi.
 * Artık satır kilit altında okunur: kapanmışsa 409 ve para yerinde. `addEnergy`, çağıranın gördüğü teminattan HEDEFE
 * olan farktır; hedefe başka bir basış ulaştırdıysa para çekilmez.
 *
 * @returns bu çağrının gerçekten eklediği teminat (0 = hedefte zaten).
 */
export const increaseMissionEnergy = async (params: {
  userId: string;
  position: ActiveMission;
  addEnergy: Decimal;
  sessionId: string;
}) => {
  const quoted = await getQuotedPrice(params.position.symbol);
  if (quoted.source === 'FALLBACK') {
    throw new HttpError(
      503,
      'Price feed unavailable',
      { symbol: params.position.symbol },
      'PRICE_FEED_UNAVAILABLE',
    );
  }
  const marketPrice = quoted.price;
  if (marketPrice.lte(0)) {
    throw new HttpError(503, 'Price feed unavailable', { symbol: params.position.symbol }, 'PRICE_FEED_UNAVAILABLE');
  }

  const hedef = params.position.baseEnergy.plus(params.addEnergy);
  const durumDegisti = () =>
    new HttpError(409, 'Position state changed; cannot scale', undefined, 'MISSION_STATE_CHANGED');

  const sonuc = await prisma.$transaction(async tx => {
    const [current] = await acikPozisyonlariKilitle(tx, params.userId, [params.position.id]);
    if (current?.source !== DeploymentSource.MISSION) throw durumDegisti();

    const eklenen = hedef.minus(current.baseEnergy);
    if (eklenen.lte(0)) return null;

    await withDrawFunds(
      tx,
      {
        userId: params.userId,
        amount: eklenen,
        source: 'BALANCE',
        pool: 'MAIN',
      },
      {
        type: MemoryCoreTransactionType.WITHDRAW,
        referenceType: 'MISSION_SCALE',
        description: 'Position scaled — additional energy committed',
      },
    );

    const leverage = new Decimal(current.powerMultiplier);
    const oldQty = current.baseEnergy.mul(leverage).div(current.deploymentIndex);
    const addQty = eklenen.mul(leverage).div(marketPrice);
    const newQty = oldQty.plus(addQty);

    const newEntryPrice = newQty.gt(0)
      ? current.deploymentIndex.mul(oldQty).plus(marketPrice.mul(addQty)).div(newQty)
      : current.deploymentIndex;

    const [guncel] = await tx.activeMission.updateManyAndReturn({
      where: { id: current.id, status: ActiveMissionStatus.OPEN },
      data: {
        missionSessionId: params.sessionId,
        baseEnergy: hedef,
        energyP1x: hedef.mul(leverage),
        deploymentIndex: newEntryPrice,
      },
    });
    if (!guncel) throw durumDegisti(); // para da geri döner
    return { guncel, eklenen };
  });
  if (!sonuc) return new Decimal(0);
  // Girişi ve teminatı değişen pozisyonu izleyiciler BELLEKTE tutuyor: duyurulmazsa canlı kâr eski girişle akar.
  publishPositionUpdated(sonuc.guncel);
  return sonuc.eklenen;
};

const reconcileSignalPositions = async (params: {
  /** Sinyalin yönü — zincirin başından taşınır, burada TÜRETİLMEZ. */
  side: DeploymentSide;
  userId: string;
  sessionId: string;
  targetEnergys: Map<string, number>;
}) => {
  const openMissions = await prisma.activeMission.findMany({
    where: {
      userId: params.userId,
      status: ActiveMissionStatus.OPEN,
      source: DeploymentSource.MISSION,
    },
  });

  const bySymbol = new Map<string, ActiveMission>();
  for (const pos of openMissions) {
    if (!bySymbol.has(pos.symbol)) {
      bySymbol.set(pos.symbol, pos);
    }
  }

  const results: ApplyResult[] = [];
  let addedEnergy = new Decimal(0);

  for (const [symbol, targetEnergy] of params.targetEnergys.entries()) {
    const existing = bySymbol.get(symbol);

    try {
      if (!existing) {
        const opened = await openSignalOrder({
          userId: params.userId,
          symbol,
          baseEnergy: targetEnergy,
          sessionId: params.sessionId,
          side: params.side,
        });
        // Set missionLocked atomically at creation time to prevent race condition
        if (opened.position) {
          await prisma.activeMission.update({
            where: { id: opened.position.id },
            data: { missionLocked: true },
          });
        }
        addedEnergy = addedEnergy.plus(targetEnergy);
        results.push({
          symbol,
          status: 'OPENED',
          orderId: opened.order.id,
          positionId: opened.position?.id,
          amountP1x: targetEnergy.toString(),
        });
        continue;
      }

      if (!existing.missionSessionId || existing.missionSessionId !== params.sessionId) {
        await linkMissionToSession(existing.id, params.sessionId);
        // Lock linked positions immediately
        await prisma.activeMission.update({
          where: { id: existing.id },
          data: { missionLocked: true },
        });
        results.push({
          symbol,
          status: 'LINKED',
          positionId: existing.id,
          amountP1x: '0',
        });
      }

      const delta = new Decimal(targetEnergy).minus(existing.baseEnergy);
      if (delta.gt(0)) {
        const eklenen = await increaseMissionEnergy({
          userId: params.userId,
          position: existing,
          addEnergy: delta,
          sessionId: params.sessionId,
        });
        // Lock scaled positions immediately
        if (!existing.missionLocked) {
          await prisma.activeMission.update({
            where: { id: existing.id },
            data: { missionLocked: true },
          });
        }
        // Aynı anda gelen ikinci basış: hedefe birincisi ulaştırdı, bu istekte para hareket etmedi.
        if (eklenen.lte(0)) continue;
        addedEnergy = addedEnergy.plus(eklenen);
        results.push({
          symbol,
          status: 'SCALED',
          positionId: existing.id,
          amountP1x: eklenen.toFixed(0, Decimal.ROUND_DOWN),
        });
      }
    } catch (error) {
      logger.error('signal.apply.asset_failed', {
        symbol,
        error,
        targetEnergy,
      });
      // Oyuncuya giden sebep METİN olmalı: düz `Error` JSON'da `{}` olur ve sebep kaybolur
      // (iOS 1.3 bu nesneyi string sanıp yanıtın tamamını çözemiyordu — 2.0 608deaf32 ile ölçüldü).
      results.push({
        symbol,
        status: 'FAILED',
        error: error instanceof HttpError ? (error.code ?? error.message) : 'SIGNAL_ASSET_FAILED',
      });
    }
  }

  return { results, addedEnergy };
};

/**
 * SİNYALİ TAKİP EDEN OYUNCULAR — "yeni sinyal" ve "sinyal güncellendi" bildirimlerinin TEK alıcı listesi.
 *
 * Açık oturum tek başına YETMEZ: satış günü basan oyuncunun oturumu kapanır, oysa nakitten çıkış gününü
 * en çok o bekler. Bu yüzden günü en az bir kez mühürlemiş oyuncu da takipçidir. Süre sınırı yok: nakit
 * dönemi haftalar sürebilir, pozisyonda kalan oyuncu da süresiz alıcıdır.
 */
const sinyalTakipcileri = () =>
  prisma.user.findMany({
    where: {
      OR: [
        { userMissionSessions: { some: { status: 'OPEN' } } },
        { missionProgress: { lastSignalSealDate: { not: null } } },
      ],
    },
    select: { id: true },
  });

export const createSignal = async (data: unknown) => {
  try {
    const parsed = validate(createSignalCommandSchema, data);
    logger.debug('signal.create.start', { data: parsed });
    ensurePermission('signal/CREATE', { allowRoles: ['ADMIN'] });

    const { assets, ...signalData } = parsed;

    // Açıklama sepeti/yönü yalanlıyorsa yazılmaz — metin EZİLMEZ, ret görünür
    // (`sinyal-aciklama-tutarlilik.ts` başlığı; TR metni panel rotası ayrıca denetler).
    const celiskiler = aciklamaCeliskileri({
      description: signalData.description,
      truePositionLabel: signalData.truePositionLabel,
      assets,
    });
    if (celiskiler.length) {
      throw new HttpError(400, celiskiMesaji(celiskiler), { celiskiler }, 'SIGNAL_DESCRIPTION_CONFLICT');
    }

    const result = await prisma.mission.create({
      data: {
        ...signalData,
        assets: {
          create: assets,
        },
      },
      include: {
        assets: true,
      },
    });

    await ensureSignalCycleForSignal(result);

    logger.info('signal.create.success', { signalId: result.id });

    const takipciler = await sinyalTakipcileri();
    if (takipciler.length > 0) {
      const payloads = takipciler.map(oyuncu => ({
        userId: oyuncu.id,
        topic: NotificationTopic.SIGNAL,
        templateKey: 'signal_created',
        data: {
          marketTrend: result.marketTrend ?? 'N/A',
        },
      }));
      sendNotificationEventBulk(payloads).catch(err => logger.error('signal.create.notif.failed', { err }));
    }

    // CANLI HABER: kanal 21.307'ye kadar ÖLÜYDÜ (kimse abone değildi).
    // Artık `wssOnline` dinliyor ve bağlı oyunculara 'değişti' karesi gider.
    publisher.publish(SIGNAL_UPDATE_CHANNEL, JSON.stringify({
      type: 'CREATED',
      signalId: result.id,
      ts: new Date().toISOString(),
    })).catch(err => logger.error('signal.create.socket.failed', { err }));

    return result;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'Signal');
  }
};

export const updateCurrentSignal = async (data: unknown) => {
  try {
    const parsed = validate(updateSignalCommandSchema, data);
    logger.debug('signal.update.start', { data: parsed });
    ensurePermission('signal/CREATE', { allowRoles: ['ADMIN'] });

    const currentSignal = await prisma.mission.findFirst({
      orderBy: { createdAt: 'desc' },
      include: { assets: true },
    });

    if (!currentSignal) {
      throw new HttpError(404, 'No active signal found to update.');
    }

    const { assets, ...signalData } = parsed;

    // Check if there are keys to update
    if (Object.keys(signalData).length === 0 && !assets) {
      return currentSignal;
    }

    // 🔴 SEPET DEĞİŞİR, AÇIKLAMA KALIRDI (2026-12-02 kaydı: sepet %100 BTC,
    // açıklama "BTC/ETH/SOL 50/30/20 … Direction: SHORT"). Güncelleme sonrası
    // ETKİN hâl (gönderilen ∪ yayındaki) denetlenir; elle yazılmış metin EZİLMEZ.
    // Yalnız metni/sepeti/yönü dokunan istek denetlenir — tek başına kilit
    // (`executeAllowed`) değişimi eski bir metin yüzünden engellenmez.
    if ('description' in signalData || 'truePositionLabel' in signalData || assets) {
      const celiskiler = aciklamaCeliskileri({
        description: signalData.description ?? currentSignal.description,
        truePositionLabel:
          'truePositionLabel' in signalData ? signalData.truePositionLabel : currentSignal.truePositionLabel,
        assets: assets ?? currentSignal.assets,
      });
      if (celiskiler.length) {
        throw new HttpError(400, celiskiMesaji(celiskiler), { celiskiler }, 'SIGNAL_DESCRIPTION_CONFLICT');
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      // 1. Update text/prob data on Signal
      const updatedSignal = await tx.mission.update({
        where: { id: currentSignal.id },
        data: signalData,
        include: { assets: true },
      });

      // 2. If assets changed, delete old assets and recreate, then ensure new cycle hash.
      if (assets) {
        await tx.missionAsset.deleteMany({
          where: { missionId: updatedSignal.id },
        });

        await tx.missionAsset.createMany({
          data: assets.map((a: { symbol: string; percentage: number }) => ({
            ...a,
            missionId: updatedSignal.id,
          })),
        });

        const reloadedSignal = await tx.mission.findUniqueOrThrow({
          where: { id: updatedSignal.id },
          include: { assets: true },
        });

        return reloadedSignal;
      }

      return updatedSignal;
    });

    // If assets changed, it might rotate the ongoing positions to a new cycle hash internally via our helper
    if (assets) {
      await ensureSignalCycleForSignal(result);
    }

    // Record snapshot for the open cycle on every update
    const openCycle = await prisma.missionCycle.findFirst({
      where: { status: 'OPEN' },
      orderBy: { startedAt: 'desc' },
      select: { id: true },
    });
    if (openCycle) {
      await addSnapshot(openCycle.id, result);
    }

    logger.info('signal.update.success', { signalId: result.id });

    const takipciler = await sinyalTakipcileri();
    if (takipciler.length > 0) {
      const payloads = takipciler.map(oyuncu => ({
        userId: oyuncu.id,
        topic: NotificationTopic.SIGNAL,
        templateKey: 'signal_updated',
        data: {
          marketTrend: result.marketTrend ?? 'N/A',
        },
      }));
      sendNotificationEventBulk(payloads).catch(err => logger.error('signal.update.notif.failed', { err }));
    }

    // CANLI HABER: kanal 21.307'ye kadar ÖLÜYDÜ (kimse abone değildi).
    // Artık `wssOnline` dinliyor ve bağlı oyunculara 'değişti' karesi gider.
    publisher.publish(SIGNAL_UPDATE_CHANNEL, JSON.stringify({
      type: 'UPDATED',
      signalId: result.id,
      ts: new Date().toISOString(),
    })).catch(err => logger.error('signal.update.socket.failed', { err }));

    return result;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'SignalUpdate');
  }
};

export const getCurrentSignal = async (locale?: string) => {
  try {
    ensurePermission('signal/READ', { allowRoles: ['ADMIN', 'USER'] });
    logger.debug('signal.get.current.start');
    const result = await prisma.mission.findFirst({
      orderBy: {
        createdAt: 'desc',
      },
      include: {
        assets: true,
      },
    });
    if (!result) throw new HttpError(404, 'Signal not found');
    // TR giydirme (2026-09-11): `ContentTranslation(MISSION, tr, description|reasoning)`
    // satırları üreteç tarafından yazılıyordu ama hiçbir uç okumuyordu.
    // Yalnız var olan alan giydirilir; çeviri yoksa EN kaynak metin akar
    // (`hydrateRows` sözleşmesi — içerik teslimi asla düşmez).
    await hydrateRows('MISSION', locale, [result], r => r.id, (r, tr) => {
      if (tr.description) r.description = tr.description;
      if (tr.reasoning) r.reasoning = tr.reasoning;
    });
    logger.info('signal.get.current.success', { signalId: result.id });
    return result;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'Signal');
  }
};

export const getSignalHistory = async (userId: string, query: unknown) => {
  try {
    ensurePermission('signal/READ', { ownerId: userId, allowRoles: ['USER', 'ADMIN'] });

    const parsed = validate(getSignalHistoryRequestSchema, { query }).query;

    const where: Prisma.MissionCycleWhereInput = {};

    if (parsed.from || parsed.to) {
      where.startedAt = {
        ...(parsed.from ? { gte: new Date(parsed.from) } : {}),
        ...(parsed.to ? { lte: new Date(parsed.to) } : {}),
      };
    }

    if (!parsed.includeCurrent) {
      where.status = 'CLOSED';
    }

    const cursorPayload = decodeCursor<{ startedAt: string; id: string }>(parsed.cursor);
    if (cursorPayload) {
      const startedAt = new Date(cursorPayload.startedAt);
      where.OR = [
        { startedAt: { lt: startedAt } },
        {
          AND: [{ startedAt }, { id: { lt: cursorPayload.id } }],
        },
      ];
    }

    const take = parsed.limit + 1;
    const rows = await prisma.missionCycle.findMany({
      where,
      include: {
        assets: true,
        snapshots: { orderBy: { createdAt: 'asc' } },
      },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take,
    });

    const hasMore = rows.length > parsed.limit;
    const data = hasMore ? rows.slice(0, parsed.limit) : rows;

    const last = data[data.length - 1];
    const nextCursor = hasMore && last
      ? encodeCursor({
          startedAt: last.startedAt.toISOString(),
          id: last.id,
        })
      : undefined;

    return {
      data,
      cursor: nextCursor,
      limit: parsed.limit,
    };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'SignalHistory');
  }
};

export const getSignalCards = async (userId: string, query: unknown) => {
  try {
    ensurePermission('signal/READ', { ownerId: userId, allowRoles: ['USER', 'ADMIN'] });

    const parsed = validate(getSignalHistoryRequestSchema, { query }).query;

    const where: Prisma.UserMissionSessionWhereInput = {
      userId,
      ...(parsed.includeCurrent ? {} : { status: 'CLOSED' }),
    };

    if (parsed.from || parsed.to) {
      where.playerEntryAt = {
        ...(parsed.from ? { gte: new Date(parsed.from) } : {}),
        ...(parsed.to ? { lte: new Date(parsed.to) } : {}),
      };
    }

    const cursorPayload = decodeCursor<{ playerEntryAt: string; id: string }>(parsed.cursor);
    if (cursorPayload) {
      const playerEntryAt = new Date(cursorPayload.playerEntryAt);
      where.OR = [
        { playerEntryAt: { lt: playerEntryAt } },
        {
          AND: [{ playerEntryAt }, { id: { lt: cursorPayload.id } }],
        },
      ];
    }

    const take = parsed.limit + 1;
    const rows = await prisma.userMissionSession.findMany({
      where,
      include: {
        cycle: {
          include: {
            assets: true,
          },
        },
      },
      orderBy: [{ playerEntryAt: 'desc' }, { id: 'desc' }],
      take,
    });

    const hasMore = rows.length > parsed.limit;
    const data = hasMore ? rows.slice(0, parsed.limit) : rows;

    const last = data[data.length - 1];
    const nextCursor = hasMore && last
      ? encodeCursor({
          playerEntryAt: last.playerEntryAt.toISOString(),
          id: last.id,
        })
      : undefined;

    return {
      data: data.map(card => ({
        id: card.id,
        status: card.status,
        entryAt: card.playerEntryAt,
        exitAt: card.playerExitAt,
        officialEntryAt: card.officialEntryAt,
        officialExitAt: card.officialExitAt,
        officialPnlPercent: card.officialPnlPercent,
        playerPnlPercent: card.playerPnlPercent,
        cycleId: card.cycleId,
        assets: card.cycle.assets.map(asset => ({
          symbol: asset.symbol,
          percentage: asset.percentage,
        })),
      })),
      cursor: nextCursor,
      limit: parsed.limit,
    };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'SignalCards');
  }
};

const matchesCohort = (
  rule: ExecuteRule,
  session: { playerEntryAt: Date } | null,
): boolean => {
  switch (rule.cohort) {
    case 'ALL':
      return true;
    case 'NO_SESSION':
      return !session;
    case 'BEFORE_CUTOFF': {
      if (!rule.cutoffDate || !session) return false;
      return session.playerEntryAt < new Date(rule.cutoffDate);
    }
    case 'AFTER_CUTOFF': {
      if (!rule.cutoffDate) return false;
      if (!session) return true;
      return session.playerEntryAt >= new Date(rule.cutoffDate);
    }
    default:
      return false;
  }
};

export const checkExecuteGate = async (
  userId: string,
  signal: { executeAllowed: boolean; executeRules: unknown },
) => {
  if (!signal.executeAllowed) {
    return { blocked: true as const, message: 'The Reader has not opened execute today.' };
  }

  const rules = (signal.executeRules ?? []) as ExecuteRule[];
  if (!rules.length) return { blocked: false as const };

  const session = await prisma.userMissionSession.findFirst({
    where: { userId, status: 'OPEN' },
    orderBy: { playerEntryAt: 'desc' },
    select: { playerEntryAt: true },
  });

  for (const rule of rules) {
    if (!matchesCohort(rule, session)) continue;
    switch (rule.action) {
      case 'BLOCK':
        return { blocked: true as const, message: rule.blockMessage ?? 'Execute blocked.' };
      case 'OVERRIDE_ASSETS':
        return { blocked: false as const, overrideAssets: rule.overrideAssets };
      case 'APPLY_DISPLAYED':
        return { blocked: false as const };
    }
  }
  return { blocked: false as const };
};

export const canExecute = async (userId: string) => {
  try {
    const signal = await getCurrentSignal();
    const gate = await checkExecuteGate(userId, signal);
    return {
      canExecute: !gate.blocked,
      message: gate.blocked ? gate.message : undefined,
    };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'CanExecute');
  }
};

/**
 * GÜNLÜK SİNYAL MÜHRÜ (2026-12-02, Reader kararı) — oyuncu bugünün sinyalini uyguladı mı.
 * Koşullu TEK UPDATE: "son mühür bugünden eskiyse bugüne yaz". Aynı anda iki basış
 * gelirse yalnız biri satırı değiştirir (count 1), öbürü 0 görür → tek mühür.
 */
export const gunlukSinyalMuhru = async (
  userId: string,
  simdi: Date = new Date(),
): Promise<'MUHURLENDI' | 'ZATEN_MUHURLU'> => {
  const bugun = new Date(Date.UTC(simdi.getUTCFullYear(), simdi.getUTCMonth(), simdi.getUTCDate()));
  try {
    await prisma.userMissionProgress.upsert({ where: { userId }, create: { userId }, update: {} });
  } catch (error) {
    // Eşzamanlı ilk kayıt: satırı öbür istek yarattı — devam (P2002 = benzersizlik).
    if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
  }
  const { count } = await prisma.userMissionProgress.updateMany({
    where: { userId, OR: [{ lastSignalSealDate: null }, { lastSignalSealDate: { lt: bugun } }] },
    data: { lastSignalSealDate: bugun },
  });
  return count === 1 ? 'MUHURLENDI' : 'ZATEN_MUHURLU';
};

/**
 * STREAK BİRLEŞMESİ (2026-12-02, Reader: "merge et sayılsın") — sinyal uygulamak TME
 * streak'ine sayılır. Elle pozisyon kapatmanın emsali (`activeMission.service`):
 * `'REACTION'` → günde +1 seri, zincir sayacına ve günlük P1X'e dokunmaz.
 * Fire-and-forget: seri yazımı düşerse uygulama düşmez, ama SESSİZ de kalmaz.
 */
const sinyaliSeriyeSay = (userId: string): void => {
  void recordActivity(userId, 'REACTION', 0).catch(err =>
    logger.error('signal.execute.streak.failed', { userId, err }),
  );
};

/**
 * "SİNYAL ÇALIŞTI" BİLDİRİMİ — YALNIZ GERÇEK EYLEMDE (2026-12-03, canlı veri kolu V2).
 *
 * ═══ KAPATILAN KUSUR ════════════════════════════════════════════════════
 * `signal_executed` bildirimi `executeSignal` içinde eylem kontrolünden ÖNCE
 * ve KOŞULSUZ gidiyordu. Aynı gün ikinci basış (ALREADY_SEALED_TODAY: pozisyon
 * değişmedi, gün zaten mühürlü) da telefona "Sinyal çalıştı · Sinyal hedefine
 * ulaştı" düşürüyordu. Canlı kanıt (salt-okur, 2026-12-02): 18:37:25Z ilk basış
 * pozisyonu açtı → bildirim; 18:37:31Z ikinci basışta hiçbir şey olmadı → AYNI
 * bildirim yine gitti.
 *
 * ═══ KURAL ══════════════════════════════════════════════════════════════
 * Bildirim yalnız gerçek eylemde gider:
 *   · pozisyon AÇILDI (OPENED) ya da BÜYÜDÜ (SCALED) — eylemli dal;
 *   · günün İLK mührü (DAILY_SEALED) — hiçbir sembol DÜŞMEDİYSE (FAILED yok).
 * Boş basış (ALREADY_SEALED_TODAY) sessizdir: cevap zaten ekranda.
 * FAILED satırlı mühür basışı da sessizdir: bir sembol açılamadı/büyütülemedi;
 * "hedefine ulaştı" demek düşüşü başarı diye söylemek olurdu. (O basışın
 * DAILY_SEALED CEVABI ayrı bir iddia kusurudur — rapora yazıldı, burada
 * davranışı değişmedi.)
 * Şablon METNİ burada değil: `src/seed/notification-templates.data.ts`.
 */
const sinyalCalistiBildir = (userId: string, marketTrend: string | null | undefined): void => {
  sendNotificationEventBulk([
    {
      userId,
      topic: NotificationTopic.SIGNAL,
      templateKey: 'signal_executed',
      data: { marketTrend: marketTrend ?? 'N/A' },
    },
  ]).catch(err => logger.error('signal.execute.notif.failed', { err }));
};

/**
 * POZİSYON DEĞİŞTİRMEYEN basışın cevabı — alım ve satış dalı aynı cümleyi söyler:
 * günün ilk basışı günü mühürler, aynı gün tekrarı "zaten uyguladın" der.
 */
const muhurCevabi = (
  muhur: 'MUHURLENDI' | 'ZATEN_MUHURLU',
  ortak: { signalStatus: 'APPLIED' | 'DEVIATED'; results: ApplyResult[]; cycleId: string },
) => {
  const { cycleId, ...alanlar } = ortak;
  const meta = { cycleId, addedEnergy: '0' };
  return muhur === 'MUHURLENDI'
    ? {
        applied: true,
        action: 'DAILY_SEALED' as const,
        message: "Today's signal applied. Your positions already follow it — day sealed.",
        ...alanlar,
        meta,
      }
    : {
        applied: false,
        action: 'ALREADY_SEALED_TODAY' as const,
        message: "You already applied today's signal. Come back tomorrow.",
        ...alanlar,
        meta,
      };
};

/**
 * @param allocations OYUNCU DAĞITIMI (2026-09-10) — `ApplySignalSheet`in kaydırıcıları.
 *   Yokken sinyalin kendi yüzdeleri (eski davranış birebir); varken döngü yüzdelerini
 *   ezer (`uygulaOyuncuDagitimi`: sembol kümesi + toplam 100 sınanır).
 */
export const executeSignal = async (userId: string, allocations?: OyuncuDagitimi | null) => {
  try {
    logger.info('signal.execute.start', { userId, oyuncuDagitimi: Boolean(allocations && allocations.length) });

    const signal = await getCurrentSignal();

    // 0. Barbell check — if OFF, no positions allowed at all
    const memoryCore = await prisma.memoryCore.findUnique({ where: { userId } });
    if (memoryCore?.strategyMode === 'MISSION_FOLLOW') {
      throw new HttpError(403, 'Enable Barbell Strategy to execute signals.', undefined, 'BARBELL_OFF');
    }

    // 1. Execute Gate
    const gate = await checkExecuteGate(userId, signal);
    if (gate.blocked) {
      throw new HttpError(403, gate.message, undefined, 'EXECUTE_BLOCKED');
    }

    // 2. SATIŞ SİNYALİ Mİ — sepette coin yok (panel "Hepsini sat": nakit %100)
    const effectiveAssets = normalizeSignalAssets(
      gate.overrideAssets
        ? gate.overrideAssets.map((a, i) => ({ id: `override-${i}`, symbol: a.symbol, percentage: a.percentage, signalId: signal.id }))
        : signal.assets,
    );
    const isSellSignal = effectiveAssets.length === 0;

    // 3. Cycle management
    // 🔴 GÜNLÜK SİNYAL (2026-12-02): tur artık BUGÜNÜN sinyalinden kurulur.
    // Eskiden açık tur körlemesine kullanılıyordu (`ensureSignalCycleFromCurrentSignal`):
    // sinyal yön değiştirse bile oyuncu eski turda/eski yönde kalıyordu. Kimlik
    // sepet + YÖN (`signalHashOf`); değiştiyse tur döner ve aşağıdaki dal
    // oyuncunun pozisyonlarını yeni sinyale çevirir.
    const cycle = await ensureSignalCycleForSignal(signal);
    let rotatedToNewSignal = false;

    const existingOpenSession = await prisma.userMissionSession.findFirst({
      where: { userId, status: 'OPEN' },
      include: { cycle: { include: { assets: true } } },
      orderBy: { createdAt: 'desc' },
    });

    // 4. SATIŞ SİNYALİ — bütün sinyal pozisyonları kapanır
    if (isSellSignal) {
      const kapananlar = await closeAllActiveMissions(userId, undefined, DeploymentSource.MISSION);
      const kapanmayan = await prisma.activeMission.count({
        where: { userId, status: ActiveMissionStatus.OPEN, source: DeploymentSource.MISSION },
      });
      if (kapanmayan > 0) {
        // Besleme karanlıkken kapanış yolu uydurma fiyattan para oynatmaz, pozisyonu ATLAR.
        // "Kapatıldı" demek yalan olurdu: gün mühürlenmez, oturum açık kalır, oyuncu yeniden basar.
        throw new HttpError(503, 'Price feed unavailable', { kapanmayan }, 'PRICE_FEED_UNAVAILABLE');
      }
      if (existingOpenSession) await finalizeSession(existingOpenSession);
      // Satış sinyalinin turu BOŞTUR ve herkesindir: basan oyuncu kapatırsa sıradaki basış yeni bir
      // boş tur açardı (geçmişe basış başına bir satır). Boş turu yeni sinyal devreder. Dolu tur yalnız
      // `OVERRIDE_ASSETS` kuralıyla satan oyuncuda görülür; orada davranış eskisi gibi.
      if (cycle.assets.length > 0) await closeCycle(cycle.id);

      await prisma.mission.update({
        where: { id: signal.id },
        data: { executeCount: { increment: 1 } },
      });
      const muhur = await gunlukSinyalMuhru(userId);
      // Seri GÜNLE sayılır, satışla değil: aynı anda iki basıştan yalnız günü mühürleyen sayar.
      if (muhur === 'MUHURLENDI') sinyaliSeriyeSay(userId);
      // BU basış pozisyon kapatmadıysa satış değil GÜNÜN MÜHRÜDÜR ("kapatıldı" denmez). Açık oturum kanıt
      // değildir: Barbell kapat-aç, likidasyon ya da eşzamanlı basış pozisyonu önceden kapatmış olabilir.
      const satildi = kapananlar.length > 0;

      logger.info('signal.execute.sell', { userId, kapanan: kapananlar.length, satildi, muhur });
      if (!satildi) return muhurCevabi(muhur, { signalStatus: 'APPLIED', results: [], cycleId: cycle.id });
      return {
        applied: true,
        action: 'SOLD_ALL' as const,
        // 1.3 bu cümleyi OLDUĞU GİBİ basar; kendi yedek cümlesiyle aynıdır.
        message: 'All signal positions have been closed.',
        results: [],
        meta: { cycleId: cycle.id, addedEnergy: '0' },
      };
    }

    if (existingOpenSession && existingOpenSession.cycleId !== cycle.id) {
      await closeAllActiveMissions(userId, undefined, DeploymentSource.MISSION);
      await finalizeSession(existingOpenSession);
      rotatedToNewSignal = true;
    }

    // 5. BUY signal — open/scale positions
    const reusableSession =
      existingOpenSession && existingOpenSession.cycleId === cycle.id ? existingOpenSession : null;
    const createdSessionNow = !reusableSession;
    const activeSession = reusableSession
      ? reusableSession
      : await createSession({
          userId,
          cycleId: cycle.id,
          cycleStartedAt: cycle.startedAt,
          signalId: signal.id,
        });

    const computed = await computeTargetForUser(userId, cycle, allocations, nakitYuzdesi(signal.assets));

    // Hepsini nakitte tutmayı seçen oyuncunun parası yetersiz değildir (`nakitHedefi`).
    if (
      computed.targetMargins.size === 0 &&
      computed.nakitHedefi === 0 &&
      computed.openMissionPositions.length === 0
    ) {
      throw new HttpError(400, 'Insufficient funds to apply signal');
    }

    const wasSameSignal = activeSession.lastSeenSignalId === signal.id;
    const missingAnyTarget = Array.from(computed.targetMargins.keys()).some(
      symbol => !computed.openMissionPositions.some((pos: ActiveMission) => pos.symbol === symbol),
    );

    const { results, addedEnergy } = await reconcileSignalPositions({
      userId,
      sessionId: activeSession.id,
      targetEnergys: computed.targetMargins,
      // 🔴 YÖN ARTIK SİNYALDEN GELİYOR (2026-08-21) — eskiden `openSignalOrder`
      // içinde SABİT `ATTACK` idi, yani her emir SHORT açılıyordu.
      // Bilinmeyen etikette `sinyalYonunuTuret` FIRLATIR ve emir açılmaz.
      side: sinyalYonunuTuret(signal.truePositionLabel),
    });

    // 6. missionLocked is now set atomically inside reconcileSignalPositions

    const actionHappened = results.some(result => result.status === 'OPENED' || result.status === 'SCALED');

    const updatedSession = await prisma.userMissionSession.update({
      where: { id: activeSession.id },
      data: {
        lastSeenSignalId: signal.id,
        ...(addedEnergy.gt(0)
          ? { contributionP1x: { increment: addedEnergy } }
          : {}),
        lastTargetAppliedUsd: new Decimal(computed.targetTotal),
        ...(!createdSessionNow && missingAnyTarget
          ? { deviatedAt: activeSession.deviatedAt ?? new Date() }
          : {}),
      },
    });

    // 7. Mission execute counter (streak artık LFA-based — recordActivity lfa.socket.ts'de)
    await prisma.mission.update({
      where: { id: signal.id },
      data: { executeCount: { increment: 1 } },
    });

    if (actionHappened) {
      sendRewardEvent({ type: 'SIGNAL_APPLIED', userId }).catch(error => {
        logger.error('signal.execute.reward.event.error', { error });
      });
      // 8. Bildirim — pozisyon açıldı/büyüdü (gerçek eylem; bkz. `sinyalCalistiBildir`).
      sinyalCalistiBildir(userId, signal.marketTrend);
    }

    // Socket.IO: signal executed for this user
    publisher.publish('signal:executed', JSON.stringify({
      userId,
      signalId: signal.id,
      results,
      ts: new Date().toISOString(),
    })).catch(err => logger.error('signal.execute.socket.failed', { err }));

    // 🔴 GÜNLÜK MÜHÜR (2026-12-02, Reader kararı): sinyal DEĞİŞMEDİYSE pozisyona
    // dokunulmaz ama gün MÜHÜRLENİR — her gün bir gerçek tık. Eskiden burada
    // "Sinyalleri zaten uygulamışsın" deniyordu ve ertesi gün basan oyuncu hiçbir
    // şey kazanamıyordu. Aynı gün ikinci basış dürüstçe "zaten uyguladın" der.
    if (!actionHappened) {
      const muhur = await gunlukSinyalMuhru(userId);
      if (muhur === 'MUHURLENDI') {
        sinyaliSeriyeSay(userId);
        // Günün İLK mührü gerçek eylemdir → bildirim; düşen sembol varsa susar.
        // ZATEN_MUHURLU (boş basış) hiç bildirim üretmez (bkz. `sinyalCalistiBildir`).
        if (!results.some(result => result.status === 'FAILED')) {
          sinyalCalistiBildir(userId, signal.marketTrend);
        }
      }
      logger.info('signal.execute.seal', { userId, muhur, wasSameSignal });
      return muhurCevabi(muhur, {
        signalStatus: updatedSession.deviatedAt ? 'DEVIATED' : 'APPLIED',
        results,
        cycleId: cycle.id,
      });
    }

    await gunlukSinyalMuhru(userId);
    sinyaliSeriyeSay(userId);

    const openedCount = results.filter(r => r.status === 'OPENED').length;
    const scaledCount = results.filter(r => r.status === 'SCALED').length;

    const action = rotatedToNewSignal
      ? 'ROTATED_TO_NEW_SIGNAL'
      : !createdSessionNow && missingAnyTarget
      ? 'REOPENED_AFTER_MANUAL_CLOSE'
      : openedCount > 0 && scaledCount === 0
        ? 'APPLIED_FIRST_TIME'
        : scaledCount > 0 && openedCount === 0
          ? 'SCALED_WITH_NEW_BALANCE'
          : 'APPLIED_FIRST_TIME';

    const message = !createdSessionNow && missingAnyTarget
      ? 'Sinyallerin dışında hareket ediyorsunuz. Bu oyun deneyimi size aittir.'
      : action === 'ROTATED_TO_NEW_SIGNAL'
        ? 'Sinyal değiştiği için pozisyonlar güncellendi.'
      : action === 'SCALED_WITH_NEW_BALANCE'
        ? 'Yeni bakiye mevcut pozisyona eklendi.'
        : 'Sinyaller uygulandı.';

    logger.info('signal.execute.success', { userId, action, results });

    return {
      applied: true,
      action,
      message,
      signalStatus: updatedSession.deviatedAt ? 'DEVIATED' : 'APPLIED',
      results,
      meta: {
        cycleId: cycle.id,
        addedEnergy: addedEnergy.toFixed(0, Decimal.ROUND_DOWN),
      },
    };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'SignalExecution');
  }
};

/** @deprecated Use executeSignal instead */
export const applySignal = async (userId: string) => {
  return executeSignal(userId);
};

export const reactToSignal = async (userId: string, signalId: string, emoji: string) => {
  try {
    const signal = await prisma.mission.findUnique({ where: { id: signalId } });
    if (!signal) throw new HttpError(404, 'Signal not found');

    const reaction = await prisma.$transaction(async tx => {
      const upserted = await tx.missionReaction.upsert({
        where: { userId_missionId: { userId, missionId: signalId } },
        create: { userId, missionId: signalId, emoji },
        update: { emoji },
      });

      const count = await tx.missionReaction.count({ where: { missionId: signalId } });
      await tx.mission.update({
        where: { id: signalId },
        data: { reactionCount: count },
      });

      return upserted;
    });

    // Streak artık LFA-based — reaction-only akışta streak tetiklenmiyor.

    return reaction;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'SignalReaction');
  }
};

export const getSignalReactions = async (signalId: string) => {
  const reactions = await prisma.missionReaction.groupBy({
    by: ['emoji'],
    where: { missionId: signalId },
    _count: { emoji: true },
  });

  return reactions.map(r => ({
    emoji: r.emoji,
    count: r._count?.emoji ?? 0,
  }));
};

export const getSignalPositions = async (userId: string) => {
  try {
    ensurePermission('signal/READ', { ownerId: userId, allowRoles: ['USER', 'ADMIN'] });

    const positions = await prisma.activeMission.findMany({
      where: {
        userId,
        source: DeploymentSource.MISSION,
        status: ActiveMissionStatus.OPEN,
      },
      orderBy: { openedAt: 'desc' },
    });
    // Açık satırın `craftedP1x`i veritabanında kapanışa dek 0'dır: Pro listesiyle AYNI hesap (fiyat yoksa satır aynen).
    return await getActiveMissionsWithPnl(positions);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'SignalPositions');
  }
};

export const getSignalProgress = async (userId: string) => {
  try {
    ensurePermission('signal/READ', { ownerId: userId, allowRoles: ['USER', 'ADMIN'] });
    return getProgress(userId);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'SignalProgress');
  }
};

