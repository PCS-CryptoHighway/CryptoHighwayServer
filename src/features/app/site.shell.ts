/**
 * cryptohighway.app — PAYLAŞILAN SAYFA KABUĞU (2026-08-19)
 *
 * ── NEDEN VAR ──────────────────────────────────────────────────────────────
 * Site tek sayfaydı (`landing.route.ts`, 264 satır, her şey inline). Üç sayfa
 * daha eklenince (`/how` · `/honest` · `/founders`) aynı `<head>` + CSS dört
 * kez kopyalanacaktı — ve dört kopya, kaçınılmaz olarak dört farklı gerçeğe
 * ayrışır. Bu depoda o sınıf birden çok kez ısırdı (aynı sayının iki yerde
 * farklı yazılması). Stil ve kabuk BURADA, tek yerde.
 *
 * ── NE YAPMAZ ──────────────────────────────────────────────────────────────
 * İçerik üretmez. Her sayfa kendi gövdesini ve kendi COPY nesnesini getirir;
 * kabuk yalnız `<head>`, stil, dil anahtarı, gezinti ve footer'ı kurar.
 *
 * ── DİL SÖZLEŞMESİ ─────────────────────────────────────────────────────────
 * `?lang=` her zaman `Accept-Language`i yener (Y-09 `resolveLocale` ile aynı
 * sözleşme, `legal.route` emsali). Dil bağlantısı GEÇERLİ SAYFAYA döner —
 * `/how?lang=tr` okuyan biri "English"e basınca `/how?lang=en`e gider, ana
 * sayfaya DEĞİL. (Dili değiştirmek okuduğun yeri kaybettirmemeli.)
 *
 * ── [K] KORUNANLAR ─────────────────────────────────────────────────────────
 * `LFA · Terminal · Gold · P1X · FOUNDER · dōjō` çevrilmez (F3.1 özel isim
 * yasası). Betimleyici her şey çevrilir.
 */
import { Request } from 'express';
import { jsonLdGrafi, jsonLdBetigi, SOSYAL } from './seo';

export type Lang = 'en' | 'tr';

/** Paylaşım görseli: SİTEYE GÖRELİ yol (`/…`); kabuk `koku` ile mutlak URL'ye çevirir. */
export type OgGorsel = { path: string; width: number; height: number };

/**
 * Varsayılan paylaşım kartı (2026-09-10 ÖLÇÜLDÜ, salt-okunur HEAD/GET):
 * https://cryptohighway.app/og.png → HTTP 200 · image/png · 1200×630 —
 * "THE FIRST TEN THOUSAND / FOUNDER" kartı. Nginx'ten gelir; BU node onu
 * servis ETMEZ (grep: src'de yalnız bu dosya anar). Sayfa kendi görselini
 * `ogImage` ile verebilir; vermeyen bu kartı alır. Boyutlar meta'ya BURADAN
 * gider — görsel değişirse sayı da burada değişir, meta yalan söylemez.
 */
export const OG_VARSAYILAN: OgGorsel = { path: '/og.png', width: 1200, height: 630 };

/**
 * 🔴 `?lang=` TEKRARLANIRSA EXPRESS DİZİ VERİR (2026-08-19) — CANLI 500'DÜ.
 *
 * Eski satır şuydu:
 *     const q = (req.query.lang as string | undefined)?.toLowerCase();
 * Cast YALAN SÖYLÜYORDU. `?lang=tr&lang=en` geldiğinde Express `['tr','en']`
 * üretir; dizide `toLowerCase` yoktur → TypeError → **500**. Ölçüldü ve
 * canlıda doğrulandı: ALTI genel URL de 500 dönüyordu — `/privacy` ve
 * `/terms` DAHİL, yani ASC formunda Apple'a verilen adresler.
 *
 * Tekrarlı parametre uydurma bir vaka değil: paylaşım araçları, reklam
 * yönlendiricileri ve elle düzenlenen linkler bunu rutin üretir; bir crawler
 * için de tek istek yeter. Ve hukuki sayfada 500, inceleme açıkken en pahalı
 * yerdeki hatadır.
 *
 * Kural: SON yazılan kazanır (bu deponun `strings_doctor` tekilleştirme
 * kuralıyla aynı) ve yalnız STRING kabul edilir — tip artık iddia değil,
 * kontrol edilen bir şey.
 */
export function langParam(raw: unknown): string | undefined {
  const v = Array.isArray(raw) ? raw[raw.length - 1] : raw;
  return typeof v === 'string' ? v.toLowerCase() : undefined;
}

export function pickLang(req: Request): Lang {
  const q = langParam(req.query.lang);
  if (q === 'tr' || q === 'en') return q;
  return (req.locale as Lang | undefined) ?? 'en';
}

/** `/how` + `tr` → `/how?lang=tr` · `/` + `en` → `/?lang=en` */
export function withLang(path: string, lang: Lang): string {
  return `${path}${path.includes('?') ? '&' : '?'}lang=${lang}`;
}

/** Gezinti — sayfa adları iki dilde; ana sayfa etiketi kısa tutulur. */
const NAV: Record<Lang, Array<[string, string]>> = {
  en: [
    ['/', 'HOME'],
    ['/how', 'HOW IT WORKS'],
    ['/honest', 'THE HONEST PART'],
    ['/founders', 'FOUNDERS'],
  ],
  tr: [
    ['/', 'ANA SAYFA'],
    ['/how', 'NASIL ÇALIŞIR'],
    ['/honest', 'DÜRÜST KISIM'],
    ['/founders', 'KURUCULAR'],
  ],
};

/**
 * 🔴 DESTEK ADRESİ FOOTER'DA OLMAK ZORUNDA (2026-08-19).
 *
 * `cryptohighway.app` ASC formunda **Support URL** olarak verildi. Ama bu
 * alan adının servis ettiği HİÇBİR sayfada iletişim bilgisi yoktu: üç dosyada
 * (`landing.route` · `site.route` · `site.shell`) `support@`/`mailto`/`contact`
 * taraması **0 isabet** verdi. Adres yalnız `/privacy` ve `/terms` GÖVDESİNDE
 * yaşıyordu — yani destek sayfası olarak verilen sayfada değil.
 *
 * Apple Guideline 1.5 bunu doğrudan istiyor: *"Apps must include a support URL
 * with up-to-date contact information."* Reviewer o linke tıkladığında bir
 * ön-kayıt pazarlama sayfası buluyordu; destek adresi, form, SSS yok.
 *
 * Çözüm sayfa eklemek değil — adres ZATEN var (`legal.route.ts SUPPORT_EMAIL`),
 * yalnız görünmüyordu. Ortak footer her sayfada olduğu için tek yere yazmak
 * altı URL'i birden kapatır.
 */
const SUPPORT_EMAIL = 'support@cryptohighway.app';

/**
 * Zincir bağı (2026-09-28, Recla şef fişi 20260928-2120): CryptoHighway ücretsiz dikkat halkası;
 * imza, oyunu yapan şirkete (pcssoft.org) ve aynı şirketin ürünü Recla'ya (recla.app) bağlanır.
 * Metin yalnız olgu: şirketin adı ve öbür ürününün adı. Yeni iddia yok.
 */
const PCS = '<a href="https://pcssoft.org/" rel="noopener">Pcs Yazılım</a>';
const RECLA = '<a href="https://recla.app/" rel="noopener">Recla</a>';

/** Sosyal hesaplar satırı (2026-09-29): liste ve ölçüm dayanağı seo.ts `SOSYAL`. */
const SOSYAL_SATIRI = SOSYAL.map(
  h => `<a href="${h.url}" rel="me noopener">${h.ad} ${h.etiket}</a>`,
).join(' · ');

const FOOTER: Record<Lang, { links: Array<[string, string]>; sig: string; contact: string }> = {
  en: {
    links: [
      ['/privacy', 'Privacy Policy'],
      ['/terms', 'Terms of Use'],
    ],
    sig: `CryptoHighway · a ${PCS} game · also by Pcs Yazılım: ${RECLA}`,
    contact: `Support: <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> — we read every message.`,
  },
  tr: {
    links: [
      ['/privacy?lang=tr', 'Gizlilik Politikası'],
      ['/terms?lang=tr', 'Kullanım Şartları'],
    ],
    sig: `CryptoHighway · bir ${PCS} oyunu · Pcs Yazılım'ın öbür ürünü: ${RECLA}`,
    contact: `Destek: <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> — her mesajı okuyoruz.`,
  },
};

/**
 * Sayfanın TÜM stili. `landing.route.ts`ten BİREBİR taşındı (görsel değişiklik
 * YOK — refactor turunun kapısı buydu), sonra yeni sayfaların ihtiyaç duyduğu
 * birkaç sınıf EKLENDİ. Mevcut sınıfların hiçbirinin değeri değişmedi.
 */
const CSS = `
  :root { --bg:#031822; --panel:#0a2230; --line:rgba(45,212,168,.25);
          --cyan:#2DD4A8; --amber:#FFC24B; --text:#dbe7ee; --muted:#7d95a3; }
  * { margin:0; padding:0; box-sizing:border-box; }
  body { background:var(--bg); color:var(--text);
         font-family:"SF Mono",SFMono-Regular,ui-monospace,Menlo,Consolas,monospace;
         line-height:1.6; -webkit-font-smoothing:antialiased; }
  .wrap { max-width:680px; margin:0 auto; padding:48px 24px 64px; }
  .lang { text-align:right; font-size:12px; }
  .lang a { color:var(--muted); text-decoration:none; letter-spacing:1px; }
  .rule { margin-top:56px; font-size:clamp(28px,6vw,44px); font-weight:800;
          letter-spacing:.5px; color:var(--cyan);
          text-shadow:0 0 24px rgba(45,212,168,.35); }
  .position { margin-top:16px; font-size:clamp(15px,3vw,18px); font-weight:700;
              letter-spacing:2px; text-transform:uppercase; }
  .sub { margin-top:16px; color:var(--muted); font-size:14px; max-width:56ch; }
  .card { margin-top:44px; border:1px solid var(--line); border-radius:12px;
          background:var(--panel); padding:24px; }
  .eyebrow { font-size:11px; letter-spacing:3px; color:var(--amber); font-weight:700; }
  .founder-line { margin-top:10px; font-size:14px; }
  form { margin-top:18px; display:flex; gap:10px; flex-wrap:wrap; }
  input[type=email] { flex:1 1 220px; background:#062330; border:1px solid var(--line);
          border-radius:8px; padding:12px 14px; color:var(--text); font:inherit; font-size:14px; }
  input[type=email]:focus { outline:2px solid var(--cyan); outline-offset:1px; }
  button { background:var(--cyan); color:#03231a; border:0; border-radius:8px;
           padding:12px 22px; font:inherit; font-weight:800; letter-spacing:1.5px;
           font-size:13px; cursor:pointer; }
  button:disabled { opacity:.6; cursor:default; }
  .msg { margin-top:12px; font-size:13px; min-height:1.4em; }
  .form-note { margin-top:8px; font-size:12px; opacity:.7; }
  .form-note a { color:inherit; text-decoration:underline; }
  .msg.ok { color:var(--cyan); } .msg.fail { color:#ff7a6b; }
  h2 { margin-top:52px; font-size:13px; letter-spacing:3px; color:var(--muted); font-weight:700; }
  .room { margin-top:18px; padding-left:16px; border-left:2px solid var(--line); }
  .room-key { font-size:12px; letter-spacing:2px; color:var(--cyan); font-weight:800; }
  .room-body { margin-top:4px; font-size:14px; color:var(--text); }
  /* ── Oda görselleri + kurucu sayacı (2026-09-10, 11.2 D1/D5) — mevcut sınıflara DOKUNULMADI ── */
  .room-row { display:flex; gap:18px; align-items:flex-start; }
  .room-row .room-body { flex:1 1 auto; }
  .room-shot { flex:0 0 132px; width:132px; height:auto; display:block; border-radius:14px;
               border:1px solid var(--line); background:#000; }
  @media (max-width:480px) { .room-shot { flex-basis:104px; width:104px; } }
  .founder-count { margin-top:8px; font-size:13px; color:var(--cyan); letter-spacing:.5px; }
  .honest { margin-top:14px; font-size:14px; color:var(--muted); max-width:60ch; }
  .status { margin-top:44px; font-size:12px; letter-spacing:2px; color:var(--amber); }
  footer { margin-top:40px; padding-top:18px; border-top:1px solid var(--line);
           font-size:12px; color:var(--muted); }
  footer a { color:var(--muted); }

  /* ── Alt sayfalar (2026-08-19) — mevcut sınıflara DOKUNULMADI ─────────── */
  nav.site { margin-top:22px; display:flex; flex-wrap:wrap; gap:6px 18px;
             font-size:11px; letter-spacing:2px; }
  nav.site a { color:var(--muted); text-decoration:none; }
  nav.site a[aria-current=page] { color:var(--cyan); }
  h1.page { margin-top:36px; font-size:clamp(22px,5vw,32px); font-weight:800;
            letter-spacing:.5px; color:var(--cyan); }
  .lede { margin-top:14px; font-size:15px; max-width:60ch; }
  .step { margin-top:26px; padding-left:16px; border-left:2px solid var(--line); }
  .step-key { font-size:11px; letter-spacing:2px; color:var(--amber); font-weight:800; }
  .step-head { margin-top:4px; font-size:15px; font-weight:700; color:var(--cyan); }
  .step-body { margin-top:6px; font-size:14px; color:var(--text); max-width:60ch; }
  .fact { margin-top:16px; padding:14px 16px; border:1px solid var(--line);
          border-radius:10px; background:var(--panel); font-size:14px; }
  .fact b { color:var(--cyan); font-weight:800; }
  .no { margin-top:10px; font-size:14px; padding-left:18px; position:relative; }
  .no::before { content:"×"; position:absolute; left:0; color:#ff7a6b; font-weight:800; }
  .yes { margin-top:10px; font-size:14px; padding-left:18px; position:relative; }
  .yes::before { content:"✓"; position:absolute; left:0; color:var(--cyan); font-weight:800; }
  .cta-row { margin-top:34px; }
  .cta-row a { display:inline-block; background:var(--cyan); color:#03231a;
               text-decoration:none; border-radius:8px; padding:12px 22px;
               font-weight:800; letter-spacing:1.5px; font-size:13px; }
`;

export type SayfaGirdi = {
  lang: Lang;
  /** Bu sayfanın yolu — dil anahtarı ve `aria-current` bunu kullanır. */
  path: string;
  title: string;
  metaDesc: string;
  ogTitle: string;
  /** `<body>` içindeki `.wrap` gövdesi (nav ve footer kabuk tarafından eklenir). */
  body: string;
  /** Sayfaya özel `<script>` (yalnız landing'in formu kullanıyor). */
  script?: string;
  /** Paylaşım görseli (og:image + twitter:image). Verilmezse `OG_VARSAYILAN`. */
  ogImage?: OgGorsel;
};

export function renderPage(g: SayfaGirdi): string {
  const { lang, path } = g;
  const altLang: Lang = lang === 'tr' ? 'en' : 'tr';
  // Dil anahtarı OKUNAN SAYFAYA döner — dili değiştirmek yeri kaybettirmez.
  const altHref = withLang(path, altLang);
  const altLabel = lang === 'tr' ? 'English' : 'Türkçe';

  const nav = NAV[lang]
    .map(([href, label]) => {
      const aktif = href === path;
      const h = lang === 'tr' ? withLang(href, 'tr') : href;
      return `<a href="${h}"${aktif ? ' aria-current="page"' : ''}>${label}</a>`;
    })
    .join('');

  const f = FOOTER[lang];
  const links = f.links.map(([href, label]) => `<a href="${href}">${label}</a>`).join(' · ');

  // ═══ ÇOK DİLLİ KEŞİF (2026-08-19) — ölçülerek düzeltildi ═══
  //
  // İlk yazımda canonical DİLDEN BAĞIMSIZDI: `/how` ve `/how?lang=tr` AYNI
  // canonical'ı gösteriyordu. Sonucu ölçüldü: arama motoru iki sayfayı tek
  // sayfa sayar ve **Türkçe içerik hiç indekslenmez** — yani yazdığımız TR
  // metin keşfedilemez oluyordu. `hreflang` de sıfırdı.
  //
  // Doğrusu: her dilin KENDİ canonical'ı + karşılıklı `hreflang` + `x-default`.
  // EN varsayılan olduğu için `x-default` parametresiz yola gider.
  const koku = 'https://cryptohighway.app';
  const temiz = path === '/' ? '/' : path;
  const kanonik = lang === 'en' ? `${koku}${temiz}` : `${koku}${withLang(temiz, 'tr')}`;
  const alternatifler = [
    `<link rel="alternate" hreflang="en" href="${koku}${temiz}">`,
    `<link rel="alternate" hreflang="tr" href="${koku}${withLang(temiz, 'tr')}">`,
    `<link rel="alternate" hreflang="x-default" href="${koku}${temiz}">`,
  ].join('\n');
  // og:image MUTLAK URL — canonical ile aynı `koku`dan türetilir; eskiden
  // sabit literaldi (2026-09-10'a kadar). Boyut meta'ları görselin kendisinden.
  const og = g.ogImage ?? OG_VARSAYILAN;
  const ogUrl = `${koku}${og.path}`;

  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${g.title}</title>
<meta name="description" content="${g.metaDesc}">
<link rel="canonical" href="${kanonik}">
${alternatifler}
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Ccircle cx='16' cy='16' r='13' fill='none' stroke='%232DD4A8' stroke-width='3'/%3E%3Ccircle cx='16' cy='16' r='4' fill='%232DD4A8'/%3E%3C/svg%3E">
<meta property="og:type" content="website">
<meta property="og:url" content="${kanonik}">
<meta property="og:site_name" content="CryptoHighway">
<meta property="og:title" content="${g.ogTitle}">
<meta property="og:description" content="${g.metaDesc}">
<meta property="og:image" content="${ogUrl}">
<meta property="og:image:width" content="${og.width}">
<meta property="og:image:height" content="${og.height}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${g.ogTitle}">
<meta name="twitter:description" content="${g.metaDesc}">
<meta name="twitter:image" content="${ogUrl}">
${jsonLdBetigi(jsonLdGrafi(lang, kanonik, g.title, g.metaDesc))}
<style>${CSS}</style>
</head>
<body>
<div class="wrap">
  <div class="lang"><a href="${altHref}">${altLabel}</a></div>
  <nav class="site">${nav}</nav>
${g.body}
  <footer>${links}<br>${f.contact}<br>${SOSYAL_SATIRI}<br>${f.sig}</footer>
</div>
${g.script ?? ''}
</body>
</html>`;
}
