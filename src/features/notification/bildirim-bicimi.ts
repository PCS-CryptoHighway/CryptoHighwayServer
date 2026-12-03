/**
 * BİLDİRİM DEĞERLERİ — ham sunucu değeri oyuncunun diline iner
 * (C-notifications-2, 2026-12-03).
 *
 * 🔴 KUSUR NEYDİ (telefon karesi, Bildirimler ekranı):
 *   *"ETHUSD pozisyonun 1646.74 fiyattan kapandı."* — iki ham değer:
 *   ① fiyat `toFixed(2)` ile basılıyordu: Türkçe ayraç yok, binlik grubu yok;
 *   ② sembol çift kodu (`ETHUSD`) olduğu gibi gidiyordu.
 *   Altı gönderici (pozisyon kapanışı ×2 · TP/SL · likidasyon · pozisyon
 *   açılışı · emir dolumu) aynı iki ham değeri taşıyordu.
 *
 * KURAL — iOS `Doctrine/TASARIM-YONU-1.3.1.md` §2.9 (00:45 hükmü):
 *   · Para/fiyat TAM rakam; kısaltma yok ("1,6K" yazılmaz).
 *   · Ayraç = uygulamanın SEÇİLİ dili (cihaz bölgesi değil):
 *     TR `1.646,74` · EN `1,646.74`.
 *   · Fiyat hanesi (KARAR 154): ≥1 → 2 · ≥0,01 → 5 · altı 8.
 *   · İşaret önde, ASCII `-`; sıfıra yuvarlanan değer işaretsiz.
 *   · Okunamayan değer `—` (G8: bilinmeyen `—`, gerçek sıfır sıfır).
 *
 * DİL NEREDEN: sunucuda "uygulamanın seçili dili" `DeviceToken.locale`dır —
 *   iOS `AppLocale.pushLocale()` uygulama dilinden `tr-TR` / `en-US` yazar ve
 *   şablon varyantı da `notification.service`te AYNI alandan seçilir. Değer
 *   bu yüzden bir YEREL HARİTASI olarak gönderilir; `renderString` teslimde
 *   cihazın diline göre çözer (F25.13 deseni, `render-string.ts`). Başlık,
 *   gövde ve rakam aynı merdivenden iner: Türkçe gövdeye İngilizce ayraç
 *   giremez. Haritanın anahtarları şablon varyantlarıyla lock-step
 *   (`tr-TR` · `en-US`); üçüncü bir dil İngilizceye düşer — şablon da öyle.
 *
 * YUVARLAMA DEĞİŞMEDİ: rakamlar Decimal'in kendi `toFixed`inden gelir
 *   (HALF_UP) — eski `toFixed(2)` ile bit-birebir aynı sayı; float'a hiç
 *   çevrilmez. Değişen YALNIZ ayraç ve gruplamadır (BTC/ETH/SOL ≥1 → 2 hane).
 *
 * SEMBOL: çift kodundan taban — `ETHUSD` · `ETHUSDT` · `ETHP1X` → `ETH`.
 *   Sonek listesi sunucunun kabul ettiği çift biçimleridir
 *   (`grid-feed.service.ts` SYMBOL_MAP: "Accepts multiple suffix formats:
 *   USD, USDT, P1X"); sonuç iOS `CanliPnl.coin` ile aynı ("BTCUSD" /
 *   "BTCUSDT" → "BTC"). Yalnız SONEK sökülür (`endsWith`), iOS'taki gibi
 *   metnin içinden değil — bu yüzden liste sırası sonucu değiştirmez.
 *
 * ⚠ SAF DOSYA — Prisma istemcisi/Redis/kuyruk YOK; testi bağlantı istemez
 *   (`render-string.ts` · `odul-ozeti.ts` deseni). `Decimal` yalnız sayı
 *   sınıfıdır, bağlantı açmaz.
 */
import { Decimal } from '@prisma/client/runtime/library';
import type { YerelHarita } from './render-string';

/** Gönderenin elindeki fiyat: Prisma `Decimal`, sayı ya da sayı metni. */
export type SayiGirdisi = Decimal | number | string;

/** §2.9-7 — okunamayan değer. */
export const BILINMEYEN = '—';

/** Şablon varyantlarıyla lock-step iki dil; ayraçlar §2.9-3. */
const AYRAC = {
  'tr-TR': { grup: '.', ondalik: ',' },
  'en-US': { grup: ',', ondalik: '.' },
} as const;

export type BildirimDili = keyof typeof AYRAC;

/** KARAR 154 — fiyatın mutlak değerine göre ondalık hane sayısı. */
export function fiyatHanesi(mutlak: Decimal): 2 | 5 | 8 {
  if (mutlak.gte(1)) return 2;
  if (mutlak.gte('0.01')) return 5;
  return 8;
}

/** Girdiyi Decimal'e çevirir; okunamazsa `null` (uydurma sıfır yok). */
function decimalOku(deger: SayiGirdisi): Decimal | null {
  try {
    const d = new Decimal(String(deger));
    return d.isFinite() ? d : null;
  } catch {
    return null;
  }
}

/** `1646` → `1.646` (TR) / `1,646` (EN). Yalnız tam kısım gruplanır. */
function grupla(tam: string, grup: string): string {
  return tam.replace(/\B(?=(\d{3})+(?!\d))/g, grup);
}

/**
 * Tek dilde tam rakam: `sayiMetni(1646.74, 2, 'tr-TR')` → `1.646,74`.
 * Kısaltma YOK; işaret önde; sıfıra yuvarlanan değer işaretsiz.
 */
export function sayiMetni(deger: SayiGirdisi, hane: number, dil: BildirimDili): string {
  const d = decimalOku(deger);
  if (!d) return BILINMEYEN;
  const ham = d.abs().toFixed(hane);
  const [tam, kesir] = ham.split('.');
  const sifir = /^[0.]+$/.test(ham);
  const isaret = d.isNegative() && !sifir ? '-' : '';
  const { grup, ondalik } = AYRAC[dil];
  return `${isaret}${grupla(tam, grup)}${kesir !== undefined ? ondalik + kesir : ''}`;
}

/**
 * Bildirim yuvası için fiyat: `{ 'tr-TR': '1.646,74', 'en-US': '1,646.74' }`.
 * Hane KARAR 154'ten; teslimde `renderString` cihazın diline göre seçer.
 */
export function fiyatYerel(deger: SayiGirdisi): YerelHarita {
  const d = decimalOku(deger);
  if (!d) return { 'tr-TR': BILINMEYEN, 'en-US': BILINMEYEN };
  const hane = fiyatHanesi(d.abs());
  return {
    'tr-TR': sayiMetni(d, hane, 'tr-TR'),
    'en-US': sayiMetni(d, hane, 'en-US'),
  };
}

/** Sunucunun kabul ettiği çift sonekleri (`grid-feed.service.ts` SYMBOL_MAP). */
const CIFT_SONEKLERI = ['USDT', 'USD', 'P1X'] as const;

/**
 * Çift kodundan taban sembol: `ETHUSD` → `ETH`. Sonek yoksa ya da geriye
 * hiçbir şey kalmayacaksa (`USDT`) kod olduğu gibi döner.
 */
export function sembolKisa(symbol: string): string {
  const u = String(symbol ?? '').trim().toUpperCase();
  for (const sonek of CIFT_SONEKLERI) {
    if (u.length > sonek.length && u.endsWith(sonek)) return u.slice(0, -sonek.length);
  }
  return u;
}
