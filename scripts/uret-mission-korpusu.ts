/**
 * MISSION (SİNYAL) KORPUSU ÜRETECİ — piyasa durumundan DETERMİNİSTİK ≥40 satır.
 * (motor:mission-sinyal-korpusu · PARK-PROD · 2026-09-10)
 *
 * ═══ NE YAPAR ════════════════════════════════════════════════════════════
 * `model Mission` oyunun SİNYAL korpusudur (görev değil — `QuestDefinition`
 * ayrı tablodur; indeks:21.2). Prod'da 1 satır var; hedef ≥40. Sinyal metni
 * PİYASA DURUMUNA bağlıdır, o yüzden statik seed olmaz: bu betik o ANKİ
 * durumu okur (CoinGecko `/coins/markets` — `market.service.getTickers`ın
 * kullandığı uç ve parametreler, Redis'siz) ya da `--sabit <json>` ile
 * verilen durumu alır; MERCEK × SEPET matrisinden satırları TÜRETİR.
 *
 *   varsayılan  → KURU KOŞU: JSON basar (`--cikti` ile dosyaya), YAZMAZ
 *   --yaz       → idempotent upsert (deterministik id; ikinci koşu no-op,
 *                 durum değişince AYNI satırlar güncellenir — yeni satır
 *                 doğmaz, eski satır çürümez)
 *
 * ═══ TÜRETME KURALI — tamamı burada, kod aşağıda AYNISINI yapar ═════════
 * Girdi (sembol başına): fiyat · %1s · %24s · %7g  (BTC, ETH, SOL —
 * `coin-kapsami.ILAN_EDILEN_COINLER`; dördüncü coin yok).
 *
 *  1. Sepet ağırlıklı değişim: her sepet için %1s/%24s/%7g = Σ pay·yüzde.
 *  2. Puanlar [-1, 1]:  k = clamp(%1s / 1) · o = clamp(%24s / 5) · u = clamp(%7g / 15)
 *     (ölçekler `OLCEK`; "1 saatte %1, 24 saatte %5, 7 günde %15 = tam puan")
 *  3. Mercek puanı (R1–R6, `MERCEKLER.formul`):
 *       R1 INTRADAY      = k
 *       R2 MOMENTUM      = o
 *       R3 WEEKLY        = u
 *       R4 CONFIRMATION  = o ve u aynı işaretli ve ikisi de |·| ≥ ESIK ise (o+u)/2, değilse 0
 *       R5 STRUCTURE     = (2u + o) / 3
 *       R6 BLEND         = (k + o + u) / 3
 *  4. Yön (`ESIK` = 0.15): puan ≥ +ESIK → LONG · ≤ −ESIK → SHORT · arası → YOK
 *     YOK olan satırda `truePositionLabel` boş kalır ve `executeRules`
 *     tek kural taşır: BLOCK (cohort ALL) — yönü olmayan sinyal işletilmez.
 *     (`sinyalYonunuTuret` bilinmeyen etikette 422 atar; boş etiket + BLOCK
 *     kuralı oyuncuyu o kapıya hiç götürmez.)
 *  5. Etiketler: currentMarket ← o (BULLISH/BEARISH/NEUTRAL, ±ESIK)
 *                marketTrend   ← u (UPTREND/DOWNTREND/SIDEWAYS, ±ESIK)
 *                trendValue    = mercek puanı · mtpiValue = o · ltpiValue = u
 *                mediumTerm/longTermProbability: |·| ≥ 0.5 HIGH · ≥ ESIK MEDIUM · LOW
 *                warningLabel: yön YOK → 'NO DIRECTION'; o ve u ters işaretli
 *                ve ikisi de |·| ≥ ESIK → 'COUNTER-MOVE'; yoksa boş.
 *  6. Sayılar yuvarlanır (2 ondalık) ve metne TAM yazılır (kısaltma yok).
 *  7. Kimlik: uuid v5(`korpus|<mercek>|<sepet>`) — durumdan BAĞIMSIZ, bu
 *     yüzden tekrar koşum aynı satırı günceller. createdAt = alındı + sıra
 *     saniye: sıra deterministiktir ve SONUNCU satır (geniş sepet × BLEND)
 *     `getCurrentSignal`ın (createdAt desc) "güncel" saydığı sinyaldir.
 *
 * ═══ DİL ═════════════════════════════════════════════════════════════════
 * EN kanonik `description`/`reasoning`; TR paritesi `ContentTranslation`
 * (entityType MISSION · locale tr · field description|reasoning). Hiçbir
 * metin gerçek para/kâr vaat etmez, aciliyet taşımaz (`YASAK_KALIPLAR`) ve
 * damga taşımaz (`DAMGA` — simüle/sanal/virtual; HUKUM a4f27c0, 2026-12-03):
 * ikisi de çıkıştan önce taranır; isabet varsa betik 5 ile durur ve YAZMAZ.
 * ⚠ `content-hydrate.ts` bugün yalnız ITEM|GAME giydiriyor; MISSION TR
 * satırları yazılır ama okuma yolu ayrı bir kalemdir (raporda).
 *
 * Kullanım:
 *   npx tsx scripts/uret-mission-korpusu.ts                         # canlı, kuru, stdout
 *   npx tsx scripts/uret-mission-korpusu.ts --cikti /tmp/k.json     # canlı, kuru, dosya
 *   npx tsx scripts/uret-mission-korpusu.ts --sabit durum.json      # ağ yok
 *   npx tsx scripts/uret-mission-korpusu.ts --sabit durum.json --yaz
 * `--sabit` biçimi: { "alindi": ISO, "kaynak": "…", "semboller": { "BTC":
 *   { "fiyat": 77253, "yuzde1s": 0.0, "yuzde24s": -1.22, "yuzde7g": -5.0 }, "ETH": …, "SOL": … } }
 * Çıkış: 0 tamam · 2 kullanım/durum eksik · 3 VAKUM (<40 satır) · 5 yasak dil
 *
 * Nöbet: tests/mission/mission-korpusu-uretec.test.ts
 * Mutasyon: tools/plan/kanit/mutasyon_mission_korpusu.py
 */
import fs from 'fs';
import axios from 'axios';
import { v5 as uuidv5 } from 'uuid';
import { Prisma } from '@prisma/client';
import prisma from '../src/core/config/db';
import { ILAN_EDILEN_COINLER, type IlanEdilenCoin } from '../src/features/market/coin-kapsami';
import { createSignalCommandSchema } from '../src/features/mission/mission.schema';
import { YASAK_KALIPLAR } from '../src/features/mission/yasak-dil';

// ── Sabitler (kural tablosunun kod karşılığı) ──────────────────────────────

export const ESIK = 0.15;
export const GUCLU = 0.5;
export const OLCEK = { s1: 1, s24: 5, g7: 15 } as const;
export const EN_AZ_SATIR = 40;
export const CIKIS = { TAMAM: 0, KULLANIM: 2, VAKUM: 3, YASAK_DIL: 5 } as const;
export const KORPUS_NAMESPACE = uuidv5('cryptohighway.mission.korpus', uuidv5.DNS);

/** `grid-feed`/`market.service` ile aynı eşleme — nöbet kapsamı ILAN_EDILEN_COINLER ile sınar. */
export const COIN_ID: Record<IlanEdilenCoin, string> = { BTC: 'bitcoin', ETH: 'ethereum', SOL: 'solana' };
const COINGECKO_BASE = 'https://api.coingecko.com/api/v3';

export type SembolDurumu = { fiyat: number; yuzde1s: number; yuzde24s: number; yuzde7g: number };
export type PiyasaDurumu = {
  alindi: string;
  kaynak: string;
  semboller: Record<IlanEdilenCoin, SembolDurumu>;
};

export type Sepet = { anahtar: string; ad: string; pay: Partial<Record<IlanEdilenCoin, number>> };
export const SEPETLER: ReadonlyArray<Sepet> = [
  { anahtar: 'BTC', ad: 'BTC', pay: { BTC: 100 } },
  { anahtar: 'ETH', ad: 'ETH', pay: { ETH: 100 } },
  { anahtar: 'SOL', ad: 'SOL', pay: { SOL: 100 } },
  { anahtar: 'BTC-ETH', ad: 'BTC/ETH 50/50', pay: { BTC: 50, ETH: 50 } },
  { anahtar: 'BTC-SOL', ad: 'BTC/SOL 50/50', pay: { BTC: 50, SOL: 50 } },
  { anahtar: 'ETH-SOL', ad: 'ETH/SOL 50/50', pay: { ETH: 50, SOL: 50 } },
  { anahtar: 'BTC-ETH-SOL', ad: 'BTC/ETH/SOL 50/30/20', pay: { BTC: 50, ETH: 30, SOL: 20 } },
];

export type Mercek = {
  anahtar: string;
  kural: string;
  en: string;
  tr: string;
  formul: string;
  cumleEN: string;
  cumleTR: string;
  puan: (k: number, o: number, u: number) => number;
};
const teyit = (o: number, u: number): boolean =>
  Math.sign(o) === Math.sign(u) && Math.abs(o) >= ESIK && Math.abs(u) >= ESIK;

export const MERCEKLER: ReadonlyArray<Mercek> = [
  { anahtar: 'INTRADAY', kural: 'R1', en: 'INTRADAY', tr: 'GÜN İÇİ', formul: 'k = clamp(1h% / 1)',
    cumleEN: 'The last hour sets the reading.', cumleTR: 'Son bir saat okumayı belirler.', puan: k => k },
  { anahtar: 'MOMENTUM', kural: 'R2', en: 'MOMENTUM', tr: 'İVME', formul: 'o = clamp(24h% / 5)',
    cumleEN: 'The last 24 hours set the reading.', cumleTR: 'Son 24 saat okumayı belirler.', puan: (_k, o) => o },
  { anahtar: 'WEEKLY', kural: 'R3', en: 'WEEKLY TREND', tr: 'HAFTALIK EĞİLİM', formul: 'u = clamp(7d% / 15)',
    cumleEN: 'The last 7 days set the reading.', cumleTR: 'Son 7 gün okumayı belirler.', puan: (_k, _o, u) => u },
  { anahtar: 'CONFIRMATION', kural: 'R4', en: 'CONFIRMATION', tr: 'TEYİT', formul: 'o and u agree beyond ±0.15 ? (o+u)/2 : 0',
    cumleEN: '24h and 7d must agree; if they do not, there is no direction.',
    cumleTR: '24 saat ile 7 gün aynı yönü göstermeli; göstermiyorsa yön yoktur.',
    puan: (_k, o, u) => (teyit(o, u) ? (o + u) / 2 : 0) },
  { anahtar: 'STRUCTURE', kural: 'R5', en: 'STRUCTURE', tr: 'YAPI', formul: '(2u + o) / 3',
    cumleEN: '7 days weigh two thirds, 24 hours one third.', cumleTR: '7 gün üçte iki, 24 saat üçte bir ağırlıkta.',
    puan: (_k, o, u) => (2 * u + o) / 3 },
  { anahtar: 'BLEND', kural: 'R6', en: 'BLEND', tr: 'HARMAN', formul: '(k + o + u) / 3',
    cumleEN: '1h, 24h and 7d weigh equally.', cumleTR: '1 saat, 24 saat ve 7 gün eşit ağırlıkta.',
    puan: (k, o, u) => (k + o + u) / 3 },
];

/**
 * Para vaadi + aciliyet — EN/TR. Yorum değil KOD: her metin buradan geçer.
 * Liste yalnız genişler.
 */
// 21.304 — liste artık TEK KAYNAKTA (`src/features/mission/yasak-dil.ts`): panel de
// aynı taramadan geçsin diye taşındı. Burada yalnız yeniden dışa vurulur; kopya YOK.
export { YASAK_KALIPLAR };

/**
 * DAMGA KAPISI (2026-12-03 · HUKUM a4f27c0 · DOKUNULMAZ 7) — korpus metni
 * oyuncunun sinyal kartına gider; oyun yüzeyinde simüle/sanal/virtual damgası
 * YOK. Bu betiğin çıktısı 2026-09-11'de canlıya yazıldı (42 satır + 84 TR,
 * hepsi damgalı — tools/prod-yaz/mission-yaz.js); kapı bir daha damgalı korpus
 * ÜRETİLMESİNİ yapısal olarak durdurur (`yasakTara` → çıkış 5, kuru JSON da doğmaz).
 * Panelin taraması (`YASAK_KALIPLAR`) bilerek DEĞİŞMEDİ — bu kapı yalnız üreteçte.
 * Ölçücü aksanı ve Türkçe İ/ı farkını önce düzler: çıplak /simül/i "SİMÜLE"yi,
 * `tr-TR` küçültmesi "SIMULATED"ı kaçırır; NFKD + birleşik işaret silme + ı→i
 * ikisini de tutar.
 */
export const DAMGA = /simul|sanal|virtual/;
const duzle = (metin: string): string =>
  metin
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ı/g, 'i')
    .toLowerCase();
export const damgaVarMi = (metin: string): boolean => DAMGA.test(duzle(metin));

// ── Yardımcılar ────────────────────────────────────────────────────────────

const clamp = (x: number): number => Math.max(-1, Math.min(1, x));
const yuvarla = (x: number): number => Math.round(x * 100) / 100;
const isaretli = (x: number): string => `${x >= 0 ? '+' : ''}${x.toFixed(2)}`;
/** Türkçe yüzde oyunun biçimiyle (iOS `formattedPercent`): `-%0,19` · `+%1,20` · sıfır işaretsiz `%0,00`. */
const yuzdeTR = (x: number): string => {
  const sayi = Math.abs(x).toFixed(2);
  const isaret = Number(sayi) === 0 ? '' : x < 0 ? '-' : '+';
  return `${isaret}%${sayi.replace('.', ',')}`;
};
const fiyatMetni = (x: number): string => x.toFixed(2);

export const yonu = (puan: number): 'LONG' | 'SHORT' | 'NONE' =>
  puan >= ESIK ? 'LONG' : puan <= -ESIK ? 'SHORT' : 'NONE';
export const olasilik = (puan: number): 'HIGH' | 'MEDIUM' | 'LOW' =>
  Math.abs(puan) >= GUCLU ? 'HIGH' : Math.abs(puan) >= ESIK ? 'MEDIUM' : 'LOW';

/** `--sabit` girdisini DENETLER — eksik/bozuk alan uydurulmaz, fırlatılır. */
export const durumuDogrula = (ham: unknown): PiyasaDurumu => {
  if (!ham || typeof ham !== 'object') throw new Error('piyasa durumu bir nesne değil');
  const d = ham as Record<string, unknown>;
  if (typeof d.alindi !== 'string' || Number.isNaN(Date.parse(d.alindi))) throw new Error('alindi ISO tarih değil');
  if (typeof d.kaynak !== 'string' || !d.kaynak) throw new Error('kaynak boş');
  const sem = d.semboller as Record<string, unknown> | undefined;
  if (!sem || typeof sem !== 'object') throw new Error('semboller yok');
  const out = {} as Record<IlanEdilenCoin, SembolDurumu>;
  for (const coin of ILAN_EDILEN_COINLER) {
    const s = sem[coin] as Record<string, unknown> | undefined;
    if (!s) throw new Error(`piyasa durumu eksik: ${coin}`);
    for (const alan of ['fiyat', 'yuzde1s', 'yuzde24s', 'yuzde7g'] as const) {
      if (typeof s[alan] !== 'number' || !Number.isFinite(s[alan] as number)) throw new Error(`piyasa durumu eksik: ${coin}.${alan}`);
    }
    out[coin] = { fiyat: s.fiyat as number, yuzde1s: s.yuzde1s as number, yuzde24s: s.yuzde24s as number, yuzde7g: s.yuzde7g as number };
  }
  return { alindi: d.alindi, kaynak: d.kaynak, semboller: out };
};

/** CANLI durum — `market.service.getTickers` ile aynı uç/parametreler, Redis'siz. */
export const canliDurum = async (): Promise<PiyasaDurumu> => {
  const { data } = await axios.get(`${COINGECKO_BASE}/coins/markets`, {
    params: {
      vs_currency: 'usd',
      ids: Object.values(COIN_ID).join(','),
      order: 'market_cap_desc',
      sparkline: false,
      price_change_percentage: '1h,24h,7d',
    },
    headers: { 'User-Agent': 'CryptoHighway-Server/Proxy' },
    timeout: 10000,
  });
  const satirlar = Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [];
  const semboller: Record<string, unknown> = {};
  for (const coin of ILAN_EDILEN_COINLER) {
    const r = satirlar.find(x => x.id === COIN_ID[coin]);
    semboller[coin] = r && {
      fiyat: r.current_price,
      yuzde1s: r.price_change_percentage_1h_in_currency,
      yuzde24s: r.price_change_percentage_24h_in_currency,
      yuzde7g: r.price_change_percentage_7d_in_currency,
    };
  }
  return durumuDogrula({ alindi: new Date().toISOString(), kaynak: 'coingecko:/coins/markets', semboller });
};

// ── Üretim ─────────────────────────────────────────────────────────────────

export type ExecuteRule = {
  label: string;
  cohort: 'BEFORE_CUTOFF' | 'AFTER_CUTOFF' | 'NO_SESSION' | 'ALL';
  action: 'APPLY_DISPLAYED' | 'OVERRIDE_ASSETS' | 'BLOCK';
  blockMessage?: string;
};

export type KorpusSatiri = {
  id: string;
  sira: number;
  createdAt: string;
  mercek: string;
  sepet: string;
  girdi: { yuzde1s: number; yuzde24s: number; yuzde7g: number; k: number; o: number; u: number };
  komut: {
    truePositionLabel?: string;
    warningLabel?: string;
    reasoning: string;
    currentMarket: string;
    marketTrend: string;
    trendValue: number;
    mediumTermProbability: string;
    mtpiValue: number;
    longTermProbability: string;
    ltpiValue: number;
    description: string;
    executeAllowed: boolean;
    executeRules: ExecuteRule[];
    assets: Array<{ symbol: string; percentage: number }>;
  };
  tr: { description: string; reasoning: string };
};

export const satirKimligi = (mercek: string, sepet: string): string =>
  uuidv5(`korpus|${mercek}|${sepet}`, KORPUS_NAMESPACE);
export const varlikKimligi = (missionId: string, symbol: string): string =>
  uuidv5(`${missionId}|${symbol}`, KORPUS_NAMESPACE);

const sembolOzeti = (durum: PiyasaDurumu, dil: 'en' | 'tr'): string =>
  ILAN_EDILEN_COINLER.map(c => {
    const s = durum.semboller[c];
    return dil === 'en'
      ? `${c} ${fiyatMetni(s.fiyat)} USD (1h ${isaretli(s.yuzde1s)}%, 24h ${isaretli(s.yuzde24s)}%, 7d ${isaretli(s.yuzde7g)}%)`
      : `${c} ${fiyatMetni(s.fiyat)} USD (1 saat ${yuzdeTR(s.yuzde1s)}, 24 saat ${yuzdeTR(s.yuzde24s)}, 7 gün ${yuzdeTR(s.yuzde7g)})`;
  }).join('; ');

/** Tek satır türet — SAF. */
export const satirTuret = (durum: PiyasaDurumu, sepet: Sepet, mercek: Mercek, sira: number): KorpusSatiri => {
  const agirlikli = (alan: keyof SembolDurumu): number =>
    yuvarla(
      (Object.entries(sepet.pay) as Array<[IlanEdilenCoin, number]>).reduce(
        (top, [coin, pay]) => top + (pay / 100) * durum.semboller[coin][alan],
        0,
      ),
    );
  const yuzde1s = agirlikli('yuzde1s');
  const yuzde24s = agirlikli('yuzde24s');
  const yuzde7g = agirlikli('yuzde7g');
  const k = yuvarla(clamp(yuzde1s / OLCEK.s1));
  const o = yuvarla(clamp(yuzde24s / OLCEK.s24));
  const u = yuvarla(clamp(yuzde7g / OLCEK.g7));
  const puan = yuvarla(mercek.puan(k, o, u));
  const yon = yonu(puan);

  const currentMarket = o >= ESIK ? 'BULLISH' : o <= -ESIK ? 'BEARISH' : 'NEUTRAL';
  const marketTrend = u >= ESIK ? 'UPTREND' : u <= -ESIK ? 'DOWNTREND' : 'SIDEWAYS';
  const tersHareket = Math.abs(o) >= ESIK && Math.abs(u) >= ESIK && Math.sign(o) !== Math.sign(u);
  const warningLabel = yon === 'NONE' ? 'NO DIRECTION' : tersHareket ? 'COUNTER-MOVE' : undefined;

  const yonEN = yon === 'NONE' ? 'none, hold' : yon;
  const yonTR = yon === 'NONE' ? 'yok, bekle' : yon;
  // Açıklama mercek cümlesiyle BİTER. Eskiden sonuna bir damga cümlesi
  // ekleniyordu (EN + TR); 2026-12-03 Reader hükmüyle söküldü (HUKUM a4f27c0,
  // DOKUNULMAZ 7: oyun yüzeyinde damga yok, "gerçek para yok" bilgisi TEK
  // yerde). Yerine yeni cümle YAZILMADI. Nöbet:
  // tests/notification/oyuncu-metni-damga-yok.test.ts (sinyal korpusu bloğu).
  const description =
    `${mercek.en} lens on ${sepet.ad}. Basket-weighted change: 1h ${isaretli(yuzde1s)}%, 24h ${isaretli(yuzde24s)}%, 7d ${isaretli(yuzde7g)}%. ` +
    `Direction: ${yonEN}. ${mercek.cumleEN}`;
  const descriptionTR =
    `${sepet.ad} üzerinde ${mercek.tr} merceği. Sepet ağırlıklı değişim: 1 saat ${yuzdeTR(yuzde1s)}, 24 saat ${yuzdeTR(yuzde24s)}, 7 gün ${yuzdeTR(yuzde7g)}. ` +
    `Yön: ${yonTR}. ${mercek.cumleTR}`;
  const reasoning =
    `Rule ${mercek.kural}: ${mercek.formul}; k=${k}, o=${o}, u=${u}; score ${puan} → ${yon === 'NONE' ? 'no direction' : yon} (threshold ±${ESIK}). ` +
    `Read at ${durum.alindi} from ${durum.kaynak}: ${sembolOzeti(durum, 'en')}.`;
  const reasoningTR =
    `Kural ${mercek.kural}: ${mercek.formul}; k=${k}, o=${o}, u=${u}; puan ${puan} → ${yon === 'NONE' ? 'yön yok' : yon} (eşik ±${ESIK}). ` +
    `${durum.alindi} anında ${durum.kaynak} kaynağından okundu: ${sembolOzeti(durum, 'tr')}.`;

  const executeRules: ExecuteRule[] =
    yon === 'NONE'
      ? [{ label: 'No direction', cohort: 'ALL', action: 'BLOCK', blockMessage: 'No direction under this lens today. Hold.' }]
      : [{ label: 'Displayed allocation', cohort: 'ALL', action: 'APPLY_DISPLAYED' }];

  const assets = (Object.entries(sepet.pay) as Array<[IlanEdilenCoin, number]>).map(([coin, pay]) => ({
    symbol: `${coin}USD`,
    percentage: pay,
  }));

  const komut: KorpusSatiri['komut'] = {
    ...(yon === 'NONE' ? {} : { truePositionLabel: yon }),
    ...(warningLabel ? { warningLabel } : {}),
    reasoning,
    currentMarket,
    marketTrend,
    trendValue: puan,
    mediumTermProbability: olasilik(o),
    mtpiValue: o,
    longTermProbability: olasilik(u),
    ltpiValue: u,
    description,
    executeAllowed: true,
    executeRules,
    assets,
  };
  // Gerçek kapı: sunucunun kendi zod şeması. Geçmeyen satır DOĞMAZ.
  createSignalCommandSchema.parse(komut);

  return {
    id: satirKimligi(mercek.anahtar, sepet.anahtar),
    sira,
    createdAt: new Date(Date.parse(durum.alindi) + sira * 1000).toISOString(),
    mercek: mercek.anahtar,
    sepet: sepet.anahtar,
    girdi: { yuzde1s, yuzde24s, yuzde7g, k, o, u },
    komut,
    tr: { description: descriptionTR, reasoning: reasoningTR },
  };
};

/** Tüm korpus — SAF, deterministik. Sıra: sepet dışta, mercek içte. */
export const uret = (durum: PiyasaDurumu): KorpusSatiri[] => {
  const out: KorpusSatiri[] = [];
  let sira = 0;
  for (const sepet of SEPETLER) for (const mercek of MERCEKLER) out.push(satirTuret(durum, sepet, mercek, sira++));
  return out;
};

/** Yasak dil + damga taraması — her metin alanı, EN + TR. */
export const yasakTara = (satirlar: KorpusSatiri[]): Array<{ id: string; alan: string; kalip: string }> => {
  const hits: Array<{ id: string; alan: string; kalip: string }> = [];
  for (const s of satirlar) {
    const alanlar: Array<[string, string | undefined]> = [
      ['description', s.komut.description],
      ['reasoning', s.komut.reasoning],
      ['truePositionLabel', s.komut.truePositionLabel],
      ['warningLabel', s.komut.warningLabel],
      ['executeRules', JSON.stringify(s.komut.executeRules)],
      ['tr.description', s.tr.description],
      ['tr.reasoning', s.tr.reasoning],
    ];
    for (const [alan, metin] of alanlar) {
      if (!metin) continue;
      for (const k of YASAK_KALIPLAR) if (k.test(metin)) hits.push({ id: s.id, alan, kalip: k.source });
      if (damgaVarMi(metin)) hits.push({ id: s.id, alan, kalip: `damga:${DAMGA.source}` });
    }
  }
  return hits;
};

export const kuruCikti = (durum: PiyasaDurumu, satirlar: KorpusSatiri[]) => ({
  uretildi: durum.alindi,
  kaynak: durum.kaynak,
  girdi: durum.semboller,
  kurallar: {
    ESIK,
    GUCLU,
    OLCEK,
    mercekler: MERCEKLER.map(m => ({ anahtar: m.anahtar, kural: m.kural, formul: m.formul })),
    sepetler: SEPETLER.map(s => ({ anahtar: s.anahtar, pay: s.pay })),
    guncelSinyal: satirlar.length ? satirlar[satirlar.length - 1].id : null,
  },
  satirSayisi: satirlar.length,
  satirlar,
});

// ── Yazım ──────────────────────────────────────────────────────────────────

/** İdempotent upsert — satır başına işlem; `createdAt` yalnız doğumda. */
export const yaz = async (satirlar: KorpusSatiri[]): Promise<number> => {
  let n = 0;
  for (const s of satirlar) {
    const { assets, truePositionLabel, warningLabel, executeRules, ...alanlar } = s.komut;
    const veri = {
      ...alanlar,
      truePositionLabel: truePositionLabel ?? null,
      warningLabel: warningLabel ?? null,
      // İç üretim, zod'dan geçmiş; Json alanına köprü — dış girdi değil.
      executeRules: executeRules as unknown as Prisma.InputJsonValue,
    };
    await prisma.$transaction(async tx => {
      await tx.mission.upsert({
        where: { id: s.id },
        create: { id: s.id, createdAt: new Date(s.createdAt), ...veri },
        update: veri,
      });
      const idler: string[] = [];
      for (const a of assets) {
        const id = varlikKimligi(s.id, a.symbol);
        idler.push(id);
        await tx.missionAsset.upsert({
          where: { id },
          create: { id, missionId: s.id, symbol: a.symbol, percentage: a.percentage },
          update: { symbol: a.symbol, percentage: a.percentage },
        });
      }
      await tx.missionAsset.deleteMany({ where: { missionId: s.id, id: { notIn: idler } } });
      for (const [field, value] of [['description', s.tr.description], ['reasoning', s.tr.reasoning]] as const) {
        await tx.contentTranslation.upsert({
          where: { entityType_entityId_locale_field: { entityType: 'MISSION', entityId: s.id, locale: 'tr', field } },
          create: { entityType: 'MISSION', entityId: s.id, locale: 'tr', field, value },
          update: { value },
        });
      }
    });
    n++;
  }
  return n;
};

// ── CLI ────────────────────────────────────────────────────────────────────

const argDeger = (argv: string[], ad: string): string | undefined => {
  const i = argv.indexOf(ad);
  return i >= 0 ? argv[i + 1] : undefined;
};

/** `main` — çıkış kodunu DÖNER (process.exit yalnız doğrudan koşumda). */
export const main = async (argv: string[], cikti: (m: string) => void = m => console.log(m)): Promise<number> => {
  const YAZ = argv.includes('--yaz');
  const sabit = argDeger(argv, '--sabit');
  const ciktiYolu = argDeger(argv, '--cikti');

  let durum: PiyasaDurumu;
  try {
    if (sabit) {
      if (!fs.existsSync(sabit)) {
        cikti(`🔴 --sabit dosyası yok: ${sabit}`);
        return CIKIS.KULLANIM;
      }
      durum = durumuDogrula(JSON.parse(fs.readFileSync(sabit, 'utf8')));
    } else {
      durum = await canliDurum();
    }
  } catch (e) {
    cikti(`🔴 piyasa durumu alınamadı: ${(e as Error).message} (ağ yoksa: --sabit <json>)`);
    return CIKIS.KULLANIM;
  }

  const satirlar = uret(durum);
  const hits = yasakTara(satirlar);
  if (hits.length) {
    cikti(`🔴 YASAK DİL: ${hits.length} isabet — ${hits.slice(0, 5).map(h => `${h.alan}:${h.kalip}`).join(' · ')}`);
    return CIKIS.YASAK_DIL;
  }
  if (satirlar.length < EN_AZ_SATIR) {
    cikti(`🔴 VAKUM: ${satirlar.length} satır < ${EN_AZ_SATIR}`);
    return CIKIS.VAKUM;
  }

  const json = JSON.stringify(kuruCikti(durum, satirlar), null, 2);
  if (ciktiYolu) {
    fs.writeFileSync(ciktiYolu, json + '\n');
    cikti(`kuru çıktı yazıldı: ${ciktiYolu} (${satirlar.length} satır)`);
  } else if (!YAZ) {
    cikti(json);
  }

  if (YAZ) {
    const n = await yaz(satirlar);
    cikti(`YAZILDI: ${n} Mission satırı (idempotent) · güncel sinyal ${satirlar[satirlar.length - 1].id}`);
  } else {
    cikti(`YAZILMADI (kuru koşu) · ${satirlar.length} satır · kaynak ${durum.kaynak} · ${durum.alindi}`);
  }
  return CIKIS.TAMAM;
};

if (require.main === module) {
  main(process.argv.slice(2))
    .then(async kod => {
      await prisma.$disconnect();
      process.exit(kod);
    })
    .catch(async err => {
      console.error(err);
      await prisma.$disconnect().catch(() => undefined);
      process.exit(1);
    });
}
