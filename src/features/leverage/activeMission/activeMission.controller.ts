import { NextFunction, Response } from 'express';
import { addOrder, closeAllActiveMissions, closeActiveMission } from './activeMission.service';
import { AuthRequest } from '../../../core/types/request';
import {
  closeAllActiveMissionsSchema,
  parseUpdateTpSlBody,
  TP_SL_SEMANTICS_HEADER,
  tpSlSemanticsFromHeader,
} from './activeMission.schema';
import { listItemRequestSchema } from '../../../core/types/schema';
import { ErrorCode, HttpError } from '../../../core/types/error';
import { getPositions } from './activeMission.service';
import { ActiveMissionCloseReason } from '@prisma/client';
import { validate } from '../../../utils/validate';
import { DeploymentSource } from '@prisma/client';
import { harvestOpenProfits, previewHarvestOpenProfits } from './activeMission.service';
// Pozisyon satırının tel şekli TEK yerde (`activeMission.sanitize.ts`) —
// davranışı değişmeden buradan taşındı; liste, kapanış ve açılış cevabındaki
// `position` (`deployment/acilan-pozisyon.ts`) oradan geçer.
import { sanitizeMission, sanitizeMissions } from './activeMission.sanitize';

export const closePositionHandler = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.uid;
    if (!userId) {
      throw new HttpError(403, 'Unauthorized request', undefined, ErrorCode.INVALID_CREDENTIAL);
    }
    const { id: positionId } = req.params;
    const result = await closeActiveMission({
      positionId,
      userId,
      closeReason: ActiveMissionCloseReason.MANUAL,
    });
    if (!result) {
      throw new HttpError(404, 'Position not found', undefined, ErrorCode.ENTITY_NOT_FOUND);
    }
    const warning =
      result.source === DeploymentSource.MISSION
        ? 'Sinyallerin dışında hareket ediyorsunuz. Bu oyun deneyimi size aittir.'
        : undefined;
    res.status(200).json({ data: sanitizeMission(result), ...(warning ? { warning } : {}) });
  } catch (error) {
    next(error);
  }
};

export const addOrderHandler = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.uid;
    if (!userId) {
      throw new HttpError(403, 'Unauthorized request', undefined, ErrorCode.INVALID_CREDENTIAL);
    }
    const { id: positionId } = req.params;

    /* SÖZLEŞME İŞARETİ KAPISI — bkz. `TP_SL_SEMANTICS_HEADER` başlığı.
     * Bugün sahadaki binary, sheet'i yuvarlanmış + binlik ayırıcılı metinle
     * doldurup `.current` locale ile parse ediyor: tr_TR'de parse başarısız
     * olur, alan gövdeye hiç girmez ve TAM DEĞİŞTİRME semantiğiyle sunucu
     * NULL yazar — oyuncunun stop'u SESSİZCE SİLİNİR. Round-trip
     * yapamayacağı bir değeri o istemci adına yazmaktansa isteği reddedip
     * "uygulamayı güncelle" demek dürüst olan taraftır. */
    if (!tpSlSemanticsFromHeader(req.headers[TP_SL_SEMANTICS_HEADER])) {
      throw new HttpError(
        400,
        'Please update the app to set take profit / stop loss — this version can lose the level you typed.',
        undefined,
        'TP_SL_CLIENT_OUTDATED',
      );
    }

    const body = parseUpdateTpSlBody(req.body);
    const result = await addOrder(positionId, userId, body);
    res.status(200).json({ data: result });
  } catch (error) {
    next(error);
  }
};

export const getPositionsHandler = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.uid;
    if (!userId) {
      throw new HttpError(403, 'Unauthorized request', undefined, ErrorCode.INVALID_CREDENTIAL);
    }
    const query = listItemRequestSchema.parse({ query: req.query });
    const positions = await getPositions(query, userId);
    res.status(200).json({
      ...positions,
      data: sanitizeMissions(positions.data),
    });
  } catch (error) {
    next(error);
  }
};

export const closeAllActiveMissionsHandler = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.uid;
    if (!userId) {
      throw new HttpError(403, 'Unauthorized request', undefined, ErrorCode.INVALID_CREDENTIAL);
    }
    const query = validate(closeAllActiveMissionsSchema, req.query);
    await closeAllActiveMissions(userId, query.side, DeploymentSource.MARKETPLACE);
    res.status(204).send();
  } catch (error) {
    next(error);
  }
};

export const harvestProfitsHandler = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const userId = req.user?.uid;
    if (!userId) {
      throw new HttpError(403, 'Unauthorized request', undefined, ErrorCode.INVALID_CREDENTIAL);
    }
    await harvestOpenProfits(userId);
    res.status(204).send();
  } catch (error) {
    next(error);
  }
};

export const harvestPreviewHandler = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const uid = req.user?.uid;
    if (!uid) {
      throw new HttpError(403, 'Unauthorized request', undefined, ErrorCode.INVALID_CREDENTIAL);
    }
    const result = await previewHarvestOpenProfits(uid);
    res.status(200).json({ data: result });
  } catch (error) {
    next(error);
  }
};
