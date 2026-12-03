/**
 * 🔴 BİLDİRİMDE HAM SUNUCU DEĞERİ YOK — fiyat cihaz dilinde tam rakam, sembol
 * taban kodu (C-notifications-2, 2026-12-03).
 *
 * ═══ KUSUR — telefon karesi, Bildirimler ekranı ══════════════════════════
 *   *"ETHUSD pozisyonun 1646.74 fiyattan kapandı."* · *"ETHUSD Short
 *   pozisyonun açıldı."* — Türkçe gövdede İngilizce ayraçlı, grupsuz rakam
 *   (`toFixed(2)`) ve çift kodu (`ETHUSD`). Altı gönderici aynı iki ham
 *   değeri taşıyordu.
 *
 * ═══ KURAL — iOS Doctrine/TASARIM-YONU-1.3.1.md §2.9 ══════════════════════
 *   Para/fiyat TAM rakam, kısaltma yok · ayraç = uygulamanın seçili dili
 *   (TR `1.646,74` · EN `1,646.74`) · fiyat hanesi KARAR 154 (≥1 → 2 ·
 *   ≥0,01 → 5 · altı 8) · işaret önde, sıfır işaretsiz · bilinmeyen `—`.
 *   Dil sunucuda `DeviceToken.locale` (iOS `AppLocale.pushLocale()` uygulama
 *   dilinden yazar); şablon varyantı da oradan seçilir ⇒ değer YEREL
 *   HARİTASI olarak gider, `renderString` cihazın diline göre çözer.
 *
 * ═══ NE ÇİVİLER ═══════════════════════════════════════════════════════════
 *  ① TR/EN örnekleri — karedeki iki fiyat dahil (1646.74 · 1667.67).
 *  ② KARAR 154 eşikleri (1 · 0,01) ve işaret kuralı.
 *  ③ YUVARLAMA DEĞİŞMEDİ: EN metninden virgüller atılınca eski `toFixed(2)`.
 *  ④ Sembol: USD · USDT · P1X sonekleri yalnız SONDAN sökülür.
 *  ⑤ Uçtan uca: GERÇEK şablon gövdesi + gönderenin kurduğu veri + cihaz
 *     dili → oyuncunun okuyacağı cümle.
 *  ⑥ YAPISAL: `src/` içinde trade/likidasyon bildirimi gönderen HER blok
 *     sembolü `sembolKisa`, fiyatı `fiyatYerel` ile verir; `.toFixed(` YOK.
 *     Blok sayısı çivili (6) — bir gönderici eklenir ya da kaybolursa kırmızı.
 *     Değer çağrının KAPANDIĞI yerde biter (onarım 2026-12-03): kuyruk
 *     (`fiyatYerel(x)['en-US']` gibi fiyatı tek dile indiren) KIRMIZI.
 *     Davranış ikizleri: `bildirim-kapanis-davranis.test.ts` (elle + toplu
 *     kapanış) · `leverage.worker-flow` "dolum bildirimi" · `tpsl.economy`.
 *
 * ⚠ SAF TEST — DB/Redis yok; `npm run test:izole` yine de kendi kutusunu açar.
 */
import fs from 'fs';
import path from 'path';
import { Decimal } from '@prisma/client/runtime/library';
import {
  BILINMEYEN,
  fiyatHanesi,
  fiyatYerel,
  sayiMetni,
  sembolKisa,
} from '../../src/features/notification/bildirim-bicimi';
import { renderString } from '../../src/features/notification/render-string';
import { NOTIFICATION_TEMPLATES } from '../../src/seed/notification-templates.data';

const TR = 'tr-TR';
const EN = 'en-US';

describe('① fiyat — cihaz dilinde tam rakam', () => {
  it('🔴 karedeki fiyat: 1646.74 → TR 1.646,74 · EN 1,646.74', () => {
    expect(fiyatYerel(new Decimal('1646.74'))).toEqual({ [TR]: '1.646,74', [EN]: '1,646.74' });
  });

  it('🔴 karedeki ikinci fiyat: 1667.67 → TR 1.667,67 · EN 1,667.67', () => {
    expect(fiyatYerel(new Decimal('1667.67'))).toEqual({ [TR]: '1.667,67', [EN]: '1,667.67' });
  });

  it('§2.9 örneği: 59698.02 → TR 59.698,02 · EN 59,698.02', () => {
    expect(fiyatYerel('59698.02')).toEqual({ [TR]: '59.698,02', [EN]: '59,698.02' });
  });

  it('🔴 TAM RAKAM — milyonlarda bile kısaltma yok, her grup ayrılır', () => {
    expect(fiyatYerel('1234567.891')).toEqual({ [TR]: '1.234.567,89', [EN]: '1,234,567.89' });
    expect(fiyatYerel('98765432109.5')).toEqual({
      [TR]: '98.765.432.109,50',
      [EN]: '98,765,432,109.50',
    });
  });

  it('binin altı gruplanmaz; tam sayı da 2 hane taşır', () => {
    expect(fiyatYerel(95)).toEqual({ [TR]: '95,00', [EN]: '95.00' });
    expect(fiyatYerel('999.5')).toEqual({ [TR]: '999,50', [EN]: '999.50' });
  });

  it('yuvarlama gruba taşar: 999.995 → 1.000,00 (HALF_UP)', () => {
    expect(fiyatYerel('999.995')).toEqual({ [TR]: '1.000,00', [EN]: '1,000.00' });
  });

  it('Decimal · sayı · metin aynı sonucu verir', () => {
    const beklenen = { [TR]: '2.381,52', [EN]: '2,381.52' };
    expect(fiyatYerel(new Decimal('2381.52'))).toEqual(beklenen);
    expect(fiyatYerel(2381.52)).toEqual(beklenen);
    expect(fiyatYerel('2381.52')).toEqual(beklenen);
  });

  it('okunamayan değer uydurulmaz — `—`', () => {
    expect(fiyatYerel(Number.NaN)).toEqual({ [TR]: BILINMEYEN, [EN]: BILINMEYEN });
    expect(fiyatYerel('abc')).toEqual({ [TR]: BILINMEYEN, [EN]: BILINMEYEN });
    expect(fiyatYerel(Number.POSITIVE_INFINITY)).toEqual({ [TR]: BILINMEYEN, [EN]: BILINMEYEN });
  });
});

describe('② KARAR 154 hane eşikleri + işaret', () => {
  it('🔴 eşik 1: 1 → 2 hane · 0,99 → 5 hane', () => {
    expect(fiyatHanesi(new Decimal(1))).toBe(2);
    expect(fiyatHanesi(new Decimal('0.99'))).toBe(5);
    expect(fiyatYerel(1)).toEqual({ [TR]: '1,00', [EN]: '1.00' });
    expect(fiyatYerel('0.5')).toEqual({ [TR]: '0,50000', [EN]: '0.50000' });
  });

  it('🔴 eşik 0,01: 0,01 → 5 hane · 0,0099 → 8 hane', () => {
    expect(fiyatHanesi(new Decimal('0.01'))).toBe(5);
    expect(fiyatHanesi(new Decimal('0.0099'))).toBe(8);
    expect(fiyatYerel('0.01')).toEqual({ [TR]: '0,01000', [EN]: '0.01000' });
    expect(fiyatYerel('0.00001234')).toEqual({ [TR]: '0,00001234', [EN]: '0.00001234' });
  });

  it('işaret önde, ASCII "-"', () => {
    expect(fiyatYerel('-775.29')).toEqual({ [TR]: '-775,29', [EN]: '-775.29' });
    expect(sayiMetni('-1376080369.02', 2, TR)).toBe('-1.376.080.369,02');
  });

  it('sıfıra yuvarlanan değer işaretsiz (−0 basılmaz)', () => {
    expect(sayiMetni('-0.001', 2, TR)).toBe('0,00');
    expect(sayiMetni('-0.001', 2, EN)).toBe('0.00');
    expect(fiyatYerel('-0.000000001')).toEqual({ [TR]: '0,00000000', [EN]: '0.00000000' });
  });
});

describe('③ yuvarlama DEĞİŞMEDİ — yalnız ayraç eklendi', () => {
  it('🔴 ≥1 her değerde: EN metninden virgüller atılınca eski `toFixed(2)`', () => {
    const ornekler = [
      '1', '1.005', '9.995', '1646.745', '1646.744', '50000', '64999.995',
      '123456.785', '3.14159', '1000000.004', '2381.525',
    ];
    for (const o of ornekler) {
      const eski = new Decimal(o).toFixed(2);
      expect(`${o}→${fiyatYerel(new Decimal(o))[EN].replace(/,/g, '')}`).toBe(`${o}→${eski}`);
      expect(`${o}→${fiyatYerel(new Decimal(o))[TR].replace(/\./g, '').replace(',', '.')}`).toBe(
        `${o}→${eski}`,
      );
    }
  });
});

describe('④ sembol — çift kodundan taban', () => {
  it('🔴 karedeki: ETHUSD → ETH', () => {
    expect(sembolKisa('ETHUSD')).toBe('ETH');
  });

  it('🔴 USDT sonekli çift (iOS uyumu) — "T" artığı kalmaz', () => {
    expect(sembolKisa('BTCUSDT')).toBe('BTC');
    expect(sembolKisa('SOLUSDT')).toBe('SOL');
  });

  it('P1X sonekli eski çift', () => {
    expect(sembolKisa('SOLP1X')).toBe('SOL');
  });

  it('sonek yoksa ya da geriye bir şey kalmayacaksa olduğu gibi', () => {
    expect(sembolKisa('ETH')).toBe('ETH');
    expect(sembolKisa('USDT')).toBe('USDT');
    expect(sembolKisa('USD')).toBe('USD');
  });

  it('boşluk/küçük harf toleransı', () => {
    expect(sembolKisa(' ethusd ')).toBe('ETH');
  });
});

describe('⑤ uçtan uca — gerçek şablon + gönderenin verisi + cihaz dili', () => {
  const govde = (anahtar: string, dil: string): string => {
    const t = NOTIFICATION_TEMPLATES.find(x => x.key === anahtar);
    const v = t?.variants.find(x => x.locale === dil);
    if (!v) throw new Error(`şablon yok: ${anahtar}/${dil}`);
    return v.body;
  };

  // Gönderenlerin kurduğu veri — `activeMission.service` / `deployment.worker` ile aynı çağrılar.
  const fiyat = new Decimal('1646.74');
  const veri = {
    symbol: sembolKisa('ETHUSD'),
    price: fiyatYerel(fiyat),
    level: fiyatYerel(new Decimal('1650')),
    side: 'Short',
  };

  it('🔴 karedeki cümle düzeldi: trade_position_closed', () => {
    expect(renderString(govde('trade_position_closed', TR), veri, TR)).toBe(
      'ETH pozisyonun 1.646,74 fiyattan kapandı.',
    );
    expect(renderString(govde('trade_position_closed', EN), veri, EN)).toBe(
      'Your ETH position closed at 1,646.74.',
    );
  });

  it('🔴 karedeki ikinci cümle: trade_position_opened', () => {
    expect(renderString(govde('trade_position_opened', TR), veri, TR)).toBe(
      'ETH Short pozisyonun açıldı.',
    );
  });

  it('TP/SL ve emir dolumu da aynı rakam dilini taşır', () => {
    expect(renderString(govde('trade_sl_hit', TR), veri, TR)).toBe(
      'ETH pozisyonun 1.650,00 seviyesinde kapandı (dolum 1.646,74).',
    );
    expect(renderString(govde('trade_tp_hit', EN), veri, EN)).toBe(
      'Your ETH position closed at your 1,650.00 level (filled at 1,646.74).',
    );
    expect(renderString(govde('trade_order_filled', TR), veri, TR)).toBe(
      'ETH Short emrin 1.646,74 fiyattan doldu.',
    );
  });

  it('cihaz dili ailesi: tr-CY Türkçe ayraç, de-DE İngilizceye düşer (şablonla aynı merdiven)', () => {
    expect(renderString('{{price}}', veri, 'tr-CY')).toBe('1.646,74');
    expect(renderString('{{price}}', veri, 'de-DE')).toBe('1,646.74');
  });

  it('🔴 hiçbir dilde ham değer kalmaz', () => {
    for (const anahtar of ['trade_position_closed', 'trade_tp_hit', 'trade_sl_hit', 'trade_order_filled']) {
      for (const dil of [TR, EN]) {
        const cumle = renderString(govde(anahtar, dil), veri, dil);
        expect(`${anahtar}/${dil}: ${/ETHUSD|1646\.74/.test(cumle)}`).toBe(`${anahtar}/${dil}: false`);
      }
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// ⑥ YAPISAL — trade/likidasyon bildirimi gönderen HER blok yardımcıdan geçer.
// ─────────────────────────────────────────────────────────────────────────────
const KOK = path.resolve(__dirname, '..', '..');

/** Yorumları ayıkla — yorum kusurun metnini alıntılar ve nöbeti kandırır. */
function koduAyikla(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '))
    .split('\n')
    .map(l => {
      const i = l.indexOf('//');
      if (i < 0) return l;
      const once = l.slice(0, i);
      return (once.match(/'/g) ?? []).length % 2 === 1 ? l : once;
    })
    .join('\n');
}

function tsDosyalari(dizin: string): string[] {
  const out: string[] = [];
  for (const g of fs.readdirSync(dizin, { withFileTypes: true })) {
    const p = path.join(dizin, g.name);
    if (g.isDirectory()) out.push(...tsDosyalari(p));
    else if (g.name.endsWith('.ts')) out.push(p);
  }
  return out;
}

const ANAHTAR = /templateKey:\s*(?:isTp\s*\?\s*)?'(?:trade_[a-z_]+|mission_failed)'/g;

/** `{` konumundan eşleşen `}`a kadar. */
function blokAl(src: string, ac: number): string {
  let derinlik = 0;
  for (let i = ac; i < src.length; i++) {
    if (src[i] === '{') derinlik++;
    else if (src[i] === '}') {
      derinlik--;
      if (derinlik === 0) return src.slice(ac, i + 1);
    }
  }
  throw new Error('kapanmayan blok');
}

type Blok = { dosya: string; metin: string };

/** Bir dosyadaki trade bildirimi `data: {…}` bloklarını (tekil) toplar. */
function veriBloklari(rel: string): Blok[] {
  const src = koduAyikla(fs.readFileSync(path.join(KOK, rel), 'utf-8'));
  const bloklar = new Map<number, string>();
  for (const m of src.matchAll(ANAHTAR)) {
    const bas = m.index!;
    const veri = src.indexOf('data:', bas);
    if (veri < 0) continue;
    // Arada başka bir `templateKey:` varsa bu bir LOG nesnesidir (data'sız) —
    // sıradaki eşleşme o bloğu zaten alır.
    if (src.slice(bas + 12, veri).includes('templateKey:')) continue;
    const ac = src.indexOf('{', veri);
    bloklar.set(ac, blokAl(src, ac));
  }
  return [...bloklar.values()].map(metin => ({ dosya: rel, metin }));
}

/**
 * `alan: fn(…)` satırında `fn` çağrısının KAPANDIĞI yerden sonra kalan kuyruk
 * (parantez dengesiyle). Değer `fn(` ile başlamıyorsa ya da çağrı satırda
 * kapanmıyorsa `null`.
 *
 * 🔴 ÇAPA (onarım 2026-12-03 — şüpheci inceleme): ilk sürüm yalnız satırın
 * `fiyatYerel(` ile BAŞLADIĞINA bakıyordu; fiyatı tek dile indiren
 * `fiyatYerel(x)['en-US']` elle kapanış · toplu kapanış · emir dolumu
 * bloklarında YEŞİL kalıyordu (bu üç yolun o gün davranış süiti yoktu).
 * Artık değer çağrının kapanışında BİTMELİ: kuyruk boş ya da `,` / `}` ile
 * başlar (`KUYRUK_TEMIZ`).
 */
function cagriKuyrugu(satir: string, alan: string, fn: string): string | null {
  const m = satir.match(new RegExp(`\\b${alan}:\\s*`));
  if (!m) return null;
  const bas = m.index! + m[0].length;
  if (!satir.startsWith(`${fn}(`, bas)) return null;
  let derinlik = 0;
  for (let i = bas + fn.length; i < satir.length; i++) {
    if (satir[i] === '(') derinlik++;
    else if (satir[i] === ')' && --derinlik === 0) return satir.slice(i + 1);
  }
  return null;
}
const KUYRUK_TEMIZ = /^\s*(?:[,}]|$)/;

const GONDERICILER = [
  'src/features/leverage/activeMission/activeMission.service.ts',
  'src/features/leverage/deployment/deployment.service.ts',
  'src/workers/deployment.worker.ts',
];

describe('⑥ YAPISAL — her trade/likidasyon bildirimi yardımcıdan geçer', () => {
  it('🔴 KAPSAM KAPALI: src/ içinde bu bildirimleri gönderen dosyalar tam bu üçü', () => {
    const bulunan = tsDosyalari(path.join(KOK, 'src'))
      .filter(p => {
        const s = koduAyikla(fs.readFileSync(p, 'utf-8'));
        ANAHTAR.lastIndex = 0;
        return ANAHTAR.test(s);
      })
      .map(p => path.relative(KOK, p))
      .sort();
    expect(bulunan).toEqual([...GONDERICILER].sort());
  });

  const bloklar = GONDERICILER.flatMap(veriBloklari);

  it('🔴 VAKUM + SAYI: altı veri bloğu (kapanış ×2 · TP/SL · likidasyon · açılış · dolum)', () => {
    expect(bloklar.map(b => b.dosya)).toEqual([
      GONDERICILER[0], GONDERICILER[0], GONDERICILER[0], GONDERICILER[0],
      GONDERICILER[1],
      GONDERICILER[2],
    ]);
  });

  it('🔴 sembol HER blokta TEK `sembolKisa(…)` çağrısı — kuyruk yok', () => {
    for (const b of bloklar) {
      const satirlar = b.metin.match(/\bsymbol:[^\n]*/g) ?? [];
      expect(`${b.dosya}: ${satirlar.length}`).toBe(`${b.dosya}: 1`);
      const kuyruk = cagriKuyrugu(satirlar[0] ?? '', 'symbol', 'sembolKisa');
      expect(`${b.dosya}: ${satirlar[0]} → ${kuyruk !== null && KUYRUK_TEMIZ.test(kuyruk)}`).toBe(
        `${b.dosya}: ${satirlar[0]} → true`,
      );
    }
  });

  it('🔴 fiyat ve seviye TEK `fiyatYerel(…)` çağrısı (kuyruk yok) — ham `.toFixed(` hiçbir blokta YOK', () => {
    let fiyatli = 0;
    let seviyeli = 0;
    for (const b of bloklar) {
      expect(`${b.dosya}: ${b.metin.includes('.toFixed(')}`).toBe(`${b.dosya}: false`);
      for (const alan of ['price', 'level'] as const) {
        const m = b.metin.match(new RegExp(`\\b${alan}:[^\\n]*`));
        if (!m) continue;
        if (alan === 'price') fiyatli++;
        else seviyeli++;
        const kuyruk = cagriKuyrugu(m[0], alan, 'fiyatYerel');
        expect(`${b.dosya}: ${m[0]} → ${kuyruk !== null && KUYRUK_TEMIZ.test(kuyruk)}`).toBe(
          `${b.dosya}: ${m[0]} → true`,
        );
      }
    }
    // Fiyat taşıyan dört blok: tekil kapanış · toplu kapanış · TP/SL · dolum.
    expect(fiyatli).toBe(4);
    expect(seviyeli).toBe(1);
  });
});
