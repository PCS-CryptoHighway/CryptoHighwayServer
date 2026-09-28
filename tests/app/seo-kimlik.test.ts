/**
 * cryptohighway.app — KİMLİK + KEŞİF KATMANI (2026-09-28)
 *
 * ═══ ÇİVİLENEN ═══════════════════════════════════════════════════════════
 * 1. Her sayfa, her dilde TEK geçerli JSON-LD bloğu taşır; oyunu yapan şirket
 *    pcssoft.org'un KENDİ @id'siyle bağlanır (yeni kimlik uydurulmaz).
 * 2. Ölçülmemiş alan basılmaz: puan sayısı 0 → aggregateRating YOK.
 * 3. Uygulama tanımı landing cümlesiyle birebir (kopya kayarsa kırılır).
 * 4. /llms.txt 200 + düz metin; auth katmanına düşmez; yatırım dili yok.
 * 5. www → çıplak alan adı 301 (GET) / 308 (POST); çıplak alan yönlenmez.
 */
import app from '../../src/app';
import request from 'supertest';
import { APP_TANIM, APP_STORE_URL, PCS_ORG_ID, SOSYAL, PCS_INSTAGRAM } from '../../src/features/app/seo';

const SAYFALAR = ['/', '/how', '/honest', '/founders'] as const;
const DILLER = ['en', 'tr'] as const;

type Dugum = Record<string, unknown> & { '@type'?: unknown; '@id'?: string };

function jsonLdBloklari(html: string): Array<{ '@graph': Dugum[] }> {
  const bloklar = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
  return bloklar.map(m => JSON.parse(m[1]));
}

const turu = (d: Dugum, t: string): boolean =>
  Array.isArray(d['@type']) ? (d['@type'] as string[]).includes(t) : d['@type'] === t;

describe('seo — JSON-LD kimlik grafiği', () => {
  const durumlar = SAYFALAR.flatMap(yol => DILLER.map(lang => [yol, lang] as const));

  it.each(durumlar)('%s (%s) → tek geçerli blok, kurum = pcssoft.org @id', async (yol, lang) => {
    const res = await request(app).get(`${yol}?lang=${lang}`);
    expect(res.status).toBe(200);
    const bloklar = jsonLdBloklari(res.text);
    expect(bloklar).toHaveLength(1);
    const graf = bloklar[0]['@graph'];

    const kurum = graf.find(d => turu(d, 'Organization'))!;
    expect(kurum['@id']).toBe(PCS_ORG_ID);
    expect(kurum.legalName).toBe('PCS Yazılım Organizasyon Limited Şirketi');
    expect(kurum.url).toBe('https://pcssoft.org/');

    const uyg = graf.find(d => turu(d, 'MobileApplication'))!;
    expect(turu(uyg, 'VideoGame')).toBe(true);
    expect(uyg.sameAs).toEqual([APP_STORE_URL, ...SOSYAL.map(h => h.url)]);
    expect(kurum.sameAs).toEqual(['https://www.linkedin.com/company/pcssoft/', PCS_INSTAGRAM]);
    // Sosyal hesaplar alt bilgide görünür (2026-09-29): her hesap bir <a href>, JSON-LD ile aynı liste.
    for (const h of SOSYAL) expect(res.text).toContain(`<a href="${h.url}" rel="me noopener">`);
    expect(uyg.publisher).toEqual({ '@id': PCS_ORG_ID });
    expect(uyg.description).toBe(APP_TANIM[lang]);
    expect(uyg).not.toHaveProperty('aggregateRating');
    expect(uyg).not.toHaveProperty('softwareVersion');

    // WebPage düğümünün url'si sayfanın kendi <link rel="canonical">ı ile aynı.
    const kanonik = /<link rel="canonical" href="([^"]+)">/.exec(res.text)![1];
    const sayfa = graf.find(d => turu(d, 'WebPage'))!;
    expect(sayfa.url).toBe(kanonik);
    expect(sayfa.inLanguage).toBe(lang);
  });

  it.each(DILLER)('landing (%s) gövdesi APP_TANIM cümlesini taşır — kopya kaymaz', async lang => {
    const res = await request(app).get(`/?lang=${lang}`);
    const govde = res.text.replace(/<script[\s\S]*?<\/script>/g, '');
    expect(govde).toContain(APP_TANIM[lang]);
  });
});

describe('seo — /llms.txt', () => {
  it('200 + text/plain; auth katmanına düşmez', async () => {
    const res = await request(app).get('/llms.txt');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/plain/);
    expect(res.text.startsWith('# CryptoHighway\n')).toBe(true);
    expect(res.text).toContain(APP_STORE_URL);
    expect(res.text).toContain('https://pcssoft.org/');
    expect(res.text).toContain('Not financial advice.');
  });

  it('yatırım/kazanç vaadi yok', async () => {
    const res = await request(app).get('/llms.txt');
    // 200 şartı: yoksa 401 JSON gövdesi bu testi boşuna geçirir (mutasyonla görüldü).
    expect(res.status).toBe(200);
    expect(res.text).not.toMatch(/\b(profit|returns?|earn money|get rich|yield|guaranteed)\b/i);
  });
});

describe('seo — www → çıplak alan adı', () => {
  it('GET www (Host) → 301, yol + sorgu korunur', async () => {
    const res = await request(app).get('/how?lang=tr').set('Host', 'www.cryptohighway.app');
    expect(res.status).toBe(301);
    expect(res.headers.location).toBe('https://cryptohighway.app/how?lang=tr');
  });

  it('GET www (X-Forwarded-Host, nginx) → 301', async () => {
    const res = await request(app).get('/').set('X-Forwarded-Host', 'www.cryptohighway.app');
    expect(res.status).toBe(301);
    expect(res.headers.location).toBe('https://cryptohighway.app/');
  });

  it('POST www → 308 (yöntem + gövde korunur)', async () => {
    const res = await request(app).post('/pre-registrations').set('Host', 'www.cryptohighway.app');
    expect(res.status).toBe(308);
    expect(res.headers.location).toBe('https://cryptohighway.app/pre-registrations');
  });

  it('çıplak alan adı yönlenmez', async () => {
    const res = await request(app).get('/how').set('Host', 'cryptohighway.app');
    expect(res.status).toBe(200);
  });
});
