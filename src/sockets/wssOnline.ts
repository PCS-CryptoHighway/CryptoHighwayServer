import { WebSocketServer, WebSocket } from 'ws';
import logger from '../core/config/logger';
import { parse } from 'url';
import admin from '../core/config/firebase';
import { publisher, PubSubEvent, subscriber } from '../core/config/redis';
import { CLASH_CHANNEL, type ClashDurtu } from '../features/clash/clash.socket';
import { handleChatSend, handleChatHistory, chatKovaTemizle } from '../features/chat/chat.socket';
import { ActiveMission, ActiveMissionCloseReason } from '@prisma/client';
import { closeActiveMission } from '../features/leverage/activeMission/activeMission.service';
import { NOTIFICATION_CHANNEL } from '../workers/notification-event.worker';
import { handleLFAAction, resendPendingDrop } from '../features/lfa/lfa.socket';
import { formatHugeNumber } from '../features/lfa/lfa.service';
import { getLFAState, initLFAState } from '../features/lfa/lfa.redis';
import { omegatsuFaziAcikMi } from '../features/lfa/omegatsu-fazi';
import { ensureDailySync } from '../features/mission/mission.progress.service';
import { dmKey, partiUyesiMi } from '../features/chat/chat.service';
import { wsNabziKur } from './wsNabiz';
import { butceliFiyatAnlikKaresi } from './fiyatAnlik';

/**
 * Abonelik yükünden kanal ANAHTARLARINI çözer.
 *
 * · `channels` — ham anahtar (`world` · `party:<id>`). DM için KULLANILMAZ.
 * · `dmPeers`  — karşı tarafın kimliği; anahtarı SUNUCU kurar (`dmKey`).
 *
 * ⚠ Ham `dm:` anahtarı gelirse SESSİZCE KABUL EDİLMEZ: sıralaması yanlış
 * olabilir ve o abonelik hiçbir mesaj almaz — yani "abone oldum" diyen ama
 * sessiz kalan bir kanal doğardı ([[feedback_vakum_basari]]).
 */
async function kanalListesiCoz(payload: unknown, userId: string): Promise<string[]> {
  const p = payload as { channels?: unknown; dmPeers?: unknown };
  const cikti: string[] = [];
  if (Array.isArray(p?.channels)) {
    for (const x of p.channels) {
      if (typeof x !== 'string') continue;
      if (x.startsWith('dm:')) continue; // DM ham anahtarla abone OLUNMAZ
      // 🔴 K-11 · PARTİ ABONELİĞİ ÜYELİK İSTER (2026-08-29).
      //
      // Eski hâl istemcinin yazdığı HER dizeyi kabul ediyordu. DM yolu
      // kapatılmıştı ama `party:<roomId>` açık kalmıştı: bir `roomId` öğrenen
      // saldırgan o partinin CANLI mesajlarını dinleyebiliyordu. Okuma
      // geçmişi ayrı bir kapıyla korunuyor (`listMessages`), ama CANLI akış
      // bu kapıdan geçiyor — ikisi ayrı yollardır ve ikisi de denetlenmeli.
      if (x.startsWith('party:')) {
        const roomId = x.slice('party:'.length);
        if (!roomId || !(await partiUyesiMi(userId, roomId))) {
          logger.warn('chat.subscribe.party.reddedildi', { userId, kanal: x });
          continue;
        }
      }
      cikti.push(x);
    }
  }
  if (Array.isArray(p?.dmPeers)) {
    for (const x of p.dmPeers) {
      if (typeof x === 'string' && x && x !== userId) cikti.push(dmKey(userId, x));
    }
  }
  return cikti;
}


const POSITION_CHANGE_CHANNEL = 'activeMissions:change';
const PCS_UPDATE_CHANNEL = 'pcs:update';
const EQUITY_UPDATE_CHANNEL = 'equity:update';
const MARKET_PRICE_UPDATE_CHANNEL = 'market:price_update';
// 🥇 Sıralama canlı yayını — kanal adı PAYLAŞILAN sabitten gelir; iki yere
// ayrı yazmak, birini değiştirip diğerini unutmak demektir ve o gün yayın
// SESSİZCE hiçbir yere gitmez.
import { LEADERBOARD_UPDATE_CHANNEL, LEADERBOARD_WS_TOPIC } from '../features/leaderboard/leaderboard.channel';
import { SIGNAL_UPDATE_CHANNEL, sinyalKaresi } from '../features/mission/signal.channel';
const LIVE_EVENT_LEADERBOARD_CHANNEL = 'liveEvent:leaderboard'; // FAZ-4 canlı fanout

interface ClientInfo {
  ws: AuthedSocket;
  userId: string;
}
const clients = new Map<string, ClientInfo>();
const dirtyDebounceTimers = new Map<string, NodeJS.Timeout>();

const REDIS_ONLINE_SET = 'ws:online_users';
const REDIS_WATCH_PREFIX = 'ws:watch:';

interface AuthedSocket extends WebSocket {
  uid?: string;
  tokenExp?: number;
  // 🥇 `leaderboard` EKLENDİ (2026-08-31) — ve derleyici bunu ZORUNLU kıldı:
  // union'a yazmadan yayın gönderemedim. Tam da bu kümenin var oluş sebebi
  // (aşağıdaki yorum: "beş sistem kanalının yazım hatası derleme zamanında
  // yakalanır"). Sıralama artık altıncı sistem kanalı.
  subscriptions?: Set<'presence' | 'pcs' | 'activeMissions' | 'notifications' | 'liveEvents' | 'leaderboard'>;
  /**
   * SOHBET KANALLARI — `subscriptions`tan AYRI ve bu kasıtlı.
   *
   * O küme sabit bir union (5 sistem kanalı, derleyici çiviliyor). Chat
   * kanalları ise DİNAMİK (`party:<roomId>` · `dm:a|b`) ve sayıları
   * oyuncuyla birlikte artar. İkisini aynı kümede tutmak, derleyicinin
   * koruduğu sabit listeyi `string`e düşürürdü — yani beş sistem kanalının
   * yazım hatası derleme zamanında yakalanmaz olurdu.
   */
  chatChannels?: Set<string>;
  watchPositions?: Set<string>;
  /** Bu sokete canlı `market:price_update` çerçevesi gitti mi (açılış anlık görüntüsü daha eski olamaz). */
  canliFiyatAldi?: boolean;
  /** Süresi dolmak üzere olan token için "haber ver" zamanlayıcısı. */
  authUyariTimer?: NodeJS.Timeout | null;
  /** Grace bitince yetkiyi UYGULAYAN zamanlayıcı. */
  authKapatmaTimer?: NodeJS.Timeout | null;
  /** Mesaj hız sınırı kovaları (bkz. WS MESAJ HIZ SINIRI). */
  mesajKovalari?: { kontrol: TokenKovasi; lfa: TokenKovasi };
}

// ═══════════════════════════════════════════════════════════════════════════
// WS YETKİ SÜRESİ — ZAMANLAYICI İPTALİ + KOŞULLU KAPATMA (2026-08-23)
//
// ═══ ÜÇ AYRI KUSUR VARDI ═══════════════════════════════════════════════════
//
// 1. 🔴 ESKİ ZAMANLAYICI HİÇ İPTAL EDİLMİYORDU. `setAuthExpiryTimer` handle'ı
//    hiçbir yere yazmıyordu, dolayısıyla `refreshAuth` YENİ bir zamanlayıcı
//    kurarken ESKİSİ ayakta kalıyordu. Eski zamanlayıcı eski `exp` anında
//    `reauthRequired` gönderip 15 sn sonra soketi kapatıyordu — token
//    yenilenmiş olsa bile. Firebase ID token ömrü 1 saat olduğuna göre bu,
//    HER SAAT bir zorunlu kopma demekti; iOS `reauthRequired`i alıp
//    `refreshAuth` yolluyor (RealTimeService.swift, `case "reauthRequired"`),
//    yani düzgün davranan istemci tam da düzgün davrandığı için kopuyordu.
//
// 2. 🔴 KAPATMA KOŞULSUZDU. İç zamanlayıcı yalnız `readyState === OPEN`
//    soruyor, "token HÂLÂ süresi dolmuş mu" SORMUYORDU. Yani grace penceresi
//    içinde gelen geçerli bir yenileme bile soketi kurtaramıyordu.
//
// 3. 🔴 UYGULAMA, BİLDİRİMİN `try`I İÇİNDEYDİ. `ws.send(...)` fırlatsaydı
//    kapatmayı KURAN `setTimeout` HİÇ ÇALIŞMAZDI ve süresi dolmuş token'lı
//    soket SONSUZA DEK açık kalırdı. Deponun yazılı dersi: bir `catch`in VAR
//    OLMASI doğru aralığı sardığı anlamına gelmez. Artık kapatma ÖNCE
//    kurulur, bildirim SONRA denenir — bildirim başarısız olsa da yetki
//    uygulanır.
//
// ⚠ "Bugün kimseyi ilgilendirmiyor" bir kapanma sebebi değildir: `exp`
//    okunamazsa (bugün Firebase her zaman verir) eski kod SESSİZCE hiç
//    zamanlayıcı kurmuyordu — yani süresiz oturum. Artık o hâl FAIL-CLOSED.
// ═══════════════════════════════════════════════════════════════════════════
const AUTH_SKEW_MS = 10_000; // 10sn tolerans — bu kadar kala haber verilir
const AUTH_GRACE_MS = 15_000; // yenileme için tanınan süre

/** Bir soketin bekleyen yetki zamanlayıcılarını söker. İPTAL EDİLEBİLİR OLMAK
 *  bu kalemin bütün konusudur — `close` ve `refreshAuth` ikisi de çağırır. */
function clearAuthExpiryTimers(ws: AuthedSocket) {
  if (ws.authUyariTimer) clearTimeout(ws.authUyariTimer);
  if (ws.authKapatmaTimer) clearTimeout(ws.authKapatmaTimer);
  ws.authUyariTimer = null;
  ws.authKapatmaTimer = null;
}

function setAuthExpiryTimer(ws: AuthedSocket) {
  // Yeni zamanlayıcı kurmadan ÖNCE eskisi mutlaka sökülür.
  clearAuthExpiryTimers(ws);

  // FAIL-CLOSED: süresi bilinmeyen token süresiz oturum ANLAMINA GELMEZ.
  if (typeof ws.tokenExp !== 'number' || !Number.isFinite(ws.tokenExp)) {
    logger.warn('WS auth: token exp okunamadı — bağlantı kapatılıyor');
    try {
      ws.close(4001, 'Auth expired');
    } catch {
      // Soket zaten kapanıyorsa yapacak iş yok; amaç ZATEN kapatmaktı.
    }
    return;
  }

  const wait = Math.max(0, ws.tokenExp - Date.now() - AUTH_SKEW_MS);
  ws.authUyariTimer = setTimeout(() => {
    ws.authUyariTimer = null;

    // 🔴 UYGULAMA ÖNCE KURULUR. `ws.send` fırlatsa bile yetki uygulanır.
    ws.authKapatmaTimer = setTimeout(() => {
      ws.authKapatmaTimer = null;
      if (ws.readyState !== WebSocket.OPEN) return;
      // KOŞULLU: grace içinde geçerli bir yenileme geldiyse `tokenExp` ileri
      // taşınmıştır — o soket cezalandırılmaz.
      if (typeof ws.tokenExp === 'number' && ws.tokenExp - Date.now() > AUTH_SKEW_MS) return;
      try {
        ws.close(4001, 'Auth expired');
      } catch {
        // Soket zaten kapanıyorsa yapacak iş yok; amaç ZATEN kapatmaktı.
      }
    }, AUTH_GRACE_MS);
    ws.authKapatmaTimer.unref?.();

    // istemciye haber ver, yenilemezse yukarıdaki zamanlayıcı kapatır
    try {
      ws.send(JSON.stringify({ type: 'reauthRequired' }));
    } catch {
      // Bildirim BEST-EFFORT'tur. Kapatma zamanlayıcısı YUKARIDA çoktan
      // kuruldu — bu yüzden buradaki başarısızlık yetkiyi askıya ALMAZ.
    }
  }, wait);
  ws.authUyariTimer.unref?.();
}

// ═══════════════════════════════════════════════════════════════════════════
// WS MESAJ HIZ SINIRI — bağlantı başına iki jeton kovası (2026-08-23)
//
// ═══ KAPATILAN KUSUR ═══════════════════════════════════════════════════════
// ENVANTER (ölçüldü): HTTP tarafında ÜÇ katman var —
//   • `networkShieldLimiter`     IP anahtarlı, 1200/dk
//   • `authenticatedUserLimiter` uid anahtarlı, 300/dk
//   • `ingestLimiter` / `uiLogDeviceLimiter` / kayıt hunisi sınırları
// WS tarafında ise `handleClientMessage` HİÇBİR sınırdan geçmiyordu. Aynı
// kullanıcı HTTP'de dakikada 300 istekle sınırlıyken, TEK bir soket üzerinden
// sınırsız `subscribe` (Redis DEL+SADD), `updateWatch` (Redis DEL+SADD),
// `refreshAuth` (her mesajda Firebase'e AĞ ÇAĞRISI) ve `manualCloseRequest`
// (her mesajda DB yazımı) ürettirebiliyordu.
//
// ═══ NEDEN JETON KOVASI, NEDEN HTTP'DEKİ SABİT PENCERE DEĞİL ═══════════════
// `express-rate-limit` SABİT PENCERE sayar. Mobilde ağ birkaç saniye takılıp
// sonra boşaldığında istemcinin biriken tap'leri TEK SEFERDE düşer; sabit
// pencere bunu "saldırı" sanar ve LFA'yı — oyunun kalbini — kırardı. Jeton
// kovası duraklama boyunca DOLAR, yani birikmiş tap patlaması bedelsiz geçer;
// buna karşılık SÜREKLİ hız yine tavanla sınırlıdır. Kovanın kendisi 12
// satırdır; en ucuz doğru sınır budur.
//
// ═══ SAYILAR UYDURULMADI — DEPODAN ÖLÇÜLDÜ ═════════════════════════════════
// KONTROL kovası (subscribe/updateWatch/unsubscribe/manualCloseRequest/
// refreshAuth/bilinmeyen):
//   • Gözlenen en kötü gerçek istemci hızı: saniyede 2-3 `sendSubscribe`
//     (RealTimeService.swift'in kendi yazılı ölçümü; o spam sonradan dedupe
//     ile kapatıldı, yani bugünkü gerçek hız çok daha düşük).
//   • Tavan 10/sn seçildi: gözlenen en kötü hâlin ~3-5 katı ve aynı
//     kullanıcının HTTP payının (`authenticatedUserLimiter`, 300/dk = 5/sn)
//     İKİ KATI. Patlama payı 30 jeton (bağlanma anındaki subscribe demeti).
//
// LFA kovası (`lfa:action` AYRI bütçe — mekaniğe temas etmemek için):
//   • `lfa.leaderboard.ts` yazılı ölçümü: *"insan max 50 yapar"* (APS).
//   • `lfa.socket.ts` anti-cheat eşiği: APS > 35 "biyolojik değil" sayılır.
//   • Tavan 100/sn = belgelenmiş insan azamisinin İKİ KATI. Hiçbir insan
//     buraya değemez; değen şey script'tir ve o zaten flag'lidir.
//   • Patlama payı 1500 jeton = sunucunun KENDİ kabul penceresi olan 30 sn
//     (`lfa.socket.ts`: `Math.abs(serverNow - clientTs) > 30000` reddi) ×
//     50 APS. Yani sunucunun zaten kabul ettiği en uzun birikme, sınıra
//     TAKILMADAN geçer.
//
// ⚠ LFA MEKANİĞİNE SIFIR TEMAS: combo/drop/tier/leaderboard/quantum/pasif
//   değerlerinin hiçbiri değişmedi. İnsan menzilinde HİÇBİR tap düşmez,
//   gecikmez, sıraya girmez — kova dolu olduğu için `jetonHarca` O(1) döner.
// ═══════════════════════════════════════════════════════════════════════════
export const WS_KONTROL_KOVA_KAPASITE = 30;
export const WS_KONTROL_KOVA_DOLUM_SN = 10;
export const WS_LFA_KOVA_KAPASITE = 1500;
export const WS_LFA_KOVA_DOLUM_SN = 100;
/** RFC 6455 uygulama aralığı; "policy violation"ın hız-sınırı karşılığı. */
export const WS_HIZ_SINIRI_KAPANIS_KODU = 4008;

export interface TokenKovasi {
  jeton: number;
  kapasite: number;
  dolumSn: number;
  sonDolum: number;
}

export function kovaAc(kapasite: number, dolumSn: number, simdi = Date.now()): TokenKovasi {
  return { jeton: kapasite, kapasite, dolumSn, sonDolum: simdi };
}

/**
 * Tek jeton harcar. `true` = mesaj geçer, `false` = sınır aşıldı.
 * Dolum SÜREYE ORANTILIDIR (sabit pencere DEĞİL) — duraklama boyunca biriken
 * jetonlar patlamayı bedelsiz karşılar.
 */
export function jetonHarca(kova: TokenKovasi, simdi = Date.now()): boolean {
  const gecenMs = Math.max(0, simdi - kova.sonDolum);
  kova.sonDolum = simdi;
  kova.jeton = Math.min(kova.kapasite, kova.jeton + (gecenMs * kova.dolumSn) / 1000);
  if (kova.jeton < 1) return false;
  kova.jeton -= 1;
  return true;
}

/**
 * Mesajı bütçeden düşer. Aşımda soketi 4008 ile KAPATIR ve `false` döner —
 * sessizce düşürmez, çünkü sessiz düşüş bu depoda "tap kayıp" algısının
 * kaynağıydı; kapanan soketi iOS görür ve yeniden bağlanır.
 */
function mesajButcesindenDus(ws: AuthedSocket, tur: string, userId: string): boolean {
  if (!ws.mesajKovalari) {
    ws.mesajKovalari = {
      kontrol: kovaAc(WS_KONTROL_KOVA_KAPASITE, WS_KONTROL_KOVA_DOLUM_SN),
      lfa: kovaAc(WS_LFA_KOVA_KAPASITE, WS_LFA_KOVA_DOLUM_SN),
    };
  }
  const lfaMi = tur === 'lfa:action';
  if (jetonHarca(lfaMi ? ws.mesajKovalari.lfa : ws.mesajKovalari.kontrol)) return true;

  logger.warn('ws.rate_limited', { userId, tur, kova: lfaMi ? 'lfa' : 'kontrol' });
  try {
    ws.close(WS_HIZ_SINIRI_KAPANIS_KODU, 'Rate limit exceeded');
  } catch {
    // Soket zaten kapanıyorsa yapacak iş yok; amaç ZATEN kapatmaktı.
  }
  return false;
}

// ═══════════════════════════════════════════════════════════════════════════
// WS METRİK OKUMASI (2026-08-22)
//
// KUSUR: `clients` Map'i MODÜL-YEREL'di ve dışa aktarılmıyordu. `clients.size`
// zaten üç yerde okunuyor (`onlineCount` yayını, `market:price_update` erken
// çıkışı, `pcs:update` logu) ama süreç DIŞINDAN — `/health`ten, deploy
// kapısından — kaç canlı soket olduğu GÖRÜLEMİYORDU. Gözlem `pm2` + `/health`
// ile sınırlıydı ve `/health` soketlerden hiç söz etmiyordu.
//
// 🔴 NEDEN İKİ FONKSİYON, NEDEN TEK SAYI DEĞİL: `aktifBaglantiSayisi()` tek
// başına 0 döndüğünde bu İKİ AYRI GERÇEĞİ aynı şekle sokar —
//   (a) WS sunucusu ayakta, kimse bağlı değil        → SAĞLIKLI
//   (b) `initWebSocketServer` hiç koşmadı / düştü    → ARIZA
// Bu depoda en pahalı hata sınıfı tam da budur (`storefront: clean` ile
// "hiç bakmadım"ın aynı görünmesi). Kurulum bayrağı ayrı sorulur.
let wsSunucusuKuruldu = false;

/** Şu an açık olan kimliği doğrulanmış soket sayısı. 0 GEÇERLİ bir ölçümdür. */
/**
 * 20.37 — SOKET KAPANIŞINDA PAYLAŞILAN DEFTER TEMİZLİĞİ.
 *
 * `kendiSoketiydi=false` (yani bu soket YENİ bir bağlantıyla değiştirilmişti)
 * ise HİÇBİR ŞEY silinmez: silinseydi CANLI oturum çevrimiçi kümesinden düşer
 * ve `lfa-decay.worker` onu taramazdı (boşta combo decay + ateş ömrü durur).
 * @returns temizlik yapıldı mı (ölçülebilsin diye; sessiz dal yok)
 */
export async function kapanistaTemizle(
  userId: string,
  kendiSoketiydi: boolean,
  istemci: { sRem: (k: string, m: string) => Promise<unknown>; del: (k: string) => Promise<unknown> } = publisher,
): Promise<boolean> {
  if (!kendiSoketiydi) return false;
  try {
    await istemci.sRem(REDIS_ONLINE_SET, userId);
  } catch {}
  try {
    await istemci.del(`${REDIS_WATCH_PREFIX}${userId}`);
  } catch {}
  try {
    await istemci.sRem('ws:subs:pcs', userId);
  } catch {}
  return true;
}

/**
 * 20.37 — AÇILIŞTA HAYALET TEMİZLİĞİ. Ölçüldü (prod, 2026-09-06):
 * `ws:online_users` = 1 üye iken canlı WS bağlantısı = 0. Süreç yeniden
 * başlarken (deploy/çökme) soketler `close` işleyicisi koşmadan ölür ve üye
 * kümede KALIR; decay worker o hayaleti 500 ms'de bir tarar, gerçek kimseyi
 * kaçırmaz ama küme "kim çevrimiçi" sorusuna YANLIŞ cevap verir.
 * Açılışta hiçbir soket YOKTUR ⇒ küme boş olmalıdır.
 * ⚠ Tek WS süreci varsayımı AÇIK: `wsSunucusuKurulduMu()` tek kurulum çiviler;
 * ikinci bir WS süreci eklenirse bu satır yeniden tartılmalıdır.
 */
export async function cevrimiciKumesiniSifirla(
  istemci: { del: (k: string) => Promise<unknown> } = publisher,
): Promise<void> {
  try {
    await istemci.del(REDIS_ONLINE_SET);
    await istemci.del('ws:subs:pcs');
  } catch {}
}

export function aktifBaglantiSayisi(): number {
  return clients.size;
}

/** `initWebSocketServer` bu süreçte koştu mu? 0 bağlantının anlamını belirler. */
export function wsSunucusuKurulduMu(): boolean {
  return wsSunucusuKuruldu;
}

export function initWebSocketServer(wss: WebSocketServer) {
  wsSunucusuKuruldu = true;
  logger.info('WS init: starting Online/Positions server');
  // 20.37 — açılışta hiçbir soket yoktur; kümede kalan üye HAYALETTİR
  // (süreç `close` işleyicileri koşmadan ölmüştür). Ölçüldü: küme 1, canlı 0.
  void cevrimiciKumesiniSifirla();
  // fix/pro-veri-akisi-2-0 — sunucu tarafı ping/pong: sessizce ölen (ağ
  // değişen / uyuyan telefon) soketler 30-60 sn içinde düşürülür.
  wsNabziKur(wss);
  // 2026-05-02 — Eski 5sn snapshot broadcast `startMarketPricePush()`
  // kaldırıldı. Saliesine fanout `MARKET_PRICE_UPDATE_CHANNEL` Redis Pub/Sub
  // subscriber'ı ile yapılıyor (initializeRedisSubscriptionsForWs).
  // binance.service.ts her flush'ta (~500ms) prices yayınlar; client
  // sıfır gecikme ile alır.

  wss.on('connection', async (ws: AuthedSocket, req) => {
    const { query } = parse(req.url!, true);
    const token = query.token as string;
    if (!token) {
      try {
        ws.close(1008, 'Missing token');
      } catch {}
      return;
    }
    let userId: string;
    try {
      const decoded = await admin.auth().verifyIdToken(token);
      userId = decoded.uid;
      ws.uid = userId;
      ws.tokenExp = decoded.exp! * 1000;
      setAuthExpiryTimer(ws);
      ws.subscriptions = new Set(['pcs', 'activeMissions', 'presence']);
      ws.watchPositions = new Set();
    } catch (err) {
      logger.warn('WS auth failed');
      try {
        ws.close(1008, 'Auth failed');
      } catch {}
      return;
    }

    try {
      // `sAdd` ZATEN eklendi mi bilgisini döndürür (1 yeni · 0 zaten vardı).
      // Arkasından `sIsMember` çağırmak aynı bilgi için İKİNCİ bir Redis
      // gidiş-dönüşüydü ve sonucu yalnız debug logunda kullanılıyordu —
      // 1k eşzamanlı yeniden bağlanmada 1k boşa işlem. (2026-08-17)
      const eklendi = await publisher.sAdd(REDIS_ONLINE_SET, userId);
      logger.debug(`[WS] online set add: user=${userId} -> yeni=${eklendi}`);
    } catch {}

    // Eski bağlantıyı kapat — aynı user'dan yeni bağlantı geldi.
    // iOS tarafında "sessionReplaced" mesajı alındığında reconnect tetiklenmemeli
    // (normal bir tab/session değişimi). close(4000) tek başına geldiğinde
    // iOS bunu network hatası sanıp reconnect loop'a giriyordu (C332→C334→C335...).
    const existing = clients.get(userId);
    if (existing && existing.ws !== ws) {
      try {
        existing.ws.send(JSON.stringify({ type: 'sessionReplaced' }));
      } catch {}
      try { existing.ws.close(4000, 'Replaced by new connection'); } catch {}
    }
    logger.info(`WS connected: ${userId}`);
    clients.set(userId, { ws, userId });

    // 2026-08-11 — Bağlantı kabulü ARTIK SERİ VERMEZ (bkz. auth.ts). Arka planda
    // yeniden bağlanmak bir oyun eylemi değildir. Kalan tek iş günlük paidTier
    // hizalaması. Fire-and-forget, connect path bloklanmaz.
    void ensureDailySync(userId);

    broadcastOnlineCount();

    // Push current LFA state on connect — so client sees real combo immediately
    pushCurrentLFAState(userId);

    // fix/pro-veri-akisi-2-0 — açılış fiyat anlık görüntüsü (yalnız TAZE tikler,
    // bkz. fiyatAnlik.ts). Kayıt bloklanmaz; bu arada canlı çerçeve gittiyse
    // anlık görüntü daha ESKİDİR ve yollanmaz.
    void butceliFiyatAnlikKaresi().then(anlik => {
      if (!anlik || ws.canliFiyatAldi || ws.readyState !== WebSocket.OPEN) return;
      try { ws.send(JSON.stringify(anlik)); } catch { /* soket kapanıyor — canlı kare bekler */ }
    });

    ws.on('message', buf => {
      logger.debug(`WS msg from ${userId}: ${buf}B`);
      handleClientMessage(ws, userId, buf.toString());
    });

    ws.on('close', async () => {
      // Yetki zamanlayıcıları ölü sokete bağlı kalmaz: aksi hâlde her kopan
      // bağlantı, token ömrü (≈1 saat) boyunca bir `setTimeout` + soket
      // referansı taşırdı — bağlantı devri yüksekken sessiz bir bellek yükü.
      clearAuthExpiryTimers(ws);
      if (dirtyDebounceTimers.has(userId)) {
        clearTimeout(dirtyDebounceTimers.get(userId));
        dirtyDebounceTimers.delete(userId);
      }
      // Sadece kendi bağlantısıysa sil — yeni bağlantı override etmiş olabilir
      const current = clients.get(userId);
      const kendiSoketiydi = !!current && current.ws === ws;
      if (kendiSoketiydi) {
        clients.delete(userId);
        // ⚠ Chat jeton kovası da bırakılır: sonsuz büyüyen bir Map sızıntıdır
        // ve bu deponun kayıtlı sınıfı (presence yayınının O(N²) kaydı aynı
        // dosyada). Kova kullanıcı başına tutuluyor; bağlantı gidince gider.
        chatKovaTemizle(userId);
        logger.info(`WS disconnected: ${userId}`);
      } else {
        logger.info(`WS old connection closed: ${userId} (replaced)`);
      }
      // ═══ 20.37 — KAPANAN SOKET, PAYLAŞILAN DEFTERİ SİLEMEZ ════════════
      // ⑲'un iOS'ta kapattığı yarışın SUNUCU İKİZİ. Üstteki `clients` kapısı
      // kimliği ZATEN soruyordu ("old connection closed (replaced)" diye
      // logluyor da) ama aşağıdaki üç Redis temizliği KOŞULSUZDU:
      // aynı kullanıcı ikinci bir cihazdan/yeniden bağlanınca sıra şu olur —
      //   1) YENİ soket `sAdd(online, uid)`   → kümede
      //   2) ESKİ soket close(4000) → `sRem(online, uid)` → **CANLI oturum düşer**
      // Sonuç ölçüldü: `lfa-decay.worker` kümeyi 500 ms'de bir tarıyor
      // (`sMembers('ws:online_users')`) ⇒ o oturum boyunca boşta combo decay ve
      // ateş yükü ömrü HİÇ işlemiyor. Prod: bir pencerede 61 "replaced"/153 bağlantı.
      // ⚠ LFA mekaniği DONUK: decay formülü/eşiği değişmedi; bu bir DEFTER hatası.
      await kapanistaTemizle(userId, kendiSoketiydi);
      broadcastOnlineCount();
    });

    ws.on('error', err => {
      logger.error(`WS error (${userId}): ${String(err)}`);
    });
  });
}

async function handleClientMessage(ws: AuthedSocket, userId: string, messageString: string) {
  // 🔴 HIZ SINIRI HER MESAJDAN ÜCRET ALIR — BOZUK GÖVDE DAHİL. Ayrıştırma
  // bilerek `try` dışına alındı: eskiden `JSON.parse` fırlattığında akış
  // doğrudan `catch`e düşüyordu; sınır oraya konsaydı bozuk-JSON seli sınırı
  // TAMAMEN atlardı (her mesaj yine bir `errorResponse` yazımı üretirdi).
  let message;
  let ayristirmaHatasi: unknown = null;
  try {
    message = JSON.parse(messageString);
  } catch (error) {
    ayristirmaHatasi = error;
  }
  const tur = typeof message?.type === 'string' ? message.type : '';
  if (!mesajButcesindenDus(ws, tur, userId)) return;

  // `null`/ilkel gövde de geçersiz biçimdir — `JSON.parse('null')` fırlatmaz
  // ama `message.payload` okunamaz; şekil ÇALIŞMA ZAMANINDA sorulur, `as` ile
  // susturulmaz.
  if (ayristirmaHatasi !== null || message === null || typeof message !== 'object') {
    logger.error(`WS parse/handler error (${userId}): ${String(ayristirmaHatasi)}`);
    sendToClient(userId, {
      type: 'errorResponse',
      payload: { message: 'Invalid message format or server error' },
    });
    return;
  }

  try {
    logger.info(`WS message from ${userId}: type=${tur}`);
    switch (tur) {
      case 'subscribe': {
        const topics = Array.isArray(message.payload?.topics) ? message.payload.topics : [];
        logger.info(`WS subscribe from ${userId}: topics=${JSON.stringify(topics)}`);
        for (const t of topics) {
          if (
            t === 'presence' ||
            t === 'pcs' ||
            t === 'activeMissions' ||
            t === 'notifications' ||
            t === 'liveEvents' ||
            // 🥇 SIRALAMA (2026-08-31) — VE BU SATIR OLMADAN YAYIN BOŞLUĞA
            // GİDERDİ: fanout `subscriptions.has('leaderboard')` soruyor, bu
            // allowlist ise anahtarı hiç KABUL ETMİYORDU. Hata yok, log yok,
            // yalnız hiç ulaşmayan kareler — sessiz ölüm
            // ([[feedback_vakum_basari]]).
            t === 'leaderboard'
          ) {
            ws.subscriptions!.add(t);
          }
        }

        if (topics.includes('pcs')) {
          await publisher.sAdd('ws:subs:pcs', userId);
          const subCheck = await publisher.sIsMember('ws:subs:pcs', userId);
          logger.debug(`[WS] pcs sub add: user=${userId} -> now=${subCheck}`);
        }

        const positionIds = Array.isArray(message.payload?.positionIds)
          ? message.payload.positionIds
          : [];

        if (ws.subscriptions!.has('pcs')) {
          ws.watchPositions = new Set(positionIds);
          const key = `${REDIS_WATCH_PREFIX}${userId}`;
          try {
            await publisher.del(key);
            if (positionIds.length > 0) {
              await publisher.sAdd(key, positionIds);
            }
          } catch {}
        }

        if (ws.subscriptions!.has('presence')) {
          sendToClient(userId, { type: 'onlineCount', payload: { count: clients.size } });
        }

        if (ws.subscriptions!.has('activeMissions')) {
          sendToClient(userId, { type: 'positionsReady' });
        }

        logger.debug(
          `WS subscribe ${userId}: topics=${Array.from(ws.subscriptions!).join(',')} watch=${ws.watchPositions?.size ?? 0}`,
        );
        sendToClient(userId, {
          type: 'subscribed',
          payload: { topics: Array.from(ws.subscriptions!) },
        });
        break;
      }

      case 'updateWatch': {
        const positionIds = Array.isArray(message.payload?.positionIds)
          ? message.payload.positionIds
          : [];
        ws.watchPositions = new Set(positionIds);
        const key = `${REDIS_WATCH_PREFIX}${userId}`;
        try {
          await publisher.del(key);
          if (positionIds.length > 0) await publisher.sAdd(key, positionIds);
        } catch {}

        logger.debug(`WS updateWatch ${userId}: count=${ws.watchPositions.size}`);
        sendToClient(userId, { type: 'watchUpdated', payload: { count: ws.watchPositions.size } });
        break;
      }

      case 'unsubscribe': {
        const topics = Array.isArray(message.payload?.topics) ? message.payload.topics : [];
        for (const t of topics) {
          // 🥇 `leaderboard` EKLENDİ (2026-08-31) — ve `liveEvents` HÂLÂ YOK.
          // Bu allowlist `subscribe` tarafındakiyle ayrışmış durumda: abone
          // olunabilen bir topic'ten ÇIKILAMIYORSA, ekran kapansa bile kare
          // gelmeye devam eder. Sıralama için o boşluk kapatıldı; `liveEvents`
          // AYRI ve YAZILI bir borç (bu turda kapsam dışı, sessizce
          // genişletilmedi).
          if (
            t === 'presence' ||
            t === 'pcs' ||
            t === 'activeMissions' ||
            t === 'notifications' ||
            t === 'leaderboard'
          ) {
            ws.subscriptions!.delete(t);
          }
        }
        if (topics.includes('pcs')) {
          try {
            await publisher.sRem('ws:subs:pcs', userId);
          } catch {}
        }
        if (!ws.subscriptions!.has('pcs')) {
          ws.watchPositions = new Set();
          try {
            await publisher.del(`${REDIS_WATCH_PREFIX}${userId}`);
          } catch {}
        }

        logger.debug(`WS unsubscribe ${userId}: topics=${topics.join(',')}`);
        sendToClient(userId, { type: 'unsubscribed', payload: { topics } });
        break;
      }

      case 'manualCloseRequest': {
        const id = message.payload?.positionId;
        if (!id) {
          logger.warn(`WS manualClose invalid payload (${userId})`);
          sendToClient(userId, {
            type: 'errorResponse',
            payload: { message: 'Invalid manualCloseRequest payload' },
          });
          break;
        }
        try {
          const result = await closeActiveMission({
            positionId: id,
            userId,
            closeReason: 'MANUAL' as ActiveMissionCloseReason,
          });
          logger.info(`WS manualClose ok: ${id} (${userId}) -> ${result ? 'closed' : 'noop'}`);
          sendToClient(userId, { type: 'manualCloseSuccess', payload: { positionId: id, result } });
        } catch (error: any) {
          logger.error(`WS manualClose fail: ${id} (${userId}) ${String(error?.message ?? error)}`);
          sendToClient(userId, {
            type: 'manualCloseError',
            payload: { positionId: id, error: error?.message || 'Failed' },
          });
        }
        break;
      }

      case 'refreshAuth': {
        const next = message.payload?.token as string;
        if (!next) {
          sendToClient(userId, { type: 'errorResponse', payload: { message: 'Missing token' } });
          break;
        }
        try {
          const dec = await admin.auth().verifyIdToken(next, true); // revocation check istersen
          if (ws.uid && ws.uid !== dec.uid) {
            ws.close(4003, 'UID mismatch');
            break;
          }
          ws.uid = dec.uid;
          ws.tokenExp = dec.exp! * 1000;
          setAuthExpiryTimer(ws);
          sendToClient(dec.uid, { type: 'authRefreshed' });
        } catch (e) {
          logger.warn('WS refreshAuth failed', e);
          ws.close(4001, 'Auth refresh failed');
        }
        break;
      }

      case 'lfa:action': {
        await handleLFAAction(userId, message.payload, sendToClient);
        break;
      }

      // ── SOHBET (M2b) — LFA hot path'ine SIFIR temas.
      // ⚠ Chat'in KENDİ jeton kovası var (`chat.socket.ts`); kontrol kovası
      // harcanmaz, çünkü chat spam'i bir istemciyi `subscribe` yapamaz hâle
      // getirmemeli.
      // 🔴 DM ANAHTARINI İSTEMCİ KURMAZ — SUNUCU TÜRETİR (2026-08-27).
      //
      // Abonelik eskiden yalnız HAM anahtar alıyordu. DM anahtarı ise
      // SIRALIDIR (`dm:a|b`, `chat.service.ts § dmKey`) — yani istemcinin o
      // sıralamayı Swift'te YENİDEN KURMASI gerekirdi.
      //
      // ⚠ VE İKİ DİLİN SIRALAMASI AYNI DEĞİL: JS `Array.sort()` UTF-16 kod
      // birimine göre sıralar, Swift'in `sorted()`ı Unicode collation
      // kullanır. Bugünkü kimlikler (alfanümerik Firebase UID) pratikte
      // aynı sonucu verir — ama "pratikte" bir garanti değildir ve ayrıştığı
      // gün kusur SESSİZDİR: iki kişi aynı sohbette birbirini göremez, her
      // biri kendi yarısını görür. Servisin kendi yorumu bunu zaten yazıyor.
      //
      // ⇒ `dmPeers` verilir, ANAHTARI SUNUCU KURAR. Kural tek yerde kalır
      // ([[feedback_muhur_kapsami_tiptir]]).
      case 'chat:subscribe': {
        const kanallar = await kanalListesiCoz(message.payload, userId);
        ws.chatChannels ??= new Set<string>();
        for (const k of kanallar.slice(0, 20)) ws.chatChannels.add(k);
        sendToClient(userId, {
          type: 'chat:subscribed',
          payload: { channels: Array.from(ws.chatChannels) },
        });
        break;
      }

      case 'chat:unsubscribe': {
        for (const k of await kanalListesiCoz(message.payload, userId)) ws.chatChannels?.delete(k);
        break;
      }

      case 'chat:send': {
        const sonuc = await handleChatSend(userId, message.payload, kanalAboneleri, sendToClient);
        sendToClient(userId, { type: 'chat:sendResult', payload: sonuc });
        break;
      }

      case 'chat:history': {
        const gecmis = await handleChatHistory(userId, message.payload);
        sendToClient(userId, { type: 'chat:history', payload: gecmis });
        break;
      }

      default: {
        logger.warn(`WS unknown msg type (${userId}): ${tur}`);
        sendToClient(userId, {
          type: 'errorResponse',
          payload: { message: `Unknown message type: ${tur}` },
        });
      }
    }
  } catch (error) {
    logger.error(`WS parse/handler error (${userId}): ${String(error)}`);
    sendToClient(userId, {
      type: 'errorResponse',
      payload: { message: 'Invalid message format or server error' },
    });
  }
}
export async function initializeRedisSubscriptionsForWs(wss: WebSocketServer) {
  logger.info('WS: subscribing Redis channels...');
  try {
    await subscriber.subscribe(POSITION_CHANGE_CHANNEL, message => {
      //logger.debug('Redis activeMissions:change msg');
      try {
        const evt = JSON.parse(message) as PubSubEvent<ActiveMission>;
        if (!evt?.payload?.userId) return;

        const ci = clients.get(evt.payload.userId);
        if (!ci) return;

        const { ws } = ci;
        if (ws.readyState !== WebSocket.OPEN) return;

        if (!ws.subscriptions?.has('activeMissions')) return;

        if (evt.type === 'CREATED' || evt.payload.status === 'CLOSED') {
          const uid = evt.payload.userId;

          // 2026-05-11 — CLOSED için anlık detayli event yay (iOS animation).
          // positionsDirty cache invalidation 5s throttle'lı; user "Mission
          // Failed delayli, $X.XX animasyonu çıkmıyor" şikayet etti. Detail
          // event throttle'sız, instant tetikleyecek PnLCelebrationOverlay.
          // Backward compat: eski iOS clientlar bu type'ı default'ta ignore.
          if (evt.payload.status === 'CLOSED' && evt.payload.craftedP1x != null) {
            sendToClient(uid, {
              type: 'positionClosedDetail',
              payload: {
                positionId: evt.payload.id,
                closeReason: evt.payload.closeReason,
                pnl: evt.payload.craftedP1x.toString(),
                baseEnergy: evt.payload.baseEnergy.toString(),
                symbol: evt.payload.symbol,
                side: evt.payload.side,
              },
            });
          }

          if (dirtyDebounceTimers.has(uid)) {
            clearTimeout(dirtyDebounceTimers.get(uid));
          }
          const timer = setTimeout(() => {
            sendToClient(uid, {
              type: 'positionsDirty',
              payload: {
                reason: evt.type === 'CREATED' ? 'CREATED' : 'CLOSED',
              },
            });
            dirtyDebounceTimers.delete(uid);
          }, 100);
          dirtyDebounceTimers.set(uid, timer);
        }
      } catch (e) {
        logger.error(`Redis activeMissions:change parse error: ${String(e)}`);
      }
    });
    // ═══ CLASH DÜRTÜ KANALI (M4e) ══════════════════════════════════════
    // ⚠ ABONELİK FİLTRESİ YOK ve bu KASITLI: dürtü yalnız maçın İKİ tarafına
    // yayınlanıyor (`clashDurtIkisi`), yani hedefleme YAYIN NOKTASINDA yapılı.
    // Burada ikinci bir `ws.subscriptions.has(...)` kapısı koysaydım, istemci
    // abone olmayı unuttuğunda olay SESSİZCE düşerdi — ve o sessizlik, "abone
    // oldum ama hiç mesaj gelmiyor" sınıfının ta kendisidir.
    await subscriber.subscribe(CLASH_CHANNEL, message => {
      try {
        const evt = JSON.parse(message) as PubSubEvent<ClashDurtu>;
        const uid = evt?.payload?.userId;
        if (!uid) return;
        sendToClient(uid, { type: 'clash:changed', payload: evt.payload });
      } catch (e) {
        logger.error(`WS clash durtu parse: ${String(e)}`);
      }
    });
    logger.info(`WS: subscribed ${CLASH_CHANNEL}`);

    logger.info(`WS: subscribed ${POSITION_CHANGE_CHANNEL}`);

    await subscriber.subscribe(PCS_UPDATE_CHANNEL, message => {
      try {
        // GÜRÜLTÜ (2026-09-10 prod ölçümü): 18 dakikada 11.654 satırın 11.292'si (%97) bu üç
        // pcs:update satırıydı; 6 HTTP satırı aralarında görünmez oldu ve 'istek yolu
        // loglanmıyor' diye YANLIŞ okundu. Her fiyat tikinde bir satır bilgi değil yüktür;
        // seviye DEBUG (prod LOG_LEVEL=info → basılmaz). Nöbet: tests/sockets/ws-log-gurultusu.test.ts
        logger.debug(`WS Redis pcs:update received, clients=${clients.size}`);
        const evt = JSON.parse(message) as PubSubEvent<{
          positionId: string;
          userId: string;
          pcs: string;
          /** add-only (2026-12-03): iOS/RN `pnl` okur; `pcs` ile aynı değer. */
          pnl?: string;
          price?: string;
        }>;
        if (!evt?.payload?.userId) return;

        const clientInfo = clients.get(evt.payload.userId);
        if (!clientInfo) {
          logger.debug(`WS pcs:update - no client for ${evt.payload.userId}`);
          return;
        }

        const { ws } = clientInfo;
        if (ws.readyState !== WebSocket.OPEN) {
          logger.debug(`WS pcs:update - ws not open for ${evt.payload.userId}`);
          return;
        }
        if (!ws.subscriptions?.has('pcs')) {
          logger.debug(`WS pcs:update - no pcs sub for ${evt.payload.userId}, subs=${JSON.stringify([...(ws.subscriptions ?? [])])}`);
          return;
        }
        if (
          ws.watchPositions &&
          ws.watchPositions.size > 0 &&
          !ws.watchPositions.has(evt.payload.positionId)
        ) {
          logger.debug(`WS pcs:update - position ${evt.payload.positionId} not watched`);
          return;
        }

        // seviye DEBUG: yayın artık fiyat tikine bağlı (≈500 ms) — info tik başına satır olurdu.
        logger.debug(`WS sending pnlUpdate to ${evt.payload.userId}`);
        sendToClient(evt.payload.userId, { type: 'pnlUpdate', payload: evt.payload });
      } catch (e) {
        logger.error(`Redis pcs:update parse error: ${String(e)}`);
      }
    });
    logger.info(`WS: subscribed ${PCS_UPDATE_CHANNEL}`);

    await subscriber.subscribe(EQUITY_UPDATE_CHANNEL, message => {
      try {
        const evt = JSON.parse(message) as PubSubEvent<{
          userId: string;
          balanceP1x: string;
          reservedP1x: string;
          baseEnergy: string;
          pendingCraftP1x: string;
          projectedP1x: string;
        }>;
        if (!evt?.payload?.userId) return;

        const clientInfo = clients.get(evt.payload.userId);
        if (!clientInfo) return;

        const { ws } = clientInfo;
        if (ws.readyState !== WebSocket.OPEN) return;
        if (!ws.subscriptions?.has('pcs')) return; // aynı topic altında gönderiyoruz

        logger.info(`WS sending equityUpdate to ${evt.payload.userId}`);
        sendToClient(evt.payload.userId, { type: 'equityUpdate', payload: evt.payload });
      } catch (e) {
        logger.error(`Redis equity:update parse error: ${String(e)}`);
      }
    });
    logger.info(`WS: subscribed ${EQUITY_UPDATE_CHANNEL}`);

    await subscriber.subscribe(NOTIFICATION_CHANNEL, message => {
      try {
        const evt = JSON.parse(message) as {
          userId: string;
          type: string;
          topic: string;
          templateKey: string;
        };
        if (!evt?.userId) return;
        const clientInfo = clients.get(evt.userId);
        if (!clientInfo) return;
        const { ws } = clientInfo;
        if (ws.readyState !== WebSocket.OPEN) return;
        if (!ws.subscriptions?.has('notifications')) return;
        sendToClient(evt.userId, {
          type: 'notificationReceived',
          payload: {
            topic: evt.topic,
            templateKey: evt.templateKey,
          },
        });
      } catch (e) {
        logger.error(`Redis notifications:new parse error: ${String(e)}`);
      }
    });
    logger.info(`WS: subscribed ${NOTIFICATION_CHANNEL}`);

    // Subscribe to LFA Decay updates — push combo drops to clients in real-time.
    // fireStacks worker payload'ında geliyor; eskiden hardcoded 0 idi → her tick
    // iOS rozeti sıfırlıyordu ("FireMaster calismiyor" bug'ı). Artık doğru değer.
    // Boss fazı bayrağı da aynı yoldan: sabit `false` fazın ortasında "kapandı" diyordu.
    await subscriber.subscribe('lfa:decay_update', (msg: string) => {
      try {
        const evt = JSON.parse(msg) as { userId: string; combo: string; score?: string; fireStacks?: number; omegatsuEndTs?: string };
        if (!evt?.userId) return;
        const rawCombo = evt.combo;
        const rawScore = evt.score ?? "0";
        sendToClient(evt.userId, {
          type: 'lfa:state_update',
          payload: {
            rawCombo,
            displayCombo: rawCombo,
            rawScore,
            displayScore: formatHugeNumber(rawScore),
            isOmegatsuActive: omegatsuFaziAcikMi(evt.omegatsuEndTs, Date.now()),
            isOmegatsuTriggered: false,
            p1xEarned: "0",
            fireStacks: evt.fireStacks ?? 0,
          },
        });
      } catch (e) {
        logger.error(`Redis lfa:decay_update parse error: ${String(e)}`);
      }
    });
    logger.info('WS: subscribed lfa:decay_update');

    // Saliesine market price fanout — binance.service.ts flushPricesToRedis
    // her 500ms (Binance trade frequency'e bağlı) bu kanala publish eder.
    // Burada subscriber tüm bağlı client'lara WS frame olarak iletir; iOS
    // RealTimeService.swift `market:price_update` topic'i parse etmek üzere
    // zaten abone (line 755-760). Per-client filter yok — fiyatlar global.
    await subscriber.subscribe(MARKET_PRICE_UPDATE_CHANNEL, message => {
      if (clients.size === 0) return;
      try {
        const evt = JSON.parse(message) as PubSubEvent<{ prices: Record<string, number> }>;
        if (!evt?.payload?.prices) return;
        const frame = JSON.stringify({
          type: 'market:price_update',
          payload: { prices: evt.payload.prices },
        });
        clients.forEach(({ ws }) => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.canliFiyatAldi = true;
            try { ws.send(frame); } catch {}
          }
        });
      } catch (e) {
        logger.error(`Redis market:price_update parse error: ${String(e)}`);
      }
    });
    logger.info(`WS: subscribed ${MARKET_PRICE_UPDATE_CHANNEL}`);

    // 🔴 SİNYAL DEĞİŞTİ HABERİ — kanal 21.307'ye kadar ABONESİZDİ (2026-09-21).
    // `mission.service` sinyal yazıldığında `signal:update`e yayın yapıyordu
    // ve yorumu "Socket.IO broadcast" diyordu; ama bu depoda Socket.IO yok ve
    // o kanalı DİNLEYEN kimse yoktu. Yayın redis'e düşüp orada bitiyordu.
    // Görünen sonuç: panelden yazılan yeni sinyal, uygulaması açık duran
    // oyuncuya ulaşmıyor; oyuncu 24 saatlik önbellekteki ESKİ kartı görüyordu.
    //
    // ⚠ TOPIC KAPISI YOK — bilinçli. `liveEvents`/`leaderboard` emsallerinde
    // kare yalnız o ekrana abone olana gider; ama sinyal ANA EKRANIN kartıdır
    // ve istemcide böyle bir topic HİÇ YOK. `has('signal')` yazsaydım kapı
    // doğduğu gün ölürdü — canlı sıralamada tam olarak bu yaşandı. Kare 3
    // alanlık bir "değişti" haberidir; sinyalin kendisi istemcinin kendi
    // ucundan (dilini ve oturumunu bilerek) çekilir.
    await subscriber.subscribe(SIGNAL_UPDATE_CHANNEL, message => {
      if (clients.size === 0) return;
      const frame = sinyalKaresi(message);
      if (!frame) return; // tanınmayan gövde: sessizce yutulmaz, HİÇBİR ŞEY gönderilmez
      clients.forEach(({ ws }) => {
        if (ws.readyState === WebSocket.OPEN) {
          try { ws.send(frame); } catch {}
        }
      });
    });
    logger.info(`WS: subscribed ${SIGNAL_UPDATE_CHANNEL}`);

    // FAZ-4 — Live Event leaderboard canlı fanout. `liveEvents` topic'ine
    // abone client'lara top-N snapshot yayımlanır. Yalnız kozmetik/gösterim:
    // sıralama/skor SUNUCUDA hesaplanır, client yalnız render eder.
    await subscriber.subscribe(LIVE_EVENT_LEADERBOARD_CHANNEL, message => {
      if (clients.size === 0) return;
      try {
        const evt = JSON.parse(message) as PubSubEvent<{ code: string; entries: unknown[] }>;
        if (!evt?.payload?.code || !Array.isArray(evt.payload.entries)) return;
        const frame = JSON.stringify({
          type: 'liveEvent:leaderboard',
          payload: { code: evt.payload.code, entries: evt.payload.entries },
        });
        clients.forEach(({ ws }) => {
          if (ws.readyState === WebSocket.OPEN && ws.subscriptions?.has('liveEvents')) {
            try { ws.send(frame); } catch {}
          }
        });
      } catch (e) {
        logger.error(`Redis liveEvent:leaderboard parse error: ${String(e)}`);
      }
    });
    logger.info(`WS: subscribed ${LIVE_EVENT_LEADERBOARD_CHANNEL}`);

    // 🥇 SIRALAMA ANINDA CANLI (2026-08-31)
    //
    // 🔴 The Reader: *"bir oyuncu bir skor elde ettiyse — realized PnL, LFA
    // skoru, günlük streak, ne yaparsa — leaderboards should INSTANTLY record
    // that, salise bile fazla."*
    //
    // Kayıt zaten anındaydı (`updateRank` → Redis, kuyruk → Postgres); eksik
    // olan HABERDİ. Bu abone o boşluğu kapatır: beş tahtanın TEK GEÇİDİ
    // (`handleLeaderboardJob`) bir skor yazdığı an burası duyar.
    //
    // ⚠ SATIR GÖNDERİLMİYOR, YALNIZ "DEĞİŞTİ" SİNYALİ. Sıralamanın kendisi
    // sunucuda hesaplanır ve istemci onu KENDİ sayfalama/filtresiyle çeker —
    // aksi hâlde her istemciye kendi filtresine uymayan bir liste giderdi ve
    // iki katmanda iki sıralama doğardı ([[feedback_muhur_kapsami_tiptir]]).
    //
    // ⚠ YALNIZ ABONE OLANA: sıralama ekranını açmamış oyuncuya kare gitmez
    // (`liveEvents` emsali). Kapalı ekran için ağ trafiği yoktur.
    await subscriber.subscribe(LEADERBOARD_UPDATE_CHANNEL, message => {
      if (clients.size === 0) return;
      try {
        const evt = JSON.parse(message) as PubSubEvent<{
          kind: string;
          userId: string;
          scoredAt: string;
        }>;
        if (!evt?.payload?.kind) return;
        const frame = JSON.stringify({
          type: 'leaderboard:update',
          payload: {
            kind: evt.payload.kind,
            userId: evt.payload.userId,
            scoredAt: evt.payload.scoredAt,
          },
        });
        clients.forEach(({ ws }) => {
          if (ws.readyState === WebSocket.OPEN && ws.subscriptions?.has(LEADERBOARD_WS_TOPIC)) {
            try { ws.send(frame); } catch {}
          }
        });
      } catch (e) {
        logger.error(`Redis leaderboard:update parse error: ${String(e)}`);
      }
    });
    logger.info(`WS: subscribed ${LEADERBOARD_UPDATE_CHANNEL}`);
  } catch (err) {
    logger.error(`WS: Redis subscribe fail: ${String(err)}`);
  }
}

async function pushCurrentLFAState(userId: string) {
  try {
    await initLFAState(userId);
    const state = await getLFAState(userId);
    if (!state) return;

    const now = Date.now();
    const isOmegatsuActive = omegatsuFaziAcikMi(state.omegatsu_end_ts, now);

    // Fire expiry check — 100s geçtiyse stack'ler sönmüş
    let fireStacks = parseInt(state.fire_stacks ?? "0", 10);
    const fireLastStackTs = parseInt(state.fire_last_stack_ts ?? "0", 10);
    if (fireStacks > 0 && fireLastStackTs > 0 && (now - fireLastStackTs) >= 100_000) {
      fireStacks = 0;
      // Redis'te de sıfırla
      const key = `lfa:state:${userId}`;
      publisher.hSet(key, { fire_stacks: "0", fire_aps_accumulator: "0" }).catch(() => {});
    }

    sendToClient(userId, {
      type: 'lfa:state_update',
      payload: {
        rawCombo: state.combo,
        displayCombo: state.combo,
        rawScore: state.score,
        displayScore: formatHugeNumber(state.score),
        isOmegatsuActive,
        isOmegatsuTriggered: false,
        p1xEarned: "0",
        fireStacks,
      },
    });

    // Check for pending Omegatsu drops that failed to deliver before disconnect
    await resendPendingDrop(userId, sendToClient);
  } catch (err) {
    logger.error(`Failed to push initial LFA state for ${userId}`, err);
  }
}

// 2026-05-02 — Eski `startMarketPricePush` (5sn snapshot polling +
// broadcast) silindi. Saliesine fanout `MARKET_PRICE_UPDATE_CHANNEL`
// Redis Pub/Sub subscriber'ında — binance.service.ts her flush'ta
// (~500ms) publish eder, sıfır gecikmeyle client'a iletilir.

/**
 * 🔴 TESLİM SONUCUNU BİLDİRİR — eskiden `void` idi (2026-08-22).
 *
 * Soket kapalıysa bu fonksiyon hiçbir şey yapmadan dönüyordu ve çağıran
 * BAŞARISIZLIĞI ÖĞRENEMİYORDU. `lfa.socket.ts` tam da bunun ardından
 * "Drop delivered successfully" diyerek bekleyen drop anahtarını SİLİYORDU —
 * yani teslim edildiği DOĞRULANMADAN güvenlik ağı kaldırılıyordu.
 *
 * Ağın kendi gerekçesi kodda yazılı: *"Store pending drop in Redis before
 * sending (SURVIVES DISCONNECTS)"*. Ağ tam da kopma için kurulmuştu ve
 * kopmada işe yaramıyordu.
 *
 * Dönüş `boolean`: `true` = sokete YAZILDI, `false` = yazılamadı (kapalı ya da
 * hata). Mevcut çağıranların hiçbiri bozulmaz — dönüşü yok sayan çağrı
 * TypeScript'te geçerlidir.
 *
 * ⚠ "Yazıldı" ile "istemci gördü" AYNI ŞEY DEĞİLDİR (TCP tampon). Bu dönüş
 * yalnız `readyState !== OPEN` ve `send` istisnası hâllerini ayırt eder —
 * bugünkü sessiz no-op'tan kesinlikle daha iyi, ama uçtan uca teslim kanıtı
 * DEĞİL. Bunu bilerek yazıyoruz ki sonra "teslim garantisi var" sanılmasın.
 */
/**
 * Bir kanalı dinleyen kullanıcı kimlikleri.
 *
 * ⚠ `clients` haritasını gezer — O(N). Bugünkü ölçekte (50 kullanıcı) ucuz;
 * dünya sohbeti büyürse kanal→kullanıcı ters indeksi gerekir. Sınır YAZILI ki
 * büyüdüğünde "neden yavaşladı" sorusu aranmasın (emsal: presence yayınının
 * O(N²) kaydı, aynı dosyada).
 */
function kanalAboneleri(channel: string): string[] {
  const out: string[] = [];
  for (const [uid, info] of clients) {
    if (info.ws.chatChannels?.has(channel)) out.push(uid);
  }
  return out;
}

function sendToClient(userId: string, message: object): boolean {
  const clientInfo = clients.get(userId);
  if (!clientInfo || clientInfo.ws.readyState !== WebSocket.OPEN) return false;
  try {
    clientInfo.ws.send(JSON.stringify(message));
    return true;
  } catch (error) {
    logger.error(`WS send fail (${userId}): ${String(error)}`);
    return false;
  }
}

/**
 * 🔴 YENİDEN BAĞLANMA FIRTINASI (2026-08-17, plan §1A)
 *
 * Bu fonksiyon HER bağlanma ve HER kopmada çağrılıyor ve içinde TÜM
 * istemcileri geziyor. N istemci aynı anda yeniden bağlanırsa (ağ değişimi,
 * sunucu restart'ı, uygulama güncellemesi) maliyet **N yayın × N alıcı =
 * O(N²) mesaj** olur: 1.000 istemcide ~1.000.000 gönderim.
 *
 * Bu, ilk kohortun sunucuyu bulamamasının en olası sebebiydi ve yük testi
 * gerektirmiyordu — çarpım kodda görünüyor.
 *
 * ÇÖZÜM BİRLEŞTİRME (coalesce): patlama ne kadar büyük olursa olsun 250 ms
 * içinde TEK yayın çıkar. Sayı zamanla YAKINSAR çünkü yayın gövdesi
 * `clients.size`ı ATEŞLENDİĞİ AN okur — yani her zaman EN GÜNCEL değeri
 * gönderir, eskimiş bir sayıyı değil.
 *
 * ⚠ Gecikme bilinçli ve görünmez: presence sayacı en fazla 250 ms geç
 * güncellenir (HIG hareket bandı 100-500 ms). Doğruluk kaybı YOK.
 */
let presenceYayinTimer: NodeJS.Timeout | null = null;
const PRESENCE_COALESCE_MS = 250;

function broadcastOnlineCount() {
  if (presenceYayinTimer) return; // patlama zaten kuyrukta — ikinci yayın yok
  presenceYayinTimer = setTimeout(() => {
    presenceYayinTimer = null;
    presenceYayinYap();
  }, PRESENCE_COALESCE_MS);
  presenceYayinTimer.unref?.();
}

function presenceYayinYap() {
  const payload = JSON.stringify({ type: 'onlineCount', payload: { count: clients.size } });
  clients.forEach(({ ws, userId }) => {
    if (ws.readyState === WebSocket.OPEN && ws.subscriptions?.has('presence')) {
      try {
        ws.send(payload);
      } catch (error) {
        logger.error(`WS presence send fail (${userId}): ${String(error)}`);
      }
    }
  });
}
