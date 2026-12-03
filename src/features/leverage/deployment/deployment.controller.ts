import { NextFunction, Response } from 'express';
import { AuthRequest } from '../../../core/types/request';
import { ErrorCode, HttpError } from '../../../core/types/error';
import { createOrderRequestSchema } from './deployment.schema';
import { Deployment, DeploymentSource, DeploymentStatus, DeploymentType } from '@prisma/client';
import { createOrder, getOrders, closeOrder, editOrder } from './deployment.service';
import { listItemRequestSchema } from '../../../core/types/schema';
import {
  SIDE_SEMANTICS_HEADER,
  sideSemanticsFromHeader,
  withSideFields,
} from '../sanitize-side';
import { acilanPozisyonSatiri } from './acilan-pozisyon';

const INTERNAL_FIELDS = [
  'powerMultiplier',
  'deploymentIndex',
  'failureThreshold',
  'closePrice',
  'filledPrice',
  'price',
  // Sunucu-içi dolum kapısı; istemcinin işi değil. Yanıtta görünmesi eski
  // istemciye YENİ bir alan göstermek olurdu — kabul kriteri (1) gereği
  // sınırda kesilir. (Redis payload'ında KALIR: worker'ın ihtiyacı var.)
  'sideSemantics',
] as const;

const sanitizeDeployment = <T extends Record<string, unknown>>(order: T) => {
  // ÇIKIŞ SINIRI 1/7 — `side` bugünkü (donuk) kelimeyi taşımaya devam eder,
  // yanına additive `direction` eklenir. Sözlük TEK yerde: `sanitize-side.ts`.
  // Inline kopya YASAK — 10 ayrı kopya bu hatayı 3,5 ay yaşattı.
  const result = withSideFields(order);
  for (const field of INTERNAL_FIELDS) {
    delete result[field];
  }
  return result;
};

/**
 * Açık emirler LİSTESİNİN satırı: `sanitizeDeployment` + uygulamanın `Order` modelinin
 * (iOS `Model/Order.swift`) okuduğu alanlar.
 *
 * Model `marginUsd` ve `sizeUsd`yi ZORUNLU ister; gelmeyince tek bekleyen emir bile listeyi
 * düşürüyordu ("Deftere şu an ulaşılamıyor"). İptal düğmesi o listede olduğu için ayrılan P1X
 * emir dolana dek kilitliydi. Adlar pozisyon satırıyla aynı (`sanitizeMission`). `leverage`
 * Int'tir: metin gönderilirse uygulama yine tüm listeyi reddeder.
 *
 * `price` yalnız BEKLEYEN limit emrinde — oyuncunun kendi yazdığı fiyat. Açılış, düzenleme ve
 * iptal yanıtları bu alanları TAŞIMAZ. Nöbet: `tests/leverage/acik-emir-ios-sozlesmesi.test.ts`.
 */
const emirSatiri = (order: Deployment) => {
  const satir = sanitizeDeployment(order);
  satir.marginUsd = String(order.baseEnergy);
  satir.sizeUsd = String(order.energyP1x);
  satir.leverage = order.powerMultiplier;
  const bekleyenLimit =
    order.status === DeploymentStatus.PENDING && order.type === DeploymentType.LIMIT;
  if (bekleyenLimit && order.price) satir.price = String(order.price);
  return satir;
};

export const createOrderHandler = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.uid;
    if (!userId) {
      throw new HttpError(403, 'Unauthorized request', undefined, ErrorCode.INVALID_CREDENTIAL);
    }
    const { symbol, side, type, mode, price, baseEnergy } = createOrderRequestSchema.parse(
      {
        body: req.body,
      },
    ).body;
    // SÖZLÜK İŞARETİ — YALNIZ emir oluşturmada okunur (başka uç nokta bu
    // başlığa bakmaz). Başlık yoksa `undefined` ⇒ kolon NULL ⇒ V1 ⇒ eski
    // istemcinin davranışı bit-birebir korunur. Bkz. sanitize-side.ts.
    const sideSemantics = sideSemanticsFromHeader(req.headers[SIDE_SEMANTICS_HEADER]);
    const command = {
      symbol,
      side,
      type,
      mode,
      price,
      baseEnergy,
      userId,
      source: DeploymentSource.MARKETPLACE,
      sideSemantics,
    };
    const result = await createOrder(command);
    // TH-4 (b) — dolan emrin açtığı pozisyon, `/active-intel` satırıyla AYNI
    // şekilde, `data.position` EK alanı olarak. Emrin alanları DEĞİŞMEZ
    // (geriye uyumlu: 1.3 `data`yı AnyCodable okur, 1.3.1 adayı
    // `data.position`ı zaten tanıyor). Pozisyon yoksa alan HİÇ yazılmaz.
    const position = await acilanPozisyonSatiri(result, userId);
    const data = sanitizeDeployment(result);
    res.status(201).json({ data: position ? { ...data, position } : data });
  } catch (error) {
    next(error);
  }
};

export const getOrdersHandler = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.uid;
    if (!userId) {
      throw new HttpError(403, 'Unauthorized request', undefined, ErrorCode.INVALID_CREDENTIAL);
    }
    const query = listItemRequestSchema.parse({ query: req.query });
    const orders = await getOrders(query, userId);
    res.status(200).json({
      ...orders,
      data: orders.data.map(emirSatiri),
    });
  } catch (error) {
    next(error);
  }
};

export const closeOrderHandler = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.uid;
    if (!userId) {
      throw new HttpError(403, 'Unauthorized request', undefined, ErrorCode.INVALID_CREDENTIAL);
    }
    const { id: orderId } = req.params;
    const result = await closeOrder(orderId, userId);
    res.status(200).json({ data: sanitizeDeployment(result) });
  } catch (error) {
    next(error);
  }
};

export const editOrderHandler = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.uid;
    if (!userId) {
      throw new HttpError(403, 'Unauthorized request', undefined, ErrorCode.INVALID_CREDENTIAL);
    }
    const { id: orderId } = req.params;
    const result = await editOrder(orderId, userId, {
    });
    res.status(200).json({ data: sanitizeDeployment(result) });
  } catch (error) {
    next(error);
  }
};
