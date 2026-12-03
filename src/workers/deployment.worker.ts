// src/workers/OrderWorker.ts — Grid Feed (CoinGecko) polling
import { Decimal } from '@prisma/client/runtime/library';
import { NotificationTopic, Deployment } from '@prisma/client';
import { PubSubEvent } from '../core/config/redis';
import { sendNotificationEvent } from '../features/notification/notification.queue';
import { fiyatYerel, sembolKisa } from '../features/notification/bildirim-bicimi';
// Bkz. deployment.service.ts — korumasız `getCurrentPrice` bu dosyadan da çıktı.
import { getQuotedPrice } from '../features/leverage/data-provider/grid-feed.service';
import {
  getReforgeTrialGrantForFill,
  consumeReforgeTrialUseTx,
} from '../features/trial/trial.service';
import { tickQuest } from '../features/quest/quest.service';
import {
  hydratePubSubOrder,
  directionTitle,
  orderDictionary,
  shouldFillLimitOrder,
  withSideFields,
} from '../features/leverage/sanitize-side';

/**
 * 🔴 (2026-12-03, ISLEM-CANLI-VERI-DENETIMI V3) Eskiden tek bağımlılık
 * `createActiveMissionWithEvent` idi ve KENDİ transaction'ını açıyordu: emir
 * FILLED bir işlemde commit ediliyor, pozisyon AYRI işlemde açılıyordu. İkinci
 * adım düşerse (DB hıçkırığı, süreç ölümü, doğrulama hatası) emir FILLED,
 * pozisyon YOK, rezerve edilmiş P1X sonsuza dek kilitli kalıyordu — FILLED emir
 * iptal edilemez. Artık pozisyon açan fonksiyon dolum transaction'ının `tx`'ini
 * ALIR (`createPosition(data, tx)`); yayın commit'ten SONRA yapılır.
 */
type Deps = {
  prisma: any;
  logger: any;
  publisher: any;
  subscriber: any;
  /** Pozisyonu VERİLEN transaction içinde açar (rezervden çeker + satırı yazar). */
  createPosition: (data: any, tx: any) => Promise<any>;
  /** `activeMissions:change CREATED` yayını — yalnız commit'ten sonra. */
  publishPositionCreated: (position: any) => void;
};

const GRID_STREAM_ENABLED = process.env.GRID_STREAM_ENABLED !== 'false';
const POLL_INTERVAL_MS = Number(process.env.GRID_POLL_INTERVAL_MS || 5000);

export class DeploymentWorker {
  private prisma;
  private logger;
  private pub;
  private sub;
  private started = false;
  private pollTimer: ReturnType<typeof setInterval> | null = null;

  private readonly ORD_CHANGE_CHANNEL = 'orders:change';

  private pendingBySymbol = new Map<string, Deployment[]>();
  private fillingSet = new Set<string>();

  private unsubOrdersChange: (() => Promise<void>) | null = null;

  private createPosition: Deps['createPosition'];
  private publishPositionCreated: Deps['publishPositionCreated'];

  constructor(deps: Deps) {
    this.prisma = deps.prisma;
    this.logger = deps.logger;
    this.pub = deps.publisher;
    this.sub = deps.subscriber;
    this.createPosition = deps.createPosition;
    this.publishPositionCreated = deps.publishPositionCreated;
  }

  public async start() {
    if (this.started) return;
    this.started = true;
    this.logger.info('[DeploymentWorker] starting...');

    await this.subscribeOrderChanges();
    await this.loadPendingLimitOrders();
    if (!GRID_STREAM_ENABLED) {
      this.logger.warn('[DeploymentWorker] Grid stream disabled (GRID_STREAM_ENABLED=false)');
      return;
    }

    this.startPolling();

    process.once('SIGINT', () => this.stop());
    process.once('SIGTERM', () => this.stop());
  }

  public async stop() {
    if (!this.started) return;
    this.started = false;
    this.logger.info('[DeploymentWorker] stopping...');

    try {
      await this.unsubOrdersChange?.();
    } catch {}
    this.unsubOrdersChange = null;

    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }

    this.pendingBySymbol.clear();
    this.fillingSet.clear();

    this.logger.info('[DeploymentWorker] stopped.');
  }

  private async subscribeOrderChanges() {
    const handler = async (raw: string) => {
      let evt: PubSubEvent<Deployment> | null = null;
      try {
        evt = JSON.parse(raw) as PubSubEvent<Deployment>;
      } catch {
        return;
      }
      if (!evt?.payload) return;

      // Payload yayın sınırında İSTEMCİ sözlüğüne çevrilmiş geliyor
      // (`withSideFields` → `side` = "LONG"/"SHORT"). Ham hâliyle cache'e
      // konursa dolum kuralı `side === 'ATTACK'` ile HİÇ tutmaz ve taze limit
      // emirleri ters yönde/anında dolar; dolduğunda da pozisyon açan çağrı
      // `nativeEnum` reddiyle patlar. DB'den yüklenen hâle eşitle:
      const ord = hydratePubSubOrder(
        evt.payload as unknown as Record<string, unknown>,
      ) as unknown as Deployment;
      const sym = String(ord.symbol).toUpperCase();
      const cur = this.pendingBySymbol.get(sym) ?? [];
      const filtered = cur.filter(o => o.id !== ord.id);

      const isPendingLimit = ord.status === 'PENDING' && ord.type === 'LIMIT' && !!ord.price;

      if (evt.type === 'CANCELED' || !isPendingLimit) {
        if (filtered.length) this.pendingBySymbol.set(sym, filtered);
        else {
          this.pendingBySymbol.delete(sym);
        }
      } else {
        filtered.push(ord);
        this.pendingBySymbol.set(sym, filtered);
      }
    };

    await this.sub.subscribe(this.ORD_CHANGE_CHANNEL, handler);
    this.unsubOrdersChange = async () => {
      await this.sub.unsubscribe(this.ORD_CHANGE_CHANNEL, handler);
    };
    this.logger.info(`[DeploymentWorker] subscribed: ${this.ORD_CHANGE_CHANNEL}`);
  }

  private async loadPendingLimitOrders(): Promise<string[]> {
    this.logger.info('[DeploymentWorker] loading pending limit orders...');
    const rows: Deployment[] = await this.prisma.deployment.findMany({
      where: { status: 'PENDING', type: 'LIMIT', price: { not: null } },
      select: {
        id: true,
        userId: true,
        symbol: true,
        side: true,
        type: true,
        price: true,
        powerMultiplier: true,
        mode: true,
        baseEnergy: true,
        fee: true,
        status: true,
        // SÖZLÜK İŞARETİ — dolum yönü buna bağlı. Seçilmezse `orderDictionary`
        // her emre 'V1' der ve V2 istemcisinin Long limiti (piyasanın altında)
        // ANINDA dolar. Kaçış kapısını CANLI tutan satır budur.
        sideSemantics: true,
      },
    });

    this.pendingBySymbol.clear();
    for (const o of rows) {
      const sym = String(o.symbol).toUpperCase();
      if (!this.pendingBySymbol.has(sym)) this.pendingBySymbol.set(sym, []);
      this.pendingBySymbol.get(sym)!.push(o);
    }
    const symbols = Array.from(this.pendingBySymbol.keys());
    this.logger.info(
      `[DeploymentWorker] loaded ${rows.length} pending limit orders across ${symbols.length} symbols`,
    );
    return symbols;
  }

  private startPolling() {
    this.logger.info(`[DeploymentWorker] polling started (${POLL_INTERVAL_MS}ms interval)`);
    this.pollTimer = setInterval(() => this.pollPrices(), POLL_INTERVAL_MS);
    this.pollTimer.unref?.();
  }

  private async pollPrices() {
    if (!this.started) return;
    const symbols = Array.from(this.pendingBySymbol.keys());
    if (!symbols.length) return;

    for (const symbol of symbols) {
      try {
        // Aynı kalkan (bkz. deployment.service.ts): besleme karardığında
        // LIMIT emirleri UYDURMA fiyata karşı değerlendirilip dolduruluyordu.
        // FALLBACK'te o sembol ATLANIR — `activeMission.worker.ts:234-243`
        // ile birebir aynı davranış (kimse yer tutucu fiyattan dolmaz).
        const quoted = await getQuotedPrice(symbol);
        if (quoted.source === 'FALLBACK') continue;
        const mid = quoted.price;
        const list = this.pendingBySymbol.get(symbol);
        if (!list?.length) continue;

        for (const ord of [...list]) {
          if (this.fillingSet.has(ord.id)) continue;
          if (ord.type !== 'LIMIT' || ord.status !== 'PENDING' || !ord.price) continue;

          const limit = new Decimal(ord.price);

          // Dolum yönü emrin DB enum'una değil, o emri AÇAN İSTEMCİNİN
          // sözlüğüne bağlı (aynı enum iki istemcide zıt niyet demek). Bu
          // yüzden kural emrin kalıcı işaretinden okunur, zamandan DEĞİL:
          // eski istemci kesim anından sonra da emir açar, zaman kapısı o
          // emirleri ters yönde doldururdu.
          //
          // `sideSemantics` kolonu VAR (`schema.prisma` Deployment.sideSemantics,
          // `0_baseline/migration.sql`; yukarıdaki select :157'de seçiliyor).
          // NULL satır ⇒ 'V1' (eski dolum kuralı), 'V2' ⇒ yeni sözlük — yorum
          // 2026-09-04'e kadar "kolon henüz yok" diyordu; kod hiç öyle değildi.
          // Kural tek yerde: features/leverage/sanitize-side.ts.
          if (
            !shouldFillLimitOrder({
              side: ord.side,
              dictionary: orderDictionary(ord),
              mid,
              limit,
            })
          )
            continue;

          await this.fillOrderAndOpenPosition(ord, mid);
        }
      } catch (e) {
        this.logger.error('[DeploymentWorker] pollPrices error', { symbol, err: String(e) });
      }
    }
  }

  private async fillOrderAndOpenPosition(ord: Deployment, filled: Decimal) {
    if (this.fillingSet.has(ord.id)) return;
    this.fillingSet.add(ord.id);

    try {
      // REFORGE TRIAL — doğrulayıcı fix'i: LIMIT order'ın trial hakkı CREATE'te
      // değil FILL anında düşer (iptal, hakkı sessizce yakmaz — dürüst pencere).
      // Flag kapalıysa getReforgeTrialGrantForFill null döner → sıfır iz.
      let trialCarried = false;
      let trialConsumed = false;
      let realLeverage = ord.powerMultiplier;
      try {
        const trialGrant = await getReforgeTrialGrantForFill(ord.userId);
        if (trialGrant) {
          const equipped = await this.prisma.userItemEquipment.findFirst({
            where: {
              userId: ord.userId,
              gameSlug: 'crypto',
              userItem: { item: { itemCode: 'KEYBOARD' } },
            },
            select: { userItem: { select: { level: true } } },
          });
          // deployment.resolveKeyboardMultiplier ile hizalı (MAX 11010 → ≤11011x);
          // klavye takılı değilse 1x taban (fill reddedilmez — mevcut davranış).
          realLeverage =
            equipped?.userItem?.level != null
              ? Math.min(equipped.userItem.level, 11010) + 1
              : 1;
          // Order gerçek klavyenin üstünde güç taşıyorsa bunu yalnız trial
          // meşrulaştırır → fill anında koşullu consume (ya da güce düşüş).
          trialCarried = ord.powerMultiplier > realLeverage;
        }
      } catch (e) {
        this.logger.warn('[DeploymentWorker] trial fill check failed', {
          orderId: ord.id,
          err: String(e),
        });
      }

      // EMİR DOLUMU + POZİSYON AÇILIŞI TEK TRANSACTION (denetim V3). Herhangi
      // bir adım düşerse ikisi birden geri alınır: emir PENDING kalır, rezerv
      // yerinde durur, oyuncu emri İPTAL EDEBİLİR ve worker sonraki turda
      // yeniden dener. "FILLED ama pozisyon yok, P1X kilitli" hâli yapısal
      // olarak imkânsız.
      const filledTx = await this.prisma.$transaction(async (tx: any) => {
        const res = await tx.deployment.updateManyAndReturn({
          where: { id: ord.id, userId: ord.userId, status: 'PENDING' },
          data: { status: 'FILLED', filledPrice: filled.toString(), triggeredAt: new Date() },
        });
        if (!res.length) return null;
        let row = res[0];
        // REFORGE TRIAL — koşullu consume AYNI tx'te (yarış-güvenli, koşullu
        // updateMany). Hak kalmadıysa (409 TRIAL_EXHAUSTED) order gerçek
        // klavye leverage'ına düşerek dolar — fill asla reddedilmez.
        if (trialCarried) {
          try {
            await consumeReforgeTrialUseTx(tx, ord.userId);
            trialConsumed = true;
          } catch (err) {
            if ((err as { code?: string })?.code === 'TRIAL_EXHAUSTED') {
              row = await tx.deployment.update({
                where: { id: ord.id },
                data: { powerMultiplier: realLeverage },
              });
            } else {
              throw err;
            }
          }
        }
        const position = await this.createPosition(
          {
            orderId: ord.id,
            symbol: ord.symbol,
            side: ord.side,
            // REFORGE TRIAL — trial hakkı fill'de tükenmişse row gerçek
            // klavye gücüne düşürülmüştür; pozisyon her zaman row'u izler.
            powerMultiplier: row.powerMultiplier,
            mode: ord.mode,
            baseEnergy: ord.baseEnergy.toString(),
            fee: ord.fee,
            deploymentIndex: filled.toString(),
            userId: ord.userId,
          },
          tx,
        );
        return { row, position };
      });
      if (!filledTx) return;
      const updated = filledTx.row;

      // Yayın COMMIT'TEN SONRA — geri alınmış bir pozisyonu istemciye duyurmayız.
      this.publishPositionCreated(filledTx.position);

      if (trialConsumed) {
        // Quest köprüsü — fire-and-forget (tanımlı quest yoksa/flag kapalıysa no-op).
        void tickQuest(ord.userId, 'REFORGE_TRIAL_USE');
      }

      // Yön çözülemezse UYDURMA kelime basılmaz; anomali SESSİZ de kalmaz.
      const yonKelimesi = directionTitle(ord.side);
      if (!yonKelimesi) {
        this.logger.error('notification.unresolved_direction', {
          templateKey: 'trade_order_filled',
          orderId: ord.id,
          side: String(ord.side),
        });
      }
      void sendNotificationEvent({
        userId: ord.userId,
        topic: NotificationTopic.TRADE,
        templateKey: 'trade_order_filled',
        data: {
          // C-notifications-2: `ETHUSD` değil `ETH`; fiyat cihaz dilinde tam
          // rakam (`bildirim-bicimi.ts`) — eskiden `filled.toFixed(2)`.
          symbol: sembolKisa(ord.symbol),
          // ÇIKIŞ SINIRI 6/7 — bildirim metni. 20.16 (2026-09-06): burada
          // LEGACY kelime basılıyordu (ATTACK → "Long") ve sahadaki kart
          // AYNI emir için "Short" yazıyordu. Gerekçe "kartla tutarlı olmak"tı
          // ama iOS 2026-04-28'den beri kartı `direction`dan yazıyor ⇒ mühür
          // kendi amacının tersini üretiyordu. Tek kaynak: sanitize-side.ts.
          side: yonKelimesi ?? '',
          price: fiyatYerel(filled),
          path: 'market',
          // TH-6 B4 (2026-12-03): iOS limit dolumu push'unu YALNIZ kendi
          // defterinin (`BekleyenLimitler`) kutladığı ya da canlı bağlantıda
          // kutlayacağı emirde susturur; eşleştirme anahtarı emrin kimliği
          // (pozisyonun `orderId`siyle aynı değer). Kimlik yoksa iOS toast'ı
          // aynen gösterir — sessiz kayıp yok. Şablon metni bu değişkeni
          // KULLANMAZ; yalnız push `data`sına iner. Değer metin (uuid).
          // Sözleşme: iOS `Doctrine/G1-E0B-RAPOR.md` §6.1(b).
          orderId: ord.id,
        },
      });

      // ÇIKIŞ SINIRI 5/7 — pub/sub öncesi sunum sözlüğü (tek kaynak):
      // `side` donuk legacy kelime (ATTACK → 'LONG'), yanına additive
      // `direction` (ATTACK → 'SHORT'). Eski istemci fazla alanı yok sayar.
      const wireOrder = withSideFields(updated as Record<string, unknown>);

      void this.pub
        .publish(
          this.ORD_CHANGE_CHANNEL,
          JSON.stringify({
            version: 'v1',
            type: 'UPDATED',
            payload: { ...wireOrder, status: 'FILLED' },
            meta: { ts: new Date().toISOString(), source: 'order-worker' },
          }),
        )
        .catch((err: any) =>
          this.logger.error('orders.change.publish_failed', { orderId: ord.id, err: String(err) }),
        );

      const sym = String(ord.symbol).toUpperCase();
      const cur = this.pendingBySymbol.get(sym) ?? [];
      const next = cur.filter(o => o.id !== ord.id);

      if (next.length) {
        this.pendingBySymbol.set(sym, next);
      } else {
        this.pendingBySymbol.delete(sym);
      }
    } catch (e) {
      this.logger.error('[DeploymentWorker] fillOrderAndOpenPosition failed', {
        orderId: ord.id,
        err: String((e as any)?.message ?? e),
      });
    } finally {
      const timer = setTimeout(() => this.fillingSet.delete(ord.id), 3000);
      timer.unref?.();
    }
  }
}
