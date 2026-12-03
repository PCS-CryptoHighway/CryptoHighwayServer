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
import {
  EN_AZ_SATIR,
  MERCEKLER,
  uret,
  yasakTara,
  type KorpusSatiri,
  type PiyasaDurumu,
} from '../../scripts/uret-mission-korpusu';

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
 * ONARIM C6 (2026-12-03) — İLK TARAMA YALNIZ `src/`İ GEZMİŞTİ: sinyal korpusu
 *   üreteci (`scripts/uret-mission-korpusu.ts`) her açıklamanın sonuna EN + TR
 *   bir damga cümlesi ekliyordu ve o korpus 2026-09-11'de canlıya yazıldı.
 *   Oyuncunun sinyal kartı (Activity) güncel sinyalin açıklamasını basar. Damga
 *   cümlesi üreteçten söküldü; üretecin kendi kapısı (`yasakTara`) artık damgalı
 *   satırı reddeder (çıkış 5, kuru JSON da doğmaz). Canlıdaki eski satırlar
 *   damgalı kalır — onlar canlı yazım ister (rapor: docs/rapor-damga-sokumu).
 *
 * MUTASYON (her biri bu süitte ADI VERİLEN testi ✕ ile düşürür — koşucu
 *   tools/nobet/damga_sokumu_mutasyon.py, karne aynı klasörde):
 *   M1 trade_position_opened TR gövdesine " Simülasyon." geri eklendi
 *   M2 stopLossOutOfBandMessage'a " in this simulation" geri eklendi
 *   M3 ilk açılış EN gövdesinden "there is no real money" cümle parçası silindi
 *   M4 GAME_TR MARKET'e "Simüle piyasa." geri eklendi
 *   M5 korpus EN açıklamasına damga cümlesi geri eklendi
 *   M6 korpus TR açıklamasına damga cümlesi geri eklendi
 *   M7 üretecin damga kapısı sökülür (`yasakTara` damgaya bakmaz)
 *   M8 üretecin ölçücüsü aksanı düzlemez (NFKD sökülür → "SİMÜLE" kaçar)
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

describe('sinyal korpusu (scripts/uret-mission-korpusu.ts) — oyuncunun sinyal kartı damgasız', () => {
  // Dört piyasa hâli: her yön dalı doğar (LONG · SHORT · yön yok + BLOCK · ters hareket).
  const hal = (
    ad: string,
    s: Record<'BTC' | 'ETH' | 'SOL', [number, number, number, number]>,
  ): PiyasaDurumu => ({
    alindi: '2026-12-03T06:00:00.000Z',
    kaynak: `SABİT:damga-${ad}`,
    semboller: {
      BTC: { fiyat: s.BTC[0], yuzde1s: s.BTC[1], yuzde24s: s.BTC[2], yuzde7g: s.BTC[3] },
      ETH: { fiyat: s.ETH[0], yuzde1s: s.ETH[1], yuzde24s: s.ETH[2], yuzde7g: s.ETH[3] },
      SOL: { fiyat: s.SOL[0], yuzde1s: s.SOL[1], yuzde24s: s.SOL[2], yuzde7g: s.SOL[3] },
    },
  });
  const HALLER = [
    hal('boga', { BTC: [80000, 0.8, 6, 20], ETH: [2600, 0.5, 4, 12], SOL: [140, 1.2, 7, 25] }),
    hal('ayi', { BTC: [70000, -0.8, -6, -20], ETH: [2200, -0.5, -4, -12], SOL: [110, -1.2, -7, -25] }),
    hal('yatay', { BTC: [77000, 0.1, 0.3, 0.5], ETH: [2450, 0.0, -0.2, 0.4], SOL: [130, 0.05, 0.1, -0.3] }),
    hal('karisik', { BTC: [77000, 0.2, 6, -20], ETH: [2450, 0.1, 5, -15], SOL: [130, 0.0, 4, -18] }),
  ];
  const satirlar = HALLER.flatMap(h => uret(h));

  /** Oyuncuya giden her metin alanı (EN kanonik + TR çeviri). */
  const metinler = (s: KorpusSatiri): Array<[string, string]> =>
    (
      [
        ['description', s.komut.description],
        ['reasoning', s.komut.reasoning],
        ['truePositionLabel', s.komut.truePositionLabel],
        ['warningLabel', s.komut.warningLabel],
        ...s.komut.executeRules.flatMap(r => [
          ['executeRules.label', r.label],
          ['executeRules.blockMessage', r.blockMessage],
        ]),
        ['tr.description', s.tr.description],
        ['tr.reasoning', s.tr.reasoning],
      ] as Array<[string, string | undefined]>
    ).filter((x): x is [string, string] => typeof x[1] === 'string' && x[1].length > 0);

  it('vakum koruması: her hâl ≥40 satır; LONG + SHORT + yön yok dalları ve BLOCK mesajı üretildi', () => {
    for (const h of HALLER) expect(uret(h).length).toBeGreaterThanOrEqual(EN_AZ_SATIR);
    const yonler = new Set(satirlar.map(s => s.komut.truePositionLabel ?? 'YOK'));
    expect([...yonler].sort()).toEqual(['LONG', 'SHORT', 'YOK']);
    expect(satirlar.some(s => s.komut.executeRules.some(r => (r.blockMessage ?? '').length > 0))).toBe(true);
    expect(satirlar.every(s => metinler(s).length >= 6)).toBe(true);
  });

  it('hiçbir satırın hiçbir metin alanı (EN + TR) damga taşımaz', () => {
    const ihlaller = satirlar.flatMap(s =>
      metinler(s)
        .filter(([, m]) => damgaVarMi(m))
        .map(([alan, m]) => `${s.sepet} × ${s.mercek} ${alan}: "${m}"`),
    );
    expect(ihlaller).toEqual([]);
  });

  it('yalnız damga cümlesi düştü: açıklama mercek cümlesiyle BİTER (EN + TR) — yerine yeni cümle yok', () => {
    for (const s of satirlar) {
      const mercek = MERCEKLER.find(m => m.anahtar === s.mercek);
      expect(mercek).toBeDefined();
      expect(s.komut.description.endsWith(` ${mercek!.cumleEN}`)).toBe(true);
      expect(s.tr.description.endsWith(` ${mercek!.cumleTR}`)).toBe(true);
    }
  });

  it('üretecin kendi kapısı canlı: damgalı satır `yasakTara`dan geçemez (main → çıkış 5, YAZMAZ)', () => {
    expect(yasakTara(satirlar)).toEqual([]);
    const enjeksiyonlar: Array<[string, (s: KorpusSatiri) => void]> = [
      ['description', s => { s.komut.description += ' Simulated market on public price data.'; }],
      ['tr.description', s => { s.tr.description += ' Halka açık fiyat verisi üzerinde simüle piyasa.'; }],
      ['reasoning', s => { s.komut.reasoning += ' SİMÜLASYON.'; }],
      ['executeRules', s => {
        s.komut.executeRules = [{ label: 'Hold', cohort: 'ALL', action: 'BLOCK', blockMessage: 'Sanal piyasa.' }];
      }],
    ];
    for (const [alan, boz] of enjeksiyonlar) {
      const [s] = uret(HALLER[0]).slice(-1);
      boz(s);
      const damgaIsabetleri = yasakTara([s]).filter(h => h.kalip.startsWith('damga:'));
      expect(damgaIsabetleri.map(h => h.alan)).toEqual([alan]);
    }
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
