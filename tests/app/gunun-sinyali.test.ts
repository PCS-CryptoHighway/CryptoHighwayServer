/**
 * BUGÜNÜN SİNYALİ — site kartı (2026-12-02 · GOREV C1/C2)
 * Sözleşme: tasarım korunur (yalnız mevcut sınıflar) · bayat saklanmaz · okunamayan
 * uydurulmaz · DB metni kaçışlanır · para vaadi yok · App Store'a götürür.
 */
import fs from 'fs';
import path from 'path';
import {
  APP_STORE_URL,
  gununSinyaliKarti,
  gununSinyaliOkuyucuKur,
  type SiteSinyali,
} from '../../src/features/app/gunun-sinyali';
import { renderLanding } from '../../src/features/app/landing.route';
import { YASAK_KALIPLAR } from '../../src/features/mission/yasak-dil';

const sinyal = (o: Partial<SiteSinyali> = {}): SiteSinyali => ({
  yon: 'SHORT',
  varliklar: [
    { symbol: 'ETHUSD', percentage: 30 },
    { symbol: 'BTCUSD', percentage: 50 },
    { symbol: 'SOLUSD', percentage: 20 },
  ],
  aciklamaEN: 'BLEND lens on BTC/ETH/SOL.',
  aciklamaTR: 'BTC/ETH/SOL üzerinde HARMAN merceği.',
  yayin: new Date('2026-12-02T08:00:00Z'),
  ...o,
});
const BUGUN = new Date('2026-12-02T15:00:00Z');

describe('Kart içeriği', () => {
  it('VAKUM: kart gerçekten çizilir', () => {
    expect(gununSinyaliKarti('en', sinyal(), BUGUN)).toMatch(/id="todays-signal"/);
  });
  it('yön + sepet büyükten küçüğe, USD eki atılır', () => {
    const h = gununSinyaliKarti('en', sinyal(), BUGUN);
    expect(h).toMatch(/class="position">SHORT</);
    expect(h).toContain('50% BTC · 30% ETH · 20% SOL');
  });
  it('🔴 App Store\'a götürür (EN + TR)', () => {
    expect(gununSinyaliKarti('en', sinyal(), BUGUN)).toContain(`href="${APP_STORE_URL}"`);
    expect(gununSinyaliKarti('tr', sinyal(), BUGUN)).toContain('Oyunda uygula');
  });
  it('🔴 taze sinyal "Published", bayat sinyal SAKLANMAZ — tarih söylenir', () => {
    expect(gununSinyaliKarti('en', sinyal(), BUGUN)).toContain('Published 2026-12-02 (UTC).');
    const bayat = gununSinyaliKarti('en', sinyal({ yayin: new Date('2026-09-10T22:31:27Z') }), BUGUN);
    expect(bayat).toContain("Today&#39;s signal isn&#39;t published yet");
    expect(bayat).toContain('2026-09-10');
    expect(gununSinyaliKarti('tr', sinyal({ yayin: new Date('2026-09-10T22:31:27Z') }), BUGUN))
      .toContain('henüz yayınlanmadı');
  });
  it('TR açıklama varsa TR, yoksa EN (içerik teslimi düşmez)', () => {
    expect(gununSinyaliKarti('tr', sinyal(), BUGUN)).toContain('HARMAN merceği');
    expect(gununSinyaliKarti('tr', sinyal({ aciklamaTR: null }), BUGUN)).toContain('BLEND lens');
  });
  it('🔴 DB metni KAÇIŞLANIR', () => {
    const h = gununSinyaliKarti('en', sinyal({ aciklamaEN: '<script>alert(1)</script>', yon: '<b>x' }), BUGUN);
    expect(h).not.toMatch(/<script>/);
    expect(h).toContain('&lt;script&gt;');
    expect(h).toMatch(/class="position">NO DIRECTION</); // bilinmeyen yön uydurulmaz
  });
  it('🔴 okunamayan sinyal → kart YOK (sahte kart da yok)', () => {
    expect(gununSinyaliKarti('en', null, BUGUN)).toBe('');
  });
  it('🔴 eklenen metin para vaadi taşımaz (yasak dil kalıpları)', () => {
    for (const lang of ['en', 'tr'] as const) {
      const metin = gununSinyaliKarti(lang, sinyal({ aciklamaEN: 'x', aciklamaTR: 'x' }), BUGUN)
        .replace(/<[^>]+>/g, ' ');
      for (const k of YASAK_KALIPLAR as unknown as { desen?: RegExp; re?: RegExp }[] | RegExp[]) {
        const re = k instanceof RegExp ? k : (k.desen ?? k.re);
        if (re) expect(metin).not.toMatch(re);
      }
    }
  });
});

describe('🔴 Tasarım korunur — yalnız sitenin MEVCUT sınıfları', () => {
  const shell = fs.readFileSync(path.join(process.cwd(), 'src/features/app/site.shell.ts'), 'utf-8');
  it('kartın her sınıfı site kabuğunda zaten tanımlı (yeni CSS yok)', () => {
    const h = gununSinyaliKarti('en', sinyal(), BUGUN);
    const siniflar = new Set((h.match(/class="([^"]+)"/g) ?? []).flatMap(m => m.slice(7, -1).split(/\s+/)));
    expect(siniflar.size).toBeGreaterThanOrEqual(5); // vakum
    for (const s of siniflar) expect(shell).toMatch(new RegExp(`\\.${s}\\b[^{]*\\{`));
  });
  it('kart yalnız sinyal varken sayfaya girer; hero ile kurucu kartı arasında', () => {
    const yok = renderLanding('en');
    expect(yok).not.toContain('todays-signal');
    const var_ = (renderLanding as unknown as (l: 'en', s: null, x: SiteSinyali) => string)('en', null, sinyal());
    const i = var_.indexOf('todays-signal');
    expect(i).toBeGreaterThan(var_.indexOf('class="sub"'));
    expect(i).toBeLessThan(var_.indexOf('id="prereg"'));
  });
});

describe('Okuyucu — ASLA atmaz, okunamayan = null', () => {
  it('asılan kaynak → zaman aşımında null', async () => {
    const o = gununSinyaliOkuyucuKur(() => new Promise(() => undefined), { zamanAsimiMs: 30 });
    await expect(o.oku()).resolves.toBeNull();
  });
  it('reddeden kaynak → null', async () => {
    const o = gununSinyaliOkuyucuKur(() => Promise.reject(new Error('db yok')));
    await expect(o.oku()).resolves.toBeNull();
  });
  it('önbellek: TTL içinde kaynak bir kez çağrılır', async () => {
    let n = 0;
    const o = gununSinyaliOkuyucuKur(async () => { n += 1; return sinyal(); }, { ttlMs: 10_000 });
    await o.oku(); await o.oku(); await Promise.all([o.oku(), o.oku()]);
    expect(n).toBe(1);
  });
});
