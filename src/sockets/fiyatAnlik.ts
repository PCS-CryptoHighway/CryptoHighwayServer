/**
 * WS AÇILIŞINDA SON FİYAT ANLIK GÖRÜNTÜSÜ (fix/pro-veri-akisi-2-0, 2026-12-02)
 * ══════════════════════════════════════════════════════════════════════════
 *
 * 2.0 sunucusundan (sk dalı #400) taşındı, bir farkla.
 *
 * Sorun: canlı fiyat çerçevesi yalnız Binance flush'ında (≈500 ms, yalnız yeni
 * işlem geldiyse) gider. Yeni bağlanan / yeniden bağlanan istemci ilk çerçeveyi
 * bekler; Pro ekranı o arada boş ya da eski fiyatla açılır.
 *
 * Çözüm: bağlantı kabul edilince her sembolün SON tiki (`market:ticks:<SYM>:1s`,
 * değer `"<ms>:<fiyat>"`) mevcut çerçeve biçimiyle gider; add-only
 * `payload.asOf` sembol başına epoch ms.
 *
 * ⚠ FARK (2.0'dan): 2.0 bayat tiki de yollayıp tazeliği istemciye bırakıyor ve
 * bu yüzden 1.x istemcisini (asOf okumaz) dışlıyordu. Burada YALNIZ TAZE tik
 * (`FIYAT_TAZE_MS` içinde) gider: bayat fiyat hiçbir istemciye "canlı" diye
 * ulaşmaz, dolayısıyla 1.3 / 1.3.1 / 2.0 hepsi güvenle alır. Taze tik yoksa
 * kare yok — uydurma yok.
 *
 * Okuma `ANLIK_BUTCE_MS`i aşarsa kare yok: bağlantı kabulü fiyat için beklemez.
 */
import redisClient from '../core/config/redis';
import { binanceSembolleri, FIYAT_TAZE_MS } from '../features/market/binance.service';

export const ANLIK_TIK_ONEKI = 'market:ticks';
export const ANLIK_BUTCE_MS = 100;

export type FiyatAnlikKaresi = {
  type: 'market:price_update';
  payload: { prices: Record<string, number>; asOf: Record<string, number> };
};

type ZRangeIstemcisi = Pick<typeof redisClient, 'zRange'>;

/** `"<ms>:<fiyat>"` → { price, at }; bozuksa null. */
export function tikCoz(deger: string): { price: number; at: number } | null {
  const [ms, p] = deger.split(':');
  const at = Number(ms);
  const price = Number(p);
  if (!Number.isFinite(at) || !Number.isFinite(price) || price <= 0) return null;
  return { price, at };
}

export async function fiyatAnlikKaresi(
  r: ZRangeIstemcisi = redisClient,
  simdi: number = Date.now(),
  semboller: string[] = binanceSembolleri(),
  tazeMs: number = FIYAT_TAZE_MS,
): Promise<FiyatAnlikKaresi | null> {
  const okunan = await Promise.all(
    semboller.map(async sym => {
      const [son] = await r.zRange(`${ANLIK_TIK_ONEKI}:${sym}:1s`, -1, -1);
      return [sym, son ? tikCoz(son) : null] as const;
    }),
  );
  const prices: Record<string, number> = {};
  const asOf: Record<string, number> = {};
  for (const [sym, tik] of okunan) {
    if (!tik) continue;
    if (simdi - tik.at > tazeMs) continue; // bayat fiyat "canlı" diye gitmez
    prices[sym] = tik.price;
    asOf[sym] = tik.at;
  }
  if (Object.keys(prices).length === 0) return null;
  return { type: 'market:price_update', payload: { prices, asOf } };
}

export async function butceliFiyatAnlikKaresi(
  okuyucu: () => Promise<FiyatAnlikKaresi | null> = () => fiyatAnlikKaresi(),
  butceMs: number = ANLIK_BUTCE_MS,
): Promise<FiyatAnlikKaresi | null> {
  let zamanlayici: NodeJS.Timeout | undefined;
  const sure = new Promise<null>(c => {
    zamanlayici = setTimeout(() => c(null), butceMs);
  });
  try {
    return await Promise.race([okuyucu().catch(() => null), sure]);
  } finally {
    if (zamanlayici) clearTimeout(zamanlayici);
  }
}

/**
 * `GET /market/prices` › `olcum` (add-only, 2.0 sözleşmesi): sembol başına
 * `{ price, asOf (epoch ms), tazeMs }`. 2.0 istemcisinin REST yedeği
 * (`PriceTickService` › `YedekFiyat.Olcum`) YALNIZ bu alanı okur; alan yoksa
 * her yoklamayı başarısız sayar → WS koptuğunda Pro fiyatı hiç yedeklenmez.
 * Yalnız taze tik yazılır (aynı süzgeç); taze tik yoksa `{}`. 1.3 istemcisi
 * yalnız `data` okur — etkilenmez.
 */
export type FiyatOlcumu = { price: number; asOf: number; tazeMs: number };

export async function fiyatOlcumu(
  okuyucu: () => Promise<FiyatAnlikKaresi | null> = () => fiyatAnlikKaresi(),
  tazeMs: number = FIYAT_TAZE_MS,
): Promise<Record<string, FiyatOlcumu>> {
  const kare = await okuyucu().catch(() => null);
  const olcum: Record<string, FiyatOlcumu> = {};
  if (!kare) return olcum;
  for (const [sym, price] of Object.entries(kare.payload.prices)) {
    const asOf = kare.payload.asOf[sym];
    if (typeof asOf === 'number') olcum[sym] = { price, asOf, tazeMs };
  }
  return olcum;
}
