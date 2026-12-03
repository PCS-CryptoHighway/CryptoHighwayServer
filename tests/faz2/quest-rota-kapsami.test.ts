/**
 * GÖREV ROTA KAPSAMI — seed'deki her metric iOS'ta bir VARIŞA eşlenir
 * (2026-09-04, İÇ-A5 · (A) yolu: 0 kod, lock-step nöbeti)
 *
 * ═══ KİLİTLENEN ADIM ═════════════════════════════════════════════════════
 * iOS `QuestStripView.swift#hedef` (2026-08-25, 66313ba4) görev satırına "GO"
 * tuşunu yalnız BİLDİĞİ metric için çizer; bilinmeyen metric → tuş yok
 * (uydurma rota yasağı). Eşleme sunucudan inmiyor, istemcinin `metric`
 * sabitinden türüyor. Yani sunucu seed'ine bu üçün DIŞINDA bir metric'le
 * görev eklenirse oyuncu varışı olmayan bir DAVET görür — ve hiçbir
 * derleyici bunu yakalamaz. Bu test o kilidi kurar.
 *
 * iOS sabiti — dosya OKUNARAK kopyalandı (2026-09-04; TRADE_COMPLETE varışı 2026-12-03'te Terminal oldu):
 *   CryptoHighwayIOS/CryptoHighway/NewComponents/Activity/QuestStripView.swift
 *   private func hedef(_ metric: String) -> (() -> Void)? {
 *       switch metric {
 *       case "OMEGATSU_COMPLETE", "LFA_DROP": return { router.pushLFAPlay() }
 *       case "TRADE_COMPLETE":                return { router.navigateToTerminal(.item) }
 *       default:                              return nil
 *       }
 *   }
 *
 * ⚠ LOCK-STEP: buradaki sabit iOS'ta karşılığı OLDUĞU İÇİN genişletilir;
 * seed'i yeşile boyamak için değil. Yeni metric = önce iOS `hedef` case'i,
 * sonra bu sabit, en son seed.
 *
 * ═══ ÇİVİLENEN SÖZLEŞME ══════════════════════════════════════════════════
 * 1. 🔴 `quest.katalogu.ts#QUEST_KATALOGU` metric kümesi ⊆ IOS_VARISI_OLAN_METRIKLER.
 * 2. 🔴 VAKUM: katalog gerçekten okundu (`QUEST_KATALOGU`, ≥6 görev) ve dedektör
 *    bilinen-kötü satırı YAKALIYOR, upsert'teki `metric: q.metric`i SAYMIYOR.
 *
 * Seed dosyası IMPORT EDİLMEZ: modül yüklenince `main()` koşar (prisma upsert
 * + process.exit). Emsal `modifier-durustlugu.test.ts` gibi kaynak METİN
 * olarak okunur, yorumlar ayıklanır (yorum kodu taklit eder).
 */
import fs from 'fs';
import path from 'path';

/** iOS `QuestStripView.swift#hedef` case listesiyle AYNI sabit. */
const IOS_VARISI_OLAN_METRIKLER = ['OMEGATSU_COMPLETE', 'LFA_DROP', 'TRADE_COMPLETE'];

/**
 * 21.2 (43c5382): görev İÇERİĞİ `scripts/seed-quests.ts`ten
 * `src/features/quest/quest.katalogu.ts`e taşındı; seed yalnız YAZAR. Nöbet
 * kataloğu okur ve seed'in kataloğu kullandığını ayrıca çiviler (zincir kopmaz).
 */
const KATALOG = path.join(process.cwd(), 'src/features/quest/quest.katalogu.ts');
const SEED = path.join(process.cwd(), 'scripts/seed-quests.ts');

function koduAyikla(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map(l => {
      const i = l.indexOf('//');
      if (i < 0) return l;
      const once = l.slice(0, i);
      return (once.match(/'/g) ?? []).length % 2 === 1 ? l : once;
    })
    .join('\n');
}

/**
 * `metric: 'X'` literal'leri — QUESTS tanımındaki satırlar. Upsert gövdesindeki
 * `metric: q.metric` tırnaksızdır, eşleşmez (vakum testi bunu sınar).
 */
const METRIC_LITERAL = /\bmetric:\s*'([A-Z_]+)'/g;

function seedMetrikleri(kod: string): string[] {
  const bulunan: string[] = [];
  const re = new RegExp(METRIC_LITERAL.source, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(kod)) !== null) bulunan.push(m[1]);
  return bulunan;
}

const ham = fs.readFileSync(KATALOG, 'utf-8');
const kod = koduAyikla(ham);
const metrikler = seedMetrikleri(kod);

describe('Görev rota kapsamı — seed metric ⊆ iOS varış sabiti', () => {
  it('🔴 VAKUM KORUMASI: seed gerçekten okundu, dedektör kör değil', () => {
    expect(kod).toContain('export const QUEST_KATALOGU');
    expect(metrikler.length).toBeGreaterThanOrEqual(6); // katalogda ≥6 görev (2026-09-11: 9)
    // Seed kataloğu YAZAR — içerik iki yerde yaşamaz.
    expect(koduAyikla(fs.readFileSync(SEED, 'utf-8'))).toContain('QUEST_KATALOGU');
    // Dedektör bilinen-kötü satırı YAKALAMALI:
    expect(seedMetrikleri("    metric: 'FIGHTARENA_BOUT',")).toEqual(['FIGHTARENA_BOUT']);
    // Upsert gövdesindeki tırnaksız satırı literal SAYMAMALI:
    expect(seedMetrikleri('        metric: q.metric,')).toEqual([]);
    // Sabit boş değil — boş sabit her seed'i kırmızı yapar: kör değil ama sağır.
    expect(IOS_VARISI_OLAN_METRIKLER.length).toBeGreaterThan(0);
  });

  it('🔴 HER SEED METRİĞİNİN iOS\'ta VARIŞI VAR — varışsız davet yok', () => {
    const izinli = new Set<string>(IOS_VARISI_OLAN_METRIKLER);
    const varissiz = metrikler.filter(m => !izinli.has(m));
    expect(varissiz).toEqual([]);
  });
});
