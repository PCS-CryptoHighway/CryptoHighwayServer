/**
 * ASC UYGULAMA SEÇİMİ NÖBETİ (2026-12-02)
 * Hesapta birden fazla uygulama var (CryptoHighway + Recla). `/v1/apps?limit=N` → `[0]` ile
 * seçen betikler RECLA'yı okuyor/yazıyordu; `asc-surum-gonder.ts` Recla'nın sürümünü İNCELEMEYE
 * gönderebilirdi. Kural: `/v1/apps` sorgusu ya `filter[bundleId]` taşır ya da sonuç `bundleId`
 * eşitliğiyle seçilir. Filtresiz `limit` sorgusu + `[0]` seçimi yasak.
 */
import fs from 'fs';
import path from 'path';

const DIZIN = path.join(process.cwd(), 'scripts');
const dosyalar = fs.readdirSync(DIZIN).filter(f => f.startsWith('asc-') && f.endsWith('.ts'));

describe('ASC betikleri uygulamayı PAKET KİMLİĞİYLE seçer', () => {
  it('VAKUM: asc-* betikleri bulundu', () => {
    expect(dosyalar.length).toBeGreaterThanOrEqual(10);
  });
  it('🔴 filtresiz /v1/apps?limit + [0] seçimi yok', () => {
    const ihlal: string[] = [];
    for (const f of dosyalar) {
      const kod = fs.readFileSync(path.join(DIZIN, f), 'utf-8')
        .split('\n').filter(l => !/^\s*(\/\/|\*)/.test(l)).join('\n');
      const filtresiz = /['"`]\/v1\/apps\?limit=\d+['"`]/.test(kod);
      const bundleEsit = /bundleId\s*===/.test(kod);
      if (filtresiz && !bundleEsit) ihlal.push(f);
    }
    expect(ihlal).toEqual([]);
  });
});
