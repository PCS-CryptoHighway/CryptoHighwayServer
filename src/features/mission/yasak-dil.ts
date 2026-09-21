/**
 * YASAK DİL — para vaadi ve sahte aciliyet taraması (21.304 · 2026-09-21).
 *
 * ═══ NEDEN BURAYA TAŞINDI ═══════════════════════════════════════════════
 * Bu liste `scripts/uret-mission-korpusu.ts` içinde doğdu ve YALNIZ o betik
 * koştuğunda çalışıyordu. Sinyal metni artık PANELDEN elle yazılacağı için
 * (Reader her gün dolduracak) tarama, yazmanın gerçekleştiği yerde durmalı:
 * betik ölü bir yol, panel canlı yol. Betik bu dosyadan içe aktarır —
 * kopya YOK, tek liste.
 *
 * Kapsam: oyuncuya giden her metin. "Kâr", "garanti", "risksiz", "son şans"
 * bir oyun metninde bile bir YATIRIM VAADİDİR; bu depo onu para etiği
 * ihlali sayar (P1X satılmaz · sahte kıtlık yok · pay-to-win imkânsız).
 */

export const YASAK_KALIPLAR: ReadonlyArray<RegExp> = [
  /guarantee/i, /\bprofit/i, /earn\s+(real\s+)?money/i, /real\s+money/i, /get\s+rich/i, /risk[\s-]*free/i,
  /sure\s+thing/i, /can'?t\s+lose/i, /financial\s+advice/i, /\bROI\b/, /\bwin\s+big/i,
  /last\s+chance/i, /limited[\s-]*time/i, /\bhurry\b/i, /act\s+now/i, /don'?t\s+miss/i, /count\s*down/i, /ends?\s+soon/i,
  /garanti/i, /kâr/i, /\bkar\b/i, /kazanç/i, /gerçek\s+para/i, /zengin\s+ol/i, /risksiz/i, /yatırım\s+tavsiyesi/i,
  /son\s+şans/i, /sınırlı\s+süre/i, /\bacele\b/i, /kaçırma/i, /geri\s+sayım/i,
];

/**
 * Alan adı → metin çiftlerini tarar. Boş/`null` alan atlanır (yokluk ihlal
 * değildir). Dönüş BOŞ ise metin temizdir; doluysa çağıran YAZMAMALIDIR.
 */
export const yasakDilTara = (
  alanlar: ReadonlyArray<[string, string | null | undefined]>,
): Array<{ alan: string; kalip: string }> => {
  const isabetler: Array<{ alan: string; kalip: string }> = [];
  for (const [alan, metin] of alanlar) {
    if (!metin) continue;
    for (const kalip of YASAK_KALIPLAR) {
      if (kalip.test(metin)) isabetler.push({ alan, kalip: kalip.source });
    }
  }
  return isabetler;
};
