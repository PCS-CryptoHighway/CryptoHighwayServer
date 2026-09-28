// src/app.ts
import './core/config/json';
import express from 'express';
import path from 'path';
import cors from 'cors';
import helmet from 'helmet';
import loggerMiddleware from './core/middlewares/logger';
import errorMiddleware from './core/middlewares/error';
import { networkShieldLimiter, authenticatedUserLimiter } from './core/middlewares/rate-limit';
import { authenticator } from './core/middlewares/auth';
import userRouter from './features/user/user.route';
import healthRouter from './features/health/health.routes';
import authRouter from './features/auth/auth.route';
import categoryRouter from './features/category/category.route';
import gameRouter from './features/game/game.route';
import itemRouter from './features/item/item.route';
import configurationRouter from './features/configuration/configuration.route';
import featureFlagRouter from './features/configuration/feature-flag.route';
import analyticsRouter from './features/analytics/analytics.route';
import experimentRouter from './features/experiment/experiment.route';
import storeOfferRouter from './features/store-offer/store-offer.route';
import questRouter from './features/quest/quest.route';
import fightArenaRouter from './features/fightarena/fightarena.route';
import dailyReturnRouter from './features/daily-return/daily-return.route';
import seasonRouter from './features/season/season.route';
import eventsRouter from './features/events/events.route';
import vipRouter from './features/vip/vip.route';
import ordersRouter from './features/orders/orders.route';
import trialRouter from './features/trial/trial.route';
import tmeRouter from './features/tme/tme.route';
import caravanRouter from './features/caravan/caravan.route';
import caravanPublicRouter from './features/caravan/caravan.public.route';
import storeRouter from './features/store/item/store.item.route';
import offerRouter from './features/p2p/offer/offer.route';
import tradeRouter from './features/p2p/trade/trade.route';
import { setupSwagger } from './core/config/swagger';
import preRegistrationRouter from './features/pre-registration/pre-registration.route';
import siteRouter from './features/app/site.route';
import wellKnownRouter from './features/app/well-known.route';
import { initEventConsumers } from './core/config/eventBus';
import memoryCoreRouter from './features/memoryCore/memoryCore.route';
import photonRouter from './features/photon/photon.route';
import marketRouter from './features/market/market.route';
import friendRouter from './features/friend/friend.route';
import chatRouter from './features/chat/chat.route';
import giftRouter from './features/gift/gift.route';
import barterRouter from './features/barter/barter.route';
import clashRouter from './features/clash/clash.route';
import activeMissionRouter from './features/leverage/activeMission/activeMission.route';
import deploymentRouter from './features/leverage/deployment/deployment.route';
import favoriteRouter from './features/leverage/favorite/favorite.route';
import leaderboardRouter from './features/leaderboard/leaderboard.route';
import missionRouter from './features/mission/mission.route';
import storeProductRouter from './features/store-product/store-product.route';
import purchaseRouter from './features/purchase/purchase.route';
import notificationRouter from './features/notification/notification.route';
import rewardRouter from './features/reward/reward.route';
import subscriptionRouter from './features/subscription/subscription.route';
import subscriptionWebhookRouter from './features/subscription/subscription.webhook.route';
import uiLogRouter, { uiLogBodyGuard } from './features/ui-log/ui-log.route';
import uiLogPrivateRouter from './features/ui-log/ui-log.private.route';
import avatarRouter from './features/avatar/avatar.route';
import lfaRouter from './features/lfa/lfa.route';
import statisticsRouter from './features/statistics/statistics.route';
import statsPublicRouter from './features/statistics/statistics.public.route';
import { appInfoPublicRouter, appInfoProtectedRouter } from './features/app/app.route';
import disclaimerRouter from './features/app/disclaimer.route';
import legalRouter from './features/app/legal.route';
import { refundRouter } from './features/refund';
import marketplaceRouter from './features/marketplace/marketplace.route';

import refinementRouter from './features/refinement/refinement.route';
import showcaseRouter from './features/showcase/showcase.route';
import showcaseWitnessRouter from './features/showcase/seyirci/seyirci.route';
import pcsRouter from './features/p1xelScore/p1xelScore.route';
import { bigIntInterceptor } from './core/middlewares/bigint-interceptor';

import v3AppleRouter from './features/v3-apple/apple.route';
import v3TycoonRouter from './features/v3-tycoon/tycoon.route';
import v3BadgeRouter from './features/v3-badge/badge.route';
import v3ExchangeRouter from './features/v3-exchange/exchange.route';
import v3PromptRouter from './features/v3-prompt/prompt.route';
import dailyChallengeRouter from './features/daily-challenge/daily-challenge.route';
import defterRouter from './features/defter/defter.route';
import seferRouter from './features/sefer/sefer.route';
import huntRouter from './features/hunt/hunt.route';
import tallyRouter from './features/tally/tally.route';
import dailyChallengeAdminRouter from './features/daily-challenge/daily-challenge.admin.route';
import kpiAdminRouter from './features/analytics/kpi.admin.route';
import intelPanelRouter from './features/mission/intel-panel.route';
import { resolveLocale } from './middleware/resolveLocale';
import landingRouter from './features/app/landing.route';
import { wwwYonlendir } from './features/app/seo';

const app = express();
app.set('trust proxy', 1);
// 2026-09-28 — www.cryptohighway.app kökle BİREBİR aynı içeriği 200 ile
// veriyordu (kopya site). Her şeyden ÖNCE: kopya yüzey hiçbir katmana ulaşmaz.
app.use(wwwYonlendir);
// 2026-07-07 — iOS APIClient yalnız 2xx kabul eder (APIClient.swift:189);
// Express'in otomatik ETag'i eşleşmede 304 + BOŞ gövde döndürüyordu → client
// response'u decode edemiyor, pair listesi hiç dolmuyordu ("Select Pair boş"
// bug'ının kök nedeni; nginx log: GET /marketplace/pairs 304 + count:26).
// ETag kapalı → her istek 200 + tam gövde. Payload'lar küçük, trafik düşük.
app.set('etag', false);

// LFA-only launch: çekirdek-dışı/gated TİCARET uçları mount edilmez
// (p2p/exchange/prompts). ⚠ `photon` 2026-08-27'de BU LİSTEDEN ÇIKTI —
// mini-oyun P2P ban riskinin parçası değil; kendi bayrağıyla kapılı
// (`PHOTON_ENABLED`). Bu satır güncellenmeseydi bir sonraki tur onu kaynak
// sayıp yanlış kapıyı arardı ([[feedback_karar_kaydi_once]]).
// GÜVENLİ DEFAULT (audit HIGH): gate VARSAYILAN OLARAK AÇIK — yalnızca env AÇIKÇA
// 'false' ise kapanır. Böylece env tanımsız/yanlış değerdeyse P2P (gerçek-kripto
// ONCHAIN_IN) yanlışlıkla canlıya çıkmaz (ban riski). Post-launch re-enable için
// explicit LFA_ONLY_LAUNCH=false.
const LFA_ONLY_LAUNCH = process.env.LFA_ONLY_LAUNCH !== 'false';
if (LFA_ONLY_LAUNCH) {
  // eslint-disable-next-line no-console
  console.info('[boot] LFA_ONLY_LAUNCH=true — trading endpoints disabled');
}

initEventConsumers();
// 2026-06-11 — Helmet security headers (X-Frame-Options, X-Content-Type-Options,
// Strict-Transport-Security, vb.). Disable X-Powered-By, contentSecurityPolicy
// off (Swagger UI inline script kullanır; ayrı CSP gerekirse policy bazlı aç).
// Audit BLOCKER fix.
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false,
}));
app.use(loggerMiddleware);
// PK-güvenlik-07 (2026-08-22) — `/logs` GÖVDE TAVANI. SIRA ZORUNLUDUR: bu satır
// global `express.json()`DAN ÖNCE gelmelidir. body-parser gövdeyi bir kez
// ayrıştırınca `req._body` işaretler ve sonraki ayrıştırıcı çekilir — yani İLK
// AYRIŞTIRICI KAZANIR. Aynı sınır `ui-log.route.ts` içine `router.use(...)` ile
// konsaydı NO-OP olurdu: router bu satırdan çok sonra çalışır, gövde çoktan
// 100kb'lık global varsayılanla okunmuş olurdu.
// Mount YOLA BAĞLIDIR (`/logs`): aşağıdaki global ayrıştırıcı ve onun 100kb
// varsayılanı diğer public uçlar (`/market`, `/analytics`, `/auth` …) için
// AYNEN durur — bu daraltma yalnız kimliksiz log ucunu kapsar.
app.use('/logs', uiLogBodyGuard);
app.use(express.json());
app.use(bigIntInterceptor);
// Y-09 — her istekte Accept-Language → req.locale ('en'|'tr'); içerik dönen
// uçlar dili buradan okur (ilk tüketici: legal.route privacy/terms).
app.use(resolveLocale);
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);

      const allowedOrigins = [
        'https://cryptohighway.app',
        'https://api.cryptohighway.app',
        'http://localhost:3000',
      ];

      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }

      return callback(new Error('Not allowed by CORS'));
    },
    credentials: true,
  }),
);

setupSwagger(app);

// 1. KATMAN — ağ (IP) kalkanı. Eskiden BURADAKİ tek sınır (60 sn / 300, IP
// anahtarlı) her şeydi: aynı NAT arkasındaki birkaç kişi kotayı doldurunca o
// ağdan kayıt olmaya çalışan yeni kullanıcı 429 + düz metin alıyordu. Kalkan
// kaldı ama artık tek başına politika değil; gerçek kullanıcı payı
// `authenticatedUserLimiter`'da, kayıt yolu ise kendi e-posta anahtarlı
// sınırlarında ölçülüyor. Ayrıntı: core/middlewares/rate-limit.ts
app.use(networkShieldLimiter);

// cryptohighway.app açılış sayfası — kök domain nginx'ten aynı node'a
// proxy'lenir; route erken mount edilir ki kökteki 401 üreten katmanlara
// düşmesin. Yalnız GET / yakalar, diğer route'ları gölgelemez.
// Derin site sayfaları (/how · /honest · /founders) — landing '/' kökünü
// aldığı için ÖNCE mount edilir; Express ilk eşleşeni kullanır.
// 🔴 UNIVERSAL LINK — AASA BELGESİ AUTH'SUZ SERVİS EDİLMELİ (2026-08-22).
// Ölçüldü: `/.well-known/apple-app-site-association` canlıda **HTTP 401**
// dönüyordu. Dosya hiç yoktu, istek kökteki yolsuz `app.use(authenticator)`
// katmanına düşüyor ve Bearer başlığı olmayan her istek reddediliyordu.
// ⚠ Apple bu belgeyi ANONİM çeker — 401 alırsa universal link HİÇ KURULMAZ,
// yani paylaşılan hiçbir https:// linki uygulamayı açamaz.
// Bu yüzden `authenticator`dan ÖNCE ve site rotalarından da ÖNCE mount edilir.
app.use('/', wellKnownRouter);
app.use('/', siteRouter);
app.use('/', landingRouter);
// 11.2 D1 (2026-09-10) — SİTE GÖRSELLERİ. Açılış sayfasının üç oda görseli
// (`src/features/app/static/{en,tr}/*.jpg` · 540 px · <250 KB). YOLA BAĞLI
// mount (`/site-assets`): başka hiçbir rotayı gölgelemez. `authenticator`dan
// ÖNCE, çünkü tarayıcı `<img>`i Bearer'sız çeker (AASA ve robots.txt ile
// aynı sebep — ölçülmüştü: eşleşmeyen yol 401'e düşüyor).
// `__dirname` src/ (ts-node/jest) ya da dist/ (prod); ikisinde de görseller
// `features/app/static` altında — dist kopyasını `npm run build` yapar
// (package.json; tsc .jpg taşımaz). Cache-Control: public, max-age=86400.
app.use(
  '/site-assets',
  express.static(path.join(__dirname, 'features/app/static'), {
    maxAge: 86_400_000,
    index: false,
  }),
);
// Olmayan görsel 404 der — aşağıya düşüp `authenticator`ın 401'ini almaz
// ("yetkisiz" ile "yok" aynı şekle sahip olamaz).
app.use('/site-assets', (_req, res) => {
  res.status(404).type('text').send('not found');
});
app.use('/health', healthRouter);
app.use('/market', marketRouter);
app.use('/auth', authRouter);
app.use('/pre-registrations', preRegistrationRouter);
app.use('/avatars', avatarRouter);
app.use('/logs', uiLogRouter);
app.use('/app-info', appInfoPublicRouter);
app.use('/app-disclaimer', disclaimerRouter);
// Public legal pages — Apple App Store Connect form'una verilecek URL'ler.
// Auth gerektirmez (Apple Review reviewer'lar token olmadan erişebilmeli).
//   https://api.cryptohighway.app/privacy        → EN
//   https://api.cryptohighway.app/privacy?lang=tr → TR
//   https://api.cryptohighway.app/terms          → EN
//   https://api.cryptohighway.app/terms?lang=tr  → TR
app.use('/', legalRouter);

// Refund webhook - public (Google Pub/Sub)
app.use('/refund', refundRouter);

// Subscription + Apple S2S webhook'ları — PUBLIC (authenticator'dan ÖNCE).
// Apple App Store Server Notifications V2 / Google Play RTDN / StoreKit2 S2S
// Firebase Bearer token TAŞIMAZ; auth arkasında 401 alıp ölü kalıyorlardı
// (yenileme/iptal/iade/expire hiç işlenmiyordu — audit CRITICAL fix).
// İçsel doğrulama: Apple JWS imza + Google Pub/Sub.
app.use('/subscriptions', subscriptionWebhookRouter);
app.use('/v3/apple', v3AppleRouter);

// Public stats endpoint - no auth required (early bird counter)
app.use('/stats', statsPublicRouter);

// Public routes (no auth) — AdMob SSV callback
app.use('/caravan', caravanPublicRouter);

// 2026-05-05 — Daily challenge admin (web only, header secret auth).
// authenticator'dan ÖNCE mount edilir: Firebase user-auth İSTEMEZ; sadece
// X-Admin-Secret header. iOS app bu route'lara erişmez.
app.use('/admin', dailyChallengeAdminRouter);
app.use('/admin', kpiAdminRouter); // Ö-5 — X-Admin-Secret kapılı KPI panosu
// 21.304 — sinyal paneli: Reader'ın her gün elle doldurduğu form. Aynı
// X-Admin-Secret kapısı; `authenticator`dan ÖNCE, çünkü Firebase+ADMIN rolü
// taşıyan kullanıcı prod'da YOK (ölçüldü).
app.use('/admin', intelPanelRouter);

app.use(authenticator);
// 2. KATMAN — buradan sonrası kimliği doğrulanmış trafiktir; sınır artık IP'ye
// değil KULLANICIYA yazılır. Aynı evden oynayan iki kişi birbirinin kotasını
// yiyemez. Kullanıcı başına tavan eski global tavanla birebir aynıdır.
app.use(authenticatedUserLimiter);
app.use('/logs', uiLogPrivateRouter);
app.use('/users', userRouter);
app.use('/memory-cores', memoryCoreRouter);
app.use('/categories', categoryRouter);
app.use('/games', gameRouter);
app.use('/items', itemRouter);
app.use('/configurations', configurationRouter);
// FAZ-0 — dark-launch altyapısı (remote-config / ilk-parti analytics / A-B)
app.use('/config', featureFlagRouter);
app.use('/analytics', analyticsRouter);
app.use('/experiments', experimentRouter);
app.use('/store-offers', storeOfferRouter); // FAZ-1 (OFFERS_ENABLED arkasında)
app.use('/quests', questRouter); // Dalga 11 FAZ-2 (QUESTS_ENABLED arkasında)
app.use('/fight-arena', fightArenaRouter); // Faz A "DŌJŌ" (FIGHTARENA_ENABLED arkasında)
app.use('/daily-return', dailyReturnRouter); // FAZ-2 (DAILY_ENABLED arkasında)
app.use('/season', seasonRouter); // FAZ-3 Highway Pass (SEASON_ENABLED arkasında)
app.use('/events', eventsRouter); // FAZ-4 Live Events (EVENTS_ENABLED arkasında)
app.use('/vip', vipRouter); // FAZ-5 VIP depth (VIP_ENABLED arkasında)
app.use('/orders', ordersRouter); // Community Doctrine Orders (ORDERS_ENABLED arkasında)
app.use('/trial', trialRouter); // REFORGE TRIAL (REFORGE_TRIAL_ENABLED arkasında)
app.use('/tme', tmeRouter); // TRUE MIND FAZ 1a-ii (TME_ENABLED arkasında; salt-okunur)
app.use('/caravan', caravanRouter);
// P2P currency exchange (PCS/USD/USDT + ONCHAIN_IN) — LFA-only launch'ta gate.
// Kod latent kalır; post-launch Gold Auction House'a dönüştürülür (plan §16.1).
if (!LFA_ONLY_LAUNCH) {
  app.use('/offers', offerRouter);
  app.use('/trades', tradeRouter);
}
app.use('/store', storeRouter);
// Photon mini-oyunlar (minerift/fightarena/mergefall) — client React Native;
// native iOS launch app /photon'u ÇAĞIRMIYOR.
//
// 🔬 DENETİM NOTU 2026-08-27'DE ÖLÇÜLDÜ — YARISI BAYATTI, YARISI DOĞRUYDU:
//   ✅ "usdMultiplier üst-sınırsız → sınırsız P1X mint" — KAPANMIŞ.
//      `room.schema.ts` FAZ-0'da `max(10)` koydu; yorum onu hiç öğrenmedi.
//   🔴 "ApiKey rate-limit enforce edilmiyor" — DOĞRUYDU. `rateLimitPerMin`
//      şemada vardı, yönetim ucundan yazılabiliyordu ve middleware'de
//      HİÇ OKUNMUYORDU (0 isabet). Bugün kapatıldı: `photon.ratelimit.ts`.
//
// ⚠ Bayat bir denetim notu, denetimsizlikten pahalıdır: bir sonraki tur onu
// kaynak sayıp KAPANMIŞ işe gider ([[feedback_karar_kaydi_once]]).
//
// ✅ SKORLAMA ARTIK SUNUCU-OTORİTER (2026-08-27) — yukarıdaki "kalan açık"
// kapandı ve bu satır ölçümle güncellendi, yoksa bir sonraki tur kapanmış
// işe giderdi:
//   · `mine`        → çarpanların DÖRDÜ de odadan; bekleme süresi atomik
//                     koşullu yazımla; ödül eylemi YAPANIN
//   · `submit-score`→ `personalScore` sunucunun saydığı `comboCount`,
//                     süre `runningAt`ten; istemci sözleşmesinde skor YOK
//
// 🔴 VE BİR MUSLUK KAPANDI: `mine` ödülü `base × N` hesaplayıp N oyuncunun
// HEPSİNE yatırıyordu ⇒ saniyede `base × N³` (ölçüldü: N=3'te **27×** solo).
// Bekleme süresi oyuncu başına olduğu için kadro büyüdükçe küpleniyordu ve
// musluğun anahtarı bedavaydı (misafir girişi canlı · `photonRoomId`yi
// istemci seçiyor · `joinRoom`da davet kapısı yok).
//
// 🔬 GATE KALIYOR — AMA GEREKÇESİ DEĞİŞTİ, ÖLÇÜLDÜ 2026-08-27 (ikinci tur).
//
// Yukarıdaki iki ön koşul YAZILIYDI ve BUGÜN İKİSİ DE KARŞILANDI:
//   ✅ "rift çekirdeği henüz YOK" → `features/photon/rift/` VAR:
//      `derinlikHesapla` · `kademeAcilabilirMi` · `yeniAnahtarlar` ·
//      `DIRENC_TABANI` · `ANAHTAR_DERINLIKLERI` · `Room.depth` şemada ·
//      32 test (`tests/rift/`).
//   ✅ "`joinRoom` yalnız `photonRoomId` istiyor" → gizlilik kapısı VAR:
//      `RoomVisibility.PRIVATE` + `roomInvite` + `ROOM_NOT_INVITED` (11 test).
//
// ⚠ VE BU SATIRI GÜNCELLEMEK BİR CİLA DEĞİL: bayat bir ön koşul listesi, bir
// sonraki turu YAPILMIŞ işe gönderir ya da — daha kötüsü — kapanabilir bir
// kararı kapanamaz gösterir ([[feedback_karar_kaydi_once]]).
//
// 🔴 GERÇEK VE TEK KALAN SEBEP: **iOS istemcisi YOK.** Ölçüm: `.swift`
// dosyalarında `photon` geçen dosya sayısı **0** (MineRift adını taşıyan
// bileşenler var ama hiçbiri `/photon`u ÇAĞIRMIYOR). Gate açılsaydı hiçbir
// istemcinin çağırmadığı uçlar açılırdı — deponun kuralı: *açılmamış sistem
// yüzey olamaz*, ve tersi de doğru: **yüzeysiz uç açılmaz.**
//
// 🔴 KAPI DEĞİŞTİ — VE BU BİR GEVŞETME DEĞİL, BİR AYRIŞTIRMA (2026-08-27).
//
// `/photon` (mini-oyunlar) `LFA_ONLY_LAUNCH`a bağlıydı; o env değişkeni ise
// `/offers` + `/trades` + `/v3/exchange`i de kapatıyor ve KENDİ YORUMU varlık
// sebebini *"P2P (gerçek-kripto ONCHAIN_IN) yanlışlıkla canlıya çıkmasın —
// ban riski"* diye yazıyor. Yani iki tamamen farklı risk TEK düğmedeydi:
// Reader mini-oyunları açmak istese **gerçek-kripto yolunu da açardı**.
//
// ⇒ `/photon` artık DAİMA mount edilir ve kendi bayrağıyla kapılıdır
// (`PHOTON_ENABLED`, kapalı doğar ⇒ tüm alt yollar **404**). Davranış
// bugünküyle AYNI; değişen tek şey açılışın P2P'yi beraberinde getirmemesi
// ve istemcinin geliştirme sırasında bayrağı açabilmesi — Clash'in inşa
// edilme yolu birebir buydu.
//
// ⚠ P2P/exchange/prompts kapıları DOKUNULMADAN duruyor (aşağıda ve yukarıda).
// 🔒 AÇILIŞ READER-EL kalır: bayrağı çevirmek bir ürün kararıdır.
app.use('/photon', photonRouter);
app.use('/friends', friendRouter);
// SOHBET MODERASYONU — App Store 1.2 (UGC) zorunlu üçlüsünün HTTP yarısı.
// Mesaj WS'ten gider; rapor/engelleme buradan, çünkü ikisi de tam olarak
// bağlantının bozuk olduğu anda kullanılır. `friends` emsali gibi
// LFA_ONLY_LAUNCH kapısının DIŞINDA — sosyal hat ticaret hattı değildir.
app.use('/chat', chatRouter);
// HEDİYE (M3) — nakit→Gold rayı `transferUserItem` kapısıyla kapalı (GEREK-1353).
app.use('/gifts', giftRouter);
// TAKAS (M3) — item↔item, para YOK. Ad `Trade` DEĞİL: sözlükte o ad
// item↔Gold satışına ait, `P2PTrade` ise para değişimine ([[glossary_naming]]).
app.use('/barters', barterRouter);
// CLASH (M4) — rekabetçi kart maçı. Ad `FightArena` DEĞİL: o ad bugün İKİ
// farklı oyunu birden adlandırıyor (tek kişilik ritim + legacy lobi).
// ⚠ Sosyal hat gibi LFA_ONLY_LAUNCH kapısının DIŞINDA; bahis SIRALAMA
// puanıdır, para değil — ticaret hattına dokunmaz.
app.use('/clashes', clashRouter);
// Marketplace — pair-based item trading (BUY/SELL, Apple-compliant terminology
// per Plan §7.2 separation; ATTACK/REINFORCE leak is in `features/leverage`,
// NOT here). Mounted ALWAYS-ON because Item Terminal tab depends on
// /marketplace/pairs to let users list/buy/sell their virtual items —
// gating it makes the entire Terminal item flow dead. User explicit ask:
// "terminalde item satisa koymak istiyorum".
app.use('/marketplace', marketplaceRouter);
// Plan §60 PASS 15 (2026-04-27) — Pro tab AKTİF (iOS showProTab=true PASS 5).
// Trading route'ları her zaman mount: iOS Pro tab user pozisyon açtığında
// `/processing-queue` POST atar; eski `LFA_ONLY_LAUNCH` gate 404 üretiyordu
// ("🔴 createOrder FAILED: server status 404 Cannot POST /processing-queue").
// Plan §57 PASS 1 sanitize + z.preprocess Apple-safe terminology zaten landed,
// Plan §60.4 SideFormatter UI display tarafında unified — backend her form'u
// (ATTACK/REINFORCE legacy + LONG/SHORT yeni) accept eder.
app.use('/processing-queue', deploymentRouter);
app.use('/active-intel', activeMissionRouter);
app.use('/favorites', favoriteRouter);
app.use('/leaderboards', leaderboardRouter);
app.use('/intel', missionRouter);
app.use('/store-products', storeProductRouter);
app.use('/purchases', purchaseRouter);
app.use('/notifications', notificationRouter);
app.use('/subscriptions', subscriptionRouter);
app.use('/rewards', rewardRouter);
app.use('/lfa', lfaRouter);
app.use('/statistics', statisticsRouter);
app.use('/app-info', appInfoProtectedRouter);

app.use('/refinement', refinementRouter);
app.use('/showcase', showcaseRouter);
// SEYİRCİ ucu (F21.6) — BAŞKASININ vitrini, `username` çapasıyla. Kimlik
// ZORUNLU: bu satır global `app.use(authenticator)` sınırının ALTINDADIR ve
// öyle kalmalıdır. Üstüne taşınırsa PK-güvenlik-28 nöbeti kırmızı yanar.
app.use('/showcases', showcaseWitnessRouter);
// Plan §60 PASS 15 — Pro tab AKTİF. PnL stats endpoint always-on.
app.use('/pcs', pcsRouter);
app.use('/pnl', pcsRouter); // iOS compatibility alias

// V3 modules
// NOT: /v3/apple webhook'u PUBLIC olarak yukarıda (authenticator'dan önce) mount edildi.
app.use('/v3/tycoon', v3TycoonRouter);
app.use('/v3/badges', v3BadgeRouter);
if (!LFA_ONLY_LAUNCH) {
  app.use('/v3/exchange', v3ExchangeRouter);
}
// /v3/prompts: tamamen stub/mock (getRadarIntel sabit {directive:'ATTACK'} döner,
// executePrompt TODO). LLM/AI çağrısı izlenimi verir ('no LLM' kuralı) + aggressive
// 'ATTACK' terminolojisi. Gerçek implementasyon + sanitize gelene kadar gate (audit HIGH).
if (!LFA_ONLY_LAUNCH) {
  app.use('/v3/prompts', v3PromptRouter);
}

// Daily LFA Challenge — Plan §16.3. Always-on (LFA-only launch'ta da
// aktif çünkü read-only modifier endpoint'i, gameplay-additive).
app.use('/daily-challenge', dailyChallengeRouter);

// WHAT REMAINS — sıfırlanmayan defter (21.6). Always-on, BAYRAK YOK:
// beslediği zincir (lfa.socket → mission.progress → user-record) uçtan uca
// bayraksız ölçüldü. Ödeme idempotent (EconomyMutation.idempotencyKey).
app.use('/ledger', defterRouter);

// SEFER (THE OUTBOUND) — oynanmayan varlık, sahadan ÇEKİLEREK getiri üretir.
// Always-on, BAYRAK YOK: iki besleyen kanal da (seri günü · kazanım izi)
// bayraksız. SATIŞ UCU YOK — hızlandırma, paket, slot satın alma yolu
// yoktur; kalibrasyon sayacını yalnız ZİNCİR ilerletir.
app.use('/sefer', seferRouter);

// AV DEFTERİ (THE HUNT) — rastgeleliğin üstüne oyuncunun iradesi konur ve
// NİYET KAYDEDİLİR. Always-on, BAYRAK YOK: üç besleyen kanal da bayraksız
// (günün ilk zinciri · seri günü · mühürlü tahta). SATIŞ UCU YOK — slot
// açan, hak üreten, mesafe kısaltan bir ödeme yolu yoktur. Defter ödül
// ÜRETMEZ; elde edilemeyen şey bile ödül değil PUSULA olur.
app.use('/hunt', huntRouter);

// THE TALLY — çetele (21.6). Always-on, BAYRAK YOK: dört besleyen kanal da
// (longestChainCount · gildedAt · acquisition · kimlik setleri) uçtan uca
// bayraksız ölçüldü. Vuruş izi ve nişan çekimi idempotent
// (EconomyMutation.idempotencyKey); YENİ TABLO YOK, migration YOK.
app.use('/tally', tallyRouter);


app.use(errorMiddleware);

export default app;
