import { LeaderboardJobPayload, leaderboardQueue } from './../../leaderboard/leaderboard.queue';
import { HttpError } from '../../../core/types/error';
import { prismaProblems } from '../../../utils/problems';
import {
  closePositionCommandSchema,
  createPositionCommandSchema,
  UpdateTpSlBody,
} from './activeMission.schema';
import prisma, { TxOnly } from '../../../core/config/db';
import { validate } from '../../../utils/validate';
import { cuzdaniKilitle, depositFunds, withDrawFunds } from '../../memoryCore/memoryCore.service';
import logger from '../../../core/config/logger';
import { recordActivity } from '../../mission/mission.progress.service';
import { publisher } from '../../../core/config/redis';
import { Decimal } from '@prisma/client/runtime/library';
import { ListItemRequest } from '../../../core/types/schema';
import { buildOrderBy } from '../../../utils/deployment-by';
import { buildWhere } from '../../../utils/filter-parser';
import { listWithCursorKeyset } from '../../../utils/cursor-helper';
import { POSITION_CURSOR_DEFAULTS, POSITION_SORT_CFG } from './activeMission.config';
import {
  NotificationTopic,
  ActiveMission,
  ActiveMissionCloseReason,
  MissionMode,
  DeploymentSide,
  ActiveMissionStatus,
  DeploymentSource,
  Prisma,
  MemoryCorePool, MemoryCoreTransactionType } from '@prisma/client';
import { calculatePnL } from '../../../utils/p1xelScore';
import { getQuotedPrice } from '../data-provider/grid-feed.service';
import {
  computeTpSlBand,
  isWithinStopLossBand,
  isWithinTakeProfitBand,
  stopLossOutOfBandMessage,
  stopLossUnavailableMessage,
  takeProfitOutOfBandMessage,
  toWireBand,
  TP_SL_SCALE,
} from './tp-sl.band';
import { decideTpSl } from './tp-sl.decision';
import { sendNotificationEvent, sendNotificationEventBulk } from '../../notification/notification.queue';
import { fiyatYerel, sembolKisa } from '../../notification/bildirim-bicimi';
import { consumeUserItemByCode } from '../../user/item/user.item.service';
import { BulkJobOptions } from 'bullmq';
import { getPoolByDeploymentSource } from '../../memoryCore/memoryCore.pool-map';
import { remapSideForClient } from '../sanitize-side';
import { isMovementCloseReason, tickTme } from '../../tme/tme.service';
import { yuksekSuIsaretiYaz } from '../../user/user-record.service';

const feeCurrencyForMode = (_mode: MissionMode) => 'GOLD' as const;
const calculateFee = (powerMultiplier: number) => 0;

/**
 * PARA HAREKETİ İÇİN FİYAT — yalnız ÖLÇÜLMÜŞ fiyat.
 *
 * `getMidPrice` Redis boşken `FALLBACK_PRICES` (BTC 50.000) döndürür ve
 * çağıranlar bunu gerçek fiyat sanıyordu. ATTACK (short) bir pozisyonda
 * `pnl = (entry − 50000) × size` devasa bir SAHTE KÂR üretir; harvest onu
 * anında bakiyeye yatırır ve harvest deliği yüzünden geri alınmaz. Bu yüzden
 * fiyat künyesi `FALLBACK` olan sembol haritaya HİÇ girmez ⇒ o pozisyon o tur
 * işlenmez (mevcut "fiyat alınamadı ⇒ atla" davranışının aynısı, sessiz
 * uydurma yerine).
 */
const measuredPriceMap = async (symbols: string[], scope: string) => {
  const priceMap = new Map<string, Decimal>();
  await Promise.all(
    symbols.map(async symbol => {
      try {
        const quoted = await getQuotedPrice(symbol);
        if (quoted.source === 'FALLBACK') {
          logger.warn(`${scope}.price_placeholder_skipped`, { symbol });
          return;
        }
        priceMap.set(symbol, quoted.price);
      } catch (error) {
        logger.error(`${scope}.price_fetch_failed`, { symbol, error });
      }
    }),
  );
  return priceMap;
};

/**
 * Kapanışta ÖDENECEK PnL.
 *
 * `settledP1x` = harvest ile ÖNCEDEN ödenmiş kâr; düşülmezse aynı kâr iki kez
 * ödenir. Çıkarma, LIQUIDATION tavanından ÖNCE yapılır — sonra yapılsaydı
 * harvest edilmiş bir pozisyon teminatından FAZLASINI kaybedebilirdi.
 */
const payablePnl = (
  pos: { settledP1x?: Decimal | null },
  grossPnl: Decimal,
): Decimal => grossPnl.minus(pos.settledP1x ?? new Decimal(0));

/**
 * TEK YUVARLAMA KURALI — GÖSTERİLEN = YATIRILAN (2026-12-03, denetim V13).
 *
 * P1X bakiyesi tam sayıdır; PnL 6 hanelidir. Eskiden kesirli tutar olduğu
 * gibi `depositFunds`a gidiyor, orada `p1xIadeTutari` HALF_UP yuvarlayıp
 * (neredeyse HER kapanışta) `memoryCore.legacy_fractional` ERROR basıyordu;
 * `craftedP1x` (kutlama/tarihçe/WS `positionClosedDetail`) ise yuvarlanmamış
 * kalıyordu → oyuncuya gösterilen ile yatırılan ±0,5 ayrışıyordu. Hasatta
 * da `settledP1x` ham, ödeme yuvarlanmış, yanıt AŞAĞI yuvarlanmıştı.
 *
 * Kural aynı kaldı (Postgres ile aynı: ROUND_HALF_UP) — yalnız para
 * hareketinden ÖNCE bir kez uygulanır ve kayda geçen sayı ödenen sayıdır.
 */
export const p1xYuvarla = (d: Decimal): Decimal => d.toDecimalPlaces(0, Decimal.ROUND_HALF_UP);

/**
 * KAPANIŞTA ÖDENECEK TUTAR — tekli ve toplu kapanışın TEK hesabı. `pos` kilit altında okunan satır olmalıdır
 * (`acikPozisyonlariKilitle`).
 *
 * Hasatla önceden ödenmiş kâr düşülür; çıkarma LIQUIDATION tavanından ÖNCE yapılır ki hasat edilmiş bir pozisyon
 * teminatından fazlasını kaybetmesin. İade bir kez yuvarlanır, `craftedP1x` ödenen iadeden türetilir. Teminatın
 * ÖTESİNDEKİ kayıp (iade 0'ın altında) para hareketi değildir, olduğu gibi kayda geçer.
 */
const kapanisHesabi = (pos: ActiveMission, fiyat: Decimal, sebep: ActiveMissionCloseReason) => {
  let craftedP1x = payablePnl(pos, calculatePnL(pos, fiyat));
  if (sebep === ActiveMissionCloseReason.LIQUIDATION) {
    craftedP1x = Decimal.max(craftedP1x, pos.baseEnergy.negated());
  }
  const iadeHam = pos.baseEnergy.plus(craftedP1x);
  const refund = Decimal.max(new Decimal(0), p1xYuvarla(iadeHam));
  if (iadeHam.gte(0)) craftedP1x = refund.minus(pos.baseEnergy);
  return { refund, craftedP1x };
};

/**
 * AÇIK POZİSYONLARI KİLİTLE, GÜNCEL HÂLLERİYLE OKU — ödenecek para YALNIZ bu satırlardan hesaplanır.
 *
 * 🔴 KİLİTSİZ OKUMA ÇİFT ÖDÜYORDU (2026-12-03): kapanış satırı kilitsiz okuyor, o arada commit'lenen hasadın
 * `settledP1x`ini görmüyor ve aynı kârı ikinci kez ödüyordu (hasat × kapanış, 250 denemede 36). Emsal kilit:
 * `memoryCore.service#lockMemoryCoreByUserId`.
 *
 * KİLİT SIRASI SABİTTİR: pozisyonlar (kimlik sırasıyla) → cüzdan. Hasat bu sırayı, kapanış tersini kullanıyordu;
 * aynı 250 denemenin 87'si veritabanı kilitlenmesiyle oyuncuya 500 döndü.
 *
 * Cüzdan da BURADA, satıra yazmadan önce kilitlenir. Sonra kilitlenirse: toplu kapanış satırı CLOSED yazıp cüzdanı
 * bekler; o an aynı sinyali açan emir cüzdanı tutar ve tek-açık-pozisyon indeksinde bu satırı bekler.
 */
export const acikPozisyonlariKilitle = async (tx: TxOnly, userId: string, ids: string[]) => {
  await tx.$queryRaw`SELECT 1 FROM "ActiveMission" WHERE "id" IN (${Prisma.join(ids)}) AND "userId" = ${userId} ORDER BY "id" FOR UPDATE`;
  await cuzdaniKilitle(tx, userId);
  return tx.activeMission.findMany({ where: { id: { in: ids }, userId, status: ActiveMissionStatus.OPEN } });
};

const pozisyonDegisti = (sonuc: string) =>
  new HttpError(409, `Position state changed; ${sonuc}`, undefined, 'POSITION_STATE_CHANGED');

export const createPosition = async (data: unknown, tx: TxOnly) => {
  try {
    const parsed = validate(createPositionCommandSchema, data);
    const positionPool = getPoolByDeploymentSource(parsed.source);
    logger.debug('createPosition.start', { data });
    await withDrawFunds(
      tx,
      {
        userId: parsed.userId,
        amount: parsed.baseEnergy,
        source: 'RESERVED',
        pool: positionPool,
      },
      {
        type: MemoryCoreTransactionType.WITHDRAW,
        referenceType: 'ACTIVE_MISSION_OPEN',
        description: `Position open — base energy consumed from RESERVED (${positionPool})`,
      },
    );

    const position = await tx.activeMission.create({
      data: {
        ...parsed,
      },
    });
    logger.info('position.created.success', { positionId: position.id });
    return position;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'Position');
  }
};

/**
 * `activeMissions:change CREATED` yayını — COMMIT'TEN SONRA çağrılır.
 * Tek kaynak: hem `createActiveMissionWithEvent` hem LIMIT dolumu
 * (`deployment.worker` — pozisyonu emirle AYNI transaction'da açar) kullanır.
 */
export const publishPositionCreated = (position: ActiveMission) => {
  publisher
    .publish(
      'activeMissions:change',
      JSON.stringify({
        version: 'v1',
        type: 'CREATED',
        payload: remapSideForClient(position),
        meta: {
          ts: new Date().toISOString(),
          source: 'service',
        },
      }),
    )
    .catch(error => {
      logger.error('CRITICAL: Failed to publish position created event', { error });
    });
};

/**
 * `activeMissions:change UPDATED` yayını — COMMIT'TEN SONRA, AÇIK pozisyonun girişi, teminatı, TP/SL'i ya da
 * ödenmiş kârı değişince çağrılır.
 *
 * 🔴 DUYURULMAYAN DEĞİŞİKLİK = YANLIŞ KÂR (2026-12-03, telefonda görüldü). Likidasyon izleyicisi açık pozisyonları
 * BELLEKTE tutar ve fiyat tikinde DB'ye gitmez. Sinyal pozisyonuna para eklenince (`increaseMissionEnergy`) satır
 * DB'de değişiyor, yayın yapılmıyordu: oyuncunun canlı kârı (`pnlUpdate`) ve likidasyon eşiği ESKİ giriş ve ESKİ
 * teminatla hesaplanıyordu, ta ki süreç yeniden başlayana dek.
 */
export const publishPositionUpdated = (position: ActiveMission) => {
  publisher
    .publish(
      'activeMissions:change',
      JSON.stringify({
        version: 'v1',
        type: 'UPDATED',
        payload: remapSideForClient(position),
        meta: {
          ts: new Date().toISOString(),
          source: 'service',
        },
      }),
    )
    .catch(error => {
      logger.error('CRITICAL: Failed to publish position updated event', { error });
    });
};

export const createActiveMissionWithEvent = async (data: unknown) => {
  try {
    const position = await prisma.$transaction(tx => createPosition(data, tx));
    publishPositionCreated(position);
    return position;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'Position');
  }
};

export const harvestOpenProfits = async (userId: string) => {
  try {
    logger.debug('harvestOpenProfits.start', { userId });

    const candidates = await prisma.activeMission.findMany({
      where: {
        userId,
        status: ActiveMissionStatus.OPEN,
        actioned: false,
      },
    });

    if (!candidates.length) return { harvested: 0, totalUsd: new Decimal(0) };

    const symbols = Array.from(new Set(candidates.map(p => p.symbol)));
    const priceMap = await measuredPriceMap(symbols, 'harvestOpenProfits');

    // Ödenecek tutar tam sayı (p1xYuvarla); settledP1x de AYNI sayıyla artar.
    const hasatKari = (p: ActiveMission) => {
      const price = priceMap.get(p.symbol);
      return price ? p1xYuvarla(calculatePnL(p, price)) : new Decimal(0);
    };
    const profitable = candidates.filter(p => hasatKari(p).gt(0));

    if (!profitable.length) return { harvested: 0, totalUsd: new Decimal(0) };

    // 🔴 ÇİFT ÖDEME — `actioned` KAPISI TRANSACTION'IN DIŞINDAYDI (2026-08-22)
    //
    // `candidates` yukarıda `findMany({ actioned: false })` ile transaction
    // DIŞINDA okunuyor; aşağıdaki yazım ise `update({ where: { id } })` ile
    // KOŞULSUZDU. İki eşzamanlı harvest isteği aynı `actioned:false` kümesini
    // görür, ikisi de `depositFunds` yapar, ikisinin de `update`i başarılı
    // olur — aynı kâr İKİ KEZ ödenir. Bu, `processBulkClose`ta kapatılan
    // kusurun BİREBİR İKİZİ ve aynı dosyada yaşıyordu.
    //
    // ⚠ `settledP1x: { increment }` bunu KURTARMAZ: iki kez artar, evet, ama
    // o mahsup ancak pozisyon KAPANIRSA uygulanır. Pozisyon açık kaldığı
    // sürece fazladan ödenen tutar oyuncunun bakiyesindedir.
    //
    // Düzeltme, ikizindekiyle aynı: SIRA TERS ÇEVRİLDİ — önce koşullu
    // işaretleme, sonra ödeme. Kaybeden yarış atlanır, transaction düşmez.
    const hasatEdilen: { position: ActiveMission; pnl: Decimal }[] = [];

    await prisma.$transaction(async tx => {
      hasatEdilen.length = 0; // transaction yeniden denenirse kalıntı sayılmasın
      for (const p of await acikPozisyonlariKilitle(tx, userId, profitable.map(x => x.id))) {
        const pnl = hasatKari(p);
        if (pnl.lte(0)) continue;

        // ÇİFT ÖDEME KAPANI — ödenen tutar SATIRA yazılır. Yoksa pozisyon
        // sonradan kapandığında `closeActiveMission` AYNI `deploymentIndex`ten
        // AYNI kârı yeniden hesaplar ve TEKRAR öder (giriş 100, teminat 100,
        // kaldıraç 10, fiyat 110 ⇒ harvest +100, kapanış +200, toplam 300;
        // doğrusu 200 — 100 yoktan basılmış olurdu).
        //
        // ⚠ VE BU YAZIM ÖDEMEDEN ÖNCE GELİR: yüklem (`actioned:false`) ancak
        // burada sınanır. Kaybeden yarış hiçbir şey ödemeden düşer.
        const [isaretlenen] = await tx.activeMission.updateManyAndReturn({
          where: {
            id: p.id,
            userId,
            status: ActiveMissionStatus.OPEN,
            actioned: false,
          },
          data: { actioned: true, settledP1x: { increment: pnl } },
        });

        if (!isaretlenen) {
          // Başkası (eşzamanlı istek · kapanış · likidasyon) önce davrandı.
          logger.warn('harvestOpenProfits.alreadyHarvested', {
            userId,
            positionId: p.id,
            symbol: p.symbol,
            not: 'ödeme YAPILMADI — çift ödeme kapısı tuttu',
          });
          continue;
        }

        const fee = calculateFee(p.powerMultiplier);
        if (fee > 0) {
          await consumeUserItemByCode(tx, userId, feeCurrencyForMode(p.mode), fee);
        }

        await depositFunds(
          tx,
          {
            userId,
            amount: pnl,
            source: 'BALANCE',
          },
          {
            type: MemoryCoreTransactionType.DEPOSIT,
            referenceType: 'ACTIVE_MISSION_HARVEST',
            description: 'Harvest payout — realized PnL credited',
          },
        );

        hasatEdilen.push({ position: isaretlenen, pnl });
      }
    });

    // Hasat edilen satırın `settledP1x`i değişti: izleyici bellekteki eski satırla "ödenecek kâr"ı fazla yayınlardı.
    // Satırlar transaction'ın İÇİNDEN gelir: ödeme commit'lendikten sonra veritabanı bir daha okunmaz ki düşen bir
    // gösterim okuması parasını almış oyuncuya 500 göstermesin.
    hasatEdilen.forEach(item => publishPositionUpdated(item.position));

    // Rapor edilen tutar ÖDENEN tutardır — atlananlar sayılmaz.
    const totalUsd = hasatEdilen.reduce((acc, curr) => acc.plus(curr.pnl), new Decimal(0));

    logger.info('harvestOpenProfits.success', {
      userId,
      harvested: hasatEdilen.length,
      atlanan: profitable.length - hasatEdilen.length,
      totalUsd: totalUsd.toString(),
    });

    return { harvested: hasatEdilen.length, totalUsd: totalUsd.toFixed(0, Decimal.ROUND_DOWN) };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'HarvestProfits');
  }
};

/**
 * Preview harvest: returns per-currency fee totals and profit sum without mutating state.
 */
export const previewHarvestOpenProfits = async (userId: string) => {
  try {
    logger.debug('harvestOpenProfits.preview.start', { userId });

    const candidates = await prisma.activeMission.findMany({
      where: {
        userId,
        status: ActiveMissionStatus.OPEN,
        actioned: false,
      },
    });

    if (!candidates.length) {
      return {
        harvested: 0,
        totalCraftedP1x: new Decimal(0),
        // iOS SÖZLEŞMESİ — bkz. aşağıdaki başarılı dönüş bloğundaki gerekçe.
        totalProfitUsd: '0',
        fee: { GOLD: 0, PCS: 0 },
      };
    }

    const symbols = Array.from(new Set(candidates.map(p => p.symbol)));
    const priceMap = await measuredPriceMap(symbols, 'harvestOpenProfits.preview');

    let totalCraftedP1x = new Decimal(0);
    // 🔴 `PCS` iOS SÖZLEŞMESİNİN LEGACY ADIDIR — `P1X`in eski yazımı
    // (`GameCurrency` bugün `P1X | GOLD`). iOS modeli onu ZORUNLU istiyor.
    const fee: Record<'GOLD' | 'PCS', number> = { GOLD: 0, PCS: 0 };
    let count = 0;

    for (const p of candidates) {
      const price = priceMap.get(p.symbol);
      if (!price) continue;
      const pnl = p1xYuvarla(calculatePnL(p, price)); // önizleme = gerçek hasat
      if (pnl.lte(0)) continue;
      totalCraftedP1x = totalCraftedP1x.plus(pnl);
      const f = calculateFee(p.powerMultiplier);
      fee.GOLD += f;
      count += 1;
    }

    return {
      harvested: count,
      totalCraftedP1x,
      // 🔴 iOS SÖZLEŞMESİ — SUNUCU İSTEMCİYE UYAR, TERSİ DEĞİL (2026-08-25).
      //
      // Reader'ın yön kuralı: *"Ben bu içeriği GÖRSEL OLARAK ÜRETTİM, sonra
      // server üretildi. Swift'i EKSİLTME, GELİŞTİR."* ⇒ ayrışmada varsayılan
      // suçlu backend'dir ([[feedback_ios_once_gelir]]).
      //
      // KUSUR NEYDİ: iOS `HarvestProfitsPreviewData` şunu istiyor —
      //     harvested: Int · totalProfitUsd: String · fee: { GOLD: Int, PCS: Int }
      // Bu fonksiyon `totalProfitUsd` ve `fee.PCS` GÖNDERMİYORDU. İkisi de
      // Swift'te OPSİYONEL DEĞİL ⇒ `JSONDecoder` TÜM yanıtı reddediyor
      // (`keyNotFound: 'totalProfitUsd'`), yani önizleme hiç dolmuyor.
      // Bir alan eksikliği tek alanı değil BÜTÜN ekranı boşaltır — bu deponun
      // kayıtlı `decode_sozlesme` dersi.
      //
      // ⚠ BUGÜN CANLI KAYIP DEĞİL: tek tüketici `Market.swift` ve o yüzey ölü
      // mühürlü. Ama mührün kendi 3. şartı bu kusuru "canlandırma ÖNCESİ
      // düzeltilmeli" diye yazıyordu — mayın şimdi kaldırıldı.
      //
      // `totalProfitUsd` ADI LEGACY'DİR ve DEĞİŞTİRİLMEDİ: iOS onu
      // `TrueScale.exactAmount(...)` ile basıyor; değer P1X cinsindendir
      // (`totalCraftedP1x`in dize hâli). Adı sunucuda "düzeltmek", iOS'u
      // kırmak olurdu — yani tam da yasaklanan yön.
      totalProfitUsd: totalCraftedP1x.toString(),
      // `totalCraftedP1x` KALIYOR (additive): başka bir tüketici onu okuyor
      // olabilir; alan eklemek güvenli, alan kaldırmak değil.
      fee,
    };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'HarvestProfitsPreview');
  }
};

export const closeActiveMission = async (data: unknown) => {
  try {
    const parsed = validate(closePositionCommandSchema, data);
    const { positionId, closePrice, closeReason, userId } = parsed;
    let currentPrice: Decimal | undefined = closePrice;

    logger.debug('closePosition.start', { data });

    // Kilitsiz ilk bakış: "zaten kapalı" mı, sembolü ne. Fiyat burada alınır ki satır kilidi Redis'i beklemesin.
    const ilkBakis = await prisma.activeMission.findFirst({
      where: { id: positionId, userId, status: ActiveMissionStatus.OPEN },
      select: { symbol: true },
    });
    if (!ilkBakis) {
      logger.warn('closePosition.warning.position_not_found', { positionId });
      return null;
    }
    const quoted = currentPrice ? null : await getQuotedPrice(ilkBakis.symbol);

    const position = await prisma.$transaction(async tx => {
      const [currentPos] = await acikPozisyonlariKilitle(tx, userId, [positionId]);
      if (!currentPos) throw pozisyonDegisti('cannot close');

      // missionLocked guard: only MANUAL close is blocked
      if (currentPos.missionLocked && closeReason === ActiveMissionCloseReason.MANUAL) {
        throw new HttpError(
          403,
          'Signal positions cannot be closed manually.',
          undefined,
          'SIGNAL_POSITION_LOCKED',
        );
      }

      if (quoted) {
        // Fiyat KÜNYELİ okunur: `FALLBACK` bir fiyat değil yer tutucudur
        // (BTC 50.000). Onunla kapanış = uydurma fiyattan para ödemek;
        // ATTACK pozisyonunda devasa sahte kâr, REINFORCE'ta devasa sahte
        // zarar. Kapanışı reddetmek dürüst olan taraftır: pozisyon AÇIK ve
        // dokunulmamış kalır.
        if (quoted.source === 'FALLBACK') {
          throw new HttpError(
            503,
            'Price feed is unavailable right now — your position is untouched. Try again in a moment.',
            { symbol: currentPos.symbol },
            'PRICE_FEED_UNAVAILABLE',
          );
        }
        currentPrice = quoted.price;
        logger.debug('closePosition.info.current_price_fetched', { positionId, currentPrice });
      }

      const { refund, craftedP1x } = kapanisHesabi(currentPos, currentPrice!, closeReason);
      if (refund.gt(0)) {
        await depositFunds(
          tx,
          {
            userId,
            amount: refund,
            source: 'BALANCE',
            pool: getPoolByDeploymentSource(currentPos.source),
          },
          {
            type: MemoryCoreTransactionType.DEPOSIT,
            referenceType: 'ACTIVE_MISSION_CLOSE',
            referenceId: positionId,
            description: 'Position close — base energy + final PnL refunded',
          },
        );
      }
      const [kapanan] = await tx.activeMission.updateManyAndReturn({
        where: { id: positionId, userId, status: ActiveMissionStatus.OPEN },
        data: {
          status: ActiveMissionStatus.CLOSED,
          closePrice: currentPrice!,
          craftedP1x,
          closedAt: new Date(),
          closeReason,
        },
      });
      if (!kapanan) throw pozisyonDegisti('cannot close');
      return kapanan;
    });
    if (position) {
      logger.info('closePosition.success', { positionId: position.id });
      publisher
        .publish(
          'activeMissions:change',
          JSON.stringify({
            version: 'v1',
            type: 'CLOSED',
            payload: remapSideForClient(position),
            meta: {
              ts: new Date().toISOString(),
              source: 'service',
            },
          }),
        )
        .catch(error => {
          logger.error('CRITICAL: Failed to publish position closed event', { error });
        });
      if (position.mode === MissionMode.MARKET && position.baseEnergy.gt(0)) {
        const pnlPercent = position.craftedP1x.div(position.baseEnergy).mul(100);

        // Beklenmez: para ödendi, pozisyon kapandı — kuyruk düşerse oyuncu 500 görmez.
        leaderboardQueue
          .add('entry', {
            kind: 'MARKET' as const,
            userId: position.userId,
            positionId: position.id,
            closedAt: position.closedAt!.toISOString(),
            pnlPercent: Number(pnlPercent.toString()),
          })
          .catch(error => logger.error('closePosition.leaderboard_failed', { positionId, error }));
      }
      if (closeReason === ActiveMissionCloseReason.MANUAL) {
        // GÜNLÜK SERİ — spec'in dört eyleminden biri: "terminal / cryptomarket".
        // 2026-08-11'de blanket auth kapısı söküldüğünde (her HTTP isteği seri
        // veriyordu) bu yol açıkta kaldı. YALNIZ MANUEL: TP/SL oyuncunun O AN
        // verdiği bir karar değildir — aynı fonksiyonun kendi yorumu bunu
        // söylüyor. Fire-and-forget; kapatma akışı seri hatasıyla bozulmaz.
                // TİP 'REACTION', 'EXECUTE' DEĞİL: seri günü işlenir ama ZİNCİR
        // ödülü işlenmez. 'EXECUTE' aynı zamanda günlük streak P1X bonusunu
        // yatırıyor (isFirstChainOfDay) — manuel kapatmaya bağlanınca TP ile
        // MANUEL kapanış arasındaki "bit-birebir aynı para" sözleşmesi
        // kırılıyordu (tests/tpsl/tpsl.economy.test.ts T23 yakaladı).
        // Zincir bonusu LFA'nın; terminal yalnız "bugün buradaydım" der.
        void recordActivity(position.userId, 'REACTION', 0).catch(err =>
          logger.warn('streak.recordActivity.manualClose.failed', {
            userId: position.userId,
            err,
          }),
        );
        // C-notifications-2 (2026-12-03): ham `ETHUSD` + `1646.74` yerine
        // `ETH` + cihaz dilinde tam rakam (`bildirim-bicimi.ts`).
        void sendNotificationEvent({
          userId: position.userId,
          topic: NotificationTopic.TRADE,
          templateKey: 'trade_position_closed',
          data: {
            symbol: sembolKisa(position.symbol),
            price: fiyatYerel(currentPrice!),
          },
        });
      }

      // LİKİDASYON PUSH'U — kazanan kim olursa olsun TAM BİR KEZ (denetim V12).
      // Eskiden yalnız `activeMission.worker.safeClose` atıyordu; yarışı
      // çoğunlukla `liquidation.watcher` (≈500 ms tik) kazanıyor ve push
      // atmıyordu → uygulama kapalıyken likidasyon çoğu zaman SESSİZDİ.
      // Burası yalnız koşullu `updateMany`'yi KAZANAN çağrıda koşar
      // (kaybeden 409 fırlatır ya da `null` döner) ⇒ çift push yok.
      if (closeReason === ActiveMissionCloseReason.LIQUIDATION) {
        void sendNotificationEvent({
          userId: position.userId,
          topic: NotificationTopic.TRADE,
          templateKey: 'mission_failed',
          data: { symbol: sembolKisa(position.symbol), path: 'market' },
        });

        // ═══ 20.48 — "İLK DÜŞÜŞ" ÇAPASI SUNUCUDA ═══════════════════════════
        // iOS'ta `THE FIRST FALL` töreninin çapası CİHAZ YERELİYDİ: sil/yeniden
        // kur ya da ikinci cihaz → oyuncuya "İLK DÜŞÜŞÜN" İKİNCİ KEZ deniyordu.
        // Geçiş anını SUNUCU üretir (likidasyon burada olur, eşik yok), defter
        // monotoniktir (`GREATEST`) ⇒ geri dönemez. iOS bunu girişte yerel
        // aynasına TOHUMLAR; tören yereli okumaya devam eder (çevrimdışı susmaz).
        //
        // 🔴 KAPANIŞ COMMIT'LENDİKTEN SONRA (2026-12-03): bu yazım İKİNCİ bir
        // bağlantı ister. Transaction'ın içindeyken aynı anda havuz boyu kadar
        // likidasyon gelince her biri bir bağlantı tutup ikincisini bekliyordu:
        // 12 likidasyonun 12'si 5 sn'de düştü, hiçbiri kapanmadı. Geri alınan
        // likidasyon da çapayı yazmış kalıyordu.
        try {
          await yuksekSuIsaretiYaz(userId, 'ceremony.firstFall', '1', 'server');
        } catch (e) {
          logger.warn('toren.capasi.yazilamadi', {
            userId,
            anahtar: 'ceremony.firstFall',
            sebep: e instanceof Error ? e.message : String(e),
          });
        }
      }

      // TP/SL kapanışı oyuncunun O AN verdiği bir karar DEĞİLDİR: uygulamayı
      // açtığında pozisyonun kaybolmuş olması yeterli bir haber değil. Bir
      // stop'un çalıştığı SÖYLENİR. Şablonlar `src/seed/notification-template.seed.ts`
      // içinde tanımlıdır — şablon yoksa `sendNotification` sessizce
      // `logger.error` basıp döner, yani bildirim ölü doğar.
      if (
        closeReason === ActiveMissionCloseReason.TAKE_PROFIT ||
        closeReason === ActiveMissionCloseReason.STOP_LOSS
      ) {
        const isTp = closeReason === ActiveMissionCloseReason.TAKE_PROFIT;
        const level = isTp ? position.takeProfit : position.stopLoss;
        void sendNotificationEvent({
          userId: position.userId,
          topic: NotificationTopic.TRADE,
          templateKey: isTp ? 'trade_tp_hit' : 'trade_sl_hit',
          data: {
            symbol: sembolKisa(position.symbol),
            price: fiyatYerel(currentPrice!),
            level: fiyatYerel(level ? new Decimal(level) : currentPrice!),
          },
        });
      }

      // TRUE MIND (TME) — MOVEMENT: pozisyon kapanışı. POST-COMMIT (transaction
      // KAPANDIKTAN sonra; tick asla bir transaction'ın içinden çağrılmaz).
      // Guard `source` üzerinden DEĞİL, ÜRETİLEN `closeReason` üzerinden:
      // yalnız MANUAL. LIQUIDATION / SIGNAL_CLOSE / TAKE_PROFIT / STOP_LOSS
      // dışarıdadır — rep yalnız oyuncunun o an verdiği karardan doğar.
      // Fire-and-forget; flag kapalıyken no-op, hata asla pozisyon yoluna taşmaz.
      if (isMovementCloseReason(position.closeReason)) {
        void tickTme(position.userId, 'POSITION_CLOSE');
      }
    }
    return position;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'Position');
  }
};

/**
 * TP/SL KUR / DEĞİŞTİR / TEMİZLE — server-authoritative.
 *
 * ÖNCESİ: `data`'yı `updateManyAndReturn` içine YAYIYORDU ve controller
 * `{}` gönderiyordu ⇒ oyuncu zarar durdur koyuyor, 200 alıyor, HİÇBİR ALAN
 * yazılmıyordu. Gövde artık okunduğu için `...data` yayılımı KALDIRILDI:
 * duruyor olsaydı gövdeden gelen herhangi bir anahtar (`status`, `actioned`,
 * `craftedP1x`, `baseEnergy`…) doğrudan kolona yazılabilirdi.
 *
 * SEMANTİK: TAM DEĞİŞTİRME — gövdede olmayan alan `null` yazılır (bkz.
 * `updateTpSlBodySchema` başlığı). `{}` ⇒ ikisi de temizlenir, meşru işlem.
 */
export const addOrder = async (positionId: string, userId: string, data: UpdateTpSlBody) => {
  try {
    logger.debug('addOrder.start', { positionId, data });
    const { position, band } = await prisma.$transaction(async tx => {
      const current = await tx.activeMission.findFirst({
        where: { id: positionId, userId, status: ActiveMissionStatus.OPEN },
      });
      if (!current) {
        throw new HttpError(404, 'Position not found', undefined, 'POSITION_NOT_FOUND');
      }

      // Sinyal pozisyonu kilidi — `closeActiveMission` MANUAL kapanışı
      // engelliyor. TP/SL bu kilidin ARKA KAPISI olurdu: oyuncu kapatamadığı
      // pozisyona girişin bir tık üstüne TP koyup onu ilk tick'te kapattırırdı.
      // Aynı kilit, aynı yerde.
      if (current.missionLocked) {
        throw new HttpError(
          403,
          'Signal positions cannot be closed manually.',
          undefined,
          'SIGNAL_POSITION_LOCKED',
        );
      }

      // Yön `directionOf`'tan; çözülemezse veri bozuktur ve TAHMİN EDİLMEZ.
      const currentBand = computeTpSlBand(current);
      if (!currentBand) {
        logger.error('addOrder.unresolved_direction', { positionId, side: String(current.side) });
        throw new HttpError(500, 'Position direction could not be resolved', undefined, 'INTERNAL_ERROR');
      }

      if (data.stopLossPrice) {
        if (!currentBand.stopLossAvailable) {
          throw new HttpError(
            400,
            stopLossUnavailableMessage(currentBand),
            { leverage: currentBand.leverage, roomPct: currentBand.stopLossRoomPct.toString() },
            'STOP_LOSS_UNAVAILABLE',
          );
        }
        if (!isWithinStopLossBand(currentBand, data.stopLossPrice)) {
          throw new HttpError(
            400,
            stopLossOutOfBandMessage(currentBand),
            {
              min: currentBand.stopLossMin?.toString(),
              max: currentBand.stopLossMax?.toString(),
              got: data.stopLossPrice.toString(),
            },
            'STOP_LOSS_OUT_OF_BAND',
          );
        }
      }

      if (data.takeProfitPrice && !isWithinTakeProfitBand(currentBand, data.takeProfitPrice)) {
        throw new HttpError(
          400,
          takeProfitOutOfBandMessage(currentBand),
          {
            min: currentBand.takeProfitMin.toString(),
            max: currentBand.takeProfitMax?.toString() ?? null,
            got: data.takeProfitPrice.toString(),
          },
          'TAKE_PROFIT_OUT_OF_BAND',
        );
      }

      const updated = await tx.activeMission.updateManyAndReturn({
        where: { id: positionId, userId, status: ActiveMissionStatus.OPEN },
        data: {
          takeProfit: data.takeProfitPrice,
          stopLoss: data.stopLossPrice,
        },
      });
      if (updated.length === 0) throw pozisyonDegisti('cannot add order');
      return { position: updated[0], band: currentBand };
    });
    publishPositionUpdated(position);
    logger.info('addOrder.success', { positionId: position.id });

    /* ZATEN GEÇİLMİŞ SEVİYE — reddedilmez ("buradaysa çıkar" meşru bir
     * niyettir), ama SÖYLENİR. Yalnız fiyat künyesi `PROXY` iken hesaplanır:
     * uydurma bir fiyata dayanan uyarı yeni bir yalan olurdu. `FALLBACK` veya
     * hata ⇒ alan HİÇ gönderilmez (bilinmiyor ≠ false). */
    let willTriggerImmediately: boolean | undefined;
    try {
      const quoted = await getQuotedPrice(position.symbol);
      if (quoted.source === 'PROXY') {
        willTriggerImmediately = decideTpSl({
          side: position.side,
          takeProfit: position.takeProfit,
          stopLoss: position.stopLoss,
          tickPrice: quoted.price,
          pnlAtTick: calculatePnL(position, quoted.price),
          positionId: position.id,
        }).fire;
      }
    } catch (error) {
      logger.warn('addOrder.will_trigger_check_failed', { positionId: position.id, error });
    }

    return {
      positionId: position.id,
      takeProfitPrice: position.takeProfit ? new Decimal(position.takeProfit).toFixed(TP_SL_SCALE) : null,
      stopLossPrice: position.stopLoss ? new Decimal(position.stopLoss).toFixed(TP_SL_SCALE) : null,
      band: toWireBand(band),
      ...(willTriggerImmediately === undefined ? {} : { willTriggerImmediately }),
    };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'Position');
  }
};

export const getPositions = async (req: ListItemRequest, userId: string) => {
  try {
    const { search, query, cursor, limit, sort } = req.query;
    logger.debug('getPositions.start', { search, query, cursor, limit, sort, userId });
    const baseWhere = buildWhere({
      search,
      query,
      searchFields: ['symbol'],
    });
    const orderByRaw = buildOrderBy(sort, POSITION_SORT_CFG, POSITION_CURSOR_DEFAULTS);
    const where = {
      ...baseWhere,
      userId,
      // Hide signal positions from CryptoMarket view — but respect explicit source filter
      ...((baseWhere as any)?.source ? {} : { source: { not: DeploymentSource.MISSION } }),
      // Default to OPEN positions unless the caller explicitly filters by status.
      ...((baseWhere as any)?.status ? {} : { status: ActiveMissionStatus.OPEN }),
    };
    const take = Math.max(1, Math.min(Number(limit ?? 20), 100));
    const [positions, totalCount] = await Promise.all([
      listWithCursorKeyset({
        prismaFindMany: prisma.activeMission.findMany,
        sortCfg: POSITION_SORT_CFG,
        cursorDefaults: POSITION_CURSOR_DEFAULTS,
        where,
        orderByRaw,
        cursor: cursor ? String(cursor) : undefined,
        limit: take,
      }),
      prisma.activeMission.count({ where }),
    ]);

    logger.info('getPositions.success', {
      count: positions.data.length,
      nextCursor: positions.cursor,
      totalCount,
    });
    const positionsWithPnl = await getActiveMissionsWithPnl(positions.data);
    return {
      data: positionsWithPnl,
      cursor: positions.cursor,
      limit: positions.limit,
      count: totalCount,
    };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'Position');
  }
};

export async function getActiveMissionsWithPnl(positions: ActiveMission[]): Promise<ActiveMission[]> {
  if (!positions.length) return positions;

  const openPositions = positions.filter(p => p.status === ActiveMissionStatus.OPEN);
  const symbols = Array.from(new Set(openPositions.map(p => p.symbol)));
  // ÖNCESİ: fiyat alınamayınca `Decimal(0)` yazılıyordu ⇒ ekranda REINFORCE
  // için −%100 uPNL, ATTACK için devasa sahte KÂR. Sıfır bir fiyat değildir.
  // Artık ölçülmemiş fiyatta satır OLDUĞU GİBİ döner (son bilinen değer).
  const priceMap = await measuredPriceMap(symbols, 'getActiveMissionsWithPnl');

  return positions.map(p => {
    if (p.status !== ActiveMissionStatus.OPEN) return p;

    const currentPrice = priceMap.get(p.symbol);
    if (!currentPrice) return p;

    // Gösterilen uPNL = KAPANIŞTA ÖDENECEK tutar. Harvest ile önceden
    // ödenmiş kâr düşülür; aksi hâlde kart "+100" derken kapanış 0 öderdi.
    const pnl = payablePnl(p, calculatePnL(p, currentPrice)).toDP(2);
    return { ...p, craftedP1x: pnl } as ActiveMission;
  });
}

export const closeAllActiveMissions = async (
  userId: string,
  side?: DeploymentSide,
  source?: DeploymentSource,
) => {
  try {
    // When source is SIGNAL, close all signal positions (called by signal service).
    // Otherwise, skip missionLocked positions to prevent manual bulk close of signal positions.
    const positions = await prisma.activeMission.findMany({
      where: {
        userId,
        status: ActiveMissionStatus.OPEN,
        ...(side && { side }),
        ...(source && { source }),
        ...(source !== DeploymentSource.MISSION && { missionLocked: false }),
      },
    });

    if (!positions.length) return [];

    const reason = side ? `CLOSE_ALL_${side}` : 'CLOSE_ALL';

    return await processBulkClose(userId, positions, reason, source);
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'Position');
  }
};

/**
 * ⚠ EXPORT TEST İÇİNDİR ve gerekçesi ölçüldü: yarışı `Promise.all` ile
 * kurmak DETERMİNİSTİK DEĞİL. Ölçüm (2026-08-22): tek pozisyonlu eşzamanlı
 * senaryo çift-ödeme mutasyonunu KAÇIRDI (iki `$transaction` DB kilidinde
 * sıralandı), üç pozisyonlu yakaladı. Yani zamanlamaya bırakılan test
 * yeşil kalıp hiçbir şey kanıtlamıyordu ([[feedback-vakum-basari]]).
 * Aynı `positions` dizisiyle iki kez çağırmak, "iki akış aynı OPEN kümesini
 * okudu" durumunun TAM karşılığıdır ve kilit zamanlamasına bağlı değildir.
 * Üretim yolu bu export'u kullanmaz — tek çağıranı `closeAllActiveMissions`.
 */
export const processBulkClose = async (userId: string, positions: ActiveMission[], reasonCode: string, source?: DeploymentSource) => {
  const symbols = Array.from(new Set(positions.map(p => p.symbol)));
  const priceMap = await measuredPriceMap(symbols, 'bulkClose');

  const adaylar = positions.filter(p => priceMap.has(p.symbol));
  if (adaylar.length === 0) return [];

  const kapanisKaydi = (p: ActiveMission) => {
    const closePrice = priceMap.get(p.symbol)!;
    const closeReason = source === DeploymentSource.MISSION
      ? ActiveMissionCloseReason.SIGNAL_CLOSE
      : ActiveMissionCloseReason.MANUAL;
    const { refund, craftedP1x } = kapanisHesabi(p, closePrice, closeReason);
    return {
      original: p,
      updates: { status: ActiveMissionStatus.CLOSED, closePrice, craftedP1x, closedAt: new Date(), closeReason },
      refundAmount: refund,
    };
  };

  // 🔴 ÇİFT TEMİNAT İADESİ — SIRA VE YÜKLEM (2026-08-22)
  //
  // Bu blok şunu yapıyordu: (1) refund'ları TOPLU yatır, (2) pozisyonları
  // `tx.activeMission.update({ where: { id } })` ile KOŞULSUZ kapat.
  // Açık pozisyonlar transaction'ın DIŞINDA okunuyor (`closeAllActiveMissions`
  // → `findMany({ status: OPEN })`), yani iki eşzamanlı "hepsini kapat"
  // isteği AYNI kümeyi görür. İkisi de iade yatırır; ikincinin `update`i
  // aynı satırı aynı değerlerle yeniden yazar ve BAŞARILI olur — hiçbir iz
  // bırakmadan. Teminat pozisyon açılırken BİR KEZ çekilmişti, İKİ KEZ
  // iade ediliyordu: pozisyon başına tam `baseEnergy + finalPnl` yoktan
  // para. N eşzamanlı istek = N kat. Harvest yolundaki `settledP1x` gibi
  // kendini düzelten bir mahsup bu yolda YOK.
  //
  // İKİZ KURALI: aynı dosyadaki tekli yol (`closeActiveMission`) bunu
  // DOĞRU yapıyor — `updateMany({ where: { id, userId, status: OPEN } })`
  // + `if (count === 0) throw`. Depo doğru deseni biliyordu; toplu yol
  // ondan ayrı yazılmış ve yüklemi taşımıyordu.
  //
  // Düzeltme iki parçalı:
  //   1. SIRA TERS ÇEVRİLDİ — önce koşullu kapatma, sonra iade. İade artık
  //      yalnız kapatmayı GERÇEKTEN kazanan pozisyonlar için hesaplanır.
  //   2. Kaybeden pozisyon ATLANIR, transaction düşürülmez. Tekli yol
  //      `throw` edebilir (tek bir şey ister); toplu yolda tek bir yarış
  //      kaybı yüzünden diğer N-1 kapanışı geri almak bir ÇIKMAZ üretirdi
  //      ("hepsini kapat" hiç çalışmayan bir tuşa dönerdi).
  //
  // 🔴 HESAP DA İÇERİDE (2026-12-03): yüklem yalnız "kapanmış mı"yı biliyordu.
  // Dışarıda okunan satırla hesaplanan iade, arada toplanan kârı ikinci kez
  // ödüyor, arada eklenen teminatı ise yakıyordu. İade artık kilit altında
  // okunan satırdan hesaplanır (`acikPozisyonlariKilitle`).
  const kapananlar: ReturnType<typeof kapanisKaydi>[] = [];

  await prisma.$transaction(async tx => {
    // Transaction yeniden denenirse eski turun kalıntısı sayılmasın.
    kapananlar.length = 0;
    const refundByPool = new Map<MemoryCorePool, Decimal>();
    const guncel = new Map(
      (await acikPozisyonlariKilitle(tx, userId, adaylar.map(p => p.id))).map(p => [p.id, p] as const),
    );

    for (const aday of adaylar) {
      // Haritada yoksa artık AÇIK değildir; koşullu yazım onu zaten reddeder.
      const item = kapanisKaydi(guncel.get(aday.id) ?? aday);
      const kapandi = await tx.activeMission.updateMany({
        where: {
          id: item.original.id,
          userId,
          status: ActiveMissionStatus.OPEN,
        },
        data: item.updates,
      });

      if (kapandi.count === 0) {
        // Başkası (eşzamanlı istek · likidasyon · TP/SL) zaten kapattı ve
        // iadesini O yaptı. Sessiz geçilmez — sayılabilir olsun diye loglanır.
        logger.warn('bulkClose.alreadyClosed', {
          userId,
          positionId: item.original.id,
          symbol: item.original.symbol,
          reason: reasonCode,
          not: 'iade YAPILMADI — çift ödeme kapısı tuttu',
        });
        continue;
      }

      kapananlar.push(item);
      if (item.refundAmount.lte(0)) continue;
      const pool = getPoolByDeploymentSource(item.original.source);
      const current = refundByPool.get(pool) ?? new Decimal(0);
      refundByPool.set(pool, current.plus(item.refundAmount));
    }

    for (const [pool, amount] of refundByPool.entries()) {
      await depositFunds(
        tx,
        {
          userId,
          amount,
          source: 'BALANCE',
          pool,
        },
        {
          type: MemoryCoreTransactionType.DEPOSIT,
          referenceType: 'ACTIVE_MISSION_BULK_CLOSE',
          description: `Bulk close refund (pool ${pool})`,
        },
      );
    }
  });

  // Kapanmayan pozisyon için olay yayınlanmaz, bildirim gitmez, TME işlemez.
  if (kapananlar.length === 0) return [];

  const redisPromises: Promise<number>[] = [];
  const leaderboardJobs: { name: string; data: LeaderboardJobPayload; opts?: BulkJobOptions }[] =
    [];
  const nowIso = new Date().toISOString();

  kapananlar.forEach(item => {
    const finalPosition = { ...item.original, ...item.updates };

    const redisPayload = JSON.stringify({
      version: 'v1',
      type: 'CLOSED',
      payload: remapSideForClient(finalPosition),
      meta: {
        ts: nowIso,
        source: 'service',
        bulkReason: reasonCode,
      },
    });
    redisPromises.push(publisher.publish('activeMissions:change', redisPayload));

    if (finalPosition.mode === MissionMode.MARKET && finalPosition.baseEnergy.gt(0)) {
      const pnlPercent = finalPosition.craftedP1x.div(finalPosition.baseEnergy).mul(100);
      leaderboardJobs.push({
        name: 'entry',
        data: {
          kind: 'MARKET',
          userId: finalPosition.userId,
          positionId: finalPosition.id,
          closedAt: nowIso,
          pnlPercent: Number(pnlPercent.toFixed(2)),
        },
      });
    }
  });

  Promise.all(redisPromises).catch(err => logger.error('Bulk close redis publish error', { err }));

  const notificationPayloads = kapananlar.map(item => ({
    userId: item.original.userId,
    topic: NotificationTopic.TRADE,
    templateKey: 'trade_position_closed',
    data: {
      symbol: sembolKisa(item.original.symbol),
      price: fiyatYerel(item.updates.closePrice),
    },
  }));
  void sendNotificationEventBulk(notificationPayloads);

  if (leaderboardJobs.length > 0) {
    leaderboardQueue
      .addBulk(leaderboardJobs)
      .catch(err => logger.error('Bulk leaderboard add error', { err }));
  }

  logger.info('bulkClose.success', {
    userId,
    count: kapananlar.length,
    atlanan: adaylar.length - kapananlar.length,
    reason: reasonCode,
  });

  // TRUE MIND (TME) — toplu kapanış TEK oyuncu kararıdır: N pozisyon kapanırsa
  // HACİM N, CREST adımı 1 (belge §2.4). Transaction SONRASI, TEK agrege çağrı
  // (pozisyon başına tick YOK — aksi hâlde tek tıkla N karar yazılırdı).
  // Yalnız MANUAL kapanışlar sayılır: source === MISSION ise üretilen
  // closeReason SIGNAL_CLOSE'dur ve hiç tick yoktur.
  const movementCount = kapananlar.filter(item =>
    isMovementCloseReason(item.updates.closeReason),
  ).length;
  if (movementCount > 0) {
    void tickTme(userId, 'POSITION_CLOSE', { volume: movementCount, crestSteps: 1 });
  }

  return kapananlar.map(c => ({ ...c.original, ...c.updates }));
};
