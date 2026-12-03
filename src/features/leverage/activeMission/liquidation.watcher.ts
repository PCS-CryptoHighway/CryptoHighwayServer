import {
  ActiveMission,
  ActiveMissionCloseReason,
  ActiveMissionStatus,
} from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../../../core/config/db';
import logger from '../../../core/config/logger';
import { publisher, PubSubEvent, subscriber } from '../../../core/config/redis';
import { calculatePnL } from '../../../utils/p1xelScore';
import { closeActiveMission } from './activeMission.service';
import { hydratePubSubMission } from '../sanitize-side';
import {
  beginObserveWindow,
  decideLiquidation,
} from './liquidation.safety';
import { decideTpSl } from './tp-sl.decision';
import { KapananMezar } from './kapanan-mezar';
import { HttpError } from '../../../core/types/error';

const POS_CHANGE_CHANNEL = 'activeMissions:change';
const PRICE_UPDATE_CHANNEL = 'market:price_update';
/** `wssOnline` bu kanalı istemciye `pnlUpdate` çerçevesi olarak iletir. */
export const PNL_UPDATE_CHANNEL = 'pcs:update';

/**
 * POZİSYON PnL YAYINI — istemcinin gördüğü fiyat TİKİYLE AYNI fiyattan
 * (2026-12-03, ISLEM-CANLI-VERI-DENETIMI V5).
 *
 * 🔴 KUSUR: `activeMission.worker` 5 sn'lik yoklamasıyla `{positionId, userId,
 * pcs}` yayınlıyordu; iOS (1.3) ve RN istemcisi alanı `pnl` adıyla bekliyor →
 * `try?` çözümü SESSİZCE düşüyordu, olay hiç ulaşmıyordu. Anahtarı düzeltip
 * öyle bırakmak YENİ bir titreme doğururdu: 5 sn eski fiyatlı sayı, istemcinin
 * her tikte kendi hesapladığı canlı sayıyı ezerdi.
 *
 * ÇÖZÜM: yayın, istemciye giden AYNI `market:price_update` mesajından burada
 * üretilir — istemci o tikten hesapladığı sayıyı, sunucu da aynı tikten
 * hesapladığını yollar. Worker'ın 5 sn'lik `pcs:update` yayını kaldırıldı.
 *
 * SÖZLEŞME (add-only): `pcs` korunur (2.0/eski okuyucu), `pnl` eklenir (aynı
 * değer — iOS `PnlUpdatePayload.pnl: String`), `price` = hesabın tik fiyatı.
 * Değer = kapanışta ÖDENECEK tutar (`calculatePnL − settledP1x`), worker'ın
 * gösterim kuralıyla birebir. Yalnız 2 haneli değer DEĞİŞTİYSE yayınlanır.
 */
export const pnlGuncellemesi = (
  pos: Pick<ActiveMission, 'id' | 'userId'> & { settledP1x?: Decimal | null },
  grossPnl: Decimal,
  price: Decimal,
) => {
  const deger = grossPnl.minus(pos.settledP1x ?? new Decimal(0)).toFixed(2);
  return {
    positionId: pos.id,
    userId: pos.userId,
    pcs: deger,
    pnl: deger,
    price: price.toString(),
  };
};

export const LIQUIDATION_WATCHER_HEARTBEAT_KEY =
  'health:heartbeat:liquidationWatcher';
const HEARTBEAT_TTL_SEC = 10;

const QUOTE_SUFFIXES = ['USDT', 'USD', 'P1X'] as const;

function baseOf(symbol: string): string | null {
  const sym = symbol.toUpperCase();
  for (const q of QUOTE_SUFFIXES) {
    if (sym.endsWith(q)) return sym.slice(0, -q.length);
  }
  return null;
}

class LiquidationWatcher {
  private started = false;
  private byBase = new Map<string, ActiveMission[]>();
  private closing = new Set<string>();
  /** Son yayınlanan PnL (2 hane) — değişmeyen değer tekrar yayınlanmaz. */
  private lastPushedPnl = new Map<string, string>();
  private mezar = new KapananMezar();

  /* ── GÜVENLİK PENCERESİ (bkz. liquidation.safety.ts) ─────────────────────
   * `hydratePubSubMission` düzeltmesi, pub/sub yolundan gelip bugüne kadar
   * HİÇ likidasyon kontrolü görmemiş pozisyonları ilk tick'te topluca
   * likide ederdi. Boot'tan sonraki ilk pencerede eşiği aşanlar yalnız
   * LOGLANIR. Kural ve gerekçe tek dosyada: `liquidation.safety.ts`. */
  private startedAt = 0;
  private observeWindowMs = 0;
  private observedIds = new Set<string>();
  private observeSummaryTimer: NodeJS.Timeout | null = null;

  async start() {
    if (this.started) return;
    this.started = true;
    // Süreçteki TEK pencere (bkz. liquidation.safety.beginObserveWindow).
    // `activeMission.worker` da aynı fonksiyonu çağırır — aynı süreçte aynı
    // pencere, ayrı süreçte aynı kural ve aynı süre.
    const win = beginObserveWindow();
    this.startedAt = win.startedAt;
    this.observeWindowMs = win.windowMs;

    // ÖNCE abone, SONRA yükle: ikisi arasında açılan ya da kapanan pozisyon kaybolmaz.
    await subscriber.subscribe(POS_CHANGE_CHANNEL, raw =>
      this.onMissionChange(raw),
    );
    await this.loadOpenMissions();
    await subscriber.subscribe(PRICE_UPDATE_CHANNEL, raw =>
      this.onPriceUpdate(raw),
    );

    logger.info(
      `[LiquidationWatcher] started — tracking ${this.totalCount()} open positions across ${this.byBase.size} base symbols`,
    );

    if (this.observeWindowMs > 0) {
      logger.warn(
        `[LiquidationWatcher] SAFETY WINDOW ACTIVE — ilk ${this.observeWindowMs}ms boyunca eşiği aşan pozisyonlar KAPATILMAZ, yalnız WOULD_LIQUIDATE olarak loglanır. Kapatmak için LIQUIDATION_OBSERVE_ONLY_MS=0. Deploy öncesi sayım: scripts/audit-underwater-positions.ts`,
      );
      this.observeSummaryTimer = setTimeout(() => {
        logger.warn(
          `[LiquidationWatcher] SAFETY WINDOW CLOSED — pencerede ${this.observedIds.size} benzersiz pozisyon eşiği aştı; normal likidasyon başlıyor.`,
        );
        this.observedIds.clear();
      }, this.observeWindowMs);
      this.observeSummaryTimer.unref?.();
    } else {
      logger.info('[LiquidationWatcher] safety window disabled (LIQUIDATION_OBSERVE_ONLY_MS=0)');
    }
  }

  /**
   * AÇIK POZİSYONLARIN TAMAMINI BELLEĞE ALIR — ve bu BİLEREK sınırsızdır.
   *
   * ─────────────────────────────────────────────────────────────────────
   * KAPASİTE DENETİMİ (2026-08-17, plan §1A "N-kullanıcı maliyeti")
   *
   * Yapı SAĞLAM: bu sorgu süreç ömründe **BİR KEZ** koşar (`start()`),
   * sonrasında harita `POS_CHANGE_CHANNEL` pub/sub'ıyla artımlı güncellenir.
   * Fiyat tıkında **DB'ye gidilmez** — yalnız bellekteki harita gezilir.
   * Yani maliyet kullanıcı sayısıyla DOĞRUSAL DEĞİL; tık başına iş yalnız
   * o sembolün açık pozisyonlarıdır ve fiyat akışı ~30 sn'de bir.
   *
   * ⚠ `take` EKLENMEDİ — VE EKLENMEYECEK. Refleks "sayfalama" burada bir
   * GÜVENLİK DEĞİL, PARA HATASI olurdu: tavanın ötesindeki pozisyon hiç
   * izlenmez, su altına girdiğinde likide edilmez. Likidasyon izleyicisinde
   * sessiz tavan = sessiz kayıp ([[feedback-money-in]] · "sessiz tavan
   * yasağı").
   *
   * Doğru önlem sınırlamak değil GÖRÜNÜR KILMAK: yüklenen sayı boot'ta
   * loglanır ki büyüme operatörün gözünde olsun. Bugünkü ölçüm (prod,
   * 2026-08-17): **1 açık pozisyon** (toplam 534) — eşiğin çok altında.
   * Gerçek sınır bellek: satır başına ~0,5 KB kabaca; 100k açık pozisyon
   * ≈ 50 MB + Prisma yükü. O rakama yaklaşıldığında çözüm sayfalama değil,
   * izleyicinin sembol bazında BÖLÜNMESİDİR (her süreç bir sembol kümesi).
   */
  private async loadOpenMissions() {
    this.byBase.clear(); // sorgudan ÖNCE: yükleme sürerken gelen olay silinmesin
    const rows = await prisma.activeMission.findMany({
      where: { status: ActiveMissionStatus.OPEN },
    });
    const olaylaGelen = new Set(Array.from(this.byBase.values()).flat().map(p => p.id));
    // 🔴 SESSİZ DÜŞÜM NÖBETÇİSİ (2026-08-17). Aşağıdaki `continue`, sembolü
    // çözülemeyen pozisyonu haritaya HİÇ ALMAZ — yani o pozisyon bir daha
    // izlenmez ve su altına girse bile LİKİDE EDİLMEZ. Bu sessiz bir para
    // kaybıdır ve bugüne dek hiçbir yerde sayılmıyordu.
    //
    // "started — tracking N" logu ZATEN vardı ama TEK BAŞINA yanıltıcı:
    // yalnız haritaya GİRENİ sayıyor. Nöbetçi iki sayının FARKIDIR.
    let atlanan = 0;
    for (const pos of rows) {
      const base = baseOf(pos.symbol);
      if (!base) {
        atlanan++;
        continue;
      }
      if (this.mezar.gomuluMu(pos.id) || olaylaGelen.has(pos.id)) continue; // olay satırdan yeni
      const list = this.byBase.get(base) ?? [];
      list.push(pos);
      this.byBase.set(base, list);
    }
    // Sessiz tavan yasağının kardeşi: sessiz BÜYÜME de, sessiz DÜŞÜM de yasak.
    logger.info('[LiquidationWatcher] açık pozisyon yüklendi', {
      yuklenen: rows.length,
      izlenen: rows.length - atlanan,
      atlanan,
    });
    if (atlanan > 0) {
      logger.error(
        '[LiquidationWatcher] 🔴 SEMBOLÜ ÇÖZÜLEMEYEN POZİSYON İZLENMİYOR — su altına girse LİKİDE EDİLMEZ',
        { atlanan, ornekSymbol: rows.find(r => !baseOf(r.symbol))?.symbol },
      );
    }
  }

  private onMissionChange(raw: string) {
    let evt: PubSubEvent<ActiveMission> | null = null;
    try {
      evt = JSON.parse(raw) as PubSubEvent<ActiveMission>;
    } catch {
      return;
    }
    if (!evt?.type || !evt?.payload) return;
    // CANLI HATA DÜZELTMESİ — `activeMission.worker` ile aynı kök: HAM payload
    // doğrudan `byBase`'e giriyordu, aşağıdaki `calculatePnL(pos, price)`
    // `baseEnergy.times is not a function` fırlatıyor, catch `continue`
    // ediyordu ⇒ pub/sub yolundan gelen pozisyonlar HİÇ likidasyon kontrolü
    // görmüyordu. `side` de istemci kelimesine çevrilmiş geliyordu (bkz.
    // hydratePubSubMission) — Decimal'i tek başına düzeltmek likidasyonu ters
    // matematikle çalıştırırdı.
    const pos = hydratePubSubMission(
      evt.payload as unknown as Record<string, unknown>,
    ) as unknown as ActiveMission;
    const base = baseOf(pos.symbol ?? '');
    if (!base) return;
    if (evt.type === 'CLOSED' || pos.status === ActiveMissionStatus.CLOSED) {
      this.kapandi(pos);
      return;
    }

    const cur = this.byBase.get(base) ?? [];
    const without = cur.filter(p => p.id !== pos.id);

    if (
      (evt.type === 'CREATED' || evt.type === 'UPDATED') &&
      pos.status === ActiveMissionStatus.OPEN &&
      !this.mezar.gomuluMu(pos.id)
    ) {
      without.push(pos);
    }

    if (without.length) this.byBase.set(base, without);
    else this.byBase.delete(base);
  }

  /** Pozisyon artık açık değil: izlemeden düşer, gecikmiş bir yayın onu geri getiremez. */
  private kapandi(pos: Pick<ActiveMission, 'id' | 'symbol'>) {
    this.mezar.gom(pos.id);
    this.lastPushedPnl.delete(pos.id);
    const base = baseOf(pos.symbol);
    if (!base) return;
    const kalan = (this.byBase.get(base) ?? []).filter(p => p.id !== pos.id);
    if (kalan.length) this.byBase.set(base, kalan);
    else this.byBase.delete(base);
  }

  /**
   * Gösterim yayını — likidasyon/TP-SL kararını ASLA durduramaz. Senkron bir
   * fırlatma (kapalı istemci, bozuk mock) burada yutulur; aksi hâlde aynı
   * tikteki stop/likidasyon değerlendirmesi hiç koşmazdı (ilk sürümde
   * `tests/tpsl/tpsl.trigger.test.ts` tam olarak bunu yakaladı).
   */
  private pushPnl(pos: ActiveMission, grossPnl: Decimal, price: Decimal, ts: string) {
    try {
      const payload = pnlGuncellemesi(pos, grossPnl, price);
      if (this.lastPushedPnl.get(pos.id) === payload.pnl) return;
      this.lastPushedPnl.set(pos.id, payload.pnl);
      publisher
        .publish(
          PNL_UPDATE_CHANNEL,
          JSON.stringify({
            version: 'v1',
            type: 'PNL_UPDATE',
            payload,
            meta: { ts, source: 'liquidation-watcher' },
          }),
        )
        .catch(err =>
          logger.error('pnl.update.publish_failed', { positionId: pos.id, err: String(err) }),
        );
    } catch (err) {
      logger.error('pnl.update.publish_failed', { positionId: pos.id, err: String(err) });
    }
  }

  private async onPriceUpdate(raw: string) {
    // Heartbeat first — proves watcher is consuming the price stream.
    publisher
      .setEx(
        LIQUIDATION_WATCHER_HEARTBEAT_KEY,
        HEARTBEAT_TTL_SEC,
        Date.now().toString(),
      )
      .catch(err =>
        logger.error('[LiquidationWatcher] heartbeat failed', {
          err: String(err),
        }),
      );

    let evt: PubSubEvent<{ prices: Record<string, number> }> | null = null;
    try {
      evt = JSON.parse(raw) as PubSubEvent<{ prices: Record<string, number> }>;
    } catch {
      return;
    }
    const prices = evt?.payload?.prices;
    if (!prices) return;
    const ts = new Date().toISOString();

    for (const [baseRaw, priceNum] of Object.entries(prices)) {
      const base = baseRaw.toUpperCase();
      const positions = this.byBase.get(base);
      if (!positions?.length) continue;
      if (!Number.isFinite(priceNum) || priceNum <= 0) continue;
      const price = new Decimal(priceNum);

      for (const pos of positions) {
        if (this.closing.has(pos.id)) continue;
        let pnl: Decimal;
        try {
          pnl = calculatePnL(pos, price);
        } catch (err) {
          logger.error('[LiquidationWatcher] pnl calc failed', {
            positionId: pos.id,
            err: String(err),
          });
          continue;
        }
        // İstemciye giden AYNI tikten PnL yayını (kararı etkilemez).
        this.pushPnl(pos, pnl, price, ts);
        // Eşik kuralı (BİRLEŞTİRİLMİŞ tek eşik = teminatın tamamı; gerekçe
        // liquidation.safety.ts başlığında) + boot güvenlik penceresi TEK
        // karar noktasında. Ham karşılaştırma YASAK — `activeMission.worker`
        // yıllarca kendi ham eşiğini taşıdığı için iki farklı eşik oluştu.
        const decision = decideLiquidation({
          pnl,
          baseEnergy: new Decimal(pos.baseEnergy),
          observerStartedAt: this.startedAt,
          now: Date.now(),
          observeWindowMs: this.observeWindowMs,
        });
        if (decision === 'OBSERVE_ONLY') {
          // `closing` set'ine EKLENMEZ: pencere kapandığında aynı pozisyon
          // normal yoldan tekrar değerlendirilir.
          if (!this.observedIds.has(pos.id)) {
            this.observedIds.add(pos.id);
            logger.warn('[LiquidationWatcher] WOULD_LIQUIDATE (safety window)', {
              positionId: pos.id,
              symbol: pos.symbol,
              side: pos.side,
              entry: String(pos.deploymentIndex),
              price: price.toString(),
              margin: String(pos.baseEnergy),
              pnl: pnl.toFixed(2),
              observedSoFar: this.observedIds.size,
            });
          }
          continue;
        }

        if (decision === 'LIQUIDATE') {
          this.closing.add(pos.id);
          void this.safeClose(pos, price, ActiveMissionCloseReason.LIQUIDATION);
          continue;
        }

        /* TP/SL — YALNIZ 'HEALTHY' dalında. Sıra kasıtlı ve gerekçesi
         * `tp-sl.decision.ts` başlığında: LIQUIDATE önce (tavan yalnız
         * LIQUIDATION'a uygulanır), OBSERVE_ONLY de susturur (pencere
         * bypass edilemez). Ham karşılaştırma YOK — tek karar noktası. */
        const tpsl = decideTpSl({
          side: pos.side,
          takeProfit: (pos as { takeProfit?: Decimal | null }).takeProfit ?? null,
          stopLoss: (pos as { stopLoss?: Decimal | null }).stopLoss ?? null,
          tickPrice: price,
          pnlAtTick: pnl,
          positionId: pos.id,
        });
        if (tpsl.fire) {
          this.closing.add(pos.id);
          void this.safeClose(pos, price, tpsl.closeReason);
        }
      }
    }
  }

  private async safeClose(
    pos: ActiveMission,
    price: Decimal,
    reason: ActiveMissionCloseReason,
  ) {
    try {
      const kapanan = await closeActiveMission({
        positionId: pos.id,
        userId: pos.userId,
        closePrice: price.toString(),
        closeReason: reason,
      });
      this.kapandi(pos);
      // `null` = veritabanında açık değil: bu çağrı hiçbir şey kapatmadı, kapattı diye de yazmaz.
      if (kapanan) {
        logger.warn(
          `[LiquidationWatcher] ${reason} ${pos.id.slice(0, 8)} ${pos.symbol} @ ${price.toFixed(2)}`,
        );
      }
    } catch (err) {
      // Yarışı KAYBETMEK beklenen ve SAĞLIKLI bir sonuçtur: aynı pozisyonu
      // worker da değerlendiriyor, kazanan `updateMany`'nin koşullu where'i
      // ile belirlenir ve kaybedenin transaction'ı (yatırdığı para dâhil)
      // geri alınır. Bunu `error` diye basmak gerçek hataları gürültüde boğar.
      if (err instanceof HttpError && err.code === 'POSITION_STATE_CHANGED') {
        this.kapandi(pos);
        logger.info('tpsl.close.lost_race', {
          positionId: pos.id,
          reason,
          watcher: true,
        });
      } else {
        logger.error('[LiquidationWatcher] close failed', {
          positionId: pos.id,
          reason,
          err: String(err),
        });
      }
    } finally {
      const t = setTimeout(() => this.closing.delete(pos.id), 5000);
      t.unref?.();
    }
  }

  private totalCount() {
    let n = 0;
    this.byBase.forEach(list => {
      n += list.length;
    });
    return n;
  }
}

export const liquidationWatcher = new LiquidationWatcher();
export const startLiquidationWatcher = () => liquidationWatcher.start();
