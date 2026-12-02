/**
 * cryptohighway.app AÇILIŞ SAYFASI (2026-08-15)
 *
 * ── SKILL KAYIT ZİNCİRİ (strategic-marketing v21, S0–S5) ────────────────
 * S0a HEDEF: pre-registration kaydı — App Store incelemesi sürerken ilk
 *     trafik kovası. §0 sayısı: PreRegistration count (bugün ~0).
 * S0b PARÇA: tek açılış sayfası + e-posta formu → POST /pre-registrations/
 *     request (backend HAZIR ve sunucu-sayaçlı ödüle bağlı) [KANIT].
 * S1  KİME: kripto-meraklı, trading-sim/idle oyunlardan "zahmetsiz para"
 *     vaadiyle bıkmış oyuncu [HİPOTEZ — 0 görüşme; test: form dönüşümü].
 * S2  SEVİYE/AŞAMA: pazar Aşama 5 (16 başlık ölçümü, §4.5 ADIM 2 kararı) →
 *     karşı-kutup + kimlik + yeni mekanizma (LFA). Konum cümlesi KANONİK:
 *     "Real prices. Fake money. Real discipline."
 * S3  EYLEM: e-posta bırak (düşük taahhüt). Karşılık GERÇEK ve sayılabilir
 *     kap: ilk 10.000 kurucu, sunucu-sayaçlı (early-user-reward.service)
 *     [KANIT]. Sayı EKRANDA UYDURULMAZ — 2026-09-10'a (11.2 D5) kadar canlı
 *     sayaç ucu yoktu, "server-counted" denir rakam basılmazdı. Artık sayı
 *     SUNUCUDAN gelir: doğrulanmış koltuk sayısı SSR ile basılır
 *     (`kurucu-sayaci.ts`: 5 dk önbellek · DB hatasında satır HİÇ yok —
 *     "ölçülemedi" ile "0" aynı şekle sahip olamaz). Kıtlık/aciliyet dili
 *     YOK: bu yalnız sayılabilir bir gerçektir, "son N koltuk" değildir.
 * D1  GÖRSEL (2026-09-10): "ONE GAME. THREE ROOMS." her odada bir ekran
 *     görüntüsü taşır (ASC 6.9" setinden, 540 px JPEG, `/site-assets/{en,tr}`).
 *     Alt metin iki dilde görüntünün GERÇEK içeriğini söyler — uydurma yok.
 * S4/S5 ZİNCİR: dikkat (1. Kural kancası — çatışma/karşı-pozisyon ailesi)
 *     → ilgi (konum cümlesi) → arzu (kurucu ödülü) → kesinlik (mekanizma
 *     3 adım + canlı fiyat gerçeği) → güven (dürüstlük şeridi: no real
 *     money/no cash-out + Privacy/Terms) → eylem (tek CTA form).
 * §7 TARAMA: WIIFM ilk ekranda (kurucu ödülü + tek form) · karar yükü 1
 *     (tek eylem) · zahmetsizlik iması SIFIR (yasak, §4.5 ton hükmü) ·
 *     karanlık vaat yok (tarih vaadi yok; "in App Store review" [KANIT]).
 * DİL: EN birincil + TR lock-step; ?lang= her zaman Accept-Language'i
 *     yener (Y-09 resolveLocale — legal.route ile aynı sözleşme).
 *     [K] terimler çevrilmez: LFA · Terminal · Gold · FOUNDER · 1. Kural.
 * ────────────────────────────────────────────────────────────────────────
 * Servis yolu: kök domain nginx'ten AYNI node'a proxy'lenir → form ve
 * /privacy,/terms linkleri relative = aynı origin, CORS'a hiç girmez.
 */
import { Router, Request, Response, NextFunction } from 'express';
import { pickLang, renderPage, OG_VARSAYILAN, Lang } from './site.shell';
import { recordSiteView } from './site-telemetry';
import { KURUCU_KONTENJANI, okuDogrulanmisKurucuSayisi } from './kurucu-sayaci';
import { gununSinyaliKarti, okuGununSinyali, type SiteSinyali } from './gunun-sinyali';

const router = Router();

const COPY = {
  en: {
    htmlLang: 'en',
    title: 'CryptoHighway — Real prices. Fake money. Real discipline.',
    metaDesc:
      'A focus-training game in a simulated crypto world. Live prices, 100% simulated money. First 10,000 founders arrive with 3,000 Gold + full gear.',
    ogTitle: 'CryptoHighway — It is going to hurt more.',
    rule: 'It is going to hurt more.',
    position: 'Real prices. Fake money. Real discipline.',
    sub: 'CryptoHighway is a focus-training game set in a simulated crypto world. Live BTC, ETH and SOL prices — and not a single real dollar.',
    founderHead: 'THE FIRST TEN THOUSAND',
    founderLine:
      'First 10,000 founders arrive with 3,000 Gold + full gear. Your seat is counted — on the server, not on a banner.',
    emailPlaceholder: 'your@email.com',
    cta: 'COUNT MY SEAT',
    sending: 'COUNTING…',
    ok: 'Check your inbox — verify your email to be counted.',
    verified: 'Verified — your seat is counted.',
    fail: 'That did not go through. Check the address and try again.',
    // RIZA SATIRI (2026-09-10): oyuncu ne için adres verdiğini FORMDA okur —
    // bir doğrulama, sonra yalnız kurucu/lansman iletisi; bülten yok. Politika §2.G.
    formNote: 'One confirmation email, then only founder and launch news. No newsletter. See the',
    formNoteLink: 'Privacy Policy',
    howHead: 'ONE GAME. THREE ROOMS.',
    how: [
      ['TRAIN', 'LFA — a tap-chain dōjō. Combos, drops, rank. Focus is earned, never bought.'],
      ['TEST', 'Terminal — trade simulated positions on live BTC / ETH / SOL prices. The mechanics are real; the money never is.'],
      ['FEEL', 'Then you notice the difference the real prices make. That is the whole lesson — and the First Rule above.'],
    ],
    howMore: 'Read the mechanism, step by step →',
    // D1 (2026-09-10) — oda görselleri; sıra `how` ile AYNI (TRAIN · TEST · FEEL).
    // Kaynak: CryptoHighwayIOS/AppStoreSubmission/screenshots-6.9/{01-lfa,02-terminal,03-p1x}.png
    // Alt metin görüntünün GERÇEK içeriğidir (bakıldı 2026-09-10) — çeviri değil betim;
    // bu yüzden TR alt EN'in kopyası değildir (TR kare LFA'da combo sayacı gösterir).
    howShots: [
      ['/site-assets/en/lfa.jpg', 'LFA Core, the tap-chain dōjō: the Begin-the-work ring, the score line and the ULTI / TAP / ONE keys'],
      ['/site-assets/en/terminal.jpg', 'Terminal: a simulated buy order for an item at market price, paid in Gold, with the SIMULATED chip in frame'],
      ['/site-assets/en/p1x.jpg', 'The rule sheet Two currencies, one rule: P1X is never sold, Gold is bought or won'],
    ],
    // D5 — sayaç satırı: "<seatsLine> N <seatsOf> 10,000". Sayı DAİMA tam, kısaltma yok.
    seatsLine: 'Seats counted on the server so far:',
    seatsOf: 'of',
    honestHead: 'THE HONEST PART',
    honest:
      'No real money. No deposits, no withdrawals, no cash-out — nothing to invest and nothing to lose but your excuses. Every chart is live, every balance is simulated.',
    honestMore: 'The full honest part →',
    status: 'Live on the App Store — <a href="https://apps.apple.com/app/id6758083635">open the listing</a>.',
    links: [
      ['/privacy', 'Privacy Policy'],
      ['/terms', 'Terms of Use'],
    ],
    footer: 'CryptoHighway · a Pcs Yazılım game',
  },
  tr: {
    htmlLang: 'tr',
    title: 'CryptoHighway — Gerçek fiyatlar. Sahte para. Gerçek disiplin.',
    metaDesc:
      'Simüle bir kripto dünyasında odak antrenmanı oyunu. Canlı fiyatlar, %100 simüle para. İlk 10.000 kurucu 3.000 Gold + tam teçhizatla gelir.',
    ogTitle: 'CryptoHighway — It is going to hurt more.',
    rule: 'It is going to hurt more.',
    position: 'Gerçek fiyatlar. Sahte para. Gerçek disiplin.',
    sub: 'CryptoHighway, simüle bir kripto dünyasında geçen bir odak antrenmanı oyunu. Canlı BTC, ETH ve SOL fiyatları — ve tek bir gerçek dolar bile yok.',
    founderHead: 'THE FIRST TEN THOUSAND',
    founderLine:
      'İlk 10.000 kurucu 3.000 Gold + tam teçhizatla gelir. Koltuğun sayılıyor — bir afişte değil, sunucuda.',
    emailPlaceholder: 'eposta@adresin.com',
    cta: 'KOLTUĞUMU SAY',
    sending: 'SAYILIYOR…',
    ok: 'Gelen kutuna bak — sayılmak için e-postanı doğrula.',
    verified: 'Doğrulandı — koltuğun sayıldı.',
    fail: 'Gönderilemedi. Adresi kontrol edip yeniden dene.',
    formNote: 'Bir doğrulama e-postası, sonra yalnız kurucu ve lansman haberi. Bülten yok. Bkz.',
    formNoteLink: 'Gizlilik Politikası',
    howHead: 'TEK OYUN. ÜÇ ODA.',
    how: [
      ['ANTRENMAN', 'LFA — bir tap-chain dōjō’su. Combo, drop, sıralama. Odak kazanılır, asla satın alınmaz.'],
      ['TEST', 'Terminal — canlı BTC / ETH / SOL fiyatlarında simüle pozisyonlar. Mekanik gerçek; para asla.'],
      ['FARK', 'Sonra gerçek fiyatların yarattığı farkı hissedersin. Dersin tamamı bu — ve yukarıdaki 1. Kural.'],
    ],
    howMore: 'Mekanizmayı adım adım oku →',
    // Kaynak: .../screenshots-6.9-tr/{01-lfa,02-terminal,03-p1x}.png (TR arayüz; bakıldı 2026-09-10).
    howShots: [
      ['/site-assets/tr/lfa.jpg', 'LFA Core, tap-chain dōjō: combo sayacı, PUAN satırı ve ULTI / TAP / ONE tuşları'],
      ['/site-assets/tr/terminal.jpg', 'Terminal: piyasa fiyatından, Gold ile ödenen simüle bir eşya alım emri; SIMULATED çipi kadrajda'],
      ['/site-assets/tr/p1x.jpg', 'Kural kartı İki para, tek kural: P1X asla satılmaz, Gold alınır ya da kazanılır'],
    ],
    seatsLine: 'Sunucuda şimdiye dek sayılan koltuk:',
    seatsOf: '/',
    honestHead: 'DÜRÜST KISIM',
    honest:
      'Gerçek para yok. Yatırma, çekme, nakde çevirme yok — yatıracak bir şey de yok, bahanelerin dışında kaybedecek bir şey de. Her grafik canlı, her bakiye simüle.',
    honestMore: 'Dürüst kısmın tamamı →',
    status: 'App Store\'da yayında — <a href="https://apps.apple.com/app/id6758083635">mağaza sayfası</a>.',
    links: [
      ['/privacy?lang=tr', 'Gizlilik Politikası'],
      ['/terms?lang=tr', 'Kullanım Şartları'],
    ],
    footer: 'CryptoHighway · bir Pcs Yazılım oyunu',
  },
} as const;

/**
 * Gövde + form script'i BURADA; `<head>`, stil, gezinti ve footer ARTIK
 * `site.shell` içinde (2026-08-19). Sebep: `/how` · `/honest` · `/founders`
 * eklenince aynı CSS dört kez kopyalanacaktı ve dört kopya kaçınılmaz olarak
 * dört farklı gerçeğe ayrışır — bu depoda o sınıf birden çok kez ısırdı.
 *
 * ⚠ Bu göç KANITLA yapıldı: göç ÖNCESİ canlı çıktı saklandı, göç SONRASI
 * yerel render'la satır satır karşılaştırıldı. Kabul edilen tek fark,
 * BİLEREK eklenenler (gezinti + iki tetikleyici bağlantı + canonical);
 * SİLİNEN satır SIFIR.
 */
/**
 * Oda görsellerinin GERÇEK piksel boyutu (sips --resampleWidth 540, JPEG q80;
 * 1320×2868 → 540×1173, ölçüldü 2026-09-10). `width`/`height` öznitelikleri
 * buradan gider: tarayıcı yer ayırır, görsel gelince sayfa ZIPLAMAZ. Dosya
 * değişirse bu sayı da değişir — nöbet dosyanın SOF başlığıyla karşılaştırır.
 */
const ODA_GORSELI = { w: 540, h: 1173 } as const;

const binlik = (n: number, ayrac: string) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ayrac);

/**
 * D5 — kurucu sayacı satırı. `null` → BOŞ (satır hiç basılmaz); sayı → tam
 * yazılır, binlik ayraç dile göre (EN "1,234 of 10,000" · TR "1.234 / 10.000").
 * Kıtlık dili YOK: "kalan/son/hemen" bu satıra giremez — sayılabilir gerçek.
 */
export function koltukSatiri(lang: Lang, sayac: number | null): string {
  if (sayac === null) return '';
  if (!Number.isInteger(sayac) || sayac < 0) return ''; // ölçülemedi sınıfı — 0 DEĞİL
  const c = COPY[lang];
  const ayrac = lang === 'tr' ? '.' : ',';
  return `<p class="founder-count">${c.seatsLine} ${binlik(sayac, ayrac)} ${c.seatsOf} ${binlik(KURUCU_KONTENJANI, ayrac)}</p>`;
}

/**
 * SAF: `sayac` parametredir, DB'ye buradan gidilmez (route okur). Varsayılan
 * `null` = "ölçülmedi" → satır yok; mevcut nöbetler `renderLanding('en')`
 * diye çağırmaya devam eder.
 */
function render(lang: Lang, sayac: number | null = null, sinyal: SiteSinyali | null = null): string {
  const c = COPY[lang];
  const how = c.how
    .map(([k, v], i) => {
      const [src, alt] = c.howShots[i];
      return `
      <div class="room">
        <div class="room-key">${k}</div>
        <div class="room-row">
          <p class="room-body">${v}</p>
          <img class="room-shot" src="${src}" alt="${alt}" width="${ODA_GORSELI.w}" height="${ODA_GORSELI.h}" loading="lazy" decoding="async">
        </div>
      </div>`;
    })
    .join('');
  return renderPage({
    lang,
    path: '/',
    title: c.title,
    metaDesc: c.metaDesc,
    ogTitle: c.ogTitle,
    // og:image — AÇIK karar (2026-09-10): canlı `/og.png` ÖLÇÜLDÜ (HTTP 200,
    // image/png, 1200×630, "THE FIRST TEN THOUSAND / FOUNDER" kartı). 540 px
    // DİKEY ekran görüntüsünü paylaşım kartı yapmak onu KÖTÜLEŞTİRİRDİ (X /
    // Telegram 2:1 kırpar). Kart zaten oyun görselidir; kabuk onu `koku` ile
    // mutlak URL'ye çevirir. Değiştirmek tek satır: `ogImage: { path: '/site-assets/…', … }`.
    ogImage: OG_VARSAYILAN,
    body: `
  <h1 class="rule">${c.rule}</h1>
  <div class="position">${c.position}</div>
  <p class="sub">${c.sub}</p>
${gununSinyaliKarti(lang, sinyal)}
  <div class="card">
    <div class="eyebrow">◇ ${c.founderHead} ◇</div>
    <p class="founder-line">${c.founderLine}</p>
    ${koltukSatiri(lang, sayac)}
    <form id="prereg" novalidate>
      <input type="email" name="email" required placeholder="${c.emailPlaceholder}"
             autocomplete="email" inputmode="email" aria-label="email">
      <button type="submit" id="cta">${c.cta}</button>
    </form>
    <p class="form-note">${c.formNote} <a href="${lang === 'tr' ? '/privacy?lang=tr' : '/privacy'}">${c.formNoteLink}</a>.</p>
    <div class="msg" id="msg" role="status"></div>
  </div>

  <h2>${c.howHead}</h2>
  ${how}

  <p class="more"><a href="${lang === 'tr' ? '/how?lang=tr' : '/how'}">${c.howMore}</a></p>

  <h2>${c.honestHead}</h2>
  <p class="honest">${c.honest}</p>
  <p class="more"><a href="${lang === 'tr' ? '/honest?lang=tr' : '/honest'}">${c.honestMore}</a></p>

  <div class="status">▸ ${c.status}</div>
`,
    script: `<script>
  (function () {
    var form = document.getElementById('prereg');
    // verify 302 buraya döner (WEB_HOME_URL=/?verified=1) — onay görünür olsun.
    if (new URLSearchParams(location.search).get('verified') === '1') {
      var m0 = document.getElementById('msg');
      m0.className = 'msg ok'; m0.textContent = ${JSON.stringify(COPY[lang].verified)};
    }
    var btn = document.getElementById('cta');
    var msg = document.getElementById('msg');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = form.email.value.trim();
      if (!email) { form.email.focus(); return; }
      btn.disabled = true; btn.textContent = ${JSON.stringify(COPY[lang].sending)};
      msg.className = 'msg'; msg.textContent = '';
      // ═══ KANAL — SESSİZ YAKALAMA (2026-08-18) ═══
      // Oyuncuya SORULMAZ. Sayfanın kendi §7 hükmü "karar yükü 1 (tek
      // eylem)" diyor; bir açılır liste eklemek o hükmü çiğnerdi ve
      // dönüşümü düşürürdü. Bunun yerine bağlantının kendisi taşır:
      //   cryptohighway.app/?ref=instagram   → 'instagram'
      // '?ref=' yoksa referrer HOST'u kullanılır (yalnız host — tam URL
      // gizlilik açısından gereksiz ve '?ref' kadar da temiz değil).
      // Hiçbiri yoksa alan HİÇ GÖNDERİLMEZ; sunucu 'unknown' yazar —
      // "bilinmiyor" ile "hiç sorulmadı" ayrımı sunucuda korunur.
      var ref = new URLSearchParams(location.search).get('ref');
      if (!ref && document.referrer) {
        try { ref = new URL(document.referrer).hostname.replace(/^www\./, ''); }
        catch (_) { ref = null; }
      }
      var govde = { email: email };
      if (ref) {
        // Sunucudaki zod biçimi dar (küçük harf + rakam + -_ , <=32).
        // Uymayan karakter GÖNDERİLMEZ ki istek 400 alıp SESSİZCE düşmesin —
        // kanal uğruna kaydın kendisini kaybetmek en kötü takas olurdu.
        var temiz = ref.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32);
        if (temiz) govde.source = temiz;
      }
      fetch('/pre-registrations/request', {
        method: 'POST',
        // Sayfanın dili maile taşınır (?lang override'ı dahil) — doğrulama
        // maili ve dönüş sayfası oyuncunun okuduğu dilde gelir.
        headers: { 'Content-Type': 'application/json',
                   'Accept-Language': ${JSON.stringify(lang)} },
        body: JSON.stringify(govde)
      }).then(function (r) {
        if (!r.ok) throw new Error(String(r.status));
        msg.className = 'msg ok'; msg.textContent = ${JSON.stringify(COPY[lang].ok)};
        form.reset();
      }).catch(function () {
        msg.className = 'msg fail'; msg.textContent = ${JSON.stringify(COPY[lang].fail)};
      }).finally(function () {
        btn.disabled = false; btn.textContent = ${JSON.stringify(COPY[lang].cta)};
      });
    });
  })();
</script>`,
  });
}

router.get('/', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const lang = pickLang(req);
    // §0 TABAN METRİK 4 — landing en yüksek trafikli yüzey; formun
    // PAYDASI burası. Ölçülmezse dönüşüm oranı hesaplanamaz.
    recordSiteView({ path: '/', lang, ref: req.query.ref, userAgent: req.get('user-agent'), ip: req.ip });
    // D5 — sayaç sayfanın ÖNÜNDE okunur (SSR; JS'siz tarayıcı ve crawler da
    // görür). 5 dk önbellek + 1,5 sn zaman aşımı + hatada `null` → satır yok.
    // Bu çağrı ASLA atmaz (kurucu-sayaci.ts); try/catch yalnız render/telemetri için.
    // GÜNÜN SİNYALİ (2026-12-02): oyunun okuduğu aynı kayıt; okunamazsa kart yok.
    const [sayac, sinyal] = await Promise.all([okuDogrulanmisKurucuSayisi(), okuGununSinyali()]);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.send(render(lang, sayac, sinyal));
  } catch (e) {
    next(e);
  }
});

export default router;
// Nöbet için (tests/app/kurucu-listesi-riza.test.ts · acilis-sayfasi-gorsel-sayac.test.ts):
// HTML üretimi saf fonksiyondur, dışarı verilir.
export { render as renderLanding };
