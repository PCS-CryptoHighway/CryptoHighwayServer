/**
 * BUGÜNÜN SİNYALİ — sitede (cryptohighway.app) kart (2026-12-02 · GOREV C1)
 *
 * Reader: "cryptohighway.app'te de gözükecek di mi bu sinyal, hatta uygulamak isteyen
 * olursa siteden App Store'daki oyunu indirtsin." Sinyali Reader her gün Sinyal
 * Paneli'nden yazar; oyun, site ve robot AYNI kaydı okur (`Mission`, createdAt desc).
 *
 * KURALLAR
 *  - Tasarım DOKUNULMAZ (Reader: "sitenin tasarımını koru"): yalnız mevcut sınıflar
 *    (`.card .eyebrow .position .founder-count .founder-line .form-note`), yeni CSS yok.
 *  - Bayat sinyal SAKLANMAZ: yayın UTC bugün değilse kart bunu tarihle söyler.
 *  - Okunamayan sinyal UYDURULMAZ: hata/zaman aşımı → `null` → kart HİÇ basılmaz
 *    (kurucu sayacıyla aynı sözleşme: "ölçülemedi" ≠ "yok").
 *  - Veritabanı metni HTML'e KAÇIŞLANARAK girer.
 */
import prisma from '../../core/config/db';
import logger from '../../core/config/logger';
import { nakitMi, satisSinyaliMi } from '../mission/sinyal-nakit';
import type { Lang } from './site.shell';

export const APP_STORE_URL = 'https://apps.apple.com/app/id6758083635';
export const SINYAL_TTL_MS = 60_000;
export const SINYAL_HATA_TTL_MS = 15_000;
export const SINYAL_ZAMAN_ASIMI_MS = 1_500;

export type SiteSinyali = {
  yon: string | null;
  varliklar: { symbol: string; percentage: number }[];
  aciklamaEN: string;
  aciklamaTR: string | null;
  yayin: Date;
};

const COPY: Record<Lang, {
  eyebrow: string; yonYok: string; taze: string; bayat: string; not: string; cta: string;
}> = {
  en: {
    eyebrow: "TODAY'S SIGNAL",
    yonYok: 'NO DIRECTION',
    taze: 'Published {t} (UTC).',
    bayat: "Today's signal isn't published yet — this is the latest one, from {t} (UTC).",
    not: 'Simulated money on live prices — a training signal for the game.',
    cta: 'Apply it in the game →',
  },
  tr: {
    eyebrow: 'BUGÜNÜN SİNYALİ',
    yonYok: 'YÖN YOK',
    taze: 'Yayın: {t} (UTC).',
    bayat: 'Bugünün sinyali henüz yayınlanmadı — gösterilen en son sinyal, {t} (UTC).',
    not: 'Gerçek fiyatla simüle para — oyun için bir antrenman sinyali.',
    cta: 'Oyunda uygula →',
  },
};

export const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const sembolAdi = (s: string): string => {
  if (nakitMi(s)) return 'CASH';
  return s.toUpperCase().trim().replace(/USD$/, '');
};

const yonEtiketi = (lang: Lang, yon: string | null): string => {
  const v = (yon ?? '').trim().toUpperCase();
  if (v === 'LONG' || v === 'REINFORCE') return 'LONG';
  if (v === 'SHORT' || v === 'ATTACK') return 'SHORT';
  return COPY[lang].yonYok;
};

/** SAF: kartın HTML'i. `null` → '' (okunamadı — kart yok, sahte kart da yok). */
export function gununSinyaliKarti(lang: Lang, s: SiteSinyali | null, simdi: Date = new Date()): string {
  if (!s) return '';
  const c = COPY[lang];
  const tarih = s.yayin.toISOString().slice(0, 10);
  const bugun = simdi.toISOString().slice(0, 10);
  const tazelik = (tarih === bugun ? c.taze : c.bayat).replace('{t}', tarih);
  const sepet = [...s.varliklar]
    .filter(v => v.percentage > 0)
    .sort((a, b) => b.percentage - a.percentage)
    .map(v => `${Math.round(v.percentage)}% ${esc(sembolAdi(v.symbol))}`)
    .join(' · ');
  const aciklama = lang === 'tr' && s.aciklamaTR ? s.aciklamaTR : s.aciklamaEN;
  // Satış sinyalinin yönü yoktur: panel formunda kalan dünkü LONG/SHORT "100% CASH"in üstüne basılmaz.
  const yon = satisSinyaliMi(s.varliklar) ? null : s.yon;
  return `
  <div class="card" id="todays-signal">
    <div class="eyebrow">◇ ${c.eyebrow} ◇</div>
    <div class="position">${esc(yonEtiketi(lang, yon))}</div>
    ${sepet ? `<p class="founder-count">${sepet}</p>` : ''}
    <p class="founder-line">${esc(aciklama)}</p>
    <p class="form-note">${esc(tazelik)} ${esc(c.not)}</p>
    <p class="founder-line"><a href="${APP_STORE_URL}">${esc(c.cta)}</a></p>
  </div>`;
}

type Kaynak = () => Promise<SiteSinyali | null>;
type Ayar = { ttlMs?: number; hataTtlMs?: number; zamanAsimiMs?: number };

/** Üretim kaynağı: oyunun okuduğu AYNI kayıt (`getCurrentSignal` ile aynı sıralama). */
export const sinyalKaynagi: Kaynak = async () => {
  const m = await prisma.mission.findFirst({
    orderBy: { createdAt: 'desc' },
    include: { assets: true },
  });
  if (!m) return null;
  const tr = await prisma.contentTranslation.findFirst({
    where: { entityType: 'MISSION', entityId: m.id, locale: 'tr', field: 'description' },
    select: { value: true },
  });
  return {
    yon: m.truePositionLabel,
    varliklar: m.assets.map(a => ({ symbol: a.symbol, percentage: a.percentage })),
    aciklamaEN: m.description,
    aciklamaTR: tr?.value ?? null,
    yayin: m.createdAt,
  };
};

/** Fabrika (nöbet DB'siz koşabilsin diye kaynak dışarıdan). ASLA atmaz. */
export function gununSinyaliOkuyucuKur(kaynak: Kaynak, ayar: Ayar = {}) {
  const ttl = ayar.ttlMs ?? SINYAL_TTL_MS;
  const hataTtl = ayar.hataTtlMs ?? SINYAL_HATA_TTL_MS;
  const zamanAsimi = ayar.zamanAsimiMs ?? SINYAL_ZAMAN_ASIMI_MS;
  let onbellek: { deger: SiteSinyali | null; sonaErme: number } | null = null;
  let ucus: Promise<SiteSinyali | null> | null = null;

  const zamanAsimliOku = (): Promise<SiteSinyali | null> =>
    new Promise(resolve => {
      const t = setTimeout(() => {
        logger.warn('gununSinyali.zamanAsimi', { ms: zamanAsimi });
        resolve(null);
      }, zamanAsimi);
      t.unref?.();
      kaynak().then(
        s => { clearTimeout(t); resolve(s); },
        err => {
          clearTimeout(t);
          logger.warn('gununSinyali.okunamadi', { hata: err instanceof Error ? err.message : String(err) });
          resolve(null);
        },
      );
    });

  const oku = (): Promise<SiteSinyali | null> => {
    if (onbellek && onbellek.sonaErme > Date.now()) return Promise.resolve(onbellek.deger);
    if (ucus) return ucus;
    ucus = zamanAsimliOku().then(deger => {
      onbellek = { deger, sonaErme: Date.now() + (deger === null ? hataTtl : ttl) };
      ucus = null;
      return deger;
    });
    return ucus;
  };
  const sifirla = () => { onbellek = null; ucus = null; };
  return { oku, sifirla };
}

export const gununSinyaliOkuyucu = gununSinyaliOkuyucuKur(sinyalKaynagi);
export const okuGununSinyali = (): Promise<SiteSinyali | null> => gununSinyaliOkuyucu.oku();
