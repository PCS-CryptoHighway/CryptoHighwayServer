import fs from 'fs';
import path from 'path';
import { Decimal } from '@prisma/client/runtime/library';

import { NOTIFICATION_TEMPLATES } from '../../src/seed/notification-templates.data';
import {
  computeTpSlBand,
  stopLossOutOfBandMessage,
  stopLossUnavailableMessage,
  takeProfitOutOfBandMessage,
} from '../../src/features/leverage/activeMission/tp-sl.band';
import {
  DEFAULT_DISCLAIMERS,
  DEFAULT_DISCLAIMERS_TR,
} from '../../src/features/app/disclaimer.config';

/**
 * OYUNCU METNİNDE DAMGA YOK — "gerçek para yok" bilgisi TEK yerde.
 *
 * HÜKÜM (2026-12-03, Reader · HUKUM-DEFTERI DOKUNULMAZ 7, a4f27c0):
 *   *"pozisyonlar ve data gerçek, $ virtual"* · *"sanal yok yazdım ya"*.
 *   Oyun yüzeyinde SIMULATED / Simülasyon / Sanal / Virtual damgası YOK.
 *   Bilgi TEK yerde durur: kapatılamaz ilk açılış bildirimi + Ayarlar › Yasal
 *   + mağaza açıklaması.
 *
 * KUSUR NEYDİ: telefonda Bildirimler ekranı "ETHUSD pozisyonun 1646.74
 *   fiyattan kapandı. Simülasyon." gibi bitiyordu. Sunucuda damga taşıyan
 *   oyuncu metni: 5 bildirim şablonu × 2 dil = 10 gövde (trade_tp_hit ·
 *   trade_sl_hit · trade_order_filled · trade_position_opened ·
 *   trade_position_closed), TP/SL hata sheet'inin 2 cümlesi ("in this
 *   simulation") ve /games "Market" betimi ("Simulated market." /
 *   "Simüle piyasa."). Yalnız damga parçası düştü; yeni cümle yazılmadı.
 *
 * NEDEN BU ÇÖZÜM: ölçüm ÇALIŞMA-ANI DEĞERİ üzerinden yapılır (şablon dizisi,
 *   mesaj fonksiyonlarının ÇIKTISI, ayrıştırılmış JSON) — kaynak metin
 *   üzerinden değil. Yorumlar sökülen ekin tarihçesini ALINTILAR ve bir metin
 *   nöbetini kandırır ([[feedback_yorum_kodu_taklit_eder]]). TR oyun betimleri
 *   prisma import eden bir dosyada yaşadığı için (jest asılma dersi, bkz.
 *   notification-templates.data.ts başlığı) statik okunur ve yorumlar ÖNCE
 *   ayıklanır.
 *
 * VAKUM KORUMASI: "hiç damga bulunmadı" bir boş listenin de cevabıdır
 *   ([[feedback_vakum_basari]]). Her blok önce taradığı kümenin DOLU olduğunu
 *   ve eskiden damgalı olan anahtarların HÂLÂ orada olduğunu çiviler.
 *
 * KARŞI YÖN: damga sökülürken bilgi KAYBOLMAMALI — ilk açılış bildiriminin
 *   (EN + TR) "gerçek para yok" cümlesi burada çivilenir. O metne bu turda
 *   DOKUNULMADI (TEK uyum yeri).
 *
 * KAPSAM DIŞI (bilerek): site (cryptohighway.app — oyun yüzeyi değil, tasarımı
 *   korunur), mağaza dili denetçisi (`magaza-dili.ts` — mağaza açıklaması TEK
 *   yerin parçası), `/app-disclaimer` yükü (ilk açılış + tradingFooter +
 *   priceTag — uyum sözleşmesi; 1.3.1 istemcisi footer/priceTag basmıyor).
 *   Veritabanında ZATEN yazılmış eski bildirim kayıtları damgalı kalır.
 *
 * MUTASYON (her biri bu süiti kırmızıya çevirdi — rapor commit'inde çıktı):
 *   M1 trade_position_opened TR gövdesine " Simülasyon." geri eklendi
 *   M2 stopLossOutOfBandMessage'a " in this simulation" geri eklendi
 *   M3 ilk açılış EN gövdesinden "there is no real money" cümle parçası silindi
 *   M4 GAME_TR MARKET'e "Simüle piyasa." geri eklendi
 */

/**
 * Damga ölçümü: aksan ve Türkçe İ/ı farkı ÖNCE düzlenir. `"SİMÜLASYON"
 * .toLowerCase()` "i̇" (i + birleşik nokta) üretir ve çıplak /simül/ onu
 * KAÇIRIR; `toLocaleLowerCase('tr-TR')` ise "SIMULATED"ı "sımulated" yapar
 * ve /simul/ onu KAÇIRIR. NFKD + birleşik işaretleri sil + ı→i ikisini de tutar.
 */
const duzle = (metin: string): string =>
  metin
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ı/g, 'i')
    .toLowerCase();

const DAMGA = /simul|sanal|virtual/;

const damgaVarMi = (metin: string): boolean => DAMGA.test(duzle(metin));

describe('damga ölçücünün kendisi (ölçücü kör değil)', () => {
  it.each([
    'Simülasyon.',
    'SİMÜLASYON',
    'Simulated.',
    'SIMULATED',
    'in this simulation',
    'Simüle piyasa.',
    'Sanal',
    'SANAL',
    'virtual',
    'VIRTUAL',
  ])('"%s" damga sayılır', metin => {
    expect(damgaVarMi(metin)).toBe(true);
  });

  it.each([
    'ETHUSD pozisyonun 1646.74 fiyattan kapandı.',
    'Your ETHUSD position closed at 1646.74.',
    'Gerçek disiplin.',
    'Real discipline.',
  ])('"%s" temiz sayılır', metin => {
    expect(damgaVarMi(metin)).toBe(false);
  });
});

describe('bildirim şablonları — TR + EN gövde ve başlıkta damga YOK', () => {
  const varyantlar = NOTIFICATION_TEMPLATES.flatMap(t =>
    t.variants.map(v => ({ key: t.key, locale: v.locale, title: v.title, body: v.body })),
  );

  it('vakum koruması: katalog dolu, iki dil var, eskiden damgalı 5 anahtar yerinde', () => {
    expect(varyantlar.length).toBeGreaterThanOrEqual(30);
    const diller = new Set(varyantlar.map(v => v.locale));
    expect(diller.has('tr-TR')).toBe(true);
    expect(diller.has('en-US')).toBe(true);
    const anahtarlar = new Set(NOTIFICATION_TEMPLATES.map(t => t.key));
    for (const k of [
      'trade_tp_hit',
      'trade_sl_hit',
      'trade_order_filled',
      'trade_position_opened',
      'trade_position_closed',
    ]) {
      expect(anahtarlar.has(k)).toBe(true);
    }
  });

  it('hiçbir varyantın başlığı ya da gövdesi damga taşımaz', () => {
    const ihlaller = varyantlar
      .filter(v => damgaVarMi(v.title) || damgaVarMi(v.body))
      .map(v => `${v.key} [${v.locale}]: "${v.title}" / "${v.body}"`);
    expect(ihlaller).toEqual([]);
  });

  it('pozisyon gövdeleri damgasız ama anlamlı: fiyat + sembol yer tutucusu duruyor', () => {
    const kapandi = NOTIFICATION_TEMPLATES.find(t => t.key === 'trade_position_closed')!;
    for (const v of kapandi.variants) {
      expect(v.body).toContain('{{symbol}}');
      expect(v.body).toContain('{{price}}');
      expect(v.body.trim().endsWith('.')).toBe(true);
    }
  });
});

describe('TP/SL hata cümleleri (iOS hata sheet\'i AYNEN basar) — damga YOK', () => {
  const D = (v: number | string) => new Decimal(v);
  const pos = (side: 'REINFORCE' | 'ATTACK', entry: number | string, leverage: number) => ({
    side,
    deploymentIndex: D(entry),
    powerMultiplier: leverage,
  });

  const cumleler: string[] = [];
  for (const side of ['REINFORCE', 'ATTACK'] as const) {
    for (const [entry, lev] of [
      [100_000, 10],
      [3_500, 50],
      [150, 2],
    ] as const) {
      const band = computeTpSlBand(pos(side, entry, lev))!;
      cumleler.push(stopLossOutOfBandMessage(band), takeProfitOutOfBandMessage(band));
    }
  }
  // Bandın gerçekten boş olduğu sentetik senaryo (tpsl.band.test.ts T4).
  const bos = computeTpSlBand(pos('REINFORCE', '0.01', 11011))!;
  cumleler.push(stopLossUnavailableMessage(bos));

  it('vakum koruması: üç cümle ailesi de üretildi', () => {
    expect(cumleler.length).toBe(13);
    expect(cumleler.some(c => c.startsWith('Stop loss must be between'))).toBe(true);
    expect(cumleler.some(c => c.startsWith('Take profit must be'))).toBe(true);
    expect(cumleler.some(c => c.includes('liquidation IS your stop'))).toBe(true);
  });

  it('hiçbir cümle damga taşımaz', () => {
    expect(cumleler.filter(damgaVarMi)).toEqual([]);
  });
});

describe('oyun betimleri (/games + TR çevirisi) — damga YOK', () => {
  const SEED = path.resolve(__dirname, '../../src/seed');

  it('game.seed.json: ad ve betimlerde damga yok', () => {
    const oyunlar = JSON.parse(fs.readFileSync(path.join(SEED, 'game.seed.json'), 'utf8')) as {
      gameCode: string;
      name: string;
      description: string;
    }[];
    expect(oyunlar.length).toBeGreaterThanOrEqual(5);
    expect(oyunlar.some(o => o.gameCode === 'MARKET')).toBe(true);
    const ihlaller = oyunlar
      .filter(o => damgaVarMi(o.name) || damgaVarMi(o.description))
      .map(o => `${o.gameCode}: "${o.description}"`);
    expect(ihlaller).toEqual([]);
  });

  /** `const AD: Record<string, string> = { … };` bloğunun dize değerleri — yorumlar ayıklanmış. */
  const blokDizeleri = (kaynak: string, ad: string): string[] => {
    const bas = kaynak.indexOf(`const ${ad}`);
    expect(bas).toBeGreaterThanOrEqual(0);
    const son = kaynak.indexOf('};', bas);
    expect(son).toBeGreaterThan(bas);
    const govde = kaynak
      .slice(bas, son)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    const dizeler: string[] = [];
    const re = /'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(govde)) !== null) dizeler.push(m[1] ?? m[2]);
    return dizeler;
  };

  it('content-translation.seed.ts: GAME_TR + ITEM_TR değerlerinde damga yok', () => {
    const kaynak = fs.readFileSync(path.join(SEED, 'content-translation.seed.ts'), 'utf8');
    const oyun = blokDizeleri(kaynak, 'GAME_TR');
    const esya = blokDizeleri(kaynak, 'ITEM_TR');
    expect(oyun.length).toBeGreaterThanOrEqual(5);
    expect(esya.length).toBeGreaterThanOrEqual(10);
    expect([...oyun, ...esya].filter(damgaVarMi)).toEqual([]);
  });
});

describe('KARŞI YÖN — "gerçek para yok" bilgisi TEK yerde YAŞIYOR (ilk açılış bildirimi)', () => {
  it('EN ilk açılış gövdesi: no real money / no real trades / no deposits or withdrawals', () => {
    expect(DEFAULT_DISCLAIMERS.firstLaunch.body).toContain(
      'there is no real money, no real trades, and no deposits or withdrawals',
    );
  });

  it('TR ilk açılış gövdesi: gerçek para, gerçek işlem, para yatırma veya çekme yoktur', () => {
    expect(DEFAULT_DISCLAIMERS_TR.firstLaunch.body).toContain(
      'gerçek para, gerçek işlem, para yatırma veya çekme yoktur',
    );
  });

  it('bildirim kapatılamaz kabul düğmesiyle gelir (iki dilde etiket dolu)', () => {
    expect(DEFAULT_DISCLAIMERS.firstLaunch.acceptLabel.trim().length).toBeGreaterThan(0);
    expect(DEFAULT_DISCLAIMERS_TR.firstLaunch.acceptLabel.trim().length).toBeGreaterThan(0);
  });
});
