/**
 * SİNYALDE NAKİT — TEK KAYNAK (2026-12-03)
 *
 * 🔴 KAPATILAN KUSUR: panel nakdi `USDT` yazar (App Store 1.3 yalnız bunu "CASH"
 * çizer). Sunucu sembolü ÖNCE ticaret biçimine çeviriyor (`USDT` → `USDTUSD`),
 * SONRA {P1X, CASH} ile süzüyordu: "Hepsini sat" satış sayılmıyor, nakde emir
 * deneniyordu. Kök: `a30a24c` çevirinin sonekini `USDT`ten `USD`ye taşıdı.
 *
 * KURAL: nakit HAM sembolden tanınır — ticaret çevirisinden ÖNCE. "Bu satır nakit
 * mi / bu bir satış sinyali mi" diye soran her yer buradan okur; liste kopyalanmaz.
 * Saf dosya: prisma/express bilmez.
 */

/** Panelin yazdığı nakit sembolü. */
export const NAKIT_SEMBOLU = 'USDT';

const NAKIT_SEMBOLLERI: ReadonlySet<string> = new Set([NAKIT_SEMBOLU, 'CASH', 'P1X']);

type SepetSatiri = { symbol: string; percentage: number };

export const nakitMi = (hamSembol: string): boolean => NAKIT_SEMBOLLERI.has(hamSembol.trim().toUpperCase());

/** Sepetin nakitte duran yüzdesi. */
export const nakitYuzdesi = (sepet: readonly SepetSatiri[]): number =>
  sepet.reduce((toplam, s) => (s.percentage > 0 && nakitMi(s.symbol) ? toplam + s.percentage : toplam), 0);

/** Satış sinyali: sepette coin yok, yalnız nakit var (panel "Hepsini sat"). */
export const satisSinyaliMi = (sepet: readonly SepetSatiri[]): boolean =>
  nakitYuzdesi(sepet) > 0 && sepet.every(s => s.percentage <= 0 || nakitMi(s.symbol));
