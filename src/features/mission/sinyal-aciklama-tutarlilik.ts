/**
 * SİNYAL AÇIKLAMASI ↔ SEPET/YÖN TUTARLILIĞI (2026-12-03)
 *
 * ═══ KAPATILAN KUSUR (telefon, 2026-12-02 kaydı) ════════════════════════
 * Sepet %100 BTC; EN+TR açıklama "BTC/ETH/SOL 50/30/20 … Yön: SHORT".
 * Mekanizma (kodla doğrulandı):
 *   · Açıklamayı sepetten türeten TEK yer korpus betiğidir
 *     (`scripts/uret-mission-korpusu.ts#satirTuret`) — sunucu çalışırken
 *     açıklama HİÇBİR yerde türetilmez.
 *   · Panel (`intel-panel.html.ts`) "Bağlan"da formu yayındaki sinyalle
 *     doldurur — açıklama + TR açıklama dahil. Reader sepeti/yönü değiştirip
 *     "Yayınla" (POST `createSignal`) ya da "Güncelle" (PATCH
 *     `updateCurrentSignal`) dediğinde ESKİ metin olduğu gibi yeni sepetle
 *     birlikte yazılıyordu. Hiçbir kapı ikisini karşılaştırmıyordu.
 *
 * ═══ NEDEN YENİDEN TÜRETME DEĞİL, RET ════════════════════════════════════
 * Sinyali Reader her gün PANELDEN elle yazar (sistem kartı §1 karar 3:
 * "otomatik üretici yok"). Elle yazılmış metni sunucunun ezmesi Reader'ın
 * sözünü sessizce değiştirmek olurdu. Bu yüzden çelişki GÖRÜNÜR yapılır:
 * yazım reddedilir, sebep satır satır söylenir, metni Reader düzeltir.
 *
 * ═══ NE "İDDİA" SAYILIR (yanlış alarm kapısı) ════════════════════════════
 * Serbest metindeki her coin adı bir sepet iddiası DEĞİLDİR ("BTC baskısı
 * ETH'yi çekiyor" meşru bir cümle). Yalnız SEPET ve YÖN BEYANI biçimleri:
 *   sepet · `BTC/ETH/SOL 50/30/20` (sembol listesi + aynı sayıda yüzde)
 *         · korpus tekli biçimi: EN `lens on BTC.` · TR `BTC üzerinde … merceği`
 *   yön   · EN `Direction: LONG|SHORT|none` · TR `Yön: LONG|SHORT|yok`
 * Bu dosya saf: prisma/express bilmez.
 */
import { NAKIT_SEMBOLU, nakitMi } from './sinyal-nakit';

export type SinyalVarligi = { symbol: string; percentage: number | { toString(): string } };

export type TutarlilikGirdisi = {
  description?: string | null;
  trDescription?: string | null;
  truePositionLabel?: string | null;
  assets: ReadonlyArray<SinyalVarligi>;
};

export type Celiski = {
  alan: 'description' | 'tr.description';
  tur: 'sepet' | 'yon';
  metinde: string;
  sinyalde: string;
};

/** `BTCUSDT` / `BTCUSD` / `btc` → `BTC`; nakdin her yazılışı (ekrandaki `CASH` dahil) tek semboldür. */
export const sepetSembolu = (symbol: string): string => {
  const s = String(symbol).trim().toUpperCase();
  if (nakitMi(s)) return NAKIT_SEMBOLU;
  for (const ek of ['USDT', 'USD']) {
    if (s.endsWith(ek) && s.length > ek.length) return s.slice(0, -ek.length);
  }
  return s;
};

type Sepet = Map<string, number>;

const sepetMetni = (sepet: Sepet): string => {
  const girdiler = [...sepet.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return `${girdiler.map(g => g[0]).join('/')} ${girdiler.map(g => g[1]).join('/')}`;
};

const sepetEsit = (a: Sepet, b: Sepet): boolean =>
  a.size === b.size && [...a.entries()].every(([k, v]) => b.get(k) === v);

const YON_ETIKETI: Record<string, 'LONG' | 'SHORT'> = {
  LONG: 'LONG',
  SHORT: 'SHORT',
  REINFORCE: 'LONG',
  ATTACK: 'SHORT',
};
const sinyalYonu = (etiket?: string | null): 'LONG' | 'SHORT' | 'NONE' =>
  YON_ETIKETI[String(etiket ?? '').trim().toUpperCase()] ?? 'NONE';

const SEPET_YUZDELI = /\b([A-Z]{2,6}(?:\/[A-Z]{2,6})+)\s+(\d{1,3}(?:\/\d{1,3})+)(?![\d/])/g;
const EN_TEKLI = /\blens on ([A-Z]{2,6})\s*\./g;
const TR_TEKLI = /(?:^|[.!?]\s+)([A-Z]{2,6}) üzerinde [^.]{1,40}? merceği/g;
const YON_EN = /\bDirection:\s*(LONG|SHORT|none)\b/gi;
const YON_TR = /\bYön:\s*(LONG|SHORT|yok)\b/gi;

/** Metindeki sepet beyanları (birden çok olabilir). */
const sepetBeyanlari = (metin: string): Sepet[] => {
  const sonuc: Sepet[] = [];
  for (const m of metin.matchAll(SEPET_YUZDELI)) {
    const semboller = m[1].split('/');
    const paylar = m[2].split('/').map(Number);
    if (semboller.length !== paylar.length) continue; // belirsiz biçim — iddia sayılmaz
    sonuc.push(new Map(semboller.map((s, i) => [sepetSembolu(s), paylar[i]])));
  }
  for (const desen of [EN_TEKLI, TR_TEKLI]) {
    for (const m of metin.matchAll(desen)) sonuc.push(new Map([[sepetSembolu(m[1]), 100]]));
  }
  return sonuc;
};

const yonBeyanlari = (metin: string): Array<'LONG' | 'SHORT' | 'NONE'> => {
  const sonuc: Array<'LONG' | 'SHORT' | 'NONE'> = [];
  for (const desen of [YON_EN, YON_TR]) {
    for (const m of metin.matchAll(desen)) {
      const v = m[1].toUpperCase();
      sonuc.push(v === 'LONG' || v === 'SHORT' ? v : 'NONE');
    }
  }
  return sonuc;
};

/** Açıklama metinleri sinyalin GERÇEK sepetini ve yönünü yalanlıyor mu? */
export function aciklamaCeliskileri(girdi: TutarlilikGirdisi): Celiski[] {
  const gercekSepet: Sepet = new Map();
  for (const a of girdi.assets) {
    const s = sepetSembolu(a.symbol);
    gercekSepet.set(s, (gercekSepet.get(s) ?? 0) + Number(a.percentage.toString()));
  }
  const gercekYon = sinyalYonu(girdi.truePositionLabel);

  const celiskiler: Celiski[] = [];
  const metinler: Array<[Celiski['alan'], string | null | undefined]> = [
    ['description', girdi.description],
    ['tr.description', girdi.trDescription],
  ];
  for (const [alan, metin] of metinler) {
    if (!metin) continue;
    for (const beyan of sepetBeyanlari(metin)) {
      if (!sepetEsit(beyan, gercekSepet)) {
        celiskiler.push({ alan, tur: 'sepet', metinde: sepetMetni(beyan), sinyalde: sepetMetni(gercekSepet) });
      }
    }
    for (const yon of yonBeyanlari(metin)) {
      if (yon !== gercekYon) {
        celiskiler.push({ alan, tur: 'yon', metinde: yon, sinyalde: gercekYon });
      }
    }
  }
  return celiskiler;
}

/** Panel listesi için (Türkçe; `res.json` gövdesi — HttpError değil). */
export const celiskiSatiri = (c: Celiski): string =>
  c.tur === 'sepet'
    ? `${c.alan}: metin sepeti "${c.metinde}" diyor, sinyalin sepeti "${c.sinyalde}" — açıklamayı sepete göre yeniden yaz (sunucu elle yazılmış metni değiştirmez)`
    : `${c.alan}: metin yönü "${c.metinde}" diyor, sinyalin yönü "${c.sinyalde}" — açıklamayı yöne göre yeniden yaz (sunucu elle yazılmış metni değiştirmez)`;

/** HttpError mesajı (tek dil kuralı: İngilizce, diakritiksiz). */
export const celiskiMesaji = (celiskiler: Celiski[]): string =>
  'Signal description contradicts the signal: ' +
  celiskiler
    .map(c => `${c.alan} says ${c.tur === 'sepet' ? 'basket' : 'direction'} "${c.metinde}" but signal has "${c.sinyalde}"`)
    .join('; ');
