/**
 * cryptohighway.app — DERİN SAYFALAR: /how · /honest · /founders (2026-08-19)
 *
 * ── SKILL KAYIT ZİNCİRİ (strategic-marketing v21) ──────────────────────────
 * Landing KANCAYI atıyor (1. Kural + konum cümlesi + tek form). Ama üç soruyu
 * cevaplayacak yer yoktu ve üçü de FARKLI bir eşiği oynatıyor:
 *
 *   /how      → KESİNLİK. "Tap oyunu ile trading'in ne alakası var?"
 *               `§3.3 ÜRÜN ≠ ÇÖZÜM`: özellik saymak değil MEKANİZMA anlatmak.
 *   /honest   → GÜVEN. Kripto + "founder" + abonelik yan yana gelince ilk
 *               refleks şüphedir. Bu sayfa şüpheyi bastırmaz, KARŞILAR.
 *   /founders → ARZU. Ödül gerçek ve sunucu-sayaçlı; ama sayı basılmaz.
 *
 * ── HER İDDİA KOD-KANITLI (uydurma YOK) ────────────────────────────────────
 *   3.000 Gold ............ early-user-reward.service EARLY_USER_REWARD_GOLD
 *   üç master item ........ EARLY_USER_REWARD_ITEMS = FIRE_MASTER · KEYBOARD
 *                           · REFINE_MASTER   ← SABİT otoritedir
 *   10.000 kontenjan ...... EARLY_USER_TOTAL_SLOTS = 10_000
 *   ömür boyu Basic ....... aynı serviste grant ediliyor (BASIC_APPLE_PRODUCT_ID)
 *   sıralama satılamaz .... lfa.redis.ts `scoreBN += 1n` — ÇİĞ dokunuş sayısı;
 *                           item/abonelik çarpanı skora GİRMİYOR
 *   P1X satılamaz ......... tier-grant.config `p1x: '0'` (tüm kademeler) +
 *                           `refuseP1xGrant` + test = üç savunma katmanı
 *
 * ── YASAKLAR (landing'in kendi hükümleri, AYNEN taşınır) ───────────────────
 * zahmetsizlik dili · tarih vaadi · sahte kıtlık · UYDURMA SAYI (canlı sayaç
 * ucu yok → kontenjan sayısı basılmaz, "sunucuda sayılıyor" denir) ·
 * [K] terimlerin çevrilmesi (LFA · Terminal · Gold · P1X · dōjō · FOUNDER).
 */
import { Router, Request, Response } from 'express';
import { pickLang, renderPage, withLang, Lang } from './site.shell';
import { recordSiteView } from './site-telemetry';
import { llmsMetni } from './seo';

const router = Router();

// ═══════════════════════════════════════════════════════════════════════════
// /how — MEKANİZMA
// ═══════════════════════════════════════════════════════════════════════════
const HOW = {
  en: {
    title: 'How it works — CryptoHighway',
    metaDesc:
      'Focus is trained in LFA, tested on live BTC/ETH/SOL prices, and turned into gear you actually wear. The mechanism, step by step.',
    ogTitle: 'CryptoHighway — one loop, four turns.',
    h1: 'One loop. Four turns.',
    lede:
      'Most trading games sell you the feeling of being rich. This one trains the thing that actually decides whether you keep it: attention under pressure. Here is the whole mechanism — no metaphors.',
    steps: [
      [
        '01',
        'TRAIN — LFA',
        'A tap-chain dōjō. Your combo climbs while you hold rhythm and collapses the moment you drift. Nothing here is bought: rank is your raw tap count on the server, so no item and no subscription can move it. What you build is a habit of not looking away.',
      ],
      [
        '02',
        'TEST — the market',
        'Now take that attention to live BTC, ETH and SOL prices. The chart is real and it does not care about your plan. The positions are simulated, so the only thing at risk is the belief that you were disciplined.',
      ],
      [
        '03',
        'FEEL — it hurts more',
        'This is the turn the other games skip. A red candle on fake money still teaches, because you watched yourself react to it. That flinch is the lesson. The First Rule is not a slogan — it is a prediction, and it comes true on schedule.',
      ],
      [
        '04',
        'CARRY — gear and identity',
        'What you earn does not stay abstract. Drops become gear, gear gets forged, forged gear goes back into the dōjō with you. Your record follows you: a name, a rank, an order you belong to. Then the loop starts again, harder.',
      ],
    ],
    factHead: 'The part people ask about',
    fact:
      'Rank is <b>raw tap count</b>. Not a score formula, not a multiplier — the server counts your inputs one by one. That is why a paying player and a free player stand on the same board.',
    ctaNote: 'Still suspicious? Good. Read the honest part.',
    ctaLabel: 'THE HONEST PART',
    ctaHref: '/honest',
  },
  tr: {
    title: 'Nasıl çalışır — CryptoHighway',
    metaDesc:
      'Odak LFA’da antrene edilir, canlı BTC/ETH/SOL fiyatlarında test edilir ve gerçekten kuşandığın teçhizata dönüşür. Mekanizma, adım adım.',
    ogTitle: 'CryptoHighway — tek döngü, dört dönüş.',
    h1: 'Tek döngü. Dört dönüş.',
    lede:
      'Çoğu trading oyunu sana zengin olma hissini satar. Bu oyun, o hissi koruyup koruyamayacağını belirleyen şeyi antrene ediyor: baskı altında dikkat. Mekanizmanın tamamı aşağıda — mecaz yok.',
    steps: [
      [
        '01',
        'ANTRENMAN — LFA',
        'Bir tap-chain dōjō’su. Ritmi tuttuğun sürece combo’n tırmanır, dikkatin dağıldığı an çöker. Burada hiçbir şey satın alınmaz: sıralama sunucudaki çiğ dokunuş sayındır, yani hiçbir item ve hiçbir abonelik onu oynatamaz. İnşa ettiğin şey bir alışkanlık: gözünü kaçırmamak.',
      ],
      [
        '02',
        'TEST — piyasa',
        'Şimdi o dikkati canlı BTC, ETH ve SOL fiyatlarına götür. Grafik gerçek ve senin planını umursamıyor. Pozisyonlar simüle, yani risk altındaki tek şey disiplinli olduğuna dair inancın.',
      ],
      [
        '03',
        'FARK — daha çok acıtır',
        'Diğer oyunların atladığı dönüş bu. Sahte parada kırmızı bir mum bile öğretir, çünkü ona nasıl tepki verdiğini izledin. O irkilme dersin kendisi. 1. Kural bir slogan değil — bir öngörü, ve zamanı gelince tutuyor.',
      ],
      [
        '04',
        'TAŞI — teçhizat ve kimlik',
        'Kazandığın şey soyut kalmaz. Drop’lar teçhizata dönüşür, teçhizat dövülür, dövülen teçhizat seninle dōjō’ya geri girer. Kaydın peşinden gelir: bir ad, bir sıralama, ait olduğun bir order. Sonra döngü yeniden başlar — daha sert.',
      ],
    ],
    factHead: 'Herkesin sorduğu kısım',
    fact:
      'Sıralama <b>çiğ dokunuş sayısıdır</b>. Bir skor formülü değil, çarpan değil — sunucu girdilerini tek tek sayar. Ödeyen oyuncuyla ödemeyen oyuncunun aynı tahtada durmasının sebebi budur.',
    ctaNote: 'Hâlâ şüpheli mi? İyi. Dürüst kısmı oku.',
    ctaLabel: 'DÜRÜST KISIM',
    ctaHref: '/honest',
  },
} as const;

// ═══════════════════════════════════════════════════════════════════════════
// /honest — GÜVEN
// ═══════════════════════════════════════════════════════════════════════════
const HONEST = {
  en: {
    title: 'The honest part — CryptoHighway',
    metaDesc:
      'No deposits, no withdrawals, no cash-out. Live prices, simulated balances. What money does and does not buy in CryptoHighway.',
    ogTitle: 'CryptoHighway — what money cannot buy here.',
    h1: 'The honest part.',
    lede:
      'A crypto game that says “founder” and sells subscriptions has to earn suspicion before it earns anything else. So here is the uncomfortable list, written before you ask.',
    noHead: 'WHAT THIS IS NOT',
    no: [
      'Not an exchange. There are no deposits, no withdrawals, no cash-out — no path in or out for real money.',
      'Not an investment. Nothing here appreciates, nothing here is owned outside the game, and nothing can be sold for money.',
      'Not financial advice. The prices are real so the practice is real; the conclusions are yours.',
    ],
    yesHead: 'WHAT IS ACTUALLY REAL',
    yes: [
      'The prices. Live BTC, ETH and SOL — the same numbers the market is printing right now.',
      'The consequences. Your position closes, your streak breaks, your record keeps it.',
      'The counting. Your seat, your rank and your rewards are counted on the server, not on a banner.',
    ],
    moneyHead: 'WHAT MONEY BUYS — AND WHAT IT DOES NOT',
    money:
      'Money buys <b>Gold</b> and subscriptions: convenience, cosmetics, faster paths. Money does not buy <b>P1X</b> — it is earned in play and never sold, in any pack, in any tier. And money does not buy <b>rank</b>: the leaderboard counts raw taps, so the board cannot be purchased.',
    lastHead: 'IF THAT SOUNDS LIKE A BAD DEAL',
    last:
      'It might be. The whole product is a bet that training attention is worth more than a fake balance going up. If you wanted the balance, there are sixteen other games and all of them will let you win.',
    ctaNote: 'Fine. Then take a seat.',
    ctaLabel: 'COUNT MY SEAT',
    ctaHref: '/founders',
  },
  tr: {
    title: 'Dürüst kısım — CryptoHighway',
    metaDesc:
      'Yatırma yok, çekme yok, nakde çevirme yok. Canlı fiyatlar, simüle bakiyeler. CryptoHighway’de paranın aldığı ve alamadığı şeyler.',
    ogTitle: 'CryptoHighway — paranın burada alamadığı şeyler.',
    h1: 'Dürüst kısım.',
    lede:
      '“Kurucu” diyen ve abonelik satan bir kripto oyunu, başka her şeyden önce şüpheyi hak eder. O yüzden rahatsız edici liste burada — sen sormadan yazıldı.',
    noHead: 'BU NE DEĞİL',
    no: [
      'Borsa değil. Yatırma yok, çekme yok, nakde çevirme yok — gerçek para için ne giriş var ne çıkış.',
      'Yatırım değil. Burada hiçbir şey değerlenmiyor, hiçbir şeye oyun dışında sahip olunmuyor, hiçbir şey paraya satılamıyor.',
      'Yatırım tavsiyesi değil. Fiyatlar gerçek olduğu için pratik gerçek; çıkarımlar senin.',
    ],
    yesHead: 'GERÇEKTEN GERÇEK OLAN',
    yes: [
      'Fiyatlar. Canlı BTC, ETH ve SOL — piyasanın şu an bastığı sayıların aynısı.',
      'Sonuçlar. Pozisyonun kapanır, zincirin kırılır, kaydın bunu tutar.',
      'Sayım. Koltuğun, sıralaman ve ödüllerin bir afişte değil, sunucuda sayılıyor.',
    ],
    moneyHead: 'PARA NEYİ ALIR — NEYİ ALMAZ',
    money:
      'Para <b>Gold</b> ve abonelik alır: kolaylık, kozmetik, daha hızlı yollar. Para <b>P1X</b> ALMAZ — o yalnız oynayarak kazanılır ve hiçbir pakette, hiçbir kademede satılmaz. Ve para <b>sıralama</b> almaz: lider tablosu çiğ dokunuş sayar, yani tahta satın alınamaz.',
    lastHead: 'BU KÖTÜ BİR TEKLİF GİBİ GELDİYSE',
    last:
      'Olabilir. Bu ürünün tamamı şu bahse dayanıyor: dikkati antrene etmek, yükselen sahte bir bakiyeden daha değerlidir. Bakiyeyi istiyorsan on altı başka oyun var ve hepsi kazanmana izin verir.',
    ctaNote: 'Peki. O hâlde koltuğunu al.',
    ctaLabel: 'KOLTUĞUMU SAY',
    ctaHref: '/founders',
  },
} as const;

// ═══════════════════════════════════════════════════════════════════════════
// /founders — ARZU (ama sayı UYDURULMAZ)
// ═══════════════════════════════════════════════════════════════════════════
const FOUNDERS = {
  en: {
    title: 'Founders — CryptoHighway',
    metaDesc:
      'The first 10,000 accounts arrive with 3,000 Gold, three master items and Basic for life. Counted on the server.',
    ogTitle: 'CryptoHighway — the first ten thousand.',
    h1: 'The first ten thousand.',
    // §5 ADIM 5 / WIIFM taraması: ilk yazımda değer (3.000 Gold + üç master
    // + ömür boyu Basic) `getHead` altındaydı, yani mobilde İLK EKRANIN
    // ALTINDA kalıyordu. Motorun kuralı WIIFM'in ilk ekranda olmasını ister —
    // değer lede'ye taşındı, liste ayrıntıyı taşımaya devam ediyor.
    lede:
      'Three thousand Gold, three master items and Basic for life — that is what a founder account starts with. Not a discount and not a queue you can pay to skip: a fixed number of seats, counted by the server at signup, and then gone.',
    getHead: 'WHAT ARRIVES WITH YOU',
    get: [
      ['3,000 Gold', 'Straight into the account on your first login.'],
      ['Three master items', 'FIRE_MASTER, KEYBOARD and REFINE_MASTER — the gear the loop is built around.'],
      ['Basic, for life', 'The entry subscription, granted permanently. Not a trial, not a first month.'],
    ],
    countHead: 'HOW THE COUNTING WORKS',
    count:
      'Ten thousand seats exist in the code, not in a banner. The counter lives on the server and decrements when an account is actually created — which is why this page does not show a number. A number we cannot prove is a number we will not print.',
    notHead: 'WHAT IT IS NOT',
    not: [
      'Not a payment. Nothing is charged, now or later, for a founder seat.',
      'Not a promise of a date. The app is live on the App Store; leaving an address still counts your seat.',
      'Not a rank. Founders start with gear, not with a place on the board — the board is still raw taps.',
    ],
    ctaNote: 'Leave an address. That is the whole commitment.',
    ctaLabel: 'COUNT MY SEAT',
    ctaHref: '/',
  },
  tr: {
    title: 'Kurucular — CryptoHighway',
    metaDesc:
      'İlk 10.000 hesap 3.000 Gold, üç master item ve ömür boyu Basic ile geliyor. Sunucuda sayılıyor.',
    ogTitle: 'CryptoHighway — ilk on bin.',
    h1: 'İlk on bin.',
    lede:
      'Üç bin Gold, üç master item ve ömür boyu Basic — bir kurucu hesabı bununla başlıyor. Bir indirim değil, parayla atlanabilen bir sıra hiç değil: sabit sayıda koltuk, kayıt anında sunucu tarafından sayılıyor, sonra bitiyor.',
    getHead: 'SENİNLE BİRLİKTE GELEN',
    get: [
      ['3.000 Gold', 'İlk girişinde doğrudan hesaba.'],
      ['Üç master item', 'FIRE_MASTER, KEYBOARD ve REFINE_MASTER — döngünün etrafında kurulduğu teçhizat.'],
      ['Ömür boyu Basic', 'Giriş aboneliği, kalıcı olarak veriliyor. Deneme değil, ilk ay değil.'],
    ],
    countHead: 'SAYIM NASIL İŞLİYOR',
    count:
      'On bin koltuk bir afişte değil, kodda var. Sayaç sunucuda yaşıyor ve hesap gerçekten açıldığında düşüyor — bu sayfanın bir rakam göstermemesinin sebebi de bu. Kanıtlayamadığımız bir sayıyı basmayız.',
    notHead: 'BU NE DEĞİL',
    not: [
      'Ödeme değil. Kurucu koltuğu için ne şimdi ne sonra bir ücret alınıyor.',
      'Tarih vaadi değil. Uygulama App Store\'da yayında; adres bırakmak koltuğunu yine de sayar.',
      'Sıralama değil. Kurucular teçhizatla başlar, tahtada bir yerle değil — tahta hâlâ çiğ dokunuş.',
    ],
    ctaNote: 'Bir adres bırak. Taahhüdün tamamı bu.',
    ctaLabel: 'KOLTUĞUMU SAY',
    ctaHref: '/',
  },
} as const;

// ═══════════════════════════════════════════════════════════════════════════
// GÖVDE ÜRETİCİLERİ
// ═══════════════════════════════════════════════════════════════════════════
const ctaBlok = (lang: Lang, note: string, label: string, href: string) => `
  <p class="honest">${note}</p>
  <div class="cta-row"><a href="${lang === 'tr' ? withLang(href, 'tr') : href}">${label}</a></div>`;

function howBody(lang: Lang): string {
  const c = HOW[lang];
  const steps = c.steps
    .map(
      ([n, head, body]) => `
  <div class="step">
    <div class="step-key">${n}</div>
    <div class="step-head">${head}</div>
    <p class="step-body">${body}</p>
  </div>`
    )
    .join('');
  return `  <h1 class="page">${c.h1}</h1>
  <p class="lede">${c.lede}</p>
${steps}
  <h2>${c.factHead}</h2>
  <div class="fact">${c.fact}</div>
${ctaBlok(lang, c.ctaNote, c.ctaLabel, c.ctaHref)}`;
}

function honestBody(lang: Lang): string {
  const c = HONEST[lang];
  const no = c.no.map(t => `  <div class="no">${t}</div>`).join('\n');
  const yes = c.yes.map(t => `  <div class="yes">${t}</div>`).join('\n');
  return `  <h1 class="page">${c.h1}</h1>
  <p class="lede">${c.lede}</p>
  <h2>${c.noHead}</h2>
${no}
  <h2>${c.yesHead}</h2>
${yes}
  <h2>${c.moneyHead}</h2>
  <div class="fact">${c.money}</div>
  <h2>${c.lastHead}</h2>
  <p class="honest">${c.last}</p>
${ctaBlok(lang, c.ctaNote, c.ctaLabel, c.ctaHref)}`;
}

function foundersBody(lang: Lang): string {
  const c = FOUNDERS[lang];
  const get = c.get
    .map(
      ([k, v]) => `
  <div class="step">
    <div class="step-head">${k}</div>
    <p class="step-body">${v}</p>
  </div>`
    )
    .join('');
  const not = c.not.map(t => `  <div class="no">${t}</div>`).join('\n');
  return `  <h1 class="page">${c.h1}</h1>
  <p class="lede">${c.lede}</p>
  <h2>${c.getHead}</h2>
${get}
  <h2>${c.countHead}</h2>
  <div class="fact">${c.count}</div>
  <h2>${c.notHead}</h2>
${not}
${ctaBlok(lang, c.ctaNote, c.ctaLabel, c.ctaHref)}`;
}

// ═══════════════════════════════════════════════════════════════════════════
// ROTALAR
// ═══════════════════════════════════════════════════════════════════════════
function sayfa(
  path: string,
  copy: typeof HOW | typeof HONEST | typeof FOUNDERS,
  govde: (l: Lang) => string,
) {
  return (req: Request, res: Response) => {
    const lang = pickLang(req);
    const c = copy[lang];
    // §0 TABAN METRİK 4 — "kaç kişi görüyor". Fire-and-forget: render
    // bir DB yazımını BEKLEMEZ (ölçüm, ölçtüğü şeyi yavaşlatmamalı).
    recordSiteView({ path, lang, ref: req.query.ref, userAgent: req.get('user-agent'), ip: req.ip });
    res.type('html').send(
      renderPage({
        lang,
        path,
        title: c.title,
        metaDesc: c.metaDesc,
        ogTitle: c.ogTitle,
        body: govde(lang),
      }),
    );
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// KEŞİF KATMANI — robots.txt + sitemap.xml (2026-08-19)
//
// ÖLÇÜLDÜ: ikisi de **401** dönüyordu. Eşleşmeyen her yol auth katmanına
// düşüyor ve `robots.txt`te 401, 404'ten KÖTÜDÜR: tarayıcı bunu en iyi
// ihtimalle yok sayar, en kötü ihtimalle "bu siteyi tarama" diye okur.
// Ve bu, App Store dışındaki TEK organik keşif yüzeyi — üç içerik sayfası
// yazıp onları taranamaz bırakmak, kovayı kazıp ağzını kapatmak olurdu.
//
// Sitemap dört sayfayı İKİ DİLDE birden bildirir; canonical/hreflang ile
// birlikte TR içerik de indekslenebilir hâle gelir.
// ═══════════════════════════════════════════════════════════════════════════
const KOK = 'https://cryptohighway.app';
const YOLLAR = ['/', '/how', '/honest', '/founders'] as const;

router.get('/robots.txt', (_req: Request, res: Response) => {
  res
    .type('text/plain')
    .send(
      [
        'User-agent: *',
        'Allow: /',
        // API uçları içerik değil — indekslenmeleri hem anlamsız hem gürültü.
        'Disallow: /pre-registrations/',
        'Disallow: /admin/',
        '',
        `Sitemap: ${KOK}/sitemap.xml`,
        '',
      ].join('\n'),
    );
});

router.get('/sitemap.xml', (_req: Request, res: Response) => {
  const girdiler = YOLLAR.map(yol => {
    const en = `${KOK}${yol}`;
    const tr = `${KOK}${withLang(yol, 'tr')}`;
    // Her dil AYRI <url> girdisi + karşılıklı alternate — arama motoru iki
    // sürümü ayrı sayfa olarak görür ama aynı içeriğin çevirisi olduğunu bilir.
    return [en, tr]
      .map(
        loc => `  <url>
    <loc>${loc}</loc>
    <xhtml:link rel="alternate" hreflang="en" href="${en}"/>
    <xhtml:link rel="alternate" hreflang="tr" href="${tr}"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="${en}"/>
  </url>`,
      )
      .join('\n');
  }).join('\n');
  res.type('application/xml').send(
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
${girdiler}
</urlset>
`,
  );
});

// /llms.txt (2026-09-28) — canlıda 401'di: robots.txt'in 08-19'daki sorununun
// aynısı (eşleşmeyen yol authenticator'a düşüyor). Metin ve dayanak: seo.ts.
router.get('/llms.txt', (_req: Request, res: Response) => {
  res.type('text/plain').send(llmsMetni());
});

router.get('/how', sayfa('/how', HOW, howBody));
router.get('/honest', sayfa('/honest', HONEST, honestBody));
router.get('/founders', sayfa('/founders', FOUNDERS, foundersBody));

export default router;
