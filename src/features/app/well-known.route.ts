// src/features/app/well-known.route.ts
//
// `.well-known` — PROTOKOL AD ALANI (RFC 8615). Bugünkü tek sakini Apple
// Universal Links'in `apple-app-site-association` (AASA) belgesi.
//
/**
 * 🔴 KUSUR NEYDİ — UNIVERSAL LINK YAPISAL OLARAK İMKÂNSIZDI (TR-06)
 *
 * ═══ NASIL GÖRÜNÜYORDU ═══════════════════════════════════════════════════
 * Depoda `apple-app-site-association` GEÇMİYORDU (ölçüm: iki repo + tüm
 * `.ts/.js/.json/.plist/.entitlements` → 0 isabet). Dosya olmayınca istek
 * `src/app.ts`teki YOLSUZ `app.use(authenticator)` katmanına düşüyordu ve
 * `authenticator` Bearer başlığı olmayan HER isteği `HttpError(401)` ile
 * kesiyordu (auth.ts SEMBOL `if (!authHeader || !authHeader.startsWith(`).
 * Yani canlı `/.well-known/apple-app-site-association` → **HTTP 401**.
 *
 * Apple'ın `swcd` servisi bu belgeyi ANONİM çeker — token taşımaz, taşıyamaz.
 * 401 alınca ilişkilendirme HİÇ kurulmaz: `applinks` sessizce ölür. Bu bir
 * "eksik özellik" değil, YAPISAL İMKÂNSIZLIK sınıfıydı; kaç link paylaşılırsa
 * paylaşılsın hiçbiri uygulamayı açamazdı.
 *
 * ═══ NEDEN BU ÇÖZÜM ══════════════════════════════════════════════════════
 * · AYRI ROUTER, `site.route.ts`in İÇİNE DEĞİL: `.well-known` bir protokol
 *   ad alanıdır, pazarlama sitesi içeriği değil. `site.route.ts` kabuk +
 *   telemetri (`recordSiteView`) taşır; makine-okur bir protokol belgesinin
 *   ziyaretçi sayacına ya da `site.shell` sürümüne bağlanması yanlış olurdu.
 *   Ayrıca bu router `authenticator`DAN ÖNCE mount edilmek ZORUNDA ve bunu
 *   kendi dosyasında söylemek, başka bir dosyanın yan etkisine bırakmaktan
 *   sağlamdır. (`robots.txt`/`sitemap.xml` emsali site kabuğuna ait; AASA
 *   değil.)
 * · İKİ YOL, TEK İŞLEYİCİ: Apple önce `/.well-known/...` dener, bulamazsa
 *   kök `/apple-app-site-association`a düşer. İkisi de AYNI fonksiyonu
 *   çağırır — ikinci bir belge/sözlük DOĞMAZ.
 * · `exclude` KULLANILMAZ, SADECE ALLOWLIST: Apple'ın `components`
 *   dizisindeki eşleşme sırası (ilk mi son mu kazanır) sürümler arasında
 *   belirsiz okunuyor. Bir `exclude` girdisi yanlış sırada durursa /privacy
 *   ve /terms uygulamaya kaçırılabilir — ve o iki sayfa Apple Review'un
 *   TARAYICIDA açtığı sayfalardır. Yalnızca izin verilen yolları saymak
 *   SIRA-BAĞIMSIZDIR: listede olmayan hiçbir URL eşleşmez.
 *
 * ═══ SINIRLARI — AÇIKÇA YAZILIYOR ════════════════════════════════════════
 * 1. Bu belge TEK BAŞINA universal link'i AÇMAZ. iOS tarafında
 *    `CryptoHighway.entitlements` içinde `com.apple.developer.associated-
 *    domains` → `applinks:cryptohighway.app` + `applinks:api.cryptohighway.app`
 *    GEREKİR. Ölçüldü (2026-08-22): iOS deposunda `associated-domains` →
 *    0 isabet. O kalem BU dosyanın kapsamı dışında.
 * 2. Aşağıdaki yolların WEB KARŞILIĞI YOK. Uygulama kurulu değilse bu URL'ler
 *    bugün de 401 döner — yani bu dosya hiçbir şeyi KÖTÜLEŞTİRMEZ, ama
 *    "kurulu değilse zarif düşüş" ayrı bir kalemdir.
 */
import { Router, Request, Response } from 'express';

/**
 * KİMLİK — UYDURULMADI, REPODAN OKUNDU.
 *
 * `APPLE_TEAM_ID` kaynağı (iki bağımsız yer, aynı değer):
 *   · CryptoHighwayIOS/ExportOptions.plist  → <key>teamID</key> CB27R6K37R
 *   · CryptoHighway.xcodeproj/project.pbxproj → DEVELOPMENT_TEAM = CB27R6K37R
 *     (Debug + Release, PRODUCT_BUNDLE_IDENTIFIER = com.pcs.cryptohighway olan
 *     hedefte). ⚠ Aynı dosyada İKİNCİ bir `DEVELOPMENT_TEAM = J746UW3NMH`
 *     daha var; o konfigürasyon bizim bundle id'mizi TAŞIMIYOR. Ham sayıya
 *     ("2 takım kimliği bulundu") değil, hedefe bakıldı.
 *
 * `APPLE_BUNDLE_ID` kaynağı (bu depo, üç yer):
 *   store-provider/apple.jws-verifier.ts SEMBOL BUNDLE_ID ·
 *   store-provider/apple.adapter.ts SEMBOL bundleId · app/legal.route.ts metni.
 *   Nöbet bu ikisinin AYRIŞMASINI ölçer (tests/app/well-known.test.ts).
 *
 * Env override BİLEREK YOK: tanımsız env sessizce yanlış bir appID üretir ve
 * hata ancak Apple ilişkilendirmeyi kuramayınca — yani haftalar sonra —
 * görünür. Sabit yanlışsa nöbet ANINDA kırmızı yanar.
 */
export const APPLE_TEAM_ID = 'CB27R6K37R';
export const APPLE_BUNDLE_ID = 'com.pcs.cryptohighway';
export const APPLE_APP_ID = `${APPLE_TEAM_ID}.${APPLE_BUNDLE_ID}`;

/**
 * UYGULAMAYA AÇILACAK YOLLAR.
 *
 * Küme UYDURULMADI: iOS'ta zaten var olan KANONİK derin-link sözlüğünden
 * alındı — `CryptoHighway/Components/MainTab/PushDeepLinkHost.swift`
 * SEMBOL `route(_ path: String)` içindeki `case` kümesi. Push tarafı bu yedi
 * hedefi tanıyor; universal link tarafının FARKLI bir küme tanıması iki
 * gerçek doğururdu.
 */
export const UYGULAMA_YOLLARI = [
  '/lfa',
  '/activity',
  '/store',
  '/terminal',
  '/pro',
  '/signals',
  '/market/deployments',
] as const;

/**
 * TARAYICIDA KALMASI ZORUNLU YOLLAR — allowlist'e ASLA girmez.
 *
 * `/privacy` ve `/terms` Apple Review'un token'sız açtığı yasal sayfalardır;
 * uygulamaya kaçarlarsa reviewer sayfayı göremez. `/` · `/how` · `/honest` ·
 * `/founders` dönüşüm hunisidir (landing + derin sayfalar) ve uygulaması
 * OLMAYAN ziyaretçi için vardır. `robots.txt`/`sitemap.xml` makine yollarıdır.
 *
 * Bu dizi belgeye GİRMEZ; yalnızca nöbetin "hiçbiri eşleşmiyor" iddiasını
 * çapalar (SEMBOL: tests/app/well-known.test.ts).
 */
export const TARAYICIDA_KALIR = [
  '/',
  '/how',
  '/honest',
  '/founders',
  '/privacy',
  '/terms',
  '/robots.txt',
  '/sitemap.xml',
  '/llms.txt',
] as const;

/** Apple AASA belgesi (components biçimi — iOS 13+). */
export interface AasaBelgesi {
  applinks: {
    details: Array<{
      appIDs: string[];
      components: Array<{ '/': string }>;
    }>;
  };
}

/**
 * Belgeyi ÜRETİR (her istekte yeniden, paylaşılan mutable nesne yok).
 *
 * Her hedef için İKİ desen: tam yol (`/lfa`) ve alt yollar (`/lfa/*`).
 * Tek `\/lfa*` deseni kullanılmadı çünkü Apple'da `*` sıfır-veya-daha-fazla
 * karakterdir ve `/store*` ileride eklenecek bir `/storefront` sayfasını da
 * yutardı — ön-ek sızıntısı sessizdir.
 */
export function aasaBelgesi(): AasaBelgesi {
  const components = UYGULAMA_YOLLARI.flatMap(yol => [{ '/': yol }, { '/': `${yol}/*` }]);
  return {
    applinks: {
      details: [
        {
          appIDs: [APPLE_APP_ID],
          components,
        },
      ],
    },
  };
}

const router = Router();

/**
 * TEK İŞLEYİCİ. `Content-Type: application/json` ZORUNLU (Apple başka türü
 * reddeder) ve dosya UZANTISIZ sunulur. Gövde imzasız düz JSON'dur — Apple
 * 2020'den beri imzalı (CMS) AASA istemiyor, HTTPS + 200 + JSON yeterli.
 */
const aasaGonder = (_req: Request, res: Response): void => {
  res.type('application/json');
  res.status(200).json(aasaBelgesi());
};

// Apple ÖNCE bunu dener.
router.get('/.well-known/apple-app-site-association', aasaGonder);
// Bulamazsa köke düşer — aynı işleyici, ikinci bir gerçek doğmuyor.
router.get('/apple-app-site-association', aasaGonder);

export default router;
