import { NextFunction, Response } from 'express';
import { AuthRequest } from '../../core/types/request';
import {
  applySignal,
  canExecute,
  createSignal,
  executeSignal,
  getCurrentSignal,
  getSignalCards,
  getSignalHistory,
  getSignalPositions,
  getSignalProgress,
  getSignalReactions,
  reactToSignal,
  updateCurrentSignal,
} from './mission.service';
import { getStreakLeaderboard, getExecutionLeaderboard } from './mission.leaderboard.service';
import { HttpError } from '../../core/types/error';
import { executeSignalRequestSchema } from './mission.schema';
import { ackStreakCeremony } from './mission.progress.service';
import { withSideFields } from '../leverage/sanitize-side';

export const createSignalHandler = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const result = await createSignal(req.body);
    res.status(201).json({ data: result });
  } catch (error) {
    next(error);
  }
};

export const getCurrentSignalHandler = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    // Dil: item uçlarıyla aynı sözleşme (`req.locale`; ?lang / Accept-Language).
    const result = await getCurrentSignal(req.locale);
    res.status(200).json({ data: result });
  } catch (error) {
    next(error);
  }
};

export const updateCurrentSignalHandler = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    const result = await updateCurrentSignal(req.body);
    res.status(200).json({ data: result });
  } catch (error) {
    next(error);
  }
};

export const getSignalHistoryHandler = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) throw new HttpError(401, 'Unauthorized');
    const result = await getSignalHistory(req.user.uid, req.query);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
};

export const getSignalCardsHandler = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) throw new HttpError(401, 'Unauthorized');
    const result = await getSignalCards(req.user.uid, req.query);
    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
};

export const executeSignalHandler = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    if (!req.user) throw new HttpError(401, 'Unauthorized');
    // OYUNCU DAĞITIMI (2026-09-10): gövde isteğe bağlı; route'taki validator biçimi
    // sınar, burada tipli alınır. Gövdesiz istek = sinyal varsayılanı (eski davranış).
    const { body } = executeSignalRequestSchema.parse({ body: req.body ?? {} });
    const result = await executeSignal(req.user.uid, body?.allocations ?? null);
    res.status(200).json({ data: result });
  } catch (error) {
    next(error);
  }
};

export const canExecuteHandler = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    if (!req.user) throw new HttpError(401, 'Unauthorized');
    const result = await canExecute(req.user.uid);
    res.status(200).json({ data: result });
  } catch (error) {
    next(error);
  }
};

export const reactToSignalHandler = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    if (!req.user) throw new HttpError(401, 'Unauthorized');
    const result = await reactToSignal(req.user.uid, req.params.id, req.body.emoji);
    res.status(200).json({ data: result });
  } catch (error) {
    next(error);
  }
};

export const getReactionsHandler = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const result = await getSignalReactions(req.params.id);
    res.status(200).json({ data: result });
  } catch (error) {
    next(error);
  }
};

export const getProgressHandler = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    if (!req.user) throw new HttpError(401, 'Unauthorized');
    const result = await getSignalProgress(req.user.uid);
    res.status(200).json({ data: result });
  } catch (error) {
    next(error);
  }
};

/**
 * THE ROAD (F04 §5.5) — seremoni gösterildi: `ceremonyShownAt` sunucuda yazılır.
 * Gövde: `{ days: number[] }` (1..16 basamak günü). Kod gerekmez, kullanıcı kendi
 * satırlarını işaretler; olmayan gün sessizce 0 sayılır.
 */
export const ackStreakCeremonyHandler = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    if (!req.user) throw new HttpError(401, 'Unauthorized');
    const ham = (req.body as { days?: unknown } | undefined)?.days;
    const days = Array.isArray(ham)
      ? ham.filter((d): d is number => Number.isInteger(d) && (d as number) > 0 && (d as number) <= 5000).slice(0, 16)
      : [];
    if (days.length === 0) throw new HttpError(400, 'days must be a non-empty integer array', undefined, 'STREAK_ACK_BAD_DAYS');
    const acked = await ackStreakCeremony(req.user.uid, days);
    res.status(200).json({ data: { acked } });
  } catch (error) {
    next(error);
  }
};

export const getSignalPositionsHandler = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) throw new HttpError(401, 'Unauthorized');
    const result = await getSignalPositions(req.user.uid);
    const mapped = (result as Record<string, unknown>[]).map(pos => {
      // ÇIKIŞ SINIRI 3/7 — strip internal fields + donuk legacy `side` +
      // additive `direction` (mirrors activeMission.sanitize sanitizeMission;
      // signal positions were leaking raw side + internal fields).
      // Sözlük tek kaynak: `features/leverage/sanitize-side.ts`.
      const out: Record<string, unknown> = withSideFields(pos);
      for (const f of ['powerMultiplier', 'deploymentIndex', 'failureThreshold', 'closePrice', 'filledPrice']) {
        delete out[f];
      }
      return {
        ...out,
        entryPrice: String(pos.deploymentIndex ?? '0'),
        marginUsd: String(pos.baseEnergy ?? '0'),
        sizeUsd: String(pos.energyP1x ?? pos.baseEnergy ?? '0'),
        pnlUsd: String(pos.craftedP1x ?? '0'),
        liquidationPrice: null,
        leverage: pos.powerMultiplier,
        signalLocked: pos.missionLocked,
      };
    });
    res.status(200).json({ data: mapped });
  } catch (error) {
    next(error);
  }
};

export const getStreakLeaderboardHandler = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) throw new HttpError(401, 'Unauthorized');
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    const result = await getStreakLeaderboard(req.user.uid, limit);
    res.status(200).json({ data: result });
  } catch (error) {
    next(error);
  }
};

export const getExecutionLeaderboardHandler = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  try {
    if (!req.user) throw new HttpError(401, 'Unauthorized');
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    const result = await getExecutionLeaderboard(req.user.uid, limit);
    res.status(200).json({ data: result });
  } catch (error) {
    next(error);
  }
};

/** @deprecated Use executeSignalHandler instead */
export const applySignalHandler = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    if (!req.user) throw new HttpError(401, 'Unauthorized');
    const result = await applySignal(req.user.uid);
    res.setHeader('Deprecation', 'true');
    res.setHeader('Sunset', '2026-07-01');
    res.status(200).json({
      data: result,
      deprecated: true,
      useInstead: 'POST /signals/execute',
    });
  } catch (error) {
    next(error);
  }
};
