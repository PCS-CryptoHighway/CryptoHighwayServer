import prisma from '../../../core/config/db';
import logger from '../../../core/config/logger';
import { validate } from '../../../utils/validate';
import { createOrderCommandSchema, editOrderCommandSchema } from './order.schema';
import { getCurrentPrice } from '../binance/binance.service';
import { prismaProblems } from '../../../utils/problems';
import { HttpError } from '../../../core/types/error';
import { publisher } from '../../../core/config/redis';
import { createPosition } from '../position/position.service';
import { releaseFunds, reserveFunds } from '../../wallet/wallet.service';
import { buildWhere } from '../../../utils/filter-parser';
import { buildOrderBy } from '../../../utils/order-by';
import { listWithCursorKeyset } from '../../../utils/cursor-helper';
import { ListItemRequest } from '../../../core/types/schema';
import { ORDER_CURSOR_DEFAULTS, ORDER_SORT_CFG } from './order.config';
import { OrderStatus, PositionSide } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { PositionMode } from '@prisma/client';

const getFee = (leverage: number, mode: PositionMode) => {
  return mode === 'CRYPTO_MARKET' ? Math.floor(leverage / 100) : 0;
};

export const createOrder = async (data: unknown) => {
  try {
    const cmd = validate(createOrderCommandSchema, data);
    logger.debug('createOrder.start', { data });
    const { order, position } = await prisma.$transaction(async tx => {
      await reserveFunds(tx, {
        userId: cmd.userId,
        currency: 'USD',
        amount: cmd.marginUsd,
      });
      const fee = getFee(cmd.leverage, cmd.mode);
      if (fee > 0) {
        await reserveFunds(tx, {
          userId: cmd.userId,
          currency: 'PCS',
          amount: fee,
        });
      }
      const filledPrice = cmd.type === 'MARKET' ? await getCurrentPrice(cmd.symbol) : null;
      const order = await tx.order.create({
        data: {
          ...cmd,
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
          leverage: cmd.leverage,
          mode: cmd.mode,
          marginUsd: cmd.marginUsd.toString(),
          fee,
          entryPrice: filledPrice!.toString(),
          userId: cmd.userId,
        };
        const position = await createPosition(posPayload, tx);
        return { order, position };
      }
      return { order };
    });
    publisher.publish(
      'orders:change',
      JSON.stringify({
        version: 'v1',
        type: 'CREATED',
        payload: order,
        meta: {
          ts: Date.now().toString(),
          source: 'service',
        },
      }),
    );
    if (position) {
      publisher.publish(
        'positions:change',
        JSON.stringify({
          version: 'v1',
          type: 'CREATED',
          payload: position,
          meta: {
            ts: Date.now().toString(),
            source: 'service',
          },
        }),
      );
    }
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
      prismaFindMany: prisma.order.findMany,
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
      const updatedOrder = await tx.order.updateManyAndReturn({
        where: { id: orderId, userId, status: OrderStatus.PENDING },
        data: { status: OrderStatus.CANCELED, canceledAt: new Date() },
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
      if (updatedOrder[0].fee > 0) {
        await releaseFunds(tx, {
          userId,
          currency: 'PCS',
          amount: order.fee,
        });
      }
      await releaseFunds(tx, {
        userId,
        currency: 'USD',
        amount: order.marginUsd,
      });
      return order;
    });
    await publisher.publish(
      'orders:change',
      JSON.stringify({
        version: 'v1',
        type: 'CANCELED',
        payload: updated,
        meta: {
          ts: Date.now().toString(),
          source: 'service',
        },
      }),
    );
    logger.info('closeOrder.success', { orderId });
    return { id: orderId, status: OrderStatus.CANCELED };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'Order');
  }
};

export const editOrder = async (orderId: string, userId: string, data: unknown) => {
  try {
    logger.debug('editOrder.start', { orderId, userId, data });
    const cmd = validate(editOrderCommandSchema, data);
    const order = await prisma.$transaction(async tx => {
      const current = await tx.order.findFirst({
        where: { id: orderId, userId, status: OrderStatus.PENDING },
      });
      if (!current || current.price === null) {
        throw new HttpError(
          409,
          'Order not found or already edited',
          undefined,
          'ORDER_NOT_FOUND_OR_NO_LONGER_PENDING',
        );
      }
      validateTPSL(cmd.takeProfitPrice, cmd.stopLossPrice, current.price, current.side);
      const updated = await tx.order.updateManyAndReturn({
        where: { id: orderId, userId, status: OrderStatus.PENDING },
        data: {
          ...cmd,
        },
      });
      if (updated.length === 0) {
        throw new HttpError(409, 'Order not found', undefined, 'ORDER_NO_LONGER_PENDING');
      }
      return updated[0];
    });
    publisher.publish(
      'orders:change',
      JSON.stringify({
        version: 'v1',
        type: 'UPDATED',
        payload: order,
        meta: {
          ts: Date.now().toString(),
          source: 'service',
        },
      }),
    );
    logger.info('editOrder.success', { orderId });
    return { orderId, takeProfitPrice: order.takeProfitPrice, stopLossPrice: order.stopLossPrice };
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw prismaProblems(error, 'Order');
  }
};

const validateTPSL = (
  tp: Decimal | undefined,
  sl: Decimal | undefined,
  price: Decimal,
  side: PositionSide,
) => {
  if (side === 'LONG') {
    if (tp && tp.lte(price)) {
      throw new HttpError(400, 'TP must be above current price', undefined, 'TP_BELOW_FOR_LONG');
    }
    if (sl && sl.gte(price)) {
      throw new HttpError(400, 'SL must be below current price', undefined, 'SL_ABOVE_FOR_LONG');
    }
  } else if (side === 'SHORT') {
    if (tp && tp.gte(price)) {
      throw new HttpError(400, 'TP must be below current price', undefined, 'TP_ABOVE_FOR_SHORT');
    }
    if (sl && sl.lte(price)) {
      throw new HttpError(400, 'SL must be above current price', undefined, 'SL_BELOW_FOR_SHORT');
    }
  }
  return true;
};
