/**
 * cryptohighway.app — KİMLİK + KEŞİF KATMANI (2026-09-28, Recla şef fişi 20260928-2312)
 *
 * ── NEDEN VAR ──────────────────────────────────────────────────────────────
 * Canlı ölçüm (28 Eyl 23:13): sayfalarda JSON-LD **0** · `https://www.` kökle
 * BİREBİR aynı içeriği **200** ile veriyor (yönlendirme yok, kopya site) ·
 * `/llms.txt` **401** (eşleşmeyen yol `app.use(authenticator)`a düşüyor —
 * robots.txt'in 2026-08-19'da yaşadığı sorunun aynısı). Yapay zekâ motorları
 * oyunu kimin yaptığını sayfadan çıkaramıyor; Perplexity oyunu risk
 * çerçevesiyle anlatıyor.
 *
 * ── DERS DAYANAĞI (ham alıntı; harita: plan-anlik/20260928-GEO-DERS-DERIN.md) ─
 *   JSON-LD ... zQK0um6B:933 "step five is to create like a quick json ld file"
 *               01M2JG0G OCR 9564 "structured data (JSON-LD) present for the
 *               site's core entities"
 *   llms.txt .. 01M2JG0G OCR 9355 "at the site root is a reasonable addition"
 *               (zorunlu değil, makul ek)
 *   www 301 ... ders @id / www kuralı VERMİYOR → kanonik kök kodda zaten
 *               `https://cryptohighway.app` (site.shell `koku`) — yönlendirme
 *               o kararın uygulanması [TÜRETİLDİ].
 *
 * ── KİMLİK (zincir-bag bulgusu, 28 Eyl) ────────────────────────────────────
 * Şirketin kendi sitesindeki düğüm `https://pcssoft.org/#organization`
 * (ölçüldü). Yeni bir @id UYDURULMAZ: aynı varlığa üçüncü bir kimlik vermek
 * pcssoft.org ↔ recla.app arasında yaşanan tek-@id-iki-varlık karışıklığının
 * tersini (bir varlık, çok @id) doğururdu. CryptoHighway şirket değil ürün;
 * Organization düğümü yalnız `publisher`/`author` olarak bağlanır.
 *
 * ── YALNIZ ÖLÇÜLMÜŞ ALAN ───────────────────────────────────────────────────
 * App Store alanları iTunes lookup'tan (id6758083635, 28 Eyl 23:1x, us + tr):
 * trackName · bundleId · sellerName · genres · price 0 · minimumOsVersion 17.6
 * · contentAdvisoryRating 17+ · releaseDate 2026-09-15 · dil EN+TR.
 * `userRatingCount` **0** → aggregateRating YAZILMAZ (sayı yoksa basılmaz).
 * `softwareVersion` yazılmaz: her sürümde değişir, bu dosya onu bilemez.
 */
import { Request, Response, NextFunction } from 'express';
import type { Lang } from './site.shell';

export const KOK = 'https://cryptohighway.app';
export const APP_STORE_ID = '6758083635';
export const APP_STORE_URL = `https://apps.apple.com/app/id${APP_STORE_ID}`;

/**
 * Oyunun sosyal hesapları (2026-09-29, Bağlantı robotu · Recla şef fişi 20260929-0124).
 * Her biri tarayıcıda ölçüldü (29 Eyl 01:3x): IG @cryptohighway.app (profil "CryptoHighway •
 * Satoshi's Keyboard", bio App Store bağlantısı) · X @CryptoHighwayAp · TikTok @cryptohighway.app ·
 * YouTube @Crypto.Highway (başlık "CryptoHighway - YouTube"; kırmızı örnek: var olmayan @ad 404).
 * Kaynak: Bilinc/orkestra/plan-anlik/20260928-HESAP-HARITASI (DÜZELTME 29 Eyl 00:5x).
 * Ölçülmeyen hesap buraya yazılmaz. Sıra = alt bilgideki sıra.
 */
export const SOSYAL: ReadonlyArray<{ ad: string; etiket: string; url: string }> = [
  { ad: 'Instagram', etiket: '@cryptohighway.app', url: 'https://www.instagram.com/cryptohighway.app/' },
  { ad: 'X', etiket: '@CryptoHighwayAp', url: 'https://x.com/CryptoHighwayAp' },
  { ad: 'TikTok', etiket: '@cryptohighway.app', url: 'https://www.tiktok.com/@cryptohighway.app' },
  { ad: 'YouTube', etiket: '@Crypto.Highway', url: 'https://www.youtube.com/@Crypto.Highway' },
];

/** Şirketin kendi Instagram hesabı (pcssoft.org prototip/sosyal-bag ile aynı; ölçüldü 29 Eyl). */
export const PCS_INSTAGRAM = 'https://www.instagram.com/pcssoft/';

/** pcssoft.org'un KENDİ Organization düğümü (canlı ölçüm, 28 Eyl). */
export const PCS_ORG_ID = 'https://pcssoft.org/#organization';

/**
 * Uygulamanın tek cümlelik tanımı — landing `COPY[lang].sub` ile BİREBİR.
 * Kopya burada çünkü landing → site.shell → seo zincirinde landing'i import
 * etmek döngü kurar. Kayma testi: tests/app/seo-kimlik.test.ts (landing
 * gövdesinde aynı cümle aranır).
 */
export const APP_TANIM: Record<Lang, string> = {
  en: 'CryptoHighway is a focus-training game set in a simulated crypto world. Live BTC, ETH and SOL prices — and not a single real dollar.',
  tr: 'CryptoHighway, simüle bir kripto dünyasında geçen bir odak antrenmanı oyunu. Canlı BTC, ETH ve SOL fiyatları — ve tek bir gerçek dolar bile yok.',
};

type Dugum = Record<string, unknown>;

/** Şirket düğümü — pcssoft.org ve recla.app'teki #kurum ile aynı olgular. */
function kurum(): Dugum {
  return {
    '@type': 'Organization',
    '@id': PCS_ORG_ID,
    name: 'PCS Yazılım',
    alternateName: 'PCSsoft',
    legalName: 'PCS Yazılım Organizasyon Limited Şirketi',
    url: 'https://pcssoft.org/',
    // pcssoft.org #organization sameAs ile aynı (prototip/sosyal-bag: LinkedIn + IG @pcssoft).
    sameAs: ['https://www.linkedin.com/company/pcssoft/', PCS_INSTAGRAM],
  };
}

/**
 * Sayfanın JSON-LD grafiği. `kanonik` = sayfanın kendi kanonik URL'si,
 * `sayfaAdi` = `<title>`. Her sayfa aynı site/uygulama/kurum düğümlerini ve
 * kendi WebPage düğümünü taşır.
 */
export function jsonLdGrafi(lang: Lang, kanonik: string, sayfaAdi: string, aciklama: string): Dugum {
  const uygulama: Dugum = {
    '@type': ['MobileApplication', 'VideoGame'],
    '@id': `${KOK}/#app`,
    name: 'CryptoHighway',
    alternateName: 'CryptoHighway: Trade Sim Game',
    description: APP_TANIM[lang],
    url: `${KOK}/`,
    sameAs: [APP_STORE_URL, ...SOSYAL.map(h => h.url)],
    installUrl: APP_STORE_URL,
    operatingSystem: 'iOS 17.6+',
    applicationCategory: 'GameApplication',
    genre: ['Simulation', 'Education', 'Strategy'],
    gamePlatform: 'iOS',
    contentRating: '17+',
    inLanguage: ['en', 'tr'],
    datePublished: '2026-09-15',
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
    author: { '@id': PCS_ORG_ID },
    publisher: { '@id': PCS_ORG_ID },
  };
  const site: Dugum = {
    '@type': 'WebSite',
    '@id': `${KOK}/#website`,
    name: 'CryptoHighway',
    url: `${KOK}/`,
    inLanguage: ['en', 'tr'],
    publisher: { '@id': PCS_ORG_ID },
  };
  const sayfa: Dugum = {
    '@type': 'WebPage',
    '@id': `${kanonik}#webpage`,
    url: kanonik,
    name: sayfaAdi,
    description: aciklama,
    inLanguage: lang,
    isPartOf: { '@id': `${KOK}/#website` },
    about: { '@id': `${KOK}/#app` },
  };
  return { '@context': 'https://schema.org', '@graph': [kurum(), site, uygulama, sayfa] };
}

/**
 * `<script type="application/ld+json">` gövdesi. `</` kaçırılır: metinde
 * `</script>` geçerse blok erken kapanıp sayfaya sızamaz.
 */
export function jsonLdBetigi(graf: Dugum): string {
  const govde = JSON.stringify(graf).replace(/</g, '\\u003c');
  return `<script type="application/ld+json">${govde}</script>`;
}

/**
 * /llms.txt — yapay zekâ motorları için düz metin özet. YALNIZ ölçülmüş olgu:
 * her satırın kaynağı sitenin kendi sayfaları (/, /how, /honest) ya da App
 * Store kaydı. Yatırım dili YOK — sayfanın kendi "Not an investment / Not
 * financial advice" cümleleri aynen taşınır.
 */
export function llmsMetni(): string {
  return [
    '# CryptoHighway',
    '',
    `> ${APP_TANIM.en}`,
    '',
    'CryptoHighway is a free iOS game (App Store category: Games — Simulation, Education, Strategy) made by PCS Yazılım (PCS Yazılım Organizasyon Limited Şirketi, https://pcssoft.org/). The player trains focus in LFA, a tap-chain dōjō, then trades simulated positions on live BTC, ETH and SOL prices in the Terminal.',
    '',
    '## What it is not',
    '- Not an exchange: no deposits, no withdrawals, no cash-out.',
    '- Not an investment: nothing can be sold for money.',
    '- Not financial advice.',
    '',
    '## Facts',
    '- Money buys Gold and subscriptions; money does not buy P1X or rank.',
    '- Rank is the raw tap count, counted on the server.',
    '- Languages: English, Turkish.',
    `- App Store: ${APP_STORE_URL}`,
    '- Support: support@cryptohighway.app',
    '',
    '## Pages',
    `- [Home](${KOK}/): what the game is`,
    `- [How it works](${KOK}/how): the loop — train, test, feel, carry`,
    `- [The honest part](${KOK}/honest): what money can and cannot buy`,
    `- [Founders](${KOK}/founders): the first 10,000 accounts`,
    `- [Privacy Policy](${KOK}/privacy) · [Terms of Use](${KOK}/terms)`,
    '',
    '## Company',
    '- PCS Yazılım: https://pcssoft.org/',
    '- Also by PCS Yazılım: Recla — https://recla.app/',
    '',
  ].join('\n');
}

/**
 * www → çıplak alan adı. Canlıda `https://www.cryptohighway.app` kökle
 * birebir aynı içeriği 200 ile veriyordu (kopya site; kanonik etiketi tek
 * başına bunu kapatmaz). GET/HEAD 301; öbür yöntemler 308 (gövde ve yöntem
 * korunur — www'den açılmış bir form POST'u kaybolmaz).
 *
 * AASA güvenli: uygulamanın associated domains'i `cryptohighway.app` +
 * `api.cryptohighway.app` (well-known.route.ts:44); www orada YOK.
 *
 * `req.hostname` — `trust proxy` 1 olduğu için nginx `X-Forwarded-Host`
 * geçirirse onu, geçirmezse `Host`u okur. nginx `Host`u upstream adıyla
 * değiştiriyorsa bu ara katman canlıda tetiklenmez → sunucu adımı SONUC'ta.
 */
export function wwwYonlendir(req: Request, res: Response, next: NextFunction): void {
  if ((req.hostname ?? '').toLowerCase() !== 'www.cryptohighway.app') return next();
  const kod = req.method === 'GET' || req.method === 'HEAD' ? 301 : 308;
  res.redirect(kod, `${KOK}${req.originalUrl}`);
}
