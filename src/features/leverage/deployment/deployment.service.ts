import prisma from '../../../core/config/db';
import { sendRewardEvent } from '../../reward/reward.queue';
import logger from '../../../core/config/logger';
import { validate } from '../../../utils/validate';
import { createOrderCommandSchema } from './deployment.schema';
// `getCurrentPrice` ARTIK ÇAĞRILMIYOR: para hareketi yapan iki yol da
// kalkanlı `getQuotedPrice`e geçti (2026-08-12). Korumasız okuyucu bu
// dosyaya geri dönerse kalkan yeniden delinir.
import { getQuotedPrice } from '../data-provider/grid-feed.service';
import { prismaProblems } from '../../../utils/problems';
import { HttpError } from '../../../core/types/error';
import { publisher } from '../../../core/config/redis';
import { createPosition } from '../activeMission/activeMission.service';
import { cuzdaniKilitle, releaseFunds, reserveFunds } from '../../memoryCore/memoryCore.service';
import { buildWhere } from '../../../utils/filter-parser';
import { buildOrderBy } from '../../../utils/deployment-by';
import { listWithCursorKeyset } from '../../../utils/cursor-helper';
import { ListItemRequest } from '../../../core/types/schema';
import { ORDER_CURSOR_DEFAULTS, ORDER_SORT_CFG } from './deployment.config';
import { NotificationTopic, DeploymentSource, DeploymentStatus, MissionMode, MemoryCoreTransactionType } from '@prisma/client';
import { sendNotificationEvent } from '../../notification/notification.queue';
import { sembolKisa } from '../../notification/bildirim-bicimi';
import { Decimal } from '@prisma/client/runtime/library';
import { addUserItemByCode, consumeUserItemByCode } from '../../user/item/user.item.service';
import { getPoolByDeploymentSource } from '../../memoryCore/memoryCore.pool-map';
import { remapSideForClient, directionTitle } from '../sanitize-side';
import { getActiveReforgeTrial, consumeReforgeTrialUseTx } from '../../trial/trial.service';
import { tickQuest } from '../../quest/quest.service';

// const getFee = (powerMultiplier: number) => {
//   return Math.floor(powerMultiplier / 100);
// };

const calculateFee = (powerMultiplier: number) => 0;
const feeCurrencyForMode = (_mode: MissionMode) => 'GOLD' as const;

/** Keyboard item code — must be equipped in the crypto activity slot to trade. */
const KEYBOARD_ITEM_CODE = 'KEYBOARD';
/** Game slug for the crypto module (activity slot 3). */
const CRYPTO_GAME_SLUG = 'crypto';

/**
 * Resolves powerMultiplier from the equipped Keyboard item.
 *
 * The Keyboard can be in any of the 3 item sub-slots within the
 * crypto activity slot. Its enhancement level sets the multiplier:
 *
 * - No keyboard equipped → 403 KEYBOARD_REQUIRED
 * - Keyboard level 0 (+0) → 1x
 * - Keyboard level 1 (+1) → 2x
 * - …
 * - Keyboard level 999 (+999) → 1000x
 *
 * The user CANNOT manually select leverage; it is entirely
 * determined by the enhancement level of the equipped Keyboard.
 */
const resolveKeyboardMultiplier = async (
  userId: string,
): Promise<{ leverage: number; keyboardLevel: number }> => {
  // Find the keyboard in any sub-slot of the crypto activity slot
  const equipped = await prisma.userItemEquipment.findFirst({
    where: {
      userId,
      gameSlug: CRYPTO_GAME_SLUG,
      userItem: { item: { itemCode: KEYBOARD_ITEM_CODE } },
    },
    include: {
      userItem: {
        include: { item: { select: { itemCode: true } } },
      },
    },
  });

  if (!equipped) {
    throw new HttpError(
      403,
      'A Keyboard must be equipped in the Crypto slot to open a position.',
      undefined,
      'KEYBOARD_REQUIRED',
    );
  }

  // 2026-05-11 BUG FIX (TestFlight): Eski cap 999 → leverage 1000x ile cap'liydi,
  // tier sistemiyle uyumsuzdu. iOS TierConstants:
  //   standardMax = 10  → leverage 1x–10x
  //   paragonMax  = 1010 → leverage 11x–1010x
  //   ancientMax  = 11010 → leverage 1011x–11010x
  //   Primal Ancient = 11010 (single) → leverage 11011x
  // User Ancient +3 keyboard (internal level 1013) leverage 1014x bekliyordu
  // ama backend 1000x atıyordu. MAX 11010'a yükseltildi (Primal Ancient dahil).
  //
  // Return shape: { leverage (capped for math/PnL), keyboardLevel (raw,
  // uncapped for snapshot/display). Position record stores keyboardLevel
  // separately to avoid fabricating tier from cap-clamped leverage.
  const MAX_KEYBOARD_LEVEL = 11010;
  const rawLevel = equipped.userItem.level ?? 0;
  const cappedLevel = Math.min(rawLevel, MAX_KEYBOARD_LEVEL);
  return { leverage: cappedLevel + 1, keyboardLevel: rawLevel };
};

export const createOrder = async (data: unknown) => {
  try {
    const rawData = data as Record<string, unknown>;
    let powerMultiplier: number;
    let keyboardLevelSnapshot: number | null = null;
    // REFORGE TRIAL — geçici yüksek-tier tat (MLBB trial DNA'sı).
    // Yalnız resolve yolunda (manuel order) devreye girer; internal
    // powerMultiplier yolu (limit-fill worker / MISSION) DOKUNULMAZ.
    let trialApplied = false;
    if (rawData.powerMultiplier != null) {
      powerMultiplier = rawData.powerMultiplier as number;
    } else {
      const resolved = await resolveKeyboardMultiplier(rawData.userId as string);
      powerMultiplier = resolved.leverage;
      keyboardLevelSnapshot = resolved.keyboardLevel;
      // effectiveLevel = max(gerçek klavye, trial tier). KEYBOARD_REQUIRED
      // 403 KORUNUR (resolve throw ettiyse buraya gelinmez — signup-kritik
      // equip akışı bozulmaz). Snapshot RAW kalır: pozisyon tier'ı gerçek
      // klavyeden türer, powerMultiplier trial gücünü taşır (audit izi net).
      const trial = await getActiveReforgeTrial(rawData.userId as string);
      if (trial && trial.tierLevel > resolved.keyboardLevel) {
        powerMultiplier = trial.tierLevel + 1; // servis ceiling'i ≤11010 → ≤11011 şema tavanı
        trialApplied = true;
      }
    }
    const cmd = validate(createOrderCommandSchema, { ...rawData, powerMultiplier });
    const orderPool = getPoolByDeploymentSource(cmd.source ?? DeploymentSource.MARKETPLACE);
    logger.debug('createOrder.start', { data, resolvedPowerMultiplier: powerMultiplier });

    // ── Strategy Mode Enforcement (non-BARBELL checks before tx) ──
    const isManualOrder = (cmd.source ?? DeploymentSource.MARKETPLACE) !== DeploymentSource.MISSION;
    if (isManualOrder) {
      const memoryCore = await prisma.memoryCore.findUnique({ where: { userId: cmd.userId } });
      if (!memoryCore) {
        throw new HttpError(404, 'MemoryCore not found');
      }

      // Barbell OFF: all trading blocked
      if (memoryCore.strategyMode === 'MISSION_FOLLOW') {
        throw new HttpError(
          403,
          'Crypto Market is disabled. Enable Barbell Strategy to open positions.',
          undefined,
          'BARBELL_OFF',
        );
      }
    }

    const { order, position } = await prisma.$transaction(async tx => {
      // REFORGE TRIAL — kullanım düşümü AYNI tx içinde, koşullu updateMany
      // (yarış-güvenli; sayaç biterse 409 TRIAL_EXHAUSTED → order açılmaz).
      // Doğrulayıcı fix'i: yalnız MARKET create anında düşer. LIMIT order'da
      // hak CREATE'te DÜŞMEZ (iptal edilirse sessizce yanardı — dürüst-pencere
      // ihlali); LIMIT düşümü deployment.worker fill tx'inde yapılır.
      if (trialApplied && cmd.type === 'MARKET') {
        await consumeReforgeTrialUseTx(tx, cmd.userId);
      }
      // BARBELL mode: enforce 10% max risk INSIDE transaction to prevent race condition
      // 🔴 Cüzdan kilidi OKUMADAN ÖNCE (2026-12-03): kilitsiz okurken aynı anda verilen iki emrin ikisi de boş tavanı
      // görüyordu (80 denemenin 80'inde aşıldı). Deneme hakkı bu kilitten önce düşer: limit dolumuyla aynı sıra.
      if (isManualOrder) {
        await cuzdaniKilitle(tx, cmd.userId);
        const { getAvailableMarketMargin } = await import('../../memoryCore/memoryCore.strategy');
        const available = await getAvailableMarketMargin(cmd.userId, tx);

        if (new Decimal(cmd.baseEnergy).gt(available)) {
          throw new HttpError(
            409,
            `Risk limit exceeded. Barbell Strategy limits market risk to 10%. Available: $${available.toFixed(0)}`,
            undefined,
            'BARBELL_RISK_EXCEEDED',
          );
        }
      }
      const fee = calculateFee(cmd.powerMultiplier);
      const feeCurrency = feeCurrencyForMode(cmd.mode);
      await reserveFunds(
        tx,
        {
          userId: cmd.userId,
          amount: cmd.baseEnergy,
          pool: orderPool,
        },
        {
          type: MemoryCoreTransactionType.RESERVE,
          referenceType: 'LEVERAGE_ORDER_CREATE',
          description: `Reserve for ${cmd.type} order (base energy)`,
        },
      );
      if (fee > 0) {
        await consumeUserItemByCode(tx, cmd.userId, feeCurrency, fee);
      }
      // UYDURMA FİYATTAN PARA HAREKETİ (2026-08-12 — doğrulama turunda
      // bulundu, planda YOKTU).
      //
      // Burası `getCurrentPrice` çağırıyordu: besleme karardığında
      // (`proxy:price:*` 60 sn TTL'iyle boşalır) o fonksiyon SESSİZCE
      // `FALLBACK_PRICES` yer tutucusunu döner — BTC için 50.000. Ve bu satır
      // `reserveFunds` + ücret tüketimiyle AYNI transaction'ın içinde:
      // yani marj ve ücret GERÇEKTEN düşer, emir UYDURMA bir fiyattan
      // `FILLED` yazılır. Besleme dönünce pozisyon gerçeğe çarpar.
      // Üstelik açılan pozisyon, besleme kararlıyken TP/SL/likidasyon da
      // görmez (`activeMission.worker.ts:234-243` o sembolü atlar) —
      // korumasız bekler.
      //
      // Kalkan (`getQuotedPrice`) ZATEN VARDI ve kendi sözleşmesi
      // (`grid-feed.service.ts:92-94`) "para hareketi yapan çağıranlar bu
      // fonksiyona geçer ve FALLBACK görünce İŞLEM YAPMAZ" diyor —
      // bu çağıran geçirilmemişti. Emsal: `activeMission.service.ts:70-73`.
      let filledPrice: Decimal | null = null;
      if (cmd.type === 'MARKET') {
        const quoted = await getQuotedPrice(cmd.symbol);
        if (quoted.source === 'FALLBACK') {
          throw new HttpError(
            503,
            'Price feed unavailable',
            { symbol: cmd.symbol },
            'PRICE_FEED_UNAVAILABLE',
          );
        }
        filledPrice = quoted.price;
      }
      const order = await tx.deployment.create({
        data: {
          ...cmd,
          source: cmd.source ?? DeploymentSource.MARKETPLACE,
          filledPrice,
          fee,
          triggeredAt: filledPrice ? new Date() : null,
          status: filledPrice ? 'FILLED' : 'PENDING',
        },
      });
      if (cmd.type === 'MARKET') {
        const posPayload = {
          orderId: order.id,
          symbol: cmd.symbol,
          side: cmd.side,
          powerMultiplier: cmd.powerMultiplier,
          // 2026-05-11 — Keyboard snapshot: cap'lenmemiş gerçek level.
          // Display tier/level'i bu snapshot'tan derive eder, leverage'tan
          // reverse-derive yapmaz (yanlış tier üretiyordu).
          keyboardLevel: keyboardLevelSnapshot,
          mode: cmd.mode,
          baseEnergy: cmd.baseEnergy.toString(),
          // fee,
          fee,
          deploymentIndex: filledPrice!.toString(),
          userId: cmd.userId,
          source: cmd.source ?? DeploymentSource.MARKETPLACE,
        };
        const position = await createPosition(posPayload, tx);
        return { order, position };
      }
      return { order };
    });
    publisher
      .publish(
        'orders:change',
        JSON.stringify({
          version: 'v1',
          type: 'CREATED',
          payload: remapSideForClient(order),
          meta: {
            ts: Date.now().toString(),
            source: 'service',
          },
        }),
      )
      .catch(error => {
        logger.error('CRITICAL: Failed to publish order created event', { error });
      });
    if (position) {
      publisher
        .publish(
          'activeMissions:change',
          JSON.stringify({
            version: 'v1',
            type: 'CREATED',
            payload: remapSideForClient(position),
            meta: {
              ts: Date.now().toString(),
              source: 'service',
            },
          }),
        )
        .catch(error => {
          logger.error('CRITICAL: Failed to publish position created event', { error });
        });
      // 20.16 (2026-09-06) — İKİZ: burası `remapSideForClient(...).side`
      // basıyordu, yani HAM TEL kelimesini ("LONG") — bir ATTACK pozisyonunda
      // bildirim "LONG", uygulamanın kartı "Short" diyordu. Kalem yalnız
      // `trade_order_filled`i adlandırmıştı; ikizi ölçümde çıktı
      // ([[feedback_ikiz_ekran]]). Tel alanı DONUK kalır, düzelen COPY'dir.
      const yonKelimesi = directionTitle(position.side);
      if (!yonKelimesi) {
        logger.error('notification.unresolved_direction', {
          templateKey: 'trade_position_opened',
          positionId: position.id,
          side: String(position.side),
        });
      }
      void sendNotificationEvent({
        userId: position.userId,
        topic: NotificationTopic.TRADE,
        templateKey: 'trade_position_opened',
        data: {
          // C-notifications-2: `ETHUSD` değil `ETH` (`bildirim-bicimi.ts`).
          symbol: sembolKisa(position.symbol),
          side: yonKelimesi ?? '',
          powerMultiplier: String(position.powerMultiplier),
        },
      });
    }
    if (trialApplied && cmd.type === 'MARKET') {
      // Quest köprüsü — fire-and-forget, tanımlı quest yoksa/flag kapalıysa no-op.
      // LIMIT için köprü fill anında (deployment.worker) atılır — hak orada düşer.
      void tickQuest(cmd.userId, 'REFORGE_TRIAL_USE');
    }
    // 🔴 OLAY YAYINI EKSİKTİ (2026-08-25). `EVENT_TO_TASK_TYPE` üç olay
    // tanımlıyordu — `SIGNAL_APPLIED` · `ORDER_CREATED` · `USER_LOGIN` — ama
    // yalnız birincisi yayınlanıyordu. Sonuç: `New User Daily Starter`
    // kampanyasının 2. günü (`CREATE_ORDER_AT_LEAST_N`) **yapısal olarak
    // tamamlanamıyordu**; prod ölçümü 17 katılımcı / **0 tamamlanmış gün**.
    // Tanımlı ama yayıncısı olmayan bir olay, sessiz bir vaattir.
    // Desen `mission.service.ts` `SIGNAL_APPLIED` ile birebir: fire-and-forget,
    // hata yutulur (ödül yolu ticaret yolunu ASLA bloklamaz).
    sendRewardEvent({ type: 'ORDER_CREATED', userId: cmd.userId }).catch(error => {
      logger.error('createOrder.reward.event.error', { error });
    });
    logger.info('createOrder.success', { orderId: order.id });
    return order;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'Order');
  }
};

export const getOrders = async (req: ListItemRequest, userId: string) => {
  try {
    const { search, query, cursor, limit, sort } = req.query;
    logger.debug('getOrders.start', { search, query, cursor, limit, sort, userId });
    const baseWhere = buildWhere({
      search,
      query,
      searchFields: ['symbol'],
    });
    const orderByRaw = buildOrderBy(sort, ORDER_SORT_CFG, ORDER_CURSOR_DEFAULTS);
    const where = {
      ...baseWhere,
      userId,
    };
    const take = Math.max(1, Math.min(Number(limit ?? 20), 100));
    const orders = await listWithCursorKeyset({
      prismaFindMany: prisma.deployment.findMany,
      sortCfg: ORDER_SORT_CFG,
      cursorDefaults: ORDER_CURSOR_DEFAULTS,
      where,
      orderByRaw,
      cursor: cursor ? String(cursor) : undefined,
      limit: take,
    });
    logger.info('getOrders.success', {
      count: orders.data.length,
      nextCursor: orders.cursor,
    });
    return orders;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'Order');
  }
};

export const closeOrder = async (orderId: string, userId: string) => {
  try {
    logger.debug('closeOrder.start', { orderId, userId });
    const updated = await prisma.$transaction(async tx => {
      const updatedOrder = await tx.deployment.updateManyAndReturn({
        where: { id: orderId, userId, status: DeploymentStatus.PENDING },
        data: { status: DeploymentStatus.CANCELED, canceledAt: new Date() },
      });
      if (updatedOrder.length === 0) {
        throw new HttpError(
          409,
          'Order not found or already closed',
          undefined,
          'ORDER_NOT_FOUND_OR_ALREADY_CLOSED',
        );
      }
      const order = updatedOrder[0];
      if (order.fee > 0) {
        const feeCurrency = feeCurrencyForMode(order.mode);
        // Para birimi iadesi — kazanım rozeti fikri burada anlamsız,
        // `UNKNOWN` AÇIKÇA seçilir (örtük değer bir unutmadır).
        await addUserItemByCode(
          tx, userId, feeCurrency, order.fee, 0, 'EARNED', 'UNKNOWN',
        );
      }
      await releaseFunds(
        tx,
        {
          userId,
          amount: order.baseEnergy,
          pool: getPoolByDeploymentSource(order.source),
        },
        {
          type: MemoryCoreTransactionType.RELEASE,
          referenceType: 'LEVERAGE_ORDER_CANCEL',
          referenceId: order.id,
          description: 'Order cancelled — reservation released',
        },
      );
      return order;
    });
    publisher
      .publish(
        'orders:change',
        JSON.stringify({
          version: 'v1',
          type: 'CANCELED',
          payload: remapSideForClient(updated),
          meta: {
            ts: Date.now().toString(),
            source: 'service',
          },
        }),
      )
      .catch(error => {
        logger.error('CRITICAL: Failed to publish order canceled event', { error });
      });
    logger.info('closeOrder.success', { orderId });
    return { id: orderId, status: DeploymentStatus.CANCELED };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'Order');
  }
};

/**
 * 🔴 D-7 · `editOrder` BİR MASS-ASSIGNMENT YÜZEYİYDİ (2026-08-31)
 *
 * Eski imza `data: unknown` alıyor ve gövdeyi olduğu gibi yayıyordu:
 *   `data: { ...data as Record<string, unknown> }`
 * `as` denetlemez, **SUSTURUR** ([[feedback_cast_iddiadir]]). Rotada
 * `validator` da yok (`router.put('/:id', editOrderHandler)`).
 *
 * ═══ NE YAZILABİLİRDİ (şemadan okundu) ══════════════════════════════════
 *   · `status`      → PENDING emri ödemeden **FILLED** yapmak
 *   · `userId`      → **başkasının emrini** kendine almak
 *   · `energyP1x` · `baseEnergy` · `powerMultiplier` → **bedava kaldıraç**
 *   · `filledPrice` · `fee` → PnL'i doğrudan yazmak
 *
 * ⚠ BUGÜN MARUZİYET SIFIR: controller `{}` geçiyor (özellik yarım/ölü).
 * Ama bu bir DOLU SİLAHTIR: `req.body`yi geçirmek isteyen ilk "iyileştirme"
 * yukarıdaki her kapıyı **aynı anda** açar ve hiçbir test kırılmaz.
 *
 * ⇒ Kapı KOMUTTA, çağırana bırakılmaz: imza artık `unknown` DEĞİL. Yeni bir
 * alan eklemek için burayı **açıkça** genişletmek gerekir — ve o an bu
 * yorumla karşılaşılır.
 *
 * ⚠ NEDEN YALNIZ `price`: bekleyen bir LIMIT emrinde düzenlenmesi anlamlı
 * TEK alan odur. Diğerlerini eklemek bir ÜRÜN kararıdır ve bu turun
 * kapsamı değil; özellik zaten yarım ([[feedback_transform_dont_delete]] —
 * silinmedi, DARALTILDI).
 */
export interface EditOrderCommand {
  /** Yeni limit fiyatı. Verilmezse fiyata DOKUNULMAZ. */
  price?: string | number;
}

export const editOrder = async (orderId: string, userId: string, data: EditOrderCommand) => {
  try {
    logger.debug('editOrder.start', { orderId, userId, data });
    const order = await prisma.$transaction(async tx => {
      const current = await tx.deployment.findFirst({
        where: { id: orderId, userId, status: DeploymentStatus.PENDING },
      });
      if (!current || current.price === null) {
        throw new HttpError(
          409,
          'Order not found or already edited',
          undefined,
          'ORDER_NOT_FOUND_OR_NO_LONGER_PENDING',
        );
      }
      // ⚠ AÇIK LİSTE — YAYILIM DEĞİL. `...data` yazmak, komutu daraltmanın
      // anlamını yok ederdi: tip bir SÖZLEŞMEDİR ama çalışma zamanında
      // gelen fazladan alanları silmez. Alanlar TEK TEK yazılır.
      //
      // ⚠ Ve `price` DIŞ GİRDİDİR: sayıya çevrilmeden yazılamaz. Geçersiz
      // ya da pozitif olmayan bir değer sessizce `NaN`/negatif fiyat
      // üretirdi — "yok" ile "sıfır" aynı şey değildir.
      const yazilacak: { price?: number } = {};
      if (data.price !== undefined) {
        const p = Number(data.price);
        if (!Number.isFinite(p) || p <= 0) {
          throw new HttpError(400, 'Invalid price', { price: data.price }, 'INVALID_PRICE');
        }
        yazilacak.price = p;
      }

      const updated = await tx.deployment.updateManyAndReturn({
        where: { id: orderId, userId, status: DeploymentStatus.PENDING },
        data: yazilacak,
      });
      if (updated.length === 0) {
        throw new HttpError(409, 'Order not found', undefined, 'ORDER_NO_LONGER_PENDING');
      }
      return updated[0];
    });
    publisher
      .publish(
        'orders:change',
        JSON.stringify({
          version: 'v1',
          type: 'UPDATED',
          payload: remapSideForClient(order),
          meta: {
            ts: Date.now().toString(),
            source: 'service',
          },
        }),
      )
      .catch(error => {
        logger.error('CRITICAL: Failed to publish order updated event', { error });
      });
    logger.info('editOrder.success', { orderId });
    return order;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'Order');
  }
};
