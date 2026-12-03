// src/workers/ActiveMissionWorker.ts — Grid Feed (CoinGecko) polling
import { ActiveMission, ActiveMissionCloseReason } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { closeActiveMission } from '../features/leverage/activeMission/activeMission.service';
import { PubSubEvent } from '../core/config/redis';
import { calculatePnL as calcPnL } from '../utils/p1xelScore';
import { getQuotedPrice } from '../features/leverage/data-provider/grid-feed.service';
import { hydratePubSubMission } from '../features/leverage/sanitize-side';
import {
  beginObserveWindow,
  decideLiquidation,
} from '../features/leverage/activeMission/liquidation.safety';
import { decideTpSl } from '../features/leverage/activeMission/tp-sl.decision';
import { KapananMezar } from '../features/leverage/activeMission/kapanan-mezar';
import { HttpError } from '../core/types/error';

type Deps = {
  prisma: any;
  logger: any;
  publisher: any;
  subscriber: any;
};

const GRID_STREAM_ENABLED = process.env.GRID_STREAM_ENABLED !== 'false';
const POLL_INTERVAL_MS = Number(process.env.GRID_POLL_INTERVAL_MS || 5000);

export const ACTIVE_MISSION_WORKER_HEARTBEAT_KEY =
  'health:heartbeat:activeMissionWorker';
const HEARTBEAT_TTL_SEC = 10;

export class ActiveMissionWorker {
  private prisma;
  private logger;
  private pub;
  private sub;
  private started = false;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private unsubMissionChange: (() => Promise<void>) | null = null;

  private openMissions = new Map<string, ActiveMission[]>();
  private lastPnlByMission = new Map<string, string>();
  private lastProjectedByUser = new Map<string, string>();
  private lastPriceBySymbol = new Map<string, Decimal>();
  private closingSet = new Set<string>();
  private mezar = new KapananMezar();
  /** Fiyat künyesi FALLBACK olan semboller — sembol başına tek `warn`. */
  private staleWarned = new Set<string>();

  /* ── GÜVENLİK PENCERESİ (bkz. liquidation.safety.ts) ──────────────────────
   * DENETİM BULGUSU (2026-08-03): bu worker İKİNCİ ve KAPISIZ likidasyon
   * yoluydu — `handlePriceUpdate` ham `pnl.abs().gte(baseEnergy)` ile doğrudan
   * kapatıyordu. Gözlem penceresi yalnız `liquidation.watcher`'a takılıydı,
   * yani mekanizma önlemiyor, BYPASS EDİLİYORDU: pencere açıkken watcher
   * gözlemde beklerken bu worker aynı pozisyonu kapatıyordu.
   * Artık bu yol da `decideLiquidation`'dan geçer ve pencereyi paylaşır. */
  private liqStartedAt = 0;
  private liqObserveWindowMs = 0;
  private liqObservedIds = new Set<string>();
  private liqObserveSummaryTimer: ReturnType<typeof setTimeout> | null = null;

  private readonly POS_CHANGE_CHANNEL = 'activeMissions:change';
  private readonly EQUITY_UPDATE_CHANNEL = 'equity:update';

  constructor({ prisma, logger, publisher, subscriber }: Deps) {
    this.prisma = prisma;
    this.logger = logger;
    this.pub = publisher;
    this.sub = subscriber;
  }

  public async start() {
    if (this.started) return;
    this.started = true;
    this.logger.info('[ActiveMissionWorker] starting...');

    // Pencere, ilk fiyat tick'inden ÖNCE ve GRID_STREAM_ENABLED erken
    // dönüşünden ÖNCE açılır — likidasyon dalı `handlePriceUpdate` içinde
    // olduğu için pencere kaydı asla eksik kalmamalı.
    const win = beginObserveWindow();
    this.liqStartedAt = win.startedAt;
    this.liqObserveWindowMs = win.windowMs;
    if (this.liqObserveWindowMs > 0) {
      this.logger.warn(
        `[ActiveMissionWorker] SAFETY WINDOW ACTIVE — ilk ${this.liqObserveWindowMs}ms boyunca eşiği aşan pozisyonlar KAPATILMAZ, yalnız WOULD_LIQUIDATE olarak loglanır. Kapatmak için LIQUIDATION_OBSERVE_ONLY_MS=0. Deploy öncesi sayım: scripts/audit-underwater-positions.ts`,
      );
      this.liqObserveSummaryTimer = setTimeout(() => {
        this.logger.warn(
          `[ActiveMissionWorker] SAFETY WINDOW CLOSED — pencerede ${this.liqObservedIds.size} benzersiz pozisyon eşiği aştı; normal likidasyon başlıyor.`,
        );
        this.liqObservedIds.clear();
      }, this.liqObserveWindowMs);
      this.liqObserveSummaryTimer.unref?.();
    } else {
      this.logger.info(
        '[ActiveMissionWorker] safety window disabled (LIQUIDATION_OBSERVE_ONLY_MS=0)',
      );
    }

    await this.subscribeMissionChanges();
    await this.loadOpenMissions();
    if (!GRID_STREAM_ENABLED) {
      this.logger.warn('[ActiveMissionWorker] Grid stream disabled (GRID_STREAM_ENABLED=false)');
      return;
    }

    this.startPolling();

    process.once('SIGINT', () => this.stop());
    process.once('SIGTERM', () => this.stop());
  }

  public async stop() {
    if (!this.started) return;
    this.started = false;
    this.logger.info('[ActiveMissionWorker] stopping...');

    try {
      await this.unsubMissionChange?.();
    } catch {}
    this.unsubMissionChange = null;

    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }

    if (this.liqObserveSummaryTimer) {
      clearTimeout(this.liqObserveSummaryTimer);
      this.liqObserveSummaryTimer = null;
    }

    this.openMissions.clear();
    this.lastPnlByMission.clear();
    this.closingSet.clear();
    this.liqObservedIds.clear();

    this.logger.info('[ActiveMissionWorker] stopped.');
  }

  // --- Redis subscribe ---
  private async subscribeMissionChanges() {
    const handler = async (raw: string) => {
      let evt: PubSubEvent<ActiveMission> | null = null;
      try {
        evt = JSON.parse(raw) as PubSubEvent<ActiveMission>;
      } catch {
        return;
      }
      if (!evt?.type || !evt?.payload) return;
      // CANLI HATA DÜZELTMESİ — payload HAM JSON'du:
      //  (a) `deploymentIndex`/`baseEnergy` string geliyordu. Bu katman
      //      `upsertInCache` içindeki `decimalize()` sayesinde kısmen
      //      örtülüydü; `liquidation.watcher`'da hiç örtülü değildi ve orada
      //      `calculatePnL` `baseEnergy.times is not a function` fırlatıyordu.
      //  (b) `side` publish sınırında İSTEMCİ kelimesine çevrilmiş oluyor
      //      ("LONG"/"SHORT") ⇒ `side === 'ATTACK'` hiç tutmaz ⇒ pub/sub
      //      yolundan gelen HER pozisyon long matematiğiyle hesaplanıyordu:
      //      ATTACK pozisyonlarının canlı PnL'i ve LİKİDASYONU ters işaretli.
      //      (Boot'ta DB'den yüklenenler doğruydu — hata yalnız bu yolda.)
      // İkisi tek yerde kapanır: features/leverage/sanitize-side.ts
      const pos = hydratePubSubMission(evt.payload) as unknown as ActiveMission;

      if (evt.type === 'CREATED' || evt.type === 'UPDATED') {
        this.upsertInCache(pos);
      } else if (evt.type === 'CLOSED') {
        this.removeFromCache(pos);
      }
    };

    await this.sub.subscribe(this.POS_CHANGE_CHANNEL, handler);
    this.unsubMissionChange = async () => {
      await this.sub.unsubscribe(this.POS_CHANGE_CHANNEL, handler);
    };
    this.logger.info(`[ActiveMissionWorker] subscribed: ${this.POS_CHANGE_CHANNEL}`);
  }

  // --- DB bootstrap ---
  private async loadOpenMissions(): Promise<string[]> {
    this.logger.info('[ActiveMissionWorker] loading open positions...');
    this.openMissions.clear(); // sorgudan ÖNCE: yükleme sürerken gelen olay silinmesin
    const rows: ActiveMission[] = await this.prisma.activeMission.findMany({ where: { status: 'OPEN' } });
    const olaylaGelen = new Set(Array.from(this.openMissions.values()).flat().map(p => p.id));
    for (const pos of rows) {
      if (this.mezar.gomuluMu(pos.id) || olaylaGelen.has(pos.id)) continue; // olay satırdan yeni
      const sym = pos.symbol.toUpperCase();
      if (!this.openMissions.has(sym)) this.openMissions.set(sym, []);
      this.openMissions.get(sym)!.push(pos);
    }
    this.logger.info(`[ActiveMissionWorker] loaded ${rows.length} positions`);
    return Array.from(this.openMissions.keys());
  }

  // --- Grid Feed polling ---
  private startPolling() {
    this.logger.info(`[ActiveMissionWorker] polling started (${POLL_INTERVAL_MS}ms interval)`);
    this.pollTimer = setInterval(() => this.pollPrices(), POLL_INTERVAL_MS);
    this.pollTimer.unref?.();
  }

  private async pollPrices() {
    if (!this.started) return;

    // Liveness heartbeat — refreshed every poll cycle (TTL 10s). `/health`
    // reads this key to detect a dead worker process.
    this.pub
      .setEx(
        ACTIVE_MISSION_WORKER_HEARTBEAT_KEY,
        HEARTBEAT_TTL_SEC,
        Date.now().toString(),
      )
      .catch((err: unknown) =>
        this.logger.error('[ActiveMissionWorker] heartbeat failed', {
          err: String(err),
        }),
      );

    const symbols = Array.from(this.openMissions.keys());
    if (!symbols.length) {
      return;
    }

    for (const symbol of symbols) {
      try {
        /* UYDURMA FİYATLA KARAR YOK.
         *
         * `getCurrentPrice` Redis boşsa `FALLBACK_PRICES` döner (BTC 50.000)
         * ve bu worker bugüne kadar O SAYIYLA POZİSYON LİKİDE ETTİ —
         * `liquidation-price-source.ts` bunu zaten "likidasyon kararı için
         * ölümcül" diye yazıya geçirmişti. Bir stop-loss'u 50.000'den
         * tetiklemek aynı yalanın daha kötü sürümü olurdu.
         *
         * Künye `FALLBACK` ise o sembol için tick TAMAMEN atlanır: TP/SL yok,
         * likidasyon yok, `pcs:update` PnL yayını yok. Bu, likidasyon
         * davranışını da değiştirir ve BİLEREKtir — kimse uydurma fiyattan
         * likide olmaz (oyuncu lehine). Sembol başına bir kez `warn`. */
        const quoted = await getQuotedPrice(symbol);
        if (quoted.source === 'FALLBACK') {
          if (!this.staleWarned.has(symbol)) {
            this.staleWarned.add(symbol);
            this.logger.warn('[ActiveMissionWorker] price placeholder — tick skipped', {
              symbol,
              note: 'no liquidation, no TP/SL, no pcs:update while the feed is dark',
            });
          }
          continue;
        }
        this.staleWarned.delete(symbol);
        const mid = quoted.price;
        // FIX (audit MEDIUM): tick-başına INFO spam → debug seviyesine indirildi.
        this.logger.debug(`[ActiveMissionWorker] poll ${symbol} price=${mid.toFixed(2)}`);
        this.handlePriceUpdate(symbol, mid);
      } catch (e) {
        this.logger.error('[ActiveMissionWorker] pollPrices error', { symbol, err: String(e) });
      }
    }
  }

  // --- Cache ops ---
  private upsertInCache(pos: ActiveMission) {
    // `hydratePubSubMission` idempotenttir (Decimal olan alanı bozmaz, DB
    // enum'unu olduğu gibi bırakır) → ikinci kez çağırmak güvenli, ama
    // savunma katmanı olarak duruyor: bu metoda ileride DB dışı başka bir
    // yoldan payload girerse sözlük/Decimal yine normalize olur.
    const position = hydratePubSubMission(
      pos as unknown as Record<string, unknown>,
    ) as unknown as ActiveMission;
    // Kapanan pozisyon geri dirilmez: gecikmiş UPDATED/CREATED kapanışın üstüne yazamaz (kapanan-mezar.ts).
    if (position.status !== 'OPEN' || this.mezar.gomuluMu(position.id)) {
      this.removeFromCache(position);
      return;
    }
    const sym = position.symbol.toUpperCase();
    const list = (this.openMissions.get(sym) ?? []).filter(p => p.id !== position.id);
    list.push(position);
    this.openMissions.set(sym, list);
  }

  private removeFromCache(pos: ActiveMission) {
    this.mezar.gom(pos.id);
    this.lastPnlByMission.delete(pos.id);
    const sym = String(pos.symbol).toUpperCase();
    const cur = this.openMissions.get(sym);
    if (!cur) return;
    const next = cur.filter(p => p.id !== pos.id);
    if (next.length) {
      this.openMissions.set(sym, next);
    } else {
      this.openMissions.delete(sym);
    }
  }

  // --- Price handler ---
  private async handlePriceUpdate(symbol: string, mid: Decimal) {
    try {
      this.lastPriceBySymbol.set(symbol, mid);

      const positions = this.openMissions.get(symbol);
      if (!positions?.length) return;

      const affectedUsers = new Set<string>();

      for (const pos of positions) {
        const pnl = this.calculatePnL(pos, mid);
        // GÖSTERİM PnL'i = kapanışta ÖDENECEK tutar (harvest ile önceden
        // ödenmiş kâr düşülür). KARAR PnL'i (`pnl`) BRÜT kalır: likidasyon
        // eşiği teminatın giriş fiyatından kaybıyla ilgilidir; `settledP1x`
        // düşülseydi harvest edilmiş pozisyonlar ERKEN likide olurdu.
        const displayPnl = this.payable(pos, pnl);
        const changed = this.pnlChanged(pos.id, displayPnl);
        // FIX (audit MEDIUM): pozisyon-başına-tick INFO spam → debug.
        this.logger.debug(`[ActiveMissionWorker] pnl calc: pos=${pos.id.slice(0,8)} pnl=${pnl.toFixed(2)} changed=${changed}`);

        // 🔴 (2026-12-03, denetim V5) Pozisyon başına `pcs:update` yayını
        // BURADAN KALDIRILDI: 5 sn eski fiyatla hesaplanıyordu ve istemcinin
        // canlı sayısını ezecekti. Yayın artık `liquidation.watcher` içinde,
        // istemciye giden AYNI fiyat tikinden üretilir (`pnlGuncellemesi`).
        // `changed` yalnız equity projeksiyonunu tetikler.
        if (changed) {
          affectedUsers.add(pos.userId);
        }

        // TEK karar noktası — eşik (birleştirilmiş) + gözlem penceresi.
        // ÖNCESİ: `pnl.isNegative() && pnl.abs().gte(new Decimal(pos.baseEnergy))`
        // ham karşılaştırmasıydı: (a) watcher'ın 0,995 eşiğinden farklı bir
        // eşik, (b) gözlem penceresinden GEÇMEYEN ikinci bir kapatma yolu.
        const decision = decideLiquidation({
          pnl,
          baseEnergy: new Decimal(pos.baseEnergy),
          observerStartedAt: this.liqStartedAt,
          now: Date.now(),
          observeWindowMs: this.liqObserveWindowMs,
        });

        if (decision === 'OBSERVE_ONLY') {
          // `closingSet`'e EKLENMEZ: pencere kapanınca aynı pozisyon normal
          // yoldan tekrar değerlendirilir.
          if (!this.liqObservedIds.has(pos.id)) {
            this.liqObservedIds.add(pos.id);
            this.logger.warn('[ActiveMissionWorker] WOULD_LIQUIDATE (safety window)', {
              positionId: pos.id,
              symbol: pos.symbol,
              side: pos.side,
              entry: String(pos.deploymentIndex),
              price: mid.toString(),
              margin: String(pos.baseEnergy),
              pnl: pnl.toFixed(2),
              observedSoFar: this.liqObservedIds.size,
            });
          }
          continue;
        }

        if (decision === 'LIQUIDATE') {
          void this.safeClose(pos, mid, 'LIQUIDATION');
          continue;
        }

        /* TP/SL — YALNIZ 'HEALTHY' dalında, TEK karar noktasından
         * (`decideTpSl`). Ham karşılaştırma YASAK; öncelik gerekçesi
         * `tp-sl.decision.ts` başlığında. Watcher ile İKİSİ DE tetikleyebilir:
         * kazanan `closeActiveMission`'ın koşullu `updateMany`'si ile
         * belirlenir, kaybedenin transaction'ı geri alınır. İkisinin de
         * yaşaması kasıtlı — watcher canlı akışı, worker proxy çevrimini
         * görür; biri sessizleşirse stop yine uygulanır. */
        const tpsl = decideTpSl({
          side: pos.side,
          takeProfit: (pos as { takeProfit?: Decimal | null }).takeProfit ?? null,
          stopLoss: (pos as { stopLoss?: Decimal | null }).stopLoss ?? null,
          tickPrice: mid,
          pnlAtTick: pnl,
          positionId: pos.id,
        });
        if (tpsl.fire) {
          void this.safeClose(pos, mid, tpsl.closeReason);
        }
      }

      // aggregate projected balance for affected users
      if (affectedUsers.size) {
        affectedUsers.forEach(uid => {
          this.publishProjected(uid).catch(err =>
            this.logger.error('equity.update.publish_failed', { userId: uid, err: String(err) }),
          );
        });
      }
    } catch (e) {
      this.logger.error('[ActiveMissionWorker] handlePriceMessage error', e);
    }
  }

  // --- Helpers ---
  private pnlChanged(id: string, pnl: Decimal) {
    const next = pnl.toFixed(2);
    const prev = this.lastPnlByMission.get(id);
    if (prev === next) return false;
    this.lastPnlByMission.set(id, next);
    return true;
  }

  private async safeClose(pos: ActiveMission, price: Decimal, reason: ActiveMissionCloseReason) {
    if (this.closingSet.has(pos.id)) return;
    this.closingSet.add(pos.id);
    try {
      await closeActiveMission({
        positionId: pos.id,
        userId: (pos as any).userId,
        closePrice: price.toString(),
        closeReason: reason,
      });
      this.removeFromCache(pos);
      // LİKİDASYON push'u artık `closeActiveMission` İÇİNDE (denetim V12):
      // burada yalnız worker kazanınca gidiyordu, yarışı çoğunlukla ≈500 ms'lik
      // `liquidation.watcher` kazanıyor ve push atmıyordu → likidasyon sessiz.
    } catch (e) {
      // Yarışı kaybetmek BEKLENEN sonuçtur (watcher aynı pozisyonu kapattı);
      // `error` seviyesine basmak gerçek hataları gürültüde boğar.
      if (e instanceof HttpError && e.code === 'POSITION_STATE_CHANGED') {
        this.removeFromCache(pos);
        this.logger.info('tpsl.close.lost_race', { positionId: pos.id, reason, worker: true });
      } else {
        this.logger.error(`[ActiveMissionWorker] closeActiveMission failed ${pos.id}`, e);
      }
    } finally {
      const timer = setTimeout(() => this.closingSet.delete(pos.id), 5000);
      timer.unref?.();
    }
  }

  /** Harvest ile önceden ödenmiş kâr düşülmüş PnL — yalnız GÖSTERİM içindir. */
  private payable(pos: ActiveMission, grossPnl: Decimal): Decimal {
    const settled = (pos as { settledP1x?: Decimal | string | null }).settledP1x;
    if (settled == null) return grossPnl;
    try {
      return grossPnl.minus(new Decimal(settled as string));
    } catch {
      return grossPnl;
    }
  }

  private calculatePnL(pos: ActiveMission, mid: Decimal): Decimal {
    try {
      return calcPnL(pos, mid);
    } catch (e) {
      this.logger.error('[ActiveMissionWorker] calculatePnL failed', { id: pos.id, err: String(e) });
      return new Decimal(0);
    }
  }

  // `decimalize`/`normalize` kaldırıldı: ikisi de yarım işti (biri hiç
  // çağrılmıyordu, çağrılan diğeri Decimal'i ve side sözlüğünü atlıyordu).
  // Tek doğru dönüşüm: `hydratePubSubMission` (sanitize-side.ts).

  private async publishProjected(userId: string) {
    // collect all open positions for this user
    const userPositions: ActiveMission[] = [];
    for (const list of this.openMissions.values()) {
      for (const p of list) {
        if (p.userId === userId) userPositions.push(p);
      }
    }

    // fetch memoryCore
    const memoryCore = await this.prisma.memoryCore.findUnique({
      where: { userId },
      include: { poolBalances: true },
    });
    if (!memoryCore) return;

    let unrealized = new Decimal(0);
    let totalMargin = new Decimal(0);
    for (const pos of userPositions) {
      const price = this.lastPriceBySymbol.get(pos.symbol.toUpperCase());
      if (!price) continue;
      const pnl = this.payable(pos, this.calculatePnL(pos, price));
      unrealized = unrealized.plus(pnl);
      totalMargin = totalMargin.plus(new Decimal(pos.baseEnergy));
    }

    const balanceP1x = memoryCore.poolBalances.reduce(
      (sum: Decimal, pb: { p1xBalance: Decimal }) => sum.plus(pb.p1xBalance),
      new Decimal(0),
    );
    const reservedP1x = memoryCore.poolBalances.reduce(
      (sum: Decimal, pb: { p1xReserved: Decimal }) => sum.plus(pb.p1xReserved),
      new Decimal(0),
    );
    const projected = balanceP1x.plus(totalMargin).plus(unrealized);

    const next = projected.toFixed(2);
    const prev = this.lastProjectedByUser.get(userId);
    if (prev === next) return;
    this.lastProjectedByUser.set(userId, next);

    const payload = {
      userId,
      balanceP1x: balanceP1x.toFixed(2),
      reservedP1x: reservedP1x.toFixed(2),
      baseEnergy: totalMargin.toFixed(2),
      pendingCraftP1x: unrealized.toFixed(2),
      projectedP1x: next,
    };

    const evt: PubSubEvent<typeof payload> = {
      version: 'v1',
      type: 'EQUITY_UPDATE',
      payload,
      meta: { ts: new Date().toISOString(), source: 'position-worker' },
    };

    await this.pub.publish(this.EQUITY_UPDATE_CHANNEL, JSON.stringify(evt));
  }
}
