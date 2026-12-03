/**
 * SİSTEM KARTI NÖBETİ — kart çürüyemez (2026-12-02 · GOREV F1)
 *
 * `docs/SISTEM-KARTI-GUNLUK-SINYAL-STREAK.md` her kod iddiasını `dosya#sembol` çapasıyla yazar.
 * Bu nöbet her çapanın dosyasının VAR olduğunu ve sembolün o dosyada tanım olarak geçtiğini
 * sınar. Sembol silinir ya da yeniden adlandırılırsa kırmızı → kart güncellenir.
 * ("Hatırlamak mekanizma değildir": kart bir yorumdu, nöbet onu mekanizmaya çevirir.)
 */
import fs from 'fs';
import path from 'path';

// 🔴 KÖK TEST DOSYASININ KONUMUNDAN (2026-12-03 · onarım S-seri). `process.cwd()`
// jest'in koşturulduğu dizindir: `--rootDir <çalışma ağacı>` ile ana depodan
// koşunca kart ve çapalar ANA DEPODAN okunuyordu — dalın kartı hiç sınanmıyordu.
const KOK = path.join(__dirname, '../..');
const KART = path.join(KOK, 'docs/SISTEM-KARTI-GUNLUK-SINYAL-STREAK.md');
const metin = fs.readFileSync(KART, 'utf-8');
const capalar = Array.from(metin.matchAll(/`(src\/[^`#\s]+\.ts)#([A-Za-z_][A-Za-z0-9_]*)`/g)).map(m => ({
  dosya: m[1],
  sembol: m[2],
}));

const tanimVar = (kaynak: string, sembol: string) =>
  new RegExp(`(?:const|let|function|class|interface|type)\\s+${sembol}\\b|export\\s*\\{[^}]*\\b${sembol}\\b`).test(kaynak);

describe('Sistem kartı — çapalar yaşıyor', () => {
  it('VAKUM: kart okundu ve en az 20 çapa taşıyor', () => {
    expect(metin.length).toBeGreaterThan(3000);
    expect(capalar.length).toBeGreaterThanOrEqual(20);
  });

  it('🔴 her çapanın dosyası var ve sembol orada TANIMLI', () => {
    const kirik: string[] = [];
    for (const { dosya, sembol } of capalar) {
      const yol = path.join(KOK, dosya);
      if (!fs.existsSync(yol)) { kirik.push(`${dosya} (dosya yok)`); continue; }
      if (!tanimVar(fs.readFileSync(yol, 'utf-8'), sembol)) kirik.push(`${dosya}#${sembol}`);
    }
    expect(kirik).toEqual([]);
  });

  it('kart üç sütunu da taşıyor (niyet · kod gerçeği · boşluk)', () => {
    expect(metin).toMatch(/## 1 · NİYET/);
    expect(metin).toMatch(/KOD GERÇEĞİ/);
    expect(metin).toMatch(/## 4 · BOŞLUK/);
  });
});
