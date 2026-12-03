/**
 * PANEL DOĞRULAMASI — ekranın kurallarını YAZMADAN ÖNCE uygular (21.304).
 *
 * ═══ NEDEN AYRI BİR KAPI VAR (zod yetmiyor) ═════════════════════════════
 * `mission.schema.ts` yalnız TİP ve toplam-100 sorar. Oysa oyuncunun gördüğü
 * ekran bunlardan fazlasını dayatıyor ve ihlalleri SESSİZ (ölçüldü, iOS):
 *
 *   · `symbol` ekrana OLDUĞU GİBİ basılır → `btc` yazılırsa kartta
 *     "Spot btc" görünür. (TruePositionCard satır etiketi.)
 *   · Nakit satırı ekranda "CASH" olsun diye sembol TAM OLARAK `USDT`
 *     olmalıdır; `USDC` yazılırsa "Spot USDC" çizilir.
 *   · `percentage` bir `Double` ve karta ham basılır → `22.5` girilirse
 *     "%22.5", `22` girilirse "%22.0"; geçmiş kartı ise `Int()` ile KESER.
 *     Panel tam sayıya zorlar ki iki yüzey aynı sayıyı göstersin.
 *   · `trendValue`/`mtpiValue`/`ltpiValue` ekranda [-1, +1] ölçeğine göre
 *     çizilir; şemada SINIR YOK. `3.7` gönderilirse halka dolu görünür ama
 *     yazı "3.70" der — grafik ile sayı birbirini yalanlar.
 *   · `mediumTermProbability` / `longTermProbability` ekranda HİÇ
 *     görünmez ama iOS `Decodable`ında ZORUNLUDUR: biri eksikse kartın
 *     tamamı "UNKNOWN" hata kutusuna düşer.
 *   · `truePositionLabel` karta çizilmiyor ama boş/tanınmaz olursa
 *     `executeSignal` 422 verir: oyuncu pozisyon AÇAMAZ.
 *
 * Bu dosya saf: prisma/express/ağ bilmez, yalnız girdi→(hatalar, temiz veri).
 */
import { NAKIT_SEMBOLU, nakitMi, satisSinyaliMi } from './sinyal-nakit';
import { yasakDilTara } from './yasak-dil';

export const OLCEK_ALT = -1;
export const OLCEK_UST = 1;
export const YON_SECENEKLERI = ['LONG', 'SHORT'] as const;
export const OLASILIK_SECENEKLERI = ['HIGH', 'MEDIUM', 'LOW'] as const;

export type PanelVarlik = { symbol: string; percentage: number };

export type PanelGirdi = {
  truePositionLabel?: string | null;
  warningLabel?: string | null;
  reasoning?: string | null;
  currentMarket?: string;
  marketTrend?: string;
  trendValue?: number;
  mediumTermProbability?: string;
  mtpiValue?: number;
  longTermProbability?: string;
  ltpiValue?: number;
  description?: string;
  executeAllowed?: boolean;
  executeRules?: unknown;
  assets?: PanelVarlik[];
  tr?: { description?: string | null; reasoning?: string | null };
};

export type DogrulamaSonucu = {
  hatalar: string[];
  /** Hata yoksa sunucuya gidecek temizlenmiş gövde (semboller büyük harf, yüzdeler tam sayı). */
  temiz: PanelGirdi;
};

const sayiMi = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const aralikta = (ad: string, v: unknown, hatalar: string[]) => {
  if (v === undefined) return;
  if (!sayiMi(v)) {
    hatalar.push(`${ad}: sayı olmalı`);
    return;
  }
  if (v < OLCEK_ALT || v > OLCEK_UST) {
    hatalar.push(`${ad}: ${v} — ekran ölçeği ${OLCEK_ALT} … ${OLCEK_UST}; dışındaki değer grafikte kırpılır ama yazıda kırpılmaz`);
  }
};

const doluMu = (ad: string, v: unknown, hatalar: string[]) => {
  if (typeof v !== 'string' || v.trim() === '') hatalar.push(`${ad}: boş bırakılamaz`);
};

/**
 * @param girdi panelden gelen ham gövde
 * @param kip   'yeni' → tüm zorunlu alanlar istenir · 'guncelle' → yalnız gönderilenler denetlenir
 */
export function panelGirdisiniDogrula(girdi: PanelGirdi, kip: 'yeni' | 'guncelle'): DogrulamaSonucu {
  const hatalar: string[] = [];
  const temiz: PanelGirdi = { ...girdi };

  // ── Zorunlular (yalnız YENİ sinyalde; güncellemede kısmi gövde meşru)
  if (kip === 'yeni') {
    doluMu('currentMarket', girdi.currentMarket, hatalar);
    doluMu('marketTrend', girdi.marketTrend, hatalar);
    doluMu('description', girdi.description, hatalar);
    // ⚙ Ekranda GÖRÜNMEZ ama iOS decode'u için zorunlu — eksikse kart komple düşer.
    doluMu('mediumTermProbability (ekranda görünmez, zorunlu)', girdi.mediumTermProbability, hatalar);
    doluMu('longTermProbability (ekranda görünmez, zorunlu)', girdi.longTermProbability, hatalar);
    for (const ad of ['trendValue', 'mtpiValue', 'ltpiValue'] as const) {
      if (!sayiMi(girdi[ad])) hatalar.push(`${ad}: zorunlu`);
    }
    if (!girdi.assets || girdi.assets.length === 0) hatalar.push('assets: en az bir varlık satırı gerekir');
  }

  // ── Ölçek [-1, +1]
  aralikta('trendValue', girdi.trendValue, hatalar);
  aralikta('mtpiValue', girdi.mtpiValue, hatalar);
  aralikta('ltpiValue', girdi.ltpiValue, hatalar);

  // ── Olasılık ve yön sözlükleri (serbest metin ekranı/emri sessizce bozar)
  for (const ad of ['mediumTermProbability', 'longTermProbability'] as const) {
    const v = girdi[ad];
    if (v !== undefined && !OLASILIK_SECENEKLERI.includes(String(v).toUpperCase() as never)) {
      hatalar.push(`${ad}: ${OLASILIK_SECENEKLERI.join(' / ')} olmalı`);
    } else if (typeof v === 'string') {
      (temiz as Record<string, unknown>)[ad] = v.toUpperCase();
    }
  }
  if (girdi.truePositionLabel !== undefined && girdi.truePositionLabel !== null && girdi.truePositionLabel !== '') {
    const yon = String(girdi.truePositionLabel).trim().toUpperCase();
    if (!YON_SECENEKLERI.includes(yon as never)) {
      hatalar.push(`truePositionLabel: ${YON_SECENEKLERI.join(' / ')} olmalı (boşsa oyuncu pozisyon açamaz — 422)`);
    } else {
      temiz.truePositionLabel = yon;
    }
  }

  // ── Varlıklar: sembol büyük harf · yüzde tam sayı · toplam 100
  if (girdi.assets !== undefined) {
    if (!Array.isArray(girdi.assets)) {
      hatalar.push('assets: liste olmalı');
    } else {
      const temizVarliklar: PanelVarlik[] = [];
      const gorulen = new Set<string>();
      for (const [i, a] of girdi.assets.entries()) {
        const ham = String(a?.symbol ?? '').trim().toUpperCase();
        // Nakdin her yazılışı tek sembolle saklanır: ekran yalnız onu "CASH" çizer.
        const sembol = nakitMi(ham) ? NAKIT_SEMBOLU : ham;
        if (!sembol) hatalar.push(`assets[${i}].symbol: boş`);
        if (gorulen.has(sembol)) hatalar.push(`assets[${i}].symbol: ${sembol} iki kez yazılmış`);
        gorulen.add(sembol);
        const yuzde = a?.percentage;
        if (!sayiMi(yuzde)) {
          hatalar.push(`assets[${i}].percentage: sayı olmalı`);
        } else if (!Number.isInteger(yuzde)) {
          hatalar.push(`assets[${i}].percentage: ${yuzde} — ekran ondalığı ham basar ("%${yuzde}"), geçmiş kartı keser; tam sayı yaz`);
        } else if (yuzde <= 0) {
          hatalar.push(`assets[${i}].percentage: 0 ve altı satır sunucuda ATILIR — satırı sil ya da yüzdeyi yükselt`);
        }
        temizVarliklar.push({ symbol: sembol, percentage: sayiMi(yuzde) ? yuzde : 0 });
      }
      const toplam = temizVarliklar.reduce((t, a) => t + a.percentage, 0);
      if (Math.abs(toplam - 100) >= 0.1) hatalar.push(`assets: toplam %${toplam} — tam 100 olmalı`);
      temiz.assets = temizVarliklar;
    }
  }

  // ── Boş alan: panel onu `null` yollar, servis şeması `null` metni reddeder (400 "received null").
  //    Yeni sinyalde boş uyarı/gerekçe = alan yok. Boş YÖN yalnız satış sinyalinde meşrudur (coin yok,
  //    emir açılmaz); alım sinyali yönsüz yayınlanmaz — oyuncunun pozisyonunu kapatıp açamazdı. Satıştan
  //    sonraki gün "Bağlan" formu yönsüz doldurur: sebep panelde okunur yazılır, "received null" düşmez.
  if (kip === 'yeni') {
    if (temiz.warningLabel === null) delete temiz.warningLabel;
    if (temiz.reasoning === null) delete temiz.reasoning;
  }
  const yonGeldi = kip === 'yeni' || girdi.truePositionLabel !== undefined;
  // SATIŞ GÜNÜ YÖN YOKTUR: form "Bağlan"da dünkü yönü doldurur, "Hepsini sat" yalnız varlık tablosunu değiştirir. Kalan
  // LONG/SHORT kayda geçerse açıklama denetimi onu gerçek yön sanar (doğru metin 400 alır, "Yön: SHORT" yayınlanır).
  if (Array.isArray(temiz.assets) && satisSinyaliMi(temiz.assets)) {
    temiz.truePositionLabel = '';
  } else if (yonGeldi && !temiz.truePositionLabel) {
    hatalar.push('truePositionLabel: yön seçilmedi — LONG ya da SHORT seç (yönsüz yalnız "Hepsini sat" günü yayınlanır)');
  }

  // ── Para etiği: yazılan her metin taranır
  const isabetler = yasakDilTara([
    ['description', girdi.description],
    ['reasoning', girdi.reasoning],
    ['warningLabel', girdi.warningLabel],
    ['truePositionLabel', girdi.truePositionLabel],
    ['executeRules', girdi.executeRules ? JSON.stringify(girdi.executeRules) : undefined],
    ['tr.description', girdi.tr?.description],
    ['tr.reasoning', girdi.tr?.reasoning],
  ]);
  for (const h of isabetler) hatalar.push(`YASAK DİL — ${h.alan}: /${h.kalip}/ (para vaadi · sahte aciliyet)`);

  return { hatalar, temiz };
}
