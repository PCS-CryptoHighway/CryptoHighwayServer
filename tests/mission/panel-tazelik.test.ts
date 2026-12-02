/**
 * PANEL TAZELİĞİ YAYIN ANINDAN (2026-12-02 · GOREV B1)
 *
 * KAPATILAN KUSUR: panel "son yazım X saat önce"yi `updatedAt`ten hesaplıyordu. O alan
 * her oyuncu Uygula'ya bastığında (uygulama sayacı artışı) da değişir → 2026-09-10'dan
 * beri donuk sinyal, 27 Kasım'da biri bastığı için "yeni yazılmış" görünüyordu. Reader
 * günlük sinyali bu panelden yazacak; panel bugün yazılmadığını SAKLAYAMAZ.
 */
import { panelHtml } from '../../src/features/mission/intel-panel.html';

const html = typeof panelHtml === 'function' ? (panelHtml as unknown as () => string)() : String(panelHtml);
// Satır yorumlarını sök (string içindeki "//" URL'lerine dokunmamak için yalnız satır başı yorumları).
const kod = html
  .split('\n')
  .filter(l => !/^\s*\/\//.test(l))
  .join('\n');
const blokBas = kod.indexOf("el('yayinOzeti').innerHTML");
const blok = kod.slice(Math.max(0, blokBas - 900), blokBas + 1400);

describe('Panel tazeliği — yayın anı, sayaç değil', () => {
  it('VAKUM: panel HTML okundu ve özet bloğu bulundu', () => {
    expect(html.length).toBeGreaterThan(5000);
    expect(blokBas).toBeGreaterThan(-1);
    expect(blok).toMatch(/yayinOzeti/);
  });

  it('🔴 tazelik `createdAt`ten hesaplanır; `updatedAt` panel kodunda OKUNMAZ', () => {
    expect(blok).toMatch(/new Date\(s\.createdAt\)/);
    expect(kod).not.toMatch(/s\.updatedAt/);
  });

  it('🔴 bugün yayınlanmadıysa uyarı basılır (UTC gün kıyası)', () => {
    expect(blok).toMatch(/BUGÜNÜN SİNYALİ HENÜZ YAYINLANMADI/);
    expect(blok).toMatch(/toISOString\(\)\.slice\(0, 10\) === bugunUtc/);
  });
});
